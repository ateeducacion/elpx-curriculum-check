"""Seeded fuzz contract for the ELPX reader and the rules.

Every input is a package of the pinned corpus, mutated at random: bytes of the ZIP, spans of content.xml, dangerous
fragments, visibility and parents of pages, jsonProperties of unexpected shapes or nested thousands of levels deep,
encoded checklists, unsafe or nested entries. For each:

- the reader returns a package or raises ElpxError, never anything else;
- check() does not raise, its report is JSON that validates against schemas/report.schema.json and is the same on a
  second run, and the Markdown and the prompt are built without raising;
- the case ends within LIMIT seconds.

Each case comes from the seed and its number alone, so a failure is replayed with ``--replay SEED:N``.

    uv run python scripts/fuzz.py --cases 2000 --seed 1
    uv run python scripts/fuzz.py --replay 1:417 --save /tmp/case.elpx

The time limit uses SIGALRM: POSIX only.
"""

import argparse
import io
import json
import random
import signal
import sys
import tempfile
import traceback
import zipfile
from pathlib import Path

import jsonschema

from elpx_curriculum_check.curriculum import load_curriculum
from elpx_curriculum_check.elpx import ZIP_ERRORS, ElpxError, read_package
from elpx_curriculum_check.markdown import render
from elpx_curriculum_check.prompt import build
from elpx_curriculum_check.rules import DATASET, check
from elpx_curriculum_check.sources import extract, fetch, load_manifest

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / ".cache"
SCHEMA = json.loads((ROOT / "schemas/report.schema.json").read_text(encoding="utf-8"))
LIMIT = 20
# The template's checklist with a statement unwritten, as eXeLearning saves it: escape() of each code unit XOR 146.
UNWRITTEN = (
    b"%E9%B0%E6%EB%E2%F7%D5%F3%FF%F7%B0%A8%B0%D1%FD%E6%F7%F8%FD%B0%BE%B0%FE%F7%E4%F7%FE%E1%B0%A8%C9%E9%B0%FB%E6%F7%FF"
    b"%B0%A8%B0%C1%7B%B2%BC%BC%BC%B2%BA%F3%E2%E0%F7%FC%F6%FB%E8%F3%F8%F7%B2%A3%B2%F6%F7%FE%B2%F0%FE%FD%E3%E7%F7%BB%BC"
    b"%B0%EF%CF%EF"
)
# Fragments that have broken XML readers or the assumptions of the rules.
FRAGMENTS = [
    b'<!DOCTYPE x [<!ENTITY e "boom">]>',
    b'<!ENTITY e SYSTEM "file:///etc/passwd">',
    b"&e;",
    b"\x00",
    b"\xff\xfe",
    b"\xc3",
    b"]]>",
    b"<![CDATA[<script>alert(1)</script>]]>",
    b"&lt;p&gt;Instrumento: r\xc3\xbabrica&lt;/p&gt;",
    b"<odeNavStructure>",
    b"</odeNavStructure>",
    b"<odeComponent><odeIdeviceTypeName>lomloe</odeIdeviceTypeName></odeComponent>",
    b"<a>" * 2000 + b"</a>" * 2000,
    "¿Qué he aprendido? Evaluación · Portada 6.º E.P. sobre 10 ".encode(),
    b"<key>visibility</key><value>false</value>",
    b"<key>teacherOnly</key><value>true</value>",
    b"<odeComponent><odeIdeviceTypeName>checklist</odeIdeviceTypeName><htmlView>" + UNWRITTEN + b"</htmlView>"
    b"</odeComponent>",
    UNWRITTEN,
    UNWRITTEN[:40] + b"%uD8AF%zz%u12" + b"%C9" * 3000,
    # The same checklist with «,"x":[[[…]]]» before its last brace: a game nested deep.
    UNWRITTEN[:-3] + b"%BE%B0%EA%B0%A8" + b"%C9" * 3000 + b"%CF" * 3000 + b"%EF",
]
# jsonProperties of unexpected shapes, and lomloeSelections of unexpected items.
SELECTIONS = [
    None,
    1,
    "x",
    [],
    {},
    {"type": "criterio"},
    {"type": "criterio", "codigoCriterio": None},
    {"type": "criterio", "codigoCriterio": 5},
    {"type": "criterio", "codigoCriterio": "PMAT02CE1.1", "competenciasClave": "CCL"},
    {"type": "criterio", "codigoCriterio": "PMAT02CE1.1", "competenciasClave": [1, None]},
    {"type": "criterio", "codigoCriterio": "PMAT02CE1.1", "descripcionCriterio": 3, "partial": "yes"},
    {"type": "saber", "codigoSaber": "PMAT02SBI.1"},
    {"type": "competencia", "codigo": "CCL"},
    {"type": "criterio", "codigoCriterio": "X" * 10_000},
]
PROPERTIES = [
    "null",
    "[]",
    "1",
    '"x"',
    "{",
    '{"lomloeSelections": {}}',
    '{"lomloeSelections": null, "lomloeDataset": 3}',
    f'{{"lomloeDataset": "{DATASET}", "lomloeSummaryHtml": 5, "lomloeSelections": []}}',
    f'{{"lomloeDataset": "{DATASET}", "lomloeSummaryHtml": ["x"], "lomloeSelections": []}}',
    f'{{"lomloeDataset": "{DATASET}", "lomloeSummaryHtml": "<span class=\\"lomloe-badge\\">", "lomloeSelections": []}}',
    # Nested beyond what json.loads, or whoever walks its result, can recurse.
    "[" * 2000 + "]" * 2000,
    f'{{"lomloeDataset": "{DATASET}", "lomloeSelections": ' + "[" * 200_000 + "]" * 200_000 + "}",
    '{"x": ' * 3000 + '"dos palabras"' + "}" * 3000,
    "[" * 100_000,
    # A string that never closes, every quote after it escaped: the string pattern once took quadratic time.
    '"' + '\\"' * 50_000,
]


