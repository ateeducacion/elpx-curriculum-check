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
    assert lomloe[0].page_id and lomloe[0].block_id and lomloe[0].idevice_id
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
