"""Write what the Python checker gives for many packages, for scripts/parity.ts to compare the TypeScript port (#68).

The cases are the pinned corpus with each resource type, with and without a scope; the mutations of
evaluation/mutations.json; packages of scripts/fuzz.py and scripts/phrases.py; and what the tests of the rules, the
prompt and the Markdown give to check(). Python makes them all: its random generator is not JavaScript's. In the folder:

- packages/SHA.elpx: the bytes to read, once each;
- models/SHA.json: the package as read, or as a mutation left it;
- cases-K-of-N.jsonl: options and result of each case, or the reader's error. The first part has those of the tests;
- manifest.json: where the pinned curriculum is.

    uv run python scripts/parity.py --out .cache/parity --part 1/4
"""

import argparse
import copy
import dataclasses
import hashlib
import json
import os
from collections.abc import Callable
from pathlib import Path

import fuzz
import labels
import phrases
import pytest

from elpx_curriculum_check import rules
from elpx_curriculum_check.curriculum import load_curriculum
from elpx_curriculum_check.elpx import ElpxError, read_package
from elpx_curriculum_check.markdown import render
from elpx_curriculum_check.prompt import build
from elpx_curriculum_check.rules import check
from elpx_curriculum_check.sources import extract, fetch, load_manifest

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / ".cache"
SEED = 1


@dataclasses.dataclass(frozen=True)
class Case:
    id: str
    # Made only when the case runs: a part does not mutate the packages of the others.
    make: Callable[[], tuple[bytes, dict]]
    mutation: dict | None = None


def _options(scope=(), resource_type="auto", includes_evaluation=False, glossary=None):
    return {
        "scope": list(scope),
        "resourceType": resource_type,
        "includesEvaluation": includes_evaluation,
        "glossary": glossary,
    }


def cases(fuzz_cases):
    root = extract(load_manifest()["corpus"], CACHE, "corpus") / "corpus"
    found = []
    for path in sorted(root.rglob("*.elpx")):
        name = path.relative_to(root).with_suffix("").as_posix()
        for kind in ("auto", "oa", "sa"):
            for scope in ((), ("SBIG01",)):
                options = _options(scope, kind, includes_evaluation=kind == "oa" and bool(scope))
                make = lambda path=path, options=options: (path.read_bytes(), options)  # noqa: E731
                found.append(Case(f"corpus/{name}/{kind}{'/scope' if scope else ''}", make))

    files = {c["id"]: root / c["file"] for c in json.loads((root / "index.json").read_text(encoding="utf-8"))["cases"]}
    for label in json.loads((ROOT / "evaluation/mutations.json").read_text(encoding="utf-8")):
        given = label.get("options", {})
        options = _options(
            label.get("scope", label["source"]["scope"]),
            given.get("resourceType", "auto"),
            given.get("includesEvaluation", False),
            given.get("glossary"),
        )
        make = lambda path=files[label["source"]["base"]], options=options: (path.read_bytes(), options)  # noqa: E731
        found.append(Case(f"mutation/{label['id']}", make, label["mutation"]))

    packages = fuzz.seeds()
    for n in range(fuzz_cases):

        def make(n=n):
            data, options = fuzz.case(SEED, n, packages)
            return data, _options(options["scope"], options["resource_type"], glossary=options["glossary"])

        found.append(Case(f"fuzz/{SEED}:{n}", make))
    return found


def part(found, k, n):
    """Every nth case, from the kth: each part gets some of every kind."""
    return found[k - 1 :: n]


def camel(value):
    """The model with the names it has in TypeScript. The project's properties keep the author's keys."""
    if isinstance(value, list):
        return [camel(v) for v in value]
    if not isinstance(value, dict):
        return value
    out = {}
    for key, inner in value.items():
        first, *rest = key.split("_")
        out[first + "".join(word.capitalize() for word in rest)] = inner if key == "properties" else camel(inner)
    return out


def _write_model(package, out):
    model = json.dumps(camel(dataclasses.asdict(package)))
    name = hashlib.sha256(model.encode()).hexdigest()
    (out / f"models/{name}.json").write_text(model, encoding="utf-8")
    return name


