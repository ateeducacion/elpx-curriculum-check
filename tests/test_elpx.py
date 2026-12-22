import io
import json
import struct
import time
import zipfile

import pytest

from elpx_curriculum_check import elpx
from elpx_curriculum_check.elpx import ElpxError, read_package

FATAL = {
    "ZIP_INVALID",
    "UNSAFE_PATH",
    "CONTENT_XML_MISSING",
    "XML_MALFORMED",
    "NESTED_PACKAGE_AMBIGUOUS",
    "DUPLICATE_ENTRY",
    "MISSING_ROOT",
}
# Refused too, with the reader's own code or although eXeLearning opens them.
REFUSED_AS = {
    "edge/legacy-elp": "CONTENT_XML_MISSING",
    "invalid/password-protected": "ZIP_INVALID",
    "invalid/encoding-mismatch": "XML_MALFORMED",
    "invalid/external-entity": "XML_ENTITY",
}
CONTENT = """<?xml version="1.0" encoding="UTF-8"?>
<ode xmlns="http://www.intef.es/xsd/ode" version="2.0"><odeNavStructures/></ode>"""


def zip_bytes(entries):
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, data in entries.items():
            archive.writestr(name, data)
    return buffer.getvalue()


def package(tmp_path, entries):
    path = tmp_path / "test.elpx"
    path.write_bytes(zip_bytes(entries))
    return path


def test_reader_matches_the_corpus_expectations(corpus):
    root, index = corpus
    for case in index["cases"]:
        expected = case["expected"]
        fatal = FATAL & set(expected["errors"])
        if case["id"] in REFUSED_AS:
            fatal = {REFUSED_AS[case["id"]]}
        if fatal:
            with pytest.raises(ElpxError) as error:
                read_package(root / case["file"])
            assert error.value.code in fatal, case["id"]
        else:
            result = read_package(root / case["file"])
            assert len(result.idevices) == expected["idevices"], case["id"]
            assert result.sha256 == case["sha256"], case["id"]


def test_reader_locates_each_idevice(corpus):
    root, _ = corpus
    lomloe = [i for i in read_package(root / "valid/lomloe-es-cn.elpx").idevices if i.type == "lomloe"]
    assert len(lomloe) == 1
    assert lomloe[0].page_id
    assert lomloe[0].block_id
    assert lomloe[0].idevice_id
    assert json.loads(lomloe[0].json_properties)["lomloeDataset"] == "ES-CN"


def test_reader_refuses_entity_declarations(tmp_path):
    xml = CONTENT.replace("<ode ", '<!DOCTYPE ode [<!ENTITY x SYSTEM "file:///etc/passwd">]><ode ', 1)
    with pytest.raises(ElpxError) as error:
        read_package(package(tmp_path, {"content.xml": xml}))
    assert error.value.code == "XML_ENTITY"


def test_reader_refuses_too_many_entries(tmp_path, monkeypatch):
    monkeypatch.setattr(elpx, "MAX_ENTRIES", 3)
    entries = {"content.xml": CONTENT} | {f"f{n}.txt": "" for n in range(3)}
    with pytest.raises(ElpxError) as error:
        read_package(package(tmp_path, entries))
    assert error.value.code == "PACKAGE_TOO_LARGE"


def test_reader_stops_reading_an_expanding_content_xml(tmp_path, monkeypatch):
    monkeypatch.setattr(elpx, "MAX_XML_BYTES", 1000)
    bomb = CONTENT.replace("<odeNavStructures/>", "<odeNavStructures/>" + " " * 100_000)
    with pytest.raises(ElpxError) as error:
        read_package(package(tmp_path, {"content.xml": bomb}))
    assert error.value.code == "PACKAGE_TOO_LARGE"


def test_reader_refuses_a_nested_package_inside_a_nested_package(tmp_path):
    inner = zip_bytes({"content.xml": CONTENT})
    middle = zip_bytes({"inner.elpx": inner})
    with pytest.raises(ElpxError) as error:
        read_package(package(tmp_path, {"middle.elpx": middle}))
    assert error.value.code == "CONTENT_XML_MISSING"


