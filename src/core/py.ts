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

/** Lowercase without accents or question marks, for matching names and vocabulary. */
export function fold(text: string | null | undefined): string {
  return casefold((text ?? "").normalize("NFD"))
    .replace(NOT_ASCII, (character) => (character === "¿" || isCombining(character) ? "" : character))
    .replaceAll("?", "");
}

/** Composed, with its spaces collapsed; what is not text is empty. */
export function norm(text: unknown): string {
  return typeof text === "string" ? collapse(text.normalize("NFC")) : "";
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
