import { describe, expect, spyOn, test } from "bun:test";
import {
  casefold,
  compareCodePoints,
  cutAtSpace,
  decimal,
  escape,
  fold,
  length,
  norm,
  repr,
  rx,
  slice,
  split,
  strip,
  whole,
  normalize,
} from "../src/core/py.ts";
import tables from "./fixtures/unicode.json";

/** Every character of a table of ranges written by scripts/unicode_tables.py, under the tag python-final. */
function* characters(ranges: number[]): Generator<string> {
  for (let n = 0; n < ranges.length; n += 2) {
    for (let point = ranges[n]!; point <= ranges[n + 1]!; point++) yield String.fromCodePoint(point);
  }
}

const KNOWN = [...characters(tables.known)];
const COMBINING = new Set(characters(tables.combining));
const FOLDED = tables.casefold as Record<string, string>;

/** The characters for which JavaScript and Python disagree. */
function disagreements(table: number[], holds: (character: string) => boolean): string[] {
  const expected = new Set(characters(table));
  return KNOWN.filter((c) => holds(c) !== expected.has(c));
}

describe("every character Python knows", () => {
  test("\\w, \\W, \\s, \\S and \\d", () => {
    const [w, W, s, S, d] = ["^\\w", "^\\W", "^\\s", "^\\S", "^\\d"].map((source) => rx(source));
    expect(disagreements(tables.word, (c) => w!.test(c))).toEqual([]);
    expect(disagreements(tables.word, (c) => !W!.test(c))).toEqual([]);
    expect(disagreements(tables.space, (c) => s!.test(c))).toEqual([]);
    expect(disagreements(tables.space, (c) => !S!.test(c))).toEqual([]);
    expect(disagreements(tables.digit, (c) => d!.test(c))).toEqual([]);
  });

  test("split() and strip() take the same spaces as \\s", () => {
    expect(tables.splitIsRegexSpace).toBe(true);
    expect(disagreements(tables.space, (c) => split(c).length === 0)).toEqual([]);
    expect(disagreements(tables.space, (c) => strip(c) === "")).toEqual([]);
  });

  test("casefold()", () => {
    expect(KNOWN.filter((c) => casefold(c) !== (FOLDED[c] ?? c))).toEqual([]);
  });

  test("fold(): decomposed, casefolded and without the combining characters", () => {
    const expected = (c: string) =>
      Array.from(c.normalize("NFD"), (part) => FOLDED[part] ?? part)
        .flatMap((part) => [...part])
        .filter((part) => !COMBINING.has(part) && !"¿?".includes(part))
        .join("");
    expect(KNOWN.filter((c) => fold(c) !== expected(c))).toEqual([]);
  });

  test("decimal()", () => {
    expect(tables.digitsInTens).toBe(true);
    const wrong: string[] = [];
    for (let n = 0; n < tables.digit.length; n += 2) {
      [...characters(tables.digit.slice(n, n + 2))].forEach((c, place) => {
        if (decimal(c) !== place % 10) wrong.push(c);
      });
    }
    expect(wrong).toEqual([]);
    expect(disagreements(tables.digit, (c) => decimal(c) !== null)).toEqual([]);
  });
});

describe("rx", () => {
  test("a word ends after an accented letter", () => {
    expect(rx("\\bsuperó\\b").test("lo superó.")).toBe(true);
    expect(rx("\\bárea\\b").test("el área de")).toBe(true);
    expect(rx("\\brea\\b").test("área")).toBe(false);
    expect(rx("a\\B").test("aé")).toBe(true);
  });

  test("the classes work inside brackets, negated or not", () => {
    expect("1. ¿Evaluación?_".replace(rx("^[\\W\\d_]+|[\\W_]+$", "g"), "")).toBe("Evaluación");
    expect(rx("^[^\\w·;.]+$").test(" -|(")).toBe(true);
    expect(rx("^[^\\w·;.]+$").test(" é")).toBe(false);
    expect("(a|b)&&[c]".replace(rx("[()|&[\\]]", "g"), "")).toBe("abc");
    expect("a-b/c{d}".replace(rx("[-/{}]", "g"), "")).toBe("abcd");
  });

  test("$ also matches before a last line feed, and the dot stops only at a line feed", () => {
    expect(rx("a$").test("a\n")).toBe(true);
    expect(rx("a$").test("a\nb")).toBe(false);
    expect(rx("a$").test("a\n\n")).toBe(false);
    expect(rx("^a.b$").test("a\u2028b")).toBe(true);
    expect(rx("^a.b$").test("a\nb")).toBe(false);
    expect(rx("^a.b$", "s").test("a\nb")).toBe(true);
  });

  test("ignoring case also joins the Turkish i, as Python does", () => {
    for (const word of ["INSTRUMENTO", "ınstrumento", "İnstrumento", "inſtrumento"]) {
      expect(rx("^instrumento$", "i").test(word)).toBe(true);
    }
    expect(rx("^[a-z]+$", "i").test("TÉ")).toBe(false);
  });

  test("a counted dot counts characters, not UTF-16 units", () => {
    expect(rx("^[^.]{0,2}$").test("🙂🙂")).toBe(true);
  });

  test("a named group keeps its name, and what JavaScript cannot express is refused", () => {
    expect(rx("(?P<sesion>sesion \\d)").exec("sesion 1")?.groups?.sesion).toBe("sesion 1");
    expect(() => rx("a*+")).toThrow("possessive");
    expect(() => rx("(?>a)")).toThrow("atomic");
  });

  test("whole() needs all the text, as fullmatch: not even a last line feed is left out", () => {
    expect(rx(whole("a|ab")).test("ab")).toBe(true);
    expect(rx(whole("a|ab")).test("abc")).toBe(false);
    expect(rx(whole("a")).test("a\n")).toBe(false);
  });

  test("escape() makes any text match itself", () => {
    const text = "a.b*c+d?e^f$g(h)i[j]k{l}m|n\\o-p/q&&r #s\n🙂";
    expect(rx(`^${escape(text)}$`).test(text)).toBe(true);
    expect(rx(escape("a.b")).test("axb")).toBe(false);
  });
});

