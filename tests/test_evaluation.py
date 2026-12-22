"""The evaluation set: label files validate, and every mutation fires exactly the rules its label expects."""

import copy
import dataclasses
import json
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator

from elpx_curriculum_check.curriculum import load_curriculum
from elpx_curriculum_check.elpx import Idevice, Package, read_package
from elpx_curriculum_check.rules import RULES, check, effective_type

ROOT = Path(__file__).resolve().parents[1]
SCHEMA = json.loads((ROOT / "schemas/labels.schema.json").read_text(encoding="utf-8"))
MUTATIONS = json.loads((ROOT / "evaluation/mutations.json").read_text(encoding="utf-8"))


@pytest.fixture(scope="module")
def curriculum(curriculum_path):
    return load_curriculum(curriculum_path)


def edit_text(idevice, old, new):
    """Edit a text where eXeLearning saves it: the HTML and its copy in jsonProperties, which the rules also read."""

    def edited(value):
        if isinstance(value, str):
            return value.replace(old, new)
        if isinstance(value, list):
            return [edited(v) for v in value]
        return {k: edited(v) for k, v in value.items()} if isinstance(value, dict) else value

    props = idevice.json_properties
    return dataclasses.replace(
        idevice,
        html_view=idevice.html_view.replace(old, new),
        json_properties=json.dumps(edited(json.loads(props))) if props else props,
    )


def mutate(package, mutation):
    """Apply a label's mutation to a package: JSON edits on the lomloe iDevice, dropped or hidden iDevice types, and
    edited or added texts."""
    idevices = []
    for idevice in package.idevices:
        if idevice.type in mutation.get("drop", []):
            continue
        if idevice.type in mutation.get("hide", []):
            idevice = dataclasses.replace(idevice, learner_visible=False)
        if idevice.type == "lomloe" and (mutation.get("set") or mutation.get("replace")):
            props = json.loads(idevice.json_properties)
            for edit in mutation.get("set", []):
                *parents, last = edit["path"]
                target = props
                for key in parents:
                    target = target[key]
                target[last] = edit["value"]
            for edit in mutation.get("replace", []):
                props[edit["field"]] = props[edit["field"]].replace(edit["old"], edit["new"])
            idevice = dataclasses.replace(idevice, json_properties=json.dumps(props))
        idevices.append(idevice)
    for edit in mutation.get("edit", []):
        found = [
            n for n, i in enumerate(idevices) if i.page_name == edit["page"] and edit["old"] in (i.html_view or "")
        ]
        if len(found) != 1 or idevices[found[0]].html_view.count(edit["old"]) != 1:
            raise ValueError(f"The text must appear once in «{edit['page']}»: {edit['old']}")
        idevices[found[0]] = edit_text(idevices[found[0]], edit["old"], edit["new"])
    pages = {i.page_name: i.page_id for i in package.idevices}
    for n, text in enumerate(mutation.get("add", [])):
        page_id = pages.get(text["page"], f"added-page-{n}")
        idevices.append(
            Idevice(
                page_id,
                text["page"],
                f"added-{n}",
                f"added-{n}",
                "text",
                None,
                not text.get("teacher", False),
                text["html"],
                teacher_only=text.get("teacher", False),
            )
        )
    return dataclasses.replace(package, idevices=idevices)


def not_passing(report):
    """Alignment findings. The resource type (TIP-001) is not part of a mutation, nor is TERM-001 when the
    vocabulary leaves it out (another curriculum dataset uses the general one), nor is CUR-006 without the template's
    cover."""
    return {
        (r["rule"], r["target"], r["status"])
        for r in report["results"]
        if r["status"] != "PASS"
        and r["rule"] != "TIP-001"
        and (r["rule"], r["status"]) not in {("TERM-001", "NOT_APPLICABLE"), ("CUR-006", "NOT_APPLICABLE")}
    }


def run(package, curriculum, scope, options):
    return check(
        package,
        curriculum,
        scope,
        options.get("resourceType", "auto"),
        includes_evaluation=options.get("includesEvaluation", False),
        glossary=options.get("glossary"),
    )


def test_the_label_files_follow_the_schema():
    Draft202012Validator.check_schema(SCHEMA)
    labels = []
    for path in sorted((ROOT / "evaluation").glob("*.json")):
        labels += json.loads(path.read_text(encoding="utf-8"))
    Draft202012Validator(SCHEMA).validate(labels)
    assert len({label["id"] for label in labels}) == len(labels)


