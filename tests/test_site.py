import hashlib
import io
import json
import os
import re
import struct
import subprocess
import sys
import tarfile
import zipfile
from pathlib import Path

import pytest

from elpx_curriculum_check import site
from elpx_curriculum_check.rules import SELF_OR_PEER_NOTE
from elpx_curriculum_check.sources import load_manifest

PYODIDE_FILES = ("pyodide.mjs", "pyodide.asm.mjs", "pyodide.asm.wasm", "python_stdlib.zip", "pyodide-lock.json")

BROWSER_CHECK = """
import json, sys
zip_path = sys.argv[1]
sys.path.insert(0, zip_path)
import elpx_curriculum_check
from elpx_curriculum_check import curriculum, elpx, html_text, markdown, prompt, rules
for module in (elpx_curriculum_check, curriculum, elpx, html_text, markdown, prompt, rules):
    assert module.__file__.startswith(zip_path), module.__file__
selection = {"type": "criterio", "codigoCriterio": "X01CE1.1"}
props = json.dumps({"lomloeSelections": [selection], "lomloeDataset": "ES-CN"})
package = elpx.Package(
    "0" * 64,
    [
        elpx.Idevice("p0", "Fundamentación", "b0", "i0", "lomloe", props, True),
        elpx.Idevice(
            "p1", "Actividades", "b1", "i1", "text", None, True, "<p>Reflexiona sobre tu propio aprendizaje.</p>"
        ),
    ],
    {"pp_title": "Volcanes"},
    [elpx.Page("p0", "Fundamentación", "", 0, True), elpx.Page("p1", "Actividades", "", 1, True)],
)
criterion = {
    "tipo": "CriterioEvaluacion",
    "id": "crit:X01CE1.1",
    "notation": "X01CE1.1",
    "definition": "Old.",
    "materia_curso": "asig:X01",
}
cur = curriculum.Curriculum("test", "0" * 64, {"crit:X01CE1.1": criterion})
report = rules.check(package, cur, resource_type="oa")
assert report["results"]
text = prompt.build(package, report, cur)
assert text and "Reflexiona sobre tu propio aprendizaje" in text
assert "Informe" in markdown.render(report)
print("ok")
"""


def fake_pyodide(tmp_path, extra=()):
    """A local pyodide-core tarball with the files the site needs, plus others it must leave out."""
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode="w:bz2") as archive:
        for name in (*PYODIDE_FILES, "python.exe", *extra):
            data = name.encode()
            info = tarfile.TarInfo(name if name.startswith("..") else f"pyodide/{name}")
            info.size = len(data)
            archive.addfile(info, io.BytesIO(data))
    path = tmp_path / "pyodide-core.tar.bz2"
    path.write_bytes(buffer.getvalue())
    return {"version": "test", "url": path.as_uri(), "sha256": hashlib.sha256(buffer.getvalue()).hexdigest()}


@pytest.fixture
def manifest(tmp_path, corpus, curriculum_path):
    return load_manifest() | {"pyodide": fake_pyodide(tmp_path)}


def sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def test_the_site_has_the_page_the_checker_and_the_pinned_data(tmp_path, manifest, corpus):
    out = tmp_path / "site"
    site.build(out, manifest)

    for name in ("index.html", "styles.css", "app.js", "worker.js", "ate-logo.png", "favicon.svg"):
        assert (out / name).is_file(), name
    assert sha256(out / "data/curriculo.json") == manifest["curriculum"]["sha256"]

    _, index = corpus
    cases = {c["id"]: c for c in index["cases"]}
    assert set(site.EXAMPLES) == {"bien", "mal"}
    for name, case in site.EXAMPLES.items():
        assert sha256(out / f"examples/{name}.elpx") == cases[case]["sha256"]

    with zipfile.ZipFile(out / "py/elpx_curriculum_check.zip") as archive:
        names = set(archive.namelist())
    assert {
        f"elpx_curriculum_check/{m}.py"
        for m in ("__init__", "elpx", "curriculum", "rules", "html_text", "markdown", "prompt")
    } <= names
    assert not {n for n in names if n.endswith(("sources.py", "__main__.py", "site.py"))}

    assert sorted(p.name for p in (out / "pyodide").iterdir()) == sorted(PYODIDE_FILES)
    versions = json.loads((out / "site.json").read_text(encoding="utf-8"))
    assert versions["curriculum"] == "1.1.5"
    assert versions["pyodide"] == "test"


