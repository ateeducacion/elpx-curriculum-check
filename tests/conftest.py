import json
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