def _line(name, package, curriculum, options, out):
    report = check(
        package,
        curriculum,
        options["scope"],
        options["resourceType"],
        includes_evaluation=options["includesEvaluation"],
        glossary=options["glossary"],
    )
    expected = {"report": report, "markdown": render(report), "prompt": build(package, report, curriculum)}
    return {
        "id": name,
        "package": None,
        "model": _write_model(package, out),
        "options": options,
        "expected": expected,
    }


def phrase_line(number, out, curriculum):
    package, options = phrases.package(SEED, number)
    return _line(f"phrases/{SEED}:{number}", package, curriculum, _options(**options), out)


def recorded(out, pinned):
    """A line for each call the tests of the rules make to check(): they have the wordings no package of the corpus
    has. Most bring a small curriculum of their own, which goes in the line."""
    lines = []

    def record(package, curriculum, scope=(), resource_type="auto", includes_evaluation=False, glossary=None):
        test = os.environ["PYTEST_CURRENT_TEST"].split("::", 1)[1].removesuffix(" (call)")
        options = _options(scope, resource_type, includes_evaluation, glossary)
        line = _line(f"test/{test}#{len(lines)}", package, curriculum, options, out)
        if curriculum.sha256 != pinned.sha256:
            line["curriculum"] = dataclasses.asdict(curriculum)
        lines.append(line)
        return line["expected"]["report"]

    rules.check = record  # before pytest imports the tests, which take it by name
    try:
        tests = [str(ROOT / f"tests/test_{name}.py") for name in ("rules", "prompt", "markdown")]
        failed = pytest.main(["-q", "-p", "no:cacheprovider", *tests])
    finally:
        rules.check = check
    if failed:
        raise SystemExit("the tests fail: their cases are no reference")
    return lines


def write(case, out, curriculum):
    """The case as a line of cases-K-of-N.jsonl; its package and its model go to their folders."""
    data, options = case.make()
    name = hashlib.sha256(data).hexdigest()
    path = out / f"packages/{name}.elpx"
    line = {"id": case.id, "package": None if case.mutation else name, "model": None, "options": options}
    if not path.is_file():
        path.write_bytes(data)
    try:
        package = read_package(path)
    except ElpxError as error:
        return line | {"expected": {"error": {"code": error.code, "message": str(error)}}}
    if case.mutation:
        package = labels.mutate(copy.deepcopy(package), case.mutation)
    return line | _line(case.id, package, curriculum, options, out) | {"package": line["package"]}


def _part(text):
    k, _, n = text.partition("/")
    if not (k.isdecimal() and n.isdecimal() and 1 <= int(k) <= int(n)):
        raise argparse.ArgumentTypeError(f"not a part K/N: {text}")
    return int(k), int(n)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--fuzz", type=int, default=3000, help="number of cases of scripts/fuzz.py")
    parser.add_argument("--part", type=_part, default=(1, 1), metavar="K/N", help="run one of N parts")
    parser.add_argument("--phrases", type=int, default=6000, help="number of packages of scripts/phrases.py")
    parser.add_argument("--tests", action=argparse.BooleanOptionalAction, default=True, help="add what the tests check")
    args = parser.parse_args(argv)
    for folder in ("packages", "models"):
        (args.out / folder).mkdir(parents=True, exist_ok=True)
    source = fetch(load_manifest()["curriculum"], CACHE / "sources")
    (args.out / "manifest.json").write_text(json.dumps({"curriculum": str(source)}), encoding="utf-8")
    curriculum = load_curriculum(source)
    k, n = args.part
    selected = part(cases(args.fuzz), k, n)
    done = args.out / f"cases-{k}-of-{n}.jsonl"
    done.unlink(missing_ok=True)
    writing = done.with_suffix(".tmp")  # renamed at the end: an interrupted run must not look complete
    with writing.open("w", encoding="utf-8") as lines:
        for case in selected:
            lines.write(json.dumps(write(case, args.out, curriculum)) + "\n")
        written = part(range(args.phrases), k, n)
        lines.writelines(json.dumps(phrase_line(number, args.out, curriculum)) + "\n" for number in written)
        tests = recorded(args.out, curriculum) if args.tests and k == 1 else []
        lines.writelines(json.dumps(line) + "\n" for line in tests)
    writing.replace(done)
    print(f"{len(selected) + len(written) + len(tests)} cases in {args.out} (part {k} of {n}).")


if __name__ == "__main__":
    main()
