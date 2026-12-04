import json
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
