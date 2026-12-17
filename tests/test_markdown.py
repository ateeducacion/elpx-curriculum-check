import json

import pytest

from elpx_curriculum_check.__main__ import main
from elpx_curriculum_check.markdown import render


def run(capsys, *argv):
    code = main([str(a) for a in argv])
    return code, capsys.readouterr().out


@pytest.fixture
def cli(corpus, curriculum_path, capsys):
    root, _ = corpus

    def call(case, *extra, fmt="markdown"):
        return run(capsys, root / f"{case}.elpx", "--curriculum", curriculum_path, "--format", fmt, *extra)

    return call


def test_the_markdown_report_summarises_by_status_and_lists_failures_first(cli):
    code, text = cli("edge/lomloe-stale-text")
    assert code == 1
    assert text.startswith("# Informe de alineación curricular\n")
    assert "| Para corregir | 1 |" in text
    sections = [line for line in text.splitlines() if line.startswith("## ")]
    assert sections[:2] == ["## Resumen", "## Para corregir"]
    failure = text.split("## Para corregir", 1)[1].split("\n## ", 1)[0]
    assert "**DEC-001**" in failure
    assert "crit:B6RO01CE3.3" in failure
    assert "Currículo LOMLOE de Canarias 1.1.5" in text
    assert "## Limitaciones" in text


def test_the_markdown_report_names_the_evidence_and_the_scope(cli):
    code, text = cli("valid/lomloe-with-quiz", "--scope", "SBIG01")
    assert code == 0
    assert "Alcance: asig:SBIG01" in text
    assert "Comprueba lo aprendido (trueorfalse)" in text
    assert "## Para corregir" not in text


def test_an_unreadable_package_is_reported_in_markdown(cli):
    code, text = cli("invalid/zip-slip")
    assert code == 2
    assert text.startswith("# No se puede leer el paquete\n")
    assert "UNSAFE_PATH" in text


def test_json_stays_the_default_format(corpus, curriculum_path, capsys):
    root, _ = corpus
    _, text = run(capsys, root / "valid/lomloe-es-cn.elpx", "--curriculum", curriculum_path)
    assert json.loads(text)["reportVersion"]


def test_text_from_the_package_cannot_inject_markdown_or_html():
    location = {"page_id": "p", "page_name": "<img src=x onerror=alert(1)> [x](http://e) | *y*", "block_id": "b"}
    report = {
        "package": {"sha256": "0" * 64},
        "curriculum": {"version": "1.1.5", "sha256": "0" * 64},
        "scope": [],
        "results": [
            {
                "rule": "CUR-001",
                "status": "FAIL",
                "target": "crit:`x`<b>",
                "message": "El código no existe.",
                "location": location | {"idevice_id": "i"},
                "evidence": [],
            }
        ],
        "limitations": [],
    }
    text = render(report)
    assert "<img" not in text
    assert "<b>" not in text
    assert "`" not in text
    assert "http://" not in text
    assert r"&lt;img src=x onerror=alert(1)&gt; \[x\](http:\/\/e) \| \*y\*" in text
    assert r"crit:\`x\`&lt;b&gt;" not in text
    assert r"crit:x&lt;b&gt;" in text


def test_the_markdown_report_says_whether_the_type_was_declared_or_detected(cli):
    _, text = cli("valid/lomloe-es-cn", "--type", "sa")
    assert "- Tipología: SA (declarada)" in text
    _, text = cli("valid/lomloe-es-cn")
    assert "- Tipología: " in text


def test_an_undetected_type_is_reported_as_undetermined():
    kind = {"declared": None, "detected": None, "includesEvaluation": False, "confidence": None, "signals": []}
    report = {
        "package": {"sha256": "0" * 64},
        "curriculum": {"version": "1.1.5", "sha256": "0" * 64},
        "scope": [],
        "resourceType": kind,
        "results": [],
        "limitations": [],
    }
    assert "- Tipología: sin determinar" in render(report)


def test_the_markdown_report_lists_what_is_worked_and_where(corpus, curriculum_path, capsys):
    root, _ = corpus
    main(
        [
            str(root / "valid/lomloe-with-quiz.elpx"),
            "--curriculum",
            str(curriculum_path),
            "--type",
            "oa",
            "--format",
            "markdown",
        ]
    )
    text = capsys.readouterr().out
    assert "## Qué se trabaja y dónde" in text
    assert "trueorfalse" in text.split("## Qué se trabaja y dónde", 1)[1]


def test_the_markdown_report_has_an_assessment_table():
    report = {
        "package": {"sha256": "0" * 64},
        "curriculum": {"version": "1.1.5", "sha256": "0" * 64},
        "scope": [],
        "assessment": [
            {
                "criterion": "X01CE1.1",
                "instrument": "maqueta",
                "where": "fuera del recurso",
                "technique": None,
                "tool": "rúbrica",
            },
        ],
        "results": [],
        "limitations": [],
    }
    text = render(report)
    assert "## Evaluación" in text
    assert "| X01CE1.1 | maqueta | fuera del recurso | no consta | rúbrica |" in text


def test_the_general_vocabulary_names_the_assessment_columns_by_their_function():
    report = {
        "package": {"sha256": "0" * 64},
        "curriculum": {"version": "1.1.5", "sha256": "0" * 64},
        "scope": [],
        "glossary": "general",
        "assessment": [{"criterion": "X", "instrument": "maqueta", "where": None, "technique": None, "tool": None}],
        "results": [],
        "limitations": [],
    }
    text = render(report)
    assert "Herramienta" not in text
    assert "Lo que produce el alumnado" in text


def test_a_metacognition_review_is_a_finding_not_a_suggestion():
    report = {
        "package": {"sha256": "0" * 64},
        "curriculum": {"version": "1.1.5", "sha256": "0" * 64},
        "scope": [],
        "results": [
            {
                "rule": "OA-004",
                "status": "REVIEW",
                "target": None,
                "message": "No se identifica un momento visible de reflexión sobre el propio aprendizaje.",
                "location": None,
                "evidence": [],
            }
        ],
        "limitations": [],
    }
    text = render(report)
    assert "| Para revisar | 1 |" in text
    assert "| Sugerencias | 0 |" in text
    assert "## Para revisar" in text
    assert "## Sugerencias" not in text


def test_suggestions_have_their_own_section_and_are_not_findings():
    report = {
        "package": {"sha256": "0" * 64},
        "curriculum": {"version": "1.1.5", "sha256": "0" * 64},
        "scope": [],
        "results": [
            {
                "rule": "OA-004",
                "status": "SUGGESTION",
                "target": None,
                "message": "Puedes añadir metacognición.",
                "location": None,
                "evidence": [],
            }
        ],
        "limitations": [],
    }
    text = render(report)
    assert "| Sugerencias | 1 |" in text
    assert "| Para revisar | 0 |" in text
    assert "## Sugerencias" in text
