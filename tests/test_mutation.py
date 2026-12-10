"""The mutation gate's own soundness checks; the gate itself runs as its own CI job (scripts/mutation.py)."""

import importlib.util
import subprocess
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[1] / "scripts/mutation.py"
spec = importlib.util.spec_from_file_location("mutation", SCRIPT)
mutation = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mutation)


def test_every_mutant_is_unambiguous_and_every_module_is_guarded():
    assert mutation.problems() == []


def test_an_ambiguous_mutant_or_an_unguarded_module_is_refused(monkeypatch):
    ambiguous = mutation._mutant("anything", "rules.py", "return", "pass", "tests/test_rules.py")
    missing = mutation._mutant("no test", "elpx.py", 'if "<!ENTITY" in text:', "if False:", "tests/nope.py")
    monkeypatch.setattr(mutation, "MUTANTS", [ambiguous, missing])
    found = "\n".join(mutation.problems())
    assert "occurs" in found
    assert "tests/nope.py does not exist" in found
    assert "sources.py has no mutant" in found


def test_a_mutant_of_a_missing_module_is_a_problem_not_a_crash(monkeypatch):
    monkeypatch.setattr(mutation, "MUTANTS", [mutation._mutant("gone", "gone.py", "x", "y", "tests/test_rules.py")])
    assert any("gone.py does not exist" in p for p in mutation.problems())


def test_a_filter_that_selects_no_mutant_fails(monkeypatch, capsys):
    monkeypatch.setattr(mutation, "_tree", lambda directory: pytest.fail("built the tree"))
    assert mutation.main(["no mutant is called this"]) == 1
    assert "no mutant is called this" in capsys.readouterr().out


@pytest.mark.parametrize(
    ("outcome", "verdict"),
    [(0, "passed"), (1, "failed"), (2, "broken"), (4, "broken"), (subprocess.TimeoutExpired("pytest", 1), "timeout")],
)
def test_a_run_tells_a_failure_from_a_hang_and_a_broken_run(monkeypatch, outcome, verdict):
    def run(*args, **kwargs):
        if isinstance(outcome, Exception):
            raise outcome
        return subprocess.CompletedProcess(args, outcome, "", "")

    monkeypatch.setattr(mutation.subprocess, "run", run)
    assert mutation._run(Path("."), ["tests/test_rules.py"])[0] == verdict
