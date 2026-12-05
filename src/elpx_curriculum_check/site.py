"""Build the static web app: python -m elpx_curriculum_check.site _site

The page runs this same package in the browser with Pyodide. Everything it loads is served from the site
itself: Pyodide, the pinned curriculum and the example come from sources.json and are checked by SHA-256.
"""

import json
import shutil
import sys
import tarfile
import tempfile
import zipfile
from pathlib import Path

from .sources import fetch, load_manifest

ROOT = Path(__file__).resolve().parents[2]
WEB = ROOT / "web"
PACKAGE = Path(__file__).resolve().parent
CACHE = ROOT / ".cache/sources"
# Modules the browser needs; sources, site and the CLI download files or run commands, so they stay out.
BROWSER_MODULES = ("__init__", "elpx", "curriculum", "rules", "markdown")
PYODIDE_FILES = ("pyodide.mjs", "pyodide.asm.mjs", "pyodide.asm.wasm", "python_stdlib.zip", "pyodide-lock.json")
EXAMPLE = "valid/lomloe-with-quiz"


def build(out, manifest=None, cache=CACHE):
    out, manifest = Path(out), manifest or load_manifest()
    if out.exists():
        shutil.rmtree(out)
    shutil.copytree(WEB, out)

    (out / "py").mkdir()
    with zipfile.ZipFile(out / "py/elpx_curriculum_check.zip", "w", zipfile.ZIP_DEFLATED) as archive:
        for module in BROWSER_MODULES:
            archive.write(PACKAGE / f"{module}.py", f"elpx_curriculum_check/{module}.py")

    (out / "data").mkdir()
    shutil.copyfile(fetch(manifest["curriculum"], cache), out / "data/curriculo.json")
    (out / "examples").mkdir()
    (out / "examples/ejemplo.elpx").write_bytes(_example(fetch(manifest["corpus"], cache)))
    _pyodide(fetch(manifest["pyodide"], cache), out / "pyodide")

    versions = {key: manifest[key]["version"] for key in ("curriculum", "corpus", "pyodide")}
    (out / "site.json").write_text(json.dumps(versions | {"example": EXAMPLE}, ensure_ascii=False), encoding="utf-8")
    return out


def _example(corpus_zip):
    with zipfile.ZipFile(corpus_zip) as archive:
        index = json.loads(archive.read("corpus/index.json"))
        case = next(c for c in index["cases"] if c["id"] == EXAMPLE)
        return archive.read(f"corpus/{case['file']}")


def _pyodide(tarball, target):
    """Only the files the page loads, extracted with the "data" filter: no paths outside, no links."""
    with tempfile.TemporaryDirectory() as tmp, tarfile.open(tarball, "r:bz2") as archive:
        archive.extractall(tmp, filter="data")
        target.mkdir()
        for name in PYODIDE_FILES:
            shutil.copyfile(Path(tmp) / "pyodide" / name, target / name)


if __name__ == "__main__":
    print(build(sys.argv[1] if len(sys.argv) > 1 else "_site"))
