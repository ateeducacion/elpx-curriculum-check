"""Pinned external sources: download once, verify SHA-256, never fetch "latest"."""

import hashlib
import json
import os
import tempfile
import urllib.parse
import urllib.request
import zipfile
from pathlib import Path

# ponytail: resolves from the source tree (editable install); package the manifest if this is ever distributed
MANIFEST = Path(__file__).resolve().parents[2] / "sources.json"
MAX_DOWNLOAD = 256 * 1024 * 1024


class SourceError(Exception):
    pass


def load_manifest(path=MANIFEST):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def fetch(source, cache_dir):
    """Return a local copy of source["url"] whose bytes match source["sha256"]."""
    url, expected = source["url"], source["sha256"]
    if urllib.parse.urlsplit(url).scheme not in ("https", "file"):
        raise SourceError(f"unsupported URL scheme: {url}")
    cache_dir = Path(cache_dir)
    path = cache_dir / f"{expected[:16]}-{Path(urllib.parse.urlsplit(url).path).name}"
    if path.is_file() and _sha256(path.read_bytes()) == expected:
        return path

    with urllib.request.urlopen(url, timeout=60) as response:
        data = response.read(MAX_DOWNLOAD + 1)
    if len(data) > MAX_DOWNLOAD:
        raise SourceError(f"{url} is larger than {MAX_DOWNLOAD} bytes")
    actual = _sha256(data)
    if actual != expected:
        raise SourceError(f"SHA-256 mismatch for {url}: expected {expected}, got {actual}")

    cache_dir.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=cache_dir)
    with os.fdopen(fd, "wb") as out:
        out.write(data)
    os.replace(tmp, path)
    return path


def extract(source, cache_dir, name):
    """The pinned ZIP, extracted once to cache_dir/<name>-<sha256 prefix>; downloads go to cache_dir/sources.

    It is extracted to a temporary directory and renamed at the end: an interrupted run never leaves a partial tree
    that a later one would take for whole.
    """
    cache_dir = Path(cache_dir)
    target = cache_dir / f"{name}-{source['sha256'][:16]}"
    if target.is_dir():
        return target
    archive_path = fetch(source, cache_dir / "sources")
    with tempfile.TemporaryDirectory(dir=cache_dir) as tmp, zipfile.ZipFile(archive_path) as archive:
        archive.extractall(Path(tmp) / name)
        os.replace(Path(tmp) / name, target)
    return target


def _sha256(data):
    return hashlib.sha256(data).hexdigest()
