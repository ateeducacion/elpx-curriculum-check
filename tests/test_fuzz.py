"""The fuzz contract's harness; the contract itself runs as its own CI job (scripts/fuzz.py)."""

import html
import importlib.util
import itertools
import random
import signal
from pathlib import Path

import pytest

from elpx_curriculum_check.elpx import load_json
from elpx_curriculum_check.rules import DATASET

SCRIPT = Path(__file__).resolve().parents[1] / "scripts/fuzz.py"
spec = importlib.util.spec_from_file_location("fuzz", SCRIPT)
fuzz = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fuzz)

pytestmark = pytest.mark.skipif(not hasattr(signal, "SIGALRM"), reason="the time limit uses SIGALRM: POSIX only")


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


def test_mutated_declarations_name_the_pinned_dataset_so_the_rules_check_them():
    """With any other dataset the rules answer UNKNOWN and never read the mutated selections."""
    declared = []
    for n in range(200):
        out = fuzz._properties(random.Random(n), b"<jsonProperties>{}</jsonProperties>")
        try:
            value = load_json(html.unescape(out.decode().split(">", 1)[1].rsplit("<", 1)[0]))
        except ValueError:
            continue
        if isinstance(value, dict) and (
            "lomloeSummaryHtml" in value or isinstance(value.get("lomloeSelections"), list)
        ):
            declared.append(value.get("lomloeDataset"))
    assert declared
    assert set(declared) == {DATASET}


def test_well_formed_text_mutations_never_insert_a_control_character_xml_refuses():
    for n in range(300):
        out = fuzz._text(random.Random(n), b"<htmlView>x</htmlView>").decode()
        assert all(c >= " " or c in "\t\n\r" for c in out), n


def test_an_empty_package_is_left_empty_instead_of_breaking_the_mutator():
    assert fuzz.mutate(random.Random(0), b"") == b""


def test_a_case_that_cannot_be_built_is_a_failure_not_a_crash(inputs, monkeypatch, tmp_path):
    curriculum, packages = inputs

    def broken(*args):
        raise ValueError("empty range for randrange()")

    monkeypatch.setattr(fuzz, "case", broken)
    _, failures = fuzz.run(5, [3], curriculum, packages, save=tmp_path / "case.elpx")
    assert [n for n, _ in failures] == [3]
    assert "randrange" in failures[0][1]
    assert not (tmp_path / "case.elpx").exists()


def test_a_report_that_changes_between_runs_breaks_the_contract(inputs, monkeypatch):
    curriculum, packages = inputs
    read = next(n for n in range(100) if fuzz.run(5, [n], curriculum, packages)[0]["read"])
    calls = itertools.count()
    real = fuzz.check
    monkeypatch.setattr(fuzz, "check", lambda *a, **k: real(*a, **k) | {"run": next(calls)})
    _, failures = fuzz.run(5, [read], curriculum, packages)
    assert "check() is not deterministic" in failures[0][1]


def test_the_alarm_handler_is_restored_after_a_run(inputs):
    curriculum, packages = inputs
    before = signal.getsignal(signal.SIGALRM)
    fuzz.run(5, [0], curriculum, packages)
    assert signal.getsignal(signal.SIGALRM) is before


def test_save_without_replay_is_refused():
    with pytest.raises(SystemExit) as error:
        fuzz.main(["--save", "case.elpx"])
    assert error.value.code == 2
