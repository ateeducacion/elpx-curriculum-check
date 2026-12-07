"""The evaluation set: label files validate, and every mutation fires exactly the rules its label expects."""

import copy
import dataclasses
import json
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator

from elpx_curriculum_check.curriculum import load_curriculum
from elpx_curriculum_check.elpx import read_package
from elpx_curriculum_check.rules import RULES, check

ROOT = Path(__file__).resolve().parents[1]
SCHEMA = json.loads((ROOT / "schemas/labels.schema.json").read_text(encoding="utf-8"))
MUTATIONS = json.loads((ROOT / "evaluation/mutations.json").read_text(encoding="utf-8"))


@pytest.fixture(scope="module")
def curriculum(curriculum_path):
    return load_curriculum(curriculum_path)


def mutate(package, mutation):
    """Apply a label's mutation to a package: JSON edits on the lomloe iDevice, dropped or hidden iDevice types."""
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
    return dataclasses.replace(package, idevices=idevices)


def not_passing(report):
    """Alignment findings; the resource type (TIP-001) and the vocabulary (TERM-001) are not part of a mutation."""
    return {
        (r["rule"], r["target"], r["status"])
        for r in report["results"]
        if r["status"] != "PASS" and r["rule"] not in ("TIP-001", "TERM-001")
    }


def test_the_label_files_follow_the_schema():
    Draft202012Validator.check_schema(SCHEMA)
    labels = []
    for path in sorted((ROOT / "evaluation").glob("*.json")):
        labels += json.loads(path.read_text(encoding="utf-8"))
    Draft202012Validator(SCHEMA).validate(labels)
    assert len({label["id"] for label in labels}) == len(labels)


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
    base = check(package, curriculum, source["scope"])
    assert not_passing(base) == set(), "the base of a mutation must be well aligned"

    mutated = check(mutate(copy.deepcopy(package), label["mutation"]), curriculum, label.get("scope", source["scope"]))
    expected = {(e["rule"], e["target"], e["status"]) for e in label["expected"]}
    assert not_passing(mutated) - not_passing(base) == expected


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
