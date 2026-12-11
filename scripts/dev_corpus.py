"""Check the unpublished corpus of elpx-test-corpus#3 against the statuses agreed in #39.

The corpus is not pinned in sources.json while its pedagogical review is pending, so this script
is deliberately outside CI: it runs only when someone passes a local checkout. It never downloads
the corpus and never rewrites sources.json.

    uv run python scripts/dev_corpus.py /path/to/elpx-test-corpus/corpus
"""

import argparse
from pathlib import Path

from elpx_curriculum_check.curriculum import load_curriculum
from elpx_curriculum_check.elpx import ElpxError, read_package
from elpx_curriculum_check.rules import check
from elpx_curriculum_check.sources import fetch, load_manifest

# The declared type each case is reviewed with, and the statuses the pedagogical specification expects.
CASES = {
    "valid/oa-sin-evaluacion.elpx": (
        {"resource_type": "oa"},
        {"OA-004": "PASS", "OA-005": "PASS", "SA-006": "NOT_APPLICABLE"},
    ),
    "valid/oa-con-evaluacion.elpx": (
        {"resource_type": "oa", "includes_evaluation": True},
        {"OA-004": "PASS", "SA-006": "NOT_APPLICABLE", "SA-009": "PASS"},
    ),
    "valid/sa-instrumentos-idevice.elpx": (
        {"resource_type": "sa"},
        {"SA-006": "PASS", "SA-008": "PASS", "SA-009": "REVIEW"},
    ),
    "valid/sa-instrumentos-fuera.elpx": (
        {"resource_type": "sa"},
        {"SA-006": "PASS", "SA-008": "PASS", "SA-009": "PASS"},
    ),
    "edge/sa-sin-instrumentos.elpx": (
        {"resource_type": "sa"},
        {"SA-003": "REVIEW", "SA-004": "REVIEW", "SA-005": "REVIEW", "SA-008": "PASS"},
    ),
    "edge/plantilla-sin-limpiar.elpx": (
        {"resource_type": "oa"},
        {"OA-004": "PASS", "OA-005": "REVIEW", "TPL-001": "REVIEW"},
    ),
    "pairs/portada-otra-area.elpx": (
        {"resource_type": "oa"},
        {"OA-004": "PASS", "CUR-006": "REVIEW"},
    ),
}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("corpus", type=Path, help="root of a checkout of elpx-test-corpus, its corpus/ folder")
    parser.add_argument("--curriculum", type=Path, help="local curriculo.json; by default the pinned one")
    args = parser.parse_args(argv)
    curriculum = load_curriculum(args.curriculum or fetch(load_manifest()["curriculum"], Path(".cache/sources")))
    failed = 0
    for case, (options, expected) in CASES.items():
        try:
            report = check(read_package(args.corpus / case), curriculum, **options)
        except ElpxError as error:
            print(f"ERROR {case}: {error}")
            failed += 1
            continue
        found = {r["rule"]: r["status"] for r in report["results"]}
        wrong = {rule: (want, found.get(rule)) for rule, want in expected.items() if found.get(rule) != want}
        print(("FAIL " if wrong else "ok   ") + case)
        for rule, (want, got) in wrong.items():
            print(f"     {rule}: expected {want}, got {got}")
        failed += len(wrong)
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
