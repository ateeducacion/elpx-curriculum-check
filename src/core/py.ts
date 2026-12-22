/**
 * Text and regular expressions with the meaning they have in Python, where the rules were written (#68).
 *
 * In JavaScript \w, \b and \d are ASCII («superó\b» does not match «superó.»), \s has other members, and strings
 * count UTF-16 units. tests/py.test.ts checks these functions against Python for every character.
 */

const WORD = "\\p{L}\\p{N}_";
// U+001C to U+001F and U+0085 are spaces for Python; the byte order mark is not.
const SPACE = "\\t-\\r\\u001C-\\u0020\\u0085\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000";
const OUTSIDE_CLASS: Record<string, string> = {
  w: `[${WORD}]`,
  W: `[^${WORD}]`,
  d: "\\p{Nd}",
  D: "\\P{Nd}",
  s: `[${SPACE}]`,
  S: `[^${SPACE}]`,
  b: `(?:(?<=[${WORD}])(?![${WORD}])|(?<![${WORD}])(?=[${WORD}]))`,
  B: `(?:(?<=[${WORD}])(?=[${WORD}])|(?<![${WORD}])(?![${WORD}]))`,
};
const INSIDE_CLASS: Record<string, string> = { ...OUTSIDE_CLASS, w: WORD, s: SPACE };
/** What the v flag wants escaped inside brackets. */
const CLASS_PUNCTUATION = new Set("&-!#%,:;<=>@`~^$.*+?()[{}|/");

/** The end of a «[…]» that opens at start, and its translation. */
function translateClass(source: string, start: number): [string, number] {
  let out = "[";
  let at = start + 1;
  if (source[at] === "^") {
    out += "^";
    at++;
  }
  for (const first = at; at === first || source[at] !== "]";) {
    const character = source[at];
    if (character === undefined) throw new SyntaxError(`unterminated class in ${source}`);
    if (character === "\\") {
      const escaped = source[at + 1] ?? "";
      out += INSIDE_CLASS[escaped] ?? `\\${escaped}`;
      at += 2;
      continue;
    }
    // A hyphen between two members is a range; at either end it is itself.
    const range = character === "-" && at > first && source[at + 1] !== "]";
    out += CLASS_PUNCTUATION.has(character) && !range ? `\\${character}` : character;
    at++;
  }
  return [`${out}]`, at + 1];
}

/** A regular expression written for Python's re, on str. Flags: g, i, s. */
export function rx(source: string, flags = ""): RegExp {
  let out = "";
  for (let at = 0; at < source.length;) {
    const character = source[at]!;
    if (character === "\\") {
      const escaped = source[at + 1] ?? "";
      out += OUTSIDE_CLASS[escaped] ?? `\\${escaped}`;
      at += 2;
      continue;
    }
    if (character === "[") {
      const [translated, end] = translateClass(source, at);
      out += translated;
      at = end;
      continue;
    }
    if (source.startsWith("(?>", at)) throw new SyntaxError("atomic groups do not exist in JavaScript");
    if ("*+?}".includes(character) && source[at + 1] === "+") {
      throw new SyntaxError("possessive quantifiers do not exist in JavaScript");
    }
    if (source.startsWith("(?P<", at)) {
      out += "(?<";
      at += 4;
      continue;
    }
    if (character === "$") out += "(?=\\n?(?![\\s\\S]))";
    else if (character === "." && !flags.includes("s")) out += "[^\\n]";
    else if ((character === "i" || character === "I") && flags.includes("i")) out += "[iıİ]";
    else out += character;
    at++;
  }
  return new RegExp(out, `v${flags}`);
}

/** The source of a pattern that matches the text itself, for rx. */
export function escape(text: string): string {
  return text.replace(/[\^$\\.*+?()[\]{}|/]/g, "\\$&");
}

/** Whether the pattern matches the whole text, as re.fullmatch. The source must be rx's: `rx(whole(source))`. */
export function whole(source: string): string {
  return `^(?:${source})(?![\\s\\S])`;
}

const SPACES = new RegExp(`[${SPACE}]+`, "v");
const ENDS = new RegExp(`^[${SPACE}]+|[${SPACE}]+$`, "gv");

/** str.split() */
export function split(text: string): string[] {
  return text.split(SPACES).filter(Boolean);
}

/** " ".join(text.split()) */
export function collapse(text: string): string {
  return split(text).join(" ");
}

/** str.strip(): of spaces, or of the characters given. */
export function strip(text: string, characters?: string): string {
  if (characters === undefined) return text.replace(ENDS, "");
  let [start, end] = [0, text.length];
  while (start < end && characters.includes(text[start]!)) start++;
  while (end > start && characters.includes(text[end - 1]!)) end--;
  return text.slice(start, end);
}

const NOT_ASCII = /[^\0-\x7F]/gu;

function casefoldCharacter(character: string): string {
  if (character === "ẞ") return "ss"; // the only capital whose capital is itself and yet folds into two letters
  // Cherokee folds to its capitals, and the dotless i to itself; the rest, by way of its capitals: ß, ﬁ, ς.
  if (/[\u13A0-\u13F5]|ı/u.test(character)) return character;
  if (/[\u13F8-\u13FD\uAB70-\uABBF]/u.test(character)) return character.toUpperCase();
  return Array.from(character.toUpperCase(), (capital) => capital.toLowerCase()).join("");
}

/** str.casefold() */
export function casefold(text: string): string {
  return text.replace(/[A-Z]+/g, (capitals) => capitals.toLowerCase()).replace(NOT_ASCII, casefoldCharacter);
}

const combining = new Map<string, boolean>();