def seeds():
    """The .elpx files of the pinned corpus, as bytes, in a stable order."""
    root = extract(load_manifest()["corpus"], CACHE, "corpus") / "corpus"
    return [p.read_bytes() for p in sorted(root.rglob("*.elpx"))]


def _entries(data):
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        return [(info.filename, archive.read(info)) for info in archive.infolist()]


def _zip(entries):
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, data in entries:
            # A fixed date: a replayed case is the same bytes.
            archive.writestr(zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0)), data, zipfile.ZIP_DEFLATED)
    return out.getvalue()


def _xml(rng, xml, well_formed):
    """Mutate content.xml. well_formed keeps it parseable, so that the rules, not only the reader, see the case."""
    for _ in range(rng.randint(1, 4)):
        at, span = rng.randrange(len(xml) + 1), rng.randint(0, 200)
        op = rng.randrange(3, 7) if well_formed else rng.randrange(7)
        if op == 0:
            xml = xml[:at] + xml[at + span :]
        elif op == 1:
            xml = xml[:at] + xml[at : at + span] * rng.randint(2, 5) + xml[at:]
        elif op == 2:
            xml = xml[:at] + rng.choice(FRAGMENTS) + xml[at:]
        elif op == 3:
            for old, new in ((b">true<", b">false<"), (b">false<", b">true<"), (b"<key>visibility<", b"<key>x<")):
                xml = xml.replace(old, new, rng.randint(1, 3)) if rng.random() < 0.5 else xml
        elif op == 4:
            xml = _properties(rng, xml)
        elif op == 5:
            xml = _text(rng, xml)
        else:
            # A page made its own ancestor: parents point at the page ids at random.
            ids = [x.split(b"<")[0] for x in xml.split(b"<odePageId>")[1:]]
            if ids:
                xml = xml.replace(b"<odeParentPageId>", b"<odeParentPageId>" + rng.choice(ids), 1)
    return xml


def _text(rng, xml):
    """Escaped text, from the fragments and the rules' vocabulary, at the start of a name or an htmlView."""
    tag = rng.choice([b"<htmlView>", b"<pageName>", b"<blockName>", b"<value>"])
    parts = xml.split(tag)
    if len(parts) < 2:
        return xml
    n = rng.randrange(1, len(parts))
    text = rng.choice(FRAGMENTS).decode("utf-8", "replace")
    # Escaping keeps the XML well formed; a control character XML does not allow (NUL…) would not.
    text = "".join(c for c in text if c >= " " or c in "\t\n\r")
    parts[n] = text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").encode() + parts[n]
    return tag.join(parts)


def _properties(rng, xml):
    """Replace one jsonProperties with JSON of an unexpected shape."""
    parts = xml.split(b"<jsonProperties>")
    if len(parts) < 2:
        return xml
    declarations = [n for n in range(1, len(parts)) if b"lomloeSelections" in parts[n]]
    # Half of the times in the declaration, where the rules read it; elsewhere only the prompt does.
    n = rng.choice(declarations) if declarations and rng.random() < 0.5 else rng.randrange(1, len(parts))
    end = parts[n].find(b"</jsonProperties>")
    if end < 0:
        return xml
    if rng.random() < 0.5:
        value = rng.choice(PROPERTIES)
    else:
        selections = [rng.choice(SELECTIONS) for _ in range(rng.randint(0, 4))]
        value = json.dumps({"lomloeDataset": DATASET, "lomloeSelections": selections})
    escaped = value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").encode()
    parts[n] = escaped + parts[n][end:]
    return b"<jsonProperties>".join(parts)


