import json

import pytest

from elpx_curriculum_check.curriculum import Curriculum, load_curriculum
from elpx_curriculum_check.elpx import Idevice, Package, read_package
from elpx_curriculum_check.rules import RULES, check

# FAIL results (rule, target) that each lomloe case of the corpus must produce, and nothing else.
EXPECTED_FAILS = {
    "valid/lomloe-es-cn": set(),
    "valid/lomloe-interdisciplinary": set(),
    "valid/lomloe-teacher-only": set(),
    "edge/lomloe-empty": set(),
    "edge/lomloe-unknown-code": {("CUR-001", "sb:BLAM02SBII.1.")},
    "edge/lomloe-stale-text": {("DEC-001", "crit:B6RO01CE3.3")},
    "edge/lomloe-summary-mismatch": {("DEC-002", "lomloeSummaryHtml")},
    "edge/lomloe-malformed-selections": {("DEC-003", "lomloeSelections[0]"), ("DEC-003", "lomloeSelections[1]")},
}


@pytest.fixture(scope="module")
def curriculum(curriculum_path):
    return load_curriculum(curriculum_path)


def fails(report):
    return {(r["rule"], r["target"]) for r in report["results"] if r["status"] == "FAIL"}


@pytest.mark.parametrize("case", sorted(EXPECTED_FAILS))
def test_lomloe_cases_fail_exactly_the_expected_rules(corpus, curriculum, case):
    root, _ = corpus
    report = check(read_package(root / f"{case}.elpx"), curriculum)
    assert fails(report) == EXPECTED_FAILS[case]
    assert len(report["declarations"]) == 1


def test_valid_declarations_resolve_every_code(corpus, curriculum):
    root, _ = corpus
    report = check(read_package(root / "valid/lomloe-es-cn.elpx"), curriculum)
    passed = {(r["rule"], r["target"]) for r in report["results"] if r["status"] == "PASS"}
    assert {("CUR-001", "crit:SBIG01CE1.1"), ("CUR-001", "sb:SBIG01SBI.1"), ("DEC-001", "crit:SBIG01CE1.1")} <= passed


def test_resources_without_a_declaration_are_not_applicable(corpus, curriculum):
    root, index = corpus
    for case in index["cases"]:
        if "idevice:lomloe" in case["tags"] or not case["expected"]["valid"]:
            continue
        report = check(read_package(root / case["file"]), curriculum)
        assert report["declarations"] == [], case["id"]
        assert {r["status"] for r in report["results"]} == {"NOT_APPLICABLE"}, case["id"]
        assert {r["rule"] for r in report["results"]} == set(RULES), case["id"]


def test_pairs_change_the_declaration(corpus, curriculum):
    root, _ = corpus

    def selections(name):
        return check(read_package(root / name), curriculum)["declarations"][0]["selections"]

    base = selections("valid/lomloe-es-cn.elpx")
    partial = selections("pairs/lomloe-partial-changed.elpx")
    removed = selections("pairs/lomloe-criterion-removed.elpx")
    assert {"type": "criterio", "code": "SBIG01CE1.1", "partial": False} in base
    assert {"type": "criterio", "code": "SBIG01CE1.1", "partial": True} in partial
    assert [s for s in removed if s["type"] == "criterio"] == []
    assert len(removed) == len(base) - 1


def test_report_pins_the_package_and_the_curriculum(corpus, curriculum):
    root, index = corpus
    case = next(c for c in index["cases"] if c["id"] == "valid/lomloe-es-cn")
    report = check(read_package(root / case["file"]), curriculum)
    assert report["package"]["sha256"] == case["sha256"]
    assert report["curriculum"] == {"version": "1.1.5", "sha256": curriculum.sha256}
    assert report["curriculum"]["sha256"] == "7ee3b1330a3e3feb52b3ec02c3a169a60ba82f9372efb76358687c2a7176aa27"
    location = report["results"][0]["location"]
    assert location["idevice_id"] and location["page_id"] and location["block_id"]


# Synthetic inputs for what the corpus does not cover.

CRITERION = {
    "id": "crit:X01CE1.1",
    "tipo": "CriterioEvaluacion",
    "notation": "X01CE1.1",
    "definition": "Old.",
    "descriptores": [],
}


def lomloe_package(properties):
    raw = properties if isinstance(properties, str) else json.dumps(properties)
    return Package(sha256="0" * 64, idevices=[Idevice("p", "Page", "b", "i", "lomloe", raw)])


def declaring(code, dataset="ES-CN"):
    selection = {
        "type": "criterio",
        "codigoCriterio": code,
        "descripcionCriterio": "Old.",
        "competenciasClave": [],
        "partial": False,
    }
    return {"lomloeDataset": dataset, "lomloeSelections": [selection], "lomloeSummaryHtml": ""}


def statuses(report, rule):
    return [r["status"] for r in report["results"] if r["rule"] == rule]


def test_a_retired_criterion_asks_for_review_and_names_its_replacement():
    curriculum = Curriculum(
        "test",
        "0" * 64,
        {
            "crit:X01CE1.1": CRITERION | {"obsoleto": True, "sustituido_por": "crit:X01CE1.2"},
        },
    )
    report = check(lomloe_package(declaring("X01CE1.1")), curriculum)
    [result] = [r for r in report["results"] if r["rule"] == "CUR-004"]
    assert result["status"] == "REVIEW"
    assert "crit:X01CE1.2" in result["message"]


def test_a_current_criterion_passes_the_retirement_check():
    curriculum = Curriculum("test", "0" * 64, {"crit:X01CE1.1": CRITERION})
    assert statuses(check(lomloe_package(declaring("X01CE1.1")), curriculum), "CUR-004") == ["PASS"]


def test_a_dataset_without_a_pinned_curriculum_is_unknown():
    curriculum = Curriculum("test", "0" * 64, {"crit:X01CE1.1": CRITERION})
    report = check(lomloe_package(declaring("X01CE1.1", dataset="ES-AN")), curriculum)
    assert {r["status"] for r in report["results"]} == {"UNKNOWN"}


def test_json_properties_that_are_not_json_fail_the_format_rule():
    report = check(lomloe_package("{not json"), Curriculum("test", "0" * 64, {}))
    assert fails(report) == {("DEC-003", "jsonProperties")}


def test_copied_descriptors_that_differ_from_the_official_ones_fail():
    curriculum = Curriculum("test", "0" * 64, {"crit:X01CE1.1": CRITERION | {"descriptores": ["CCL1", "STEM4"]}})
    properties = declaring("X01CE1.1")
    properties["lomloeSelections"][0]["competenciasClave"] = ["CCL1"]
    [result] = [r for r in check(lomloe_package(properties), curriculum)["results"] if r["rule"] == "DEC-001"]
    assert result["status"] == "FAIL"
    assert "descriptores" in result["message"]
