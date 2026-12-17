import copy
import json
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator

from elpx_curriculum_check.__main__ import main
from elpx_curriculum_check.rules import RULES

SCHEMA = json.loads((Path(__file__).resolve().parents[1] / "schemas/report.schema.json").read_text(encoding="utf-8"))
validator = Draft202012Validator(SCHEMA, format_checker=Draft202012Validator.FORMAT_CHECKER)


def output(capsys, *argv):
    main([str(a) for a in argv])
    return json.loads(capsys.readouterr().out)


def test_the_schema_is_valid():
    Draft202012Validator.check_schema(SCHEMA)


def test_every_corpus_case_produces_a_valid_report_or_error(corpus, curriculum_path, capsys):
    root, index = corpus
    for case in index["cases"]:
        data = output(capsys, root / case["file"], "--curriculum", curriculum_path)
        assert not list(validator.iter_errors(data)), case["id"]


def test_a_report_with_a_scope_is_valid(corpus, curriculum_path, capsys):
    root, _ = corpus
    package = root / "valid/lomloe-interdisciplinary.elpx"
    validator.validate(
        output(capsys, package, "--curriculum", curriculum_path, "--scope", "SBIG01", "--scope", "SBIG02")
    )


@pytest.fixture
def report(corpus, curriculum_path, capsys):
    root, _ = corpus
    return output(capsys, root / "valid/lomloe-with-quiz.elpx", "--curriculum", curriculum_path)


@pytest.mark.parametrize(
    "change",
    [
        lambda r: r["results"][0].update(status="OK"),
        lambda r: r["results"][0].update(rule="CUR-999"),
        lambda r: r["results"][0].pop("evidence"),
        lambda r: r.update(score=0.9),
        lambda r: r["package"].update(sha256="abc"),
        lambda r: r.update(scope=["SBIG01"]),
    ],
    ids=["unknown status", "unknown rule", "missing evidence", "extra field", "short hash", "scope without prefix"],
)
def test_the_schema_rejects_a_report_that_breaks_the_contract(report, change):
    validator.validate(report)
    broken = copy.deepcopy(report)
    change(broken)
    assert list(validator.iter_errors(broken))


def test_the_schema_lists_exactly_the_implemented_rules():
    assert set(SCHEMA["$defs"]["result"]["properties"]["rule"]["enum"]) == set(RULES)


def test_a_typed_report_with_a_suggestion_is_valid(corpus, curriculum_path, capsys):
    root, _ = corpus
    data = output(capsys, root / "valid/lomloe-with-quiz.elpx", "--curriculum", curriculum_path, "--type", "oa")
    # No rule gives SUGGESTION since #73, but the state stays in the contract. Mark one to validate its shape.
    next(r for r in data["results"] if r["rule"] == "OA-004")["status"] = "SUGGESTION"
    assert "SUGGESTION" in {r["status"] for r in data["results"]}
    validator.validate(data)