def mutate(rng, data):
    if not data:
        return data  # an earlier truncation left nothing to mutate
    op = rng.randrange(10)
    if op == 0:
        data = bytearray(data)
        for _ in range(rng.randint(1, 20)):
            data[rng.randrange(len(data))] = rng.randrange(256)
        return bytes(data)
    if op == 1:
        return data[: rng.randrange(len(data))]
    try:
        entries = _entries(data)
    except ZIP_ERRORS:
        return data  # an earlier mutation broke the ZIP: keep it broken
    if op == 2:
        name = rng.choice(["../evil.txt", "/abs.txt", "a/../../b", "c:\\x", "x/../../content.xml", "\\\\server\\x"])
        return _zip([*entries, (name, b"x")])
    if op == 3:
        return _zip([("inner.elpx", data), *(("inner2.elpx", data),) * rng.randint(0, 1)])
    if op == 4:
        return _zip([(f"wrapper/{name}", body) for name, body in entries])
    well_formed = op >= 6
    return _zip([(n, _xml(rng, body, well_formed) if n.endswith("content.xml") else body) for n, body in entries])


def case(seed, n, packages):
    rng = random.Random(f"{seed}:{n}")
    data = rng.choice(packages)
    for _ in range(rng.randint(1, 3)):
        data = mutate(rng, data)
    # With a scope the prompt is built even when nothing is declared: without one, most cases never reach it.
    # XXXX99 is a scope with no criteria: the prompt is not built, which is checked too.
    options = {
        "resource_type": rng.choice(["auto", "oa", "sa"]),
        "glossary": rng.choice([None, "general"]),
        "scope": rng.choice([(), ("SBIG01",), ("XXXX99",)]),
    }
    return data, options


def _timeout(*_):
    raise TimeoutError(f"the case took more than {LIMIT} s")


def verify(data, options, curriculum):
    """Raise AssertionError (or anything else) when the contract breaks."""
    with tempfile.NamedTemporaryFile(suffix=".elpx") as tmp:
        tmp.write(data)
        tmp.flush()
        try:
            package = read_package(tmp.name)
        except ElpxError as error:
            jsonschema.validate({"error": {"code": error.code, "message": str(error)}}, SCHEMA)
            return "refused"
    # Compared as text, key order included; an explicit raise, not an assert that python -O would drop.
    first, second = (json.dumps(check(package, curriculum, **options)) for _ in range(2))
    if first != second:
        raise AssertionError("check() is not deterministic")
    report = json.loads(first)
    jsonschema.validate(report, SCHEMA)
    render(report)
    build(package, report, curriculum)
    return "read"


def run(seed, numbers, curriculum, packages, save=None):
    failures, counts = [], {"read": 0, "refused": 0}
    previous = signal.signal(signal.SIGALRM, _timeout)
    try:
        for n in numbers:
            data = None
            signal.alarm(LIMIT)
            try:
                data, options = case(seed, n, packages)
                counts[verify(data, options, curriculum)] += 1
            except Exception:
                # The innermost frames: where it broke, not the harness that called it.
                failures.append((n, traceback.format_exc(limit=-6)))
                if save and data is not None:
                    Path(save).write_bytes(data)
            finally:
                signal.alarm(0)
    finally:
        signal.signal(signal.SIGALRM, previous)
    return counts, failures


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--seed", type=int, default=1)
    parser.add_argument("--cases", type=int, default=500)
    parser.add_argument("--replay", metavar="SEED:N", help="run one case again")
    parser.add_argument("--save", type=Path, help="write the failing input there (with --replay)")
    args = parser.parse_args(argv)
    if args.save and not args.replay:
        parser.error("--save needs --replay")
    curriculum = load_curriculum(fetch(load_manifest()["curriculum"], CACHE / "sources"))
    packages = seeds()
    if args.replay:
        seed, n = (int(x) for x in args.replay.split(":"))
        counts, failures = run(seed, [n], curriculum, packages, args.save)
    else:
        seed = args.seed
        counts, failures = run(seed, range(args.cases), curriculum, packages)
    for n, trace in failures:
        print(f"--- case {seed}:{n} (replay with --replay {seed}:{n})\n{trace}")
    print(f"{counts['read']} read, {counts['refused']} refused, {len(failures)} broke the contract (seed {seed}).")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