def test_the_built_package_runs_from_its_zip_in_isolation(tmp_path, manifest):
    """The ZIP the site ships must import and check a resource on its own, not from src or the venv."""
    out = tmp_path / "site"
    site.build(out, manifest)
    archive = out / "py/elpx_curriculum_check.zip"
    result = subprocess.run(
        [sys.executable, "-I", "-c", BROWSER_CHECK, str(archive)],
        cwd=tmp_path,
        env={"PATH": os.environ.get("PATH", "")},
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == 0, result.stderr
    assert result.stdout.strip() == "ok"


def test_a_pyodide_archive_with_an_unsafe_path_is_refused(tmp_path, manifest):
    manifest["pyodide"] = fake_pyodide(tmp_path, extra=("../escape.txt",))
    with pytest.raises(tarfile.TarError):
        site.build(tmp_path / "site", manifest)
    assert not (tmp_path / "escape.txt").exists()


def test_building_again_replaces_the_previous_site(tmp_path, manifest):
    out = tmp_path / "site"
    site.build(out, manifest)
    (out / "stale.txt").write_text("old", encoding="utf-8")
    site.build(out, manifest)
    assert not (out / "stale.txt").exists()


def test_the_page_shares_with_a_social_card_that_is_published():
    page = (site.WEB / "index.html").read_text(encoding="utf-8")
    url = re.search(r'property="og:url" content="([^"]+)"', page).group(1)
    image = re.search(r'property="og:image" content="([^"]+)"', page).group(1)
    assert image == f"{url}social-card.png"
    assert f'name="twitter:image" content="{image}"' in page
    png = (site.WEB / "social-card.png").read_bytes()
    assert png[:8] == b"\x89PNG\r\n\x1a\n"
    assert struct.unpack(">II", png[16:24]) == (1200, 630)


def test_the_page_texts_speak_of_a_didactic_proposal_not_of_assessment():
    """#32: an OA may not assess, and «proyecto» reads as project-based learning."""
    web = Path(__file__).parents[1] / "web"
    for name in ("index.html", "app.js"):
        text = (web / name).read_text(encoding="utf-8")
        found = re.findall(r"evaluable|evalúa|proyecto", text, flags=re.IGNORECASE)
        assert not found, f"{name}: {found}"


def test_the_web_explains_missing_metacognition_as_a_review():
    """#73: OA-004 and SA-008 are findings now; the SUGGESTION state stays in the contract and the interface."""
    source = (Path(__file__).resolve().parents[1] / "web" / "app.js").read_text(encoding="utf-8")
    assert '"OA-004 REVIEW"' in source
    assert '"SA-008 REVIEW"' in source
    assert '"OA-004 SUGGESTION"' not in source
    assert '"SA-008 SUGGESTION"' not in source
    assert 'status === "SUGGESTION"' in source
    assert "function suggestions(" in source


def test_the_web_finds_the_self_assessment_note_the_rules_write():
    """#72: the cards of SA-003 and SA-006 have their own text, so they take the note from the message."""
    source = (Path(__file__).resolve().parents[1] / "web" / "app.js").read_text(encoding="utf-8")
    start = re.search(r'const SELF_NOTE = "([^"]+)";', source)[1]
    assert SELF_OR_PEER_NOTE.strip().startswith(start)
    assert "result.message.indexOf(SELF_NOTE)" in source


def test_the_prompt_card_takes_the_resource_type_from_the_report():
    """The prompt carries the resource's own text, which may say «Situación de Aprendizaje (SA)» (code review)."""
    source = (Path(__file__).resolve().parents[1] / "web" / "app.js").read_text(encoding="utf-8")
    assert 'prompt.includes("Situación de Aprendizaje' not in source
    assert "effectiveKind(report.resourceType)" in source


def test_the_web_scripts_declare_each_top_level_function_once():
    """A repeated declaration is a SyntaxError in a module and leaves the page blank."""
    for name in ("app.js", "worker.js"):
        source = (Path(__file__).resolve().parents[1] / "web" / name).read_text(encoding="utf-8")
        names = re.findall(r"^(?:async )?function (\w+)", source, re.M)
        assert len(names) == len(set(names)), f"{name}: {sorted(n for n in names if names.count(n) > 1)}"