/** unicodedata.combining(): normalization moves a character past an accent only when it has a combining class. */
function isCombining(character: string): boolean {
  let known = combining.get(character);
  if (known === undefined) {
    const [before, after] = [`\u0301${character}`, `${character}\u0334`];
    known = before.normalize("NFD") !== before || after.normalize("NFD") !== after;
    combining.set(character, known);
  }
  return known;
}

/** One mark of each combining class seen so far. */
const classes: string[] = [];
const classOf = new Map<string, number>();
/** Whether normalization puts the second mark first. */
const swaps = (a: string, b: string) => (a + b).normalize("NFD") !== a + b;

/** Marks in canonical order, in linear time: one list for each combining class. */
function sortMarks(marks: readonly string[]): string {
  const lists = new Map<number, string[]>();
  for (const mark of marks) {
    let own = classOf.get(mark);
    if (own === undefined) {
      own = classes.findIndex((other) => !swaps(mark, other) && !swaps(other, mark));
      if (own < 0) own = classes.push(mark) - 1;
      classOf.set(mark, own);
    }
    const list = lists.get(own);
    if (list) list.push(mark);
    else lists.set(own, [mark]);
  }
  const ordered = [...lists].sort(([a], [b]) => (swaps(classes[a]!, classes[b]!) ? 1 : -1));
  return ordered.map(([, list]) => list.join("")).join("");
}

/**
 * unicodedata.normalize(). The native one takes quadratic time on a long run of accents in disorder, so a file of a
 * few hundred bytes could hang the page: those runs are put in order first, which does not change the result.
 */
export function normalize(text: string, form: "NFC" | "NFD"): string {
  const ordered = text.replace(/\p{M}{32,}/gu, (run) => {
    const out: string[] = [];
    let marks: string[] = [];
    for (const whole of run) {
      for (const mark of whole.normalize("NFD")) {
        if (isCombining(mark)) {
          marks.push(mark);
          continue;
        }
        out.push(sortMarks(marks), mark);
        marks = [];
      }
    }
    return out.join("") + sortMarks(marks);
  });
  return ordered.normalize(form);
}

/** Lowercase without accents or question marks, for matching names and vocabulary. */
export function fold(text: string | null | undefined): string {
  return casefold(normalize(text ?? "", "NFD"))
    .replace(NOT_ASCII, (character) => (character === "¿" || isCombining(character) ? "" : character))
    .replaceAll("?", "");
}

/** Composed, with its spaces collapsed; what is not text is empty. */
export function norm(text: unknown): string {
  return typeof text === "string" ? collapse(normalize(text, "NFC")) : "";
}

/** len(): characters, not UTF-16 units. */
export function length(text: string): number {
  let count = text.length;
  for (const _ of text.matchAll(/[\u{10000}-\u{10FFFF}]/gu)) count--;
  return count;
}

/** text[:count], in characters. */
export function slice(text: string, count: number): string {
  let units = 0;
  for (let n = 0; n < count && units < text.length; n++) units += text.codePointAt(units)! > 0xffff ? 2 : 1;
  return text.slice(0, units);
}

/** The first characters of a text, without a word cut in half: text[:count].rsplit(" ", 1)[0] */
export function cutAtSpace(text: string, count: number): string {
  const start = slice(text, count);
  const space = start.lastIndexOf(" ");
  return space < 0 ? start : start.slice(0, space);
}

/** The order of sorted() on str. */
export function compareCodePoints(a: string, b: string): number {
  for (let n = 0; n < a.length && n < b.length; n++) {
    if (a.charCodeAt(n) === b.charCodeAt(n)) continue;
    // The first different unit may be the second half of a pair: both halves differ in the same direction.
    return a.codePointAt(n)! - b.codePointAt(n)!;
  }
  return a.length - b.length;
}

const DIGITS = /^\p{Nd}{1,15}$/u;

/** int() of a text of decimal digits of any script; null for anything else, or beyond what a number holds exactly. */
export function decimal(text: string): number | null {
  if (!DIGITS.test(text)) return null;
  let value = 0;
  for (const digit of text) {
    // Digits come in runs of ten, zero first, and some runs are contiguous: the value is the place in the run.
    const point = digit.codePointAt(0)!;
    let start = point;
    while (start > 0 && DIGITS.test(String.fromCodePoint(start - 1))) start--;
    value = value * 10 + ((point - start) % 10);
  }
  return value;
}

const ESCAPES: Record<string, string> = { "\\": "\\\\", "\n": "\\n", "\r": "\\r", "\t": "\\t" };

function quote(text: string): string {
  const mark = text.includes("'") && !text.includes('"') ? '"' : "'";
  const body = text.replace(/[\\\p{C}\p{Z}]|'/gu, (character) => {
    if (character === " ") return character;
    if (character === "'") return mark === "'" ? "\\'" : character;
    const known = ESCAPES[character];
    if (known) return known;
    const code = character.codePointAt(0)!.toString(16);
    if (code.length <= 2) return `\\x${code.padStart(2, "0")}`;
    return code.length <= 4 ? `\\u${code.padStart(4, "0")}` : `\\U${code.padStart(8, "0")}`;
  });
  return mark + body + mark;
}

/** repr() of what JSON can hold: a text goes between quotes, with what cannot be printed escaped. */
export function repr(value: unknown): string {
  if (typeof value === "string") return quote(value);
  if (typeof value === "boolean") return value ? "True" : "False";
  if (typeof value === "number") return String(value);
  if (Array.isArray(value)) return `[${value.map(repr).join(", ")}]`;
  if (typeof value !== "object" || value === null) return "None";
  return `{${Object.entries(value)
    .map(([key, each]) => `${quote(key)}: ${repr(each)}`)
    .join(", ")}}`;
}
