"""Write what Python says of every Unicode character, for tests/py.test.ts to check src/core/py.ts against it (#68).

Only the characters this Python knows are listed, without the private ones: a newer JavaScript engine knows more.

    uv run python scripts/unicode_tables.py > tests/fixtures/unicode.json
"""

import json
import re
import sys
import unicodedata


def ranges(points):
    """[first, last, first, last…] of the runs in a sorted list of code points."""
    out = []
    for point in points:
        if out and out[-1] == point - 1:
            out[-1] = point
        else:
            out += [point, point]
    return out


def main():
    known = [n for n in range(sys.maxunicode + 1) if unicodedata.category(chr(n)) not in ("Cn", "Co", "Cs")]
    word, space, digit = re.compile(r"\w"), re.compile(r"\s"), re.compile(r"\d")
    digits = ranges(n for n in known if digit.match(chr(n)))
    tens = all(
        unicodedata.decimal(chr(n)) == (n - first) % 10
        for first, last in zip(digits[::2], digits[1::2], strict=True)
        for n in range(first, last + 1)
    )
    tables = {
        "unicode": unicodedata.unidata_version,
        "known": ranges(known),
        "word": ranges(n for n in known if word.match(chr(n))),
        "space": ranges(n for n in known if space.match(chr(n))),
        "digit": digits,
        # The value of a digit is its place in its run.
        "digitsInTens": tens,
        "combining": ranges(n for n in known if unicodedata.combining(chr(n))),
        "casefold": {chr(n): chr(n).casefold() for n in known if chr(n).casefold() != chr(n)},
        # str.split() and re's \s must agree, or the two need different tables.
        "splitIsRegexSpace": all((not chr(n).split()) == bool(space.match(chr(n))) for n in known),
    }
    json.dump(tables, sys.stdout, separators=(",", ":"))
    sys.stdout.write("\n")


if __name__ == "__main__":
    main()