def test_a_fixed_finding_is_not_also_expected():
    """A rule may appear in both only with another state (for example NOT_APPLICABLE → REVIEW)."""
    for label in MUTATIONS:
        expected = {(e["rule"], e["target"], e["status"]) for e in label["expected"]}
        fixed = {(e["rule"], e["target"], e["status"]) for e in label.get("fixed", [])}
        assert not expected & fixed, label["id"]


def test_the_labels_only_name_implemented_rules():
    assert {e["rule"] for label in MUTATIONS for e in label["expected"]} <= set(RULES)


def test_both_splits_are_used_and_most_items_are_kept_for_evaluation():
    splits = [label["split"] for label in MUTATIONS]
    assert set(splits) == {"tuning", "evaluation"}
    assert splits.count("evaluation") > splits.count("tuning")


@pytest.mark.parametrize("label", MUTATIONS, ids=[label["id"] for label in MUTATIONS])
def test_each_mutation_fires_exactly_the_expected_rules(corpus, curriculum, label):
    root, index = corpus
    source = label["source"]
    case = next(c for c in index["cases"] if c["id"] == source["base"])
    assert case["sha256"] == source["sha256"]

    package = read_package(root / case["file"])
    options = label.get("options", {})
    base = run(package, curriculum, source["scope"], options)
    if "resourceType" not in options:
        assert not_passing(base) == set(), "the base of a mutation must be well aligned"

    scope = label.get("scope", source["scope"])
    mutated = run(mutate(copy.deepcopy(package), label["mutation"]), curriculum, scope, options)
    expected = {(e["rule"], e["target"], e["status"]) for e in label["expected"]}
    fixed = {(e["rule"], e["target"], e["status"]) for e in label.get("fixed", [])}
    base_findings, mutated_findings = not_passing(base), not_passing(mutated)
    # The mutation must introduce each expected finding, not inherit it from its base.
    assert base_findings.isdisjoint(expected), (label["id"], base_findings & expected)
    assert mutated_findings - base_findings == expected, label["id"]
    # Popping another finding is only allowed when the label says which one and why.
    assert base_findings - mutated_findings == fixed, label["id"]
    # Typology and applicability: the declared type and what it makes applicable do not change.
    assert base["resourceType"]["declared"] == mutated["resourceType"]["declared"], label["id"]
    assert effective_type(base["resourceType"]) == effective_type(mutated["resourceType"]), label["id"]
    assert base["resourceType"]["includesEvaluation"] == mutated["resourceType"]["includesEvaluation"], label["id"]


@pytest.mark.parametrize(
    ("page", "old"),
    [("Otra", "<p>Uno.</p>"), ("Guía", "<p>Tres.</p>"), ("Guía", "<p>Dos.</p>")],
    ids=["another-page", "missing", "repeated"],
)
def test_an_edit_that_does_not_match_once_is_an_error(page, old):
    """A mutation whose text changed in the corpus must fail, not leave the package as it was."""
    html = "<p>Uno.</p><p>Dos.</p><p>Dos.</p>"
    props = json.dumps({"textTextarea": html})
    package = Package("0" * 64, [Idevice("p1", "Guía", "b1", "g", "text", props, True, html)])
    changed = mutate(package, {"edit": [{"page": "Guía", "old": "<p>Uno.</p>", "new": ""}]})
    assert changed.idevices[0].html_view == "<p>Dos.</p><p>Dos.</p>"
    assert json.loads(changed.idevices[0].json_properties) == {"textTextarea": "<p>Dos.</p><p>Dos.</p>"}
    with pytest.raises(ValueError, match="once"):
        mutate(package, {"edit": [{"page": page, "old": old, "new": ""}]})


RESOURCE = {
    "id": "res/ejemplo",
    "split": "evaluation",
    "source": {"kind": "resource", "sha256": "0" * 64, "license": "CC-BY-SA-4.0", "redistributable": True},
    "scope": ["SBIG01"],
    "criteria": [{"code": "crit:SBIG01CE1.1", "worked": "partial", "evidence": [{"idevice_id": "i"}]}],
    "expected": [{"rule": "EVD-003", "target": "crit:SBIG01CE1.1", "status": "REVIEW"}],
    "reviewers": ["R1", "R2"],
}


def test_a_teacher_labelled_resource_needs_criteria_and_pseudonymous_reviewers():
    validator = Draft202012Validator(SCHEMA)
    validator.validate([RESOURCE])
    for broken in (
        {k: v for k, v in RESOURCE.items() if k != "criteria"},
        RESOURCE | {"reviewers": ["Ana Pérez"]},
        RESOURCE | {"source": RESOURCE["source"] | {"sha256": "abc"}},
    ):
        assert list(validator.iter_errors([broken]))