def test_only_what_learners_see_is_marked_visible(corpus):
    root, _ = corpus
    idevices = read_package(root / "valid/visibility.elpx").idevices
    visible = {i.idevice_id for i in idevices if i.learner_visible}
    # Hidden: the teacher-only block ("Answers"), the invisible iDevice ("Hidden") and the hidden second page.
    assert visible == {"idevice-72hbnajy-k5ibjskmj", "idevice-ws8oy4xo-scrbpu2lk"}


def page_xml(page_id, parent="", order=1, page_props=None, block_props=None, idevice_props=None):
    def props(tag, values):
        return "".join(f"<{tag}><key>{k}</key><value>{v}</value></{tag}>" for k, v in (values or {}).items())

    return (
        f"<odeNavStructure><odePageId>{page_id}</odePageId><odeParentPageId>{parent}</odeParentPageId>"
        f"<pageName>{page_id}</pageName><odeNavStructureOrder>{order}</odeNavStructureOrder>"
        f"<odeNavStructureProperties>{props('odeNavStructureProperty', page_props)}</odeNavStructureProperties>"
        f"<odePagStructures><odePagStructure><odePageId>{page_id}</odePageId><odeBlockId>b-{page_id}</odeBlockId>"
        f"<odePagStructureProperties>{props('odePagStructureProperty', block_props)}</odePagStructureProperties>"
        f"<odeComponents><odeComponent><odePageId>{page_id}</odePageId><odeBlockId>b-{page_id}</odeBlockId>"
        f"<odeIdeviceId>i-{page_id}</odeIdeviceId><odeIdeviceTypeName>text</odeIdeviceTypeName>"
        f"<odeComponentsProperties>{props('odeComponentsProperty', idevice_props)}</odeComponentsProperties>"
        "</odeComponent></odeComponents></odePagStructure></odePagStructures></odeNavStructure>"
    )


def visible_ids(tmp_path, *pages):
    xml = CONTENT.replace("<odeNavStructures/>", "<odeNavStructures>" + "".join(pages) + "</odeNavStructures>")
    return {i.idevice_id for i in read_package(package(tmp_path, {"content.xml": xml})).idevices if i.learner_visible}


def test_a_hidden_page_hides_its_subpages_but_never_the_first_page(tmp_path):
    hidden = {"visibility": "false"}
    assert visible_ids(
        tmp_path,
        page_xml("first", page_props=hidden),
        page_xml("parent", order=2, page_props=hidden),
        page_xml("child", parent="parent"),
        page_xml("other", order=3),
    ) == {"i-first", "i-other"}


def test_teacher_visibility_type_hides_an_idevice(tmp_path):
    assert visible_ids(tmp_path, page_xml("p", idevice_props={"visibilityType": "teacher"})) == set()


