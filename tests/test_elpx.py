import io
import json
import zipfile

import pytest

from elpx_curriculum_check import elpx
from elpx_curriculum_check.elpx import ElpxError, read_package

FATAL = {"ZIP_INVALID", "UNSAFE_PATH", "CONTENT_XML_MISSING", "XML_MALFORMED", "NESTED_PACKAGE_AMBIGUOUS"}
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
