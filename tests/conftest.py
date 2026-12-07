import json
import string
from pathlib import Path

import pytest

from elpx_curriculum_check.sources import extract, fetch, load_manifest

CACHE = Path(__file__).resolve().parents[1] / ".cache"


@pytest.fixture(scope="session")
def corpus():
    """The pinned elpx-test-corpus release, extracted once: (root dir, index.json)."""
    root = extract(load_manifest()["corpus"], CACHE, "corpus") / "corpus"
    return root, json.loads((root / "index.json").read_text(encoding="utf-8"))


@pytest.fixture(scope="session")
def curriculum_path():
    return fetch(load_manifest()["curriculum"], CACHE / "sources")


# What JavaScript's escape() leaves as it is.
UNESCAPED = string.ascii_letters + string.digits + "@*_+-./"


@pytest.fixture(scope="session")
def encode_game():
    """eXeLearning's encrypt(): JSON, each UTF-16 code unit XOR 146, then JavaScript's escape(). A str payload is
    taken as JSON text already: json.dumps cannot write one nested deeper than the recursion limit."""

    def encode(payload):
        text = payload if isinstance(payload, str) else json.dumps(payload, ensure_ascii=False)
        units = text.encode("utf-16-le")
        codes = [int.from_bytes(units[n : n + 2], "little") ^ 146 for n in range(0, len(units), 2)]
        return "".join(chr(c) if chr(c) in UNESCAPED else f"%{c:02X}" if c < 256 else f"%u{c:04X}" for c in codes)

    return encode