def test_reader_extracts_ode_properties_pages_block_name_and_teacher_only(tmp_path):
    xml = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<ode xmlns="http://www.intef.es/xsd/ode" version="2.0">'
        "<odeProperties>"
        "<odeProperty><key>pp_title</key><value>Mi OA</value></odeProperty>"
        "<odeProperty><key>pp_author</key><value>Docente</value></odeProperty>"
        "<odeProperty><key>pp_description</key><value/></odeProperty>"
        "</odeProperties>"
        "<odeNavStructures>"
        "<odeNavStructure><odePageId>p-guide</odePageId><odeParentPageId></odeParentPageId>"
        "<pageName>Guía didáctica</pageName><odeNavStructureOrder>1</odeNavStructureOrder>"
        "<odeNavStructureProperties/></odeNavStructure>"
        "<odeNavStructure><odePageId>p-fund</odePageId><odeParentPageId>p-guide</odeParentPageId>"
        "<pageName>Fundamentación curricular</pageName><odeNavStructureOrder>2</odeNavStructureOrder>"
        "<odeNavStructureProperties/>"
        "<odePagStructures>"
        "<odePagStructure><odePageId>p-fund</odePageId><odeBlockId>b1</odeBlockId>"
        "<blockName>Bloque docente</blockName>"
        "<odePagStructureProperties><odePagStructureProperty><key>teacherOnly</key><value>true</value>"
        "</odePagStructureProperty></odePagStructureProperties>"
        "<odeComponents><odeComponent><odePageId>p-fund</odePageId><odeBlockId>b1</odeBlockId>"
        "<odeIdeviceId>i1</odeIdeviceId><odeIdeviceTypeName>text</odeIdeviceTypeName>"
        "<odeComponentsProperties/></odeComponent></odeComponents></odePagStructure>"
        "<odePagStructure><odePageId>p-fund</odePageId><odeBlockId>b2</odeBlockId>"
        "<blockName>Bloque oculto</blockName>"
        "<odePagStructureProperties><odePagStructureProperty><key>visibility</key><value>false</value>"
        "</odePagStructureProperty></odePagStructureProperties>"
        "<odeComponents><odeComponent><odePageId>p-fund</odePageId><odeBlockId>b2</odeBlockId>"
        "<odeIdeviceId>i2</odeIdeviceId><odeIdeviceTypeName>rubric</odeIdeviceTypeName>"
        "<odeComponentsProperties><odeComponentsProperty><key>visibilityType</key><value>teacher</value>"
        "</odeComponentsProperty></odeComponentsProperties></odeComponent>"
        "<odeComponent><odePageId>p-fund</odePageId><odeBlockId>b2</odeBlockId>"
        "<odeIdeviceId>i3</odeIdeviceId><odeIdeviceTypeName>text</odeIdeviceTypeName>"
        "<odeComponentsProperties/></odeComponent></odeComponents></odePagStructure>"
        "</odePagStructures></odeNavStructure>"
        "</odeNavStructures></ode>"
    )
    pkg = read_package(package(tmp_path, {"content.xml": xml}))
    assert pkg.properties == {"pp_title": "Mi OA", "pp_author": "Docente", "pp_description": ""}
    assert [(p.page_id, p.name, p.parent_id, p.order, p.learner_visible) for p in pkg.pages] == [
        ("p-guide", "Guía didáctica", "", 1, True),
        ("p-fund", "Fundamentación curricular", "p-guide", 2, True),
    ]
    by_id = {i.idevice_id: i for i in pkg.idevices}
    assert by_id["i1"].block_name == "Bloque docente"
    assert by_id["i1"].teacher_only is True
    assert by_id["i1"].learner_visible is False
    assert by_id["i2"].block_name == "Bloque oculto"
    assert by_id["i2"].teacher_only is True
    assert by_id["i2"].learner_visible is False
    assert by_id["i3"].teacher_only is False
    assert by_id["i3"].learner_visible is False


def test_a_page_without_order_has_no_order(tmp_path):
    xml = CONTENT.replace("<odeNavStructures/>", "<odeNavStructures>" + page_xml("p", order="") + "</odeNavStructures>")
    assert [p.order for p in read_package(package(tmp_path, {"content.xml": xml})).pages] == [None]


@pytest.mark.parametrize("order", ["²", "-1", "9" * 5000])
def test_an_order_that_is_not_a_plain_number_is_no_order(tmp_path, order):
    """isdigit() accepts «²» and int() does not, nor thousands of digits: both ended in a ValueError."""
    xml = CONTENT.replace("<odeNavStructures/>", f"<odeNavStructures>{page_xml('p', order=order)}</odeNavStructures>")
    assert [p.order for p in read_package(package(tmp_path, {"content.xml": xml})).pages] == [None]


def _zip_bytes(name, data=b"<x/>"):
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as archive:
        archive.writestr(name, data)
    return bytearray(out.getvalue())


