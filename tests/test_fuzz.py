"""The fuzz contract's harness; the contract itself runs as its own CI job (scripts/fuzz.py)."""

import importlib.util
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[1] / "scripts/fuzz.py"
spec = importlib.util.spec_from_file_location("fuzz", SCRIPT)
fuzz = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fuzz)


@pytest.fixture(scope="module")
def inputs(corpus, curriculum_path):
    return fuzz.load_curriculum(curriculum_path), fuzz.seeds()


def test_a_case_is_the_same_bytes_every_time_it_is_replayed(inputs):
    _, packages = inputs
    assert fuzz.case(7, 11, packages) == fuzz.case(7, 11, packages)
    assert fuzz.case(7, 11, packages) != fuzz.case(7, 12, packages)


def test_a_few_cases_keep_the_contract_and_some_reach_the_rules(inputs):
    curriculum, packages = inputs
    counts, failures = fuzz.run(5, range(40), curriculum, packages)
    assert failures == []
    assert counts["read"] > 0
    assert counts["refused"] > 0


def test_an_exception_from_the_rules_breaks_the_contract(inputs, monkeypatch, tmp_path):
    curriculum, packages = inputs

    def broken(*args, **kwargs):
        raise KeyError("lomloeSelections")

    monkeypatch.setattr(fuzz, "check", broken)
    read = next(n for n in range(100) if fuzz.run(5, [n], curriculum, packages)[0]["refused"] == 0)
    _, failures = fuzz.run(5, [read], curriculum, packages, save=tmp_path / "case.elpx")
    assert [n for n, _ in failures] == [read]
    assert "KeyError" in failures[0][1]
    assert (tmp_path / "case.elpx").read_bytes() == fuzz.case(5, read, packages)[0]
