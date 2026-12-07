import hashlib
import io
import zipfile
from pathlib import Path

import pytest

from elpx_curriculum_check.sources import SourceError, extract, fetch


def source_for(tmp_path, data, sha256=None):
    origin = tmp_path / "origin.json"
    origin.write_bytes(data)
    return {"url": origin.as_uri(), "sha256": sha256 or hashlib.sha256(data).hexdigest()}


def test_fetch_returns_a_cached_copy_with_the_pinned_hash(tmp_path):
    source = source_for(tmp_path, b"{}")
    path = fetch(source, tmp_path / "cache")
    assert path.read_bytes() == b"{}"
    assert path.parent == tmp_path / "cache"


def test_fetch_refuses_bytes_that_do_not_match_the_pinned_hash(tmp_path):
    source = source_for(tmp_path, b"{}", sha256="0" * 64)
    with pytest.raises(SourceError, match="SHA-256"):
        fetch(source, tmp_path / "cache")
    assert not any((tmp_path / "cache").glob("*"))


def test_fetch_downloads_again_when_the_cached_copy_was_altered(tmp_path):
    source = source_for(tmp_path, b"{}")
    path = fetch(source, tmp_path / "cache")
    path.write_bytes(b"tampered")
    assert fetch(source, tmp_path / "cache").read_bytes() == b"{}"


@pytest.mark.parametrize("url", ["http://example.org/curriculo.json", "ftp://example.org/curriculo.json"])
def test_fetch_refuses_plain_http_and_other_schemes_before_connecting(tmp_path, url, monkeypatch):
    # Were the scheme allowed, fail at once instead of reaching the network.
    monkeypatch.setattr("urllib.request.urlopen", lambda *a, **k: pytest.fail("connected to the network"))
    with pytest.raises(SourceError, match="scheme"):
        fetch({"url": url, "sha256": "0" * 64}, tmp_path / "cache")


def test_extract_unpacks_the_pinned_archive_once(tmp_path):
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as archive:
        archive.writestr("corpus/index.json", "{}")
    source = source_for(tmp_path, out.getvalue())
    root = extract(source, tmp_path / "cache", "corpus")
    assert root == tmp_path / "cache" / f"corpus-{source['sha256'][:16]}"
    assert (root / "corpus/index.json").read_text() == "{}"
    (root / "corpus/index.json").write_text("kept")
    assert (extract(source, tmp_path / "cache", "corpus") / "corpus/index.json").read_text() == "kept"
    assert sorted(p.name for p in (tmp_path / "cache").iterdir()) == [root.name, "sources"]


def test_an_interrupted_extraction_is_not_taken_for_a_whole_one(tmp_path, monkeypatch):
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as archive:
        archive.writestr("corpus/index.json", "{}")
    source = source_for(tmp_path, out.getvalue())

    def interrupted(self, path):
        Path(path).mkdir()
        (Path(path) / "half").write_text("")
        raise KeyboardInterrupt

    monkeypatch.setattr(zipfile.ZipFile, "extractall", interrupted)
    with pytest.raises(KeyboardInterrupt):
        extract(source, tmp_path / "cache", "corpus")
    monkeypatch.undo()
    root = extract(source, tmp_path / "cache", "corpus")
    assert sorted(p.name for p in root.iterdir()) == ["corpus"]
