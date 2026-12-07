"""The mutation gate's own soundness checks; the gate itself runs as its own CI job (scripts/mutation.py)."""

import importlib.util
from pathlib import Path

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
