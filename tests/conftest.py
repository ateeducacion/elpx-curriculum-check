import json
import string
import zipfile
from pathlib import Path

import pytest

from elpx_curriculum_check.sources import fetch, load_manifest

CACHE = Path(__file__).resolve().parents[1] / ".cache"


@pytest.fixture(scope="session")
def corpus():
    """The pinned elpx-test-corpus release, extracted once: (root dir, index.json)."""
    source = load_manifest()["corpus"]
    root = CACHE / f"corpus-{source['sha256'][:16]}"
    if not (root / "corpus" / "index.json").is_file():
        with zipfile.ZipFile(fetch(source, CACHE / "sources")) as archive:
            archive.extractall(root)
    root = root / "corpus"
    return root, json.loads((root / "index.json").read_text(encoding="utf-8"))


@pytest.fixture(scope="session")
def curriculum_path():
    return fetch(load_manifest()["curriculum"], CACHE / "sources")


# What JavaScript's escape() leaves as it is.
UNESCAPED = string.ascii_letters + string.digits + "@*_+-./"


@pytest.fixture(scope="session")
def encode_game():
    """eXeLearning's encrypt(): JSON, each UTF-16 code unit XOR 146, then JavaScript's escape()."""

    def encode(payload):
        units = json.dumps(payload, ensure_ascii=False).encode("utf-16-le")
        codes = [int.from_bytes(units[n : n + 2], "little") ^ 146 for n in range(0, len(units), 2)]
        return "".join(chr(c) if chr(c) in UNESCAPED else f"%{c:02X}" if c < 256 else f"%u{c:04X}" for c in codes)

    return encode
