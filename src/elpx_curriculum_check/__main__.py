"""Command line: elpx-curriculum-check resource.elpx [--curriculum curriculo.json] [--scope SBIG01 ...]
[--type oa|sa|auto] [--includes-evaluation] [--glossary canarias|general] [--format markdown]
"""

import argparse
import json
import sys
from pathlib import Path

from .curriculum import load_curriculum
from .elpx import ElpxError, read_package
from .markdown import render
from .rules import check
from .sources import fetch, load_manifest

CACHE = Path(".cache/sources")


def main(argv=None):
    parser = argparse.ArgumentParser(prog="elpx-curriculum-check", description=__doc__)
    parser.add_argument("package", type=Path, help="ELPX package to check")
    parser.add_argument(
        "--curriculum", type=Path, help="local curriculo.json; by default the pinned release is downloaded and verified"
    )
    parser.add_argument(
        "--scope",
        action="append",
        default=[],
        metavar="CODE",
        help="subject and course the resource is meant for (SBIG01); repeat it for an interdisciplinary resource",
    )
    parser.add_argument(
        "--type",
        choices=("oa", "sa", "auto"),
        default="auto",
        help="resource type: learning object (oa) or learning situation (sa); auto detects it",
    )
    parser.add_argument("--includes-evaluation", action="store_true", help="the learning object includes assessment")
    parser.add_argument(
        "--glossary",
        choices=("canarias", "general"),
        help="assessment vocabulary; by default Canarias with the Canarian curriculum and general otherwise",
    )
    parser.add_argument(
        "--format", choices=("json", "markdown"), default="json", help="json (the contract) or markdown (for people)"
    )
    args = parser.parse_args(argv)
    output = _print if args.format == "json" else lambda data: sys.stdout.write(render(data))

    curriculum = load_curriculum(args.curriculum or fetch(load_manifest()["curriculum"], CACHE))
    try:
        report = check(
            read_package(args.package),
            curriculum,
            args.scope,
            args.type,
            includes_evaluation=args.includes_evaluation,
            glossary=args.glossary,
        )
    except ElpxError as error:
        output({"error": {"code": error.code, "message": str(error)}})
        return 2
    output(report)
    return 1 if any(r["status"] == "FAIL" for r in report["results"]) else 0


def _print(data):
    json.dump(data, sys.stdout, ensure_ascii=False, indent=2)
    sys.stdout.write("\n")


if __name__ == "__main__":
    sys.exit(main())
