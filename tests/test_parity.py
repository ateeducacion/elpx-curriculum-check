"""scripts/parity.py writes what the TypeScript port is compared with."""

import json

import parity
import phrases
import pytest

from elpx_curriculum_check import rules
from elpx_curriculum_check.curriculum import Curriculum, load_curriculum
from elpx_curriculum_check.elpx import Idevice, Package


@pytest.fixture(scope="module")
def reference(tmp_path_factory):
    out = tmp_path_factory.mktemp("parity")
    parity.main(["--out", str(out), "--fuzz", "12", "--phrases", "80", "--part", "1/40", "--no-tests"])
    return out, [json.loads(line) for line in (out / "cases-1-of-40.jsonl").read_text("utf-8").splitlines()]


def test_what_the_tests_of_the_rules_check_is_recorded(tmp_path, monkeypatch, curriculum_path):
    """pytest does not run inside itself: a stand-in makes the call a test would make."""
    (tmp_path / "models").mkdir()
    own = Curriculum("test", "0" * 64, {})
    package = Package("1" * 64, [Idevice("p", "Página", "b", "i", "text", None, True, "<p>Hola</p>")])

    def main(args):
        assert any(arg.endswith("test_rules.py") for arg in args)
        monkeypatch.setenv("PYTEST_CURRENT_TEST", "tests/test_rules.py::test_x[a] (call)")
        rules.check(package, own, resource_type="oa")
        return 0

    monkeypatch.setattr(parity.pytest, "main", main)
    original = rules.check
    lines = parity.recorded(tmp_path, load_curriculum(curriculum_path))
    assert rules.check is original
    assert [line["id"] for line in lines] == ["test/test_x[a]#0"]
    assert lines[0]["options"]["resourceType"] == "oa"
    assert lines[0]["curriculum"]["version"] == "test"
    assert lines[0]["expected"]["report"] == original(package, own, resource_type="oa")
    assert (tmp_path / f"models/{lines[0]['model']}.json").is_file()
    monkeypatch.setattr(parity.pytest, "main", lambda args: 1)
    with pytest.raises(SystemExit):
        parity.recorded(tmp_path, own)


def test_a_package_of_phrases_is_always_the_same_and_the_rules_read_them(reference):
    assert phrases.package(1, 7) == phrases.package(1, 7) != phrases.package(1, 8)
    lines = [line for line in reference[1] if line["id"].startswith("phrases/")]
    assert [line["id"] for line in lines] == ["phrases/1:0", "phrases/1:40"]


def test_each_rule_has_packages_of_phrases_that_pass_it_and_that_do_not(curriculum_path):
    """Otherwise a comparison without differences would say little."""
    curriculum = load_curriculum(curriculum_path)
    seen = {}
    for number in range(600):
        package, options = phrases.package(1, number)
        for result in rules.check(package, curriculum, **options)["results"]:
            seen.setdefault(result["rule"], set()).add(result["status"])
    assert {"PASS", "REVIEW", "NOT_APPLICABLE"} <= seen["SA-006"] & seen["SA-009"]
    for rule in ("OA-003", "OA-004", "OA-005", *(f"SA-{n:03d}" for n in range(1, 10)), "TERM-001", "TPL-001"):
        assert {"PASS", "REVIEW"} <= seen[rule], rule


def test_the_parts_cover_every_case_once():
    everything = [case.id for case in parity.cases(5)]
    parts = [case.id for k in (1, 2, 3) for case in parity.part(parity.cases(5), k, 3)]
    assert sorted(parts) == sorted(everything)
    assert len(set(everything)) == len(everything)


def test_every_corpus_package_goes_with_each_type_and_scope_and_every_mutation_is_there(corpus):
    root, _ = corpus
    ids = [case.id for case in parity.cases(5)]
    assert sum(i.startswith("corpus/") for i in ids) == len(list(root.rglob("*.elpx"))) * 6
    labels = json.loads((parity.ROOT / "evaluation/mutations.json").read_text("utf-8"))
    assert {i for i in ids if i.startswith("mutation/")} == {f"mutation/{label['id']}" for label in labels}
    assert [i for i in ids if i.startswith("fuzz/")] == [f"fuzz/1:{n}" for n in range(5)]


def test_each_case_points_at_the_package_and_the_model_it_was_made_from(reference):
    out, cases = reference
    assert cases
    for case in cases:
        if case["package"]:
            assert (out / f"packages/{case['package']}.elpx").is_file()
        if "error" in case["expected"]:
            assert case["model"] is None
        else:
            assert set(case["expected"]) == {"report", "markdown", "prompt"}
            model = json.loads((out / f"models/{case['model']}.json").read_text("utf-8"))
            assert set(model) == {"sha256", "idevices", "properties", "pages"}
            assert all("pageId" in idevice for idevice in model["idevices"])


def test_the_keys_of_the_properties_the_author_wrote_are_not_renamed():
    assert parity.camel({"page_id": 1, "properties": {"pp_title": "x"}}) == {
        "pageId": 1,
        "properties": {"pp_title": "x"},
    }


@pytest.mark.parametrize("value", ["0/2", "3/2", "x", "1"])
def test_a_part_that_does_not_exist_is_refused(tmp_path, value):
    with pytest.raises(SystemExit):
        parity.main(["--out", str(tmp_path), "--part", value])