describe("text", () => {
  test("fold() removes accents, case and question marks", () => {
    expect(fold("¿Qué he APRENDIDO?")).toBe("que he aprendido");
    expect(fold("ÑANDÚ Straße ﬁn")).toBe("nandu strasse fin");
    expect(fold("❤️")).toBe("❤️"); // a variation selector is not combining
    expect(fold(null)).toBe("");
  });

  test("norm() composes and collapses the spaces", () => {
    expect(norm(" a\u0301 \u001c b\u0085")).toBe("á b");
    expect(norm(5)).toBe("");
  });

  test("split() and strip() keep the byte order mark, which is no space for Python", () => {
    expect(split("\u001ca\u0085 b\ufeff ")).toEqual(["a", "b\ufeff"]);
    expect(strip("\ufeffa ")).toBe("\ufeffa");
    expect(strip(" .a. b. .", " .")).toBe("a. b");
  });

  test("lengths and slices count characters", () => {
    expect(length("a🙂b")).toBe(3);
    expect(slice("a🙂b", 2)).toBe("a🙂");
    expect(slice("ab", 5)).toBe("ab");
  });

  test("the order is by code point, not by UTF-16 unit", () => {
    expect(["🙂", "\uffee", "a", "ab", "a"].sort(compareCodePoints)).toEqual(["a", "a", "ab", "\uffee", "🙂"]);
  });

  test("decimal() reads any decimal digits, and nothing else", () => {
    expect(decimal("012")).toBe(12);
    expect(decimal("٣٤")).toBe(34);
    for (const text of ["", "²", "-1", "1.5", " 1", "9".repeat(16)]) expect(decimal(text)).toBeNull();
  });
});

test("normalize() gives what the native one does, for long runs of marks in any order", () => {
  // Marks of many classes, some that decompose (U+0344, U+0F73), starters among them (U+0903) and one astral.
  const marks = [..."\u0301\u0323\u0334\u0345\u0344\u0f73\u0f71\u0903\u05b0\u093c\u0327\u3099\u{1d165}\u0338\u034f"];
  let seed = 7;
  const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  for (let n = 0; n < 2000; n++) {
    const run = Array.from({ length: next(90) }, () => marks[next(marks.length)]).join("");
    const text = `a${["e", "é", "ệ", "が", "각"][next(5)]}${run}o${run.slice(0, 40)}`;
    for (const form of ["NFC", "NFD"] as const) expect(normalize(text, form)).toBe(text.normalize(form));
  }
});

test("the native normalization, quadratic in some browsers, never gets a long run of marks in disorder", () => {
  const native = String.prototype.normalize;
  const given: string[] = [];
  const spy = spyOn(String.prototype, "normalize").mockImplementation(function (this: string, form?: string) {
    given.push(String(this));
    return native.call(this, form);
  });
  try {
    normalize(`e${"\u0301\u0323".repeat(100)}`, "NFC");
  } finally {
    spy.mockRestore();
  }
  expect(given.length).toBeGreaterThan(0);
  expect(given.filter((text) => text.includes("\u0301\u0323"))).toEqual([]);
});

test("repr() is Python's", () => {
  const value = { a: [1, true, false, null], "it's": 'say "hi"', b: "l\n\u200b\u{e0001}\x01 é", "c'\"": {} };
  expect(repr(value)).toBe(
    `{'a': [1, True, False, None], "it's": 'say "hi"', 'b': 'l\\n\\u200b\\U000e0001\\x01 é', 'c\\'"': {}}`,
  );
});

test("cutAtSpace() does not cut a word", () => {
  expect(["ab cd ef", "abcdef"].map((text) => cutAtSpace(text, 4))).toEqual(["ab", "abcd"]);
});