def test_a_zip_with_an_entry_name_that_is_not_utf8_is_invalid(tmp_path):
    """Found by scripts/fuzz.py: zipfile raises UnicodeDecodeError for a name flagged as UTF-8 that is not."""
    data = _zip_bytes("é.xml")
    path = tmp_path / "bad-name.elpx"
    path.write_bytes(bytes(data).replace("é".encode(), b"\xc3\x28"))
    with pytest.raises(ElpxError) as error:
        read_package(path)
    assert error.value.code == "ZIP_INVALID"


def test_a_zip_whose_directory_lies_about_its_size_is_invalid(tmp_path):
    """Found by scripts/fuzz.py: a directory offset past the end makes zipfile seek before the file's start."""
    data = _zip_bytes("content.xml")
    end = data.rfind(b"PK\x05\x06")
    data[end + 16 : end + 20] = (2**22).to_bytes(4, "little")
    path = tmp_path / "bad-directory.elpx"
    path.write_bytes(bytes(data))
    with pytest.raises(ElpxError) as error:
        read_package(path)
    assert error.value.code == "ZIP_INVALID"


# JSON inside the package is untrusted too: json.loads recurses, and so do those who walk what it returns (#69).


def nested(depth, inner="1"):
    return "[" * depth + inner + "]" * depth


def test_json_is_read_down_to_the_depth_limit_and_no_further():
    limit = elpx.MAX_JSON_DEPTH
    assert elpx.load_json(nested(limit)) == json.loads(nested(limit))
    assert elpx.load_json('{"a": ' * limit + "1" + "}" * limit) == json.loads('{"a": ' * limit + "1" + "}" * limit)
    for text in (nested(limit + 1), '{"a": ' * (limit + 1) + "1" + "}" * (limit + 1), nested(2_000_000)):
        with pytest.raises(ValueError, match="nested"):
            elpx.load_json(text)


def test_brackets_inside_json_strings_are_not_nesting():
    texts = {"html": "[" * 500 + "{" * 500, "quoted": 'dice "[[[[" y \\ sigue', "cierra": "]" * 500}
    assert elpx.load_json(json.dumps(texts)) == texts
    assert elpx.load_json(json.dumps([texts, "\\", "[", {"]": '"'}])) == [texts, "\\", "[", {"]": '"'}]


def test_json_with_unbalanced_brackets_or_not_json_at_all_is_a_value_error():
    for text in ("[" * 100_000, "]" * 5, "][", nested(3) + "]", '["' + "[" * 100_000, "{not json"):
        with pytest.raises(ValueError, match="unbalanced"):
            elpx.load_json(text)
    for text in ("", "[1,]", '{"a" 1}', "[}", "{]", "[" * 30 + "}" * 30):
        with pytest.raises(json.JSONDecodeError):
            elpx.load_json(text)


def _read_bytes(tmp_path, data):
    path = tmp_path / "case.elpx"
    path.write_bytes(bytes(data))
    with pytest.raises(ElpxError) as error:
        read_package(path)
    return error.value.code


def _compressed(method, magic):
    """A one-entry ZIP compressed with method, its stream damaged a few bytes after magic."""
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", method) as archive:
        archive.writestr("content.xml", CONTENT * 20)
    data = bytearray(out.getvalue())
    at = data.find(magic)
    data[at + 6 : at + 16] = b"\xff" * 10
    return data


def test_a_zip_whose_bzip2_stream_is_corrupt_is_invalid(tmp_path):
    """Found by scripts/fuzz.py: the bz2 module raises OSError."""
    assert _read_bytes(tmp_path, _compressed(zipfile.ZIP_BZIP2, b"BZh")) == "ZIP_INVALID"


@pytest.mark.skipif(not hasattr(zipfile, "ZIP_ZSTANDARD"), reason="Zstandard in zipfile needs Python 3.14")
def test_a_zip_whose_zstandard_stream_is_corrupt_is_invalid(tmp_path):
    """Found by scripts/fuzz.py: compression.zstd raises ZstdError, which is not an OSError."""
    assert _read_bytes(tmp_path, _compressed(zipfile.ZIP_ZSTANDARD, b"\x28\xb5\x2f\xfd")) == "ZIP_INVALID"


def test_a_zip_whose_zip64_entry_offset_overflows_is_invalid(tmp_path):
    """Found by scripts/fuzz.py: a zip64 offset of 2**63 makes zipfile seek with OverflowError."""
    data = _zip_bytes("content.xml")
    directory = data.find(b"PK\x01\x02")
    name_length = struct.unpack("<H", data[directory + 28 : directory + 30])[0]
    extra = struct.pack("<HHQ", 1, 8, 2**63)
    data[directory + 30 : directory + 32] = struct.pack("<H", len(extra))
    data[directory + 42 : directory + 46] = b"\xff" * 4
    data[directory + 46 + name_length : directory + 46 + name_length] = extra
    end = data.rfind(b"PK\x05\x06")
    size = struct.unpack("<I", data[end + 12 : end + 16])[0]
    data[end + 12 : end + 16] = struct.pack("<I", size + len(extra))
    assert _read_bytes(tmp_path, data) == "ZIP_INVALID"


@pytest.mark.parametrize("encoding", ["x-unknown", "shift_jis", "utf-7"])
def test_content_xml_in_an_encoding_the_parser_cannot_read_is_malformed(tmp_path, encoding):
    """Found by scripts/fuzz.py: an unknown encoding raises LookupError, a multi-byte one ValueError."""
    xml = CONTENT.replace('encoding="UTF-8"', f'encoding="{encoding}"')
    assert _read_bytes(tmp_path, zip_bytes({"content.xml": xml})) == "XML_MALFORMED"


@pytest.mark.parametrize("xml", [CONTENT.encode().replace(b"<ode ", b"<ode\x00 "), CONTENT.encode() + b"\xc3"])
def test_content_xml_with_nul_or_invalid_utf8_is_malformed(tmp_path, xml):
    assert _read_bytes(tmp_path, zip_bytes({"content.xml": xml})) == "XML_MALFORMED"


def test_a_string_that_never_closes_is_read_in_linear_time():
    """Every quote after it escaped: the string pattern restarted at each one, 12 s for 100 KB."""
    # What follows an unclosed string is inside it, not brackets: json.loads reports the string.
    for text in ('"]', '"' + '\\"' * 10 + "]}", '"[\\'):
        with pytest.raises(json.JSONDecodeError, match="Unterminated string"):
            elpx.load_json(text)
    for tail in ('\\"' * 50_000, '\\"' * 50_000 + "\\", "[" * 50_000):
        started = time.perf_counter()
        with pytest.raises(ValueError, match="unbalanced"):
            elpx.load_json('{"lomloeSelections": "' + tail)
        assert time.perf_counter() - started < 1, tail[:4]
    # Closed, the same escaped quotes are still a string, and the brackets after it still count.
    assert elpx.load_json('["' + '\\"' * 1000 + '"]') == ['"' * 1000]
    with pytest.raises(ValueError, match="nested"):
        elpx.load_json('["\\"",' + nested(elpx.MAX_JSON_DEPTH) + "]")


def test_a_chain_of_thousands_of_pages_is_read_without_recursing(tmp_path):
    depth = 3000
    pages = [page_xml("p0")] + [page_xml(f"p{n}", parent=f"p{n - 1}", order=n + 1) for n in range(1, depth)]
    assert len(visible_ids(tmp_path, *pages)) == depth
    hidden = [page_xml("p0"), page_xml("p1", parent="p0", page_props={"visibility": "false"}), *pages[2:]]
    assert visible_ids(tmp_path, *hidden) == {"i-p0"}


def test_pages_whose_parents_form_a_cycle_are_dropped(tmp_path):
    cycle = [page_xml("first"), page_xml("a", parent="b", order=2), page_xml("b", parent="a", order=3)]
    assert visible_ids(tmp_path, *cycle) == {"i-first"}
    assert visible_ids(tmp_path, page_xml("first"), page_xml("self", parent="self", order=2)) == {"i-first"}
