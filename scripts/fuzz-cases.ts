/**
 * The packages of scripts/fuzz.ts and what is asked of each. A case comes from the seed and its number alone, so a
 * failure is replayed. Everything is done on binary strings, one character per byte.
 */
import type { Curriculum } from "../src/core/curriculum.ts";
import { type Package, readPackage } from "../src/core/elpx.ts";
import { ElpxError } from "../src/core/errors.ts";
import { render } from "../src/core/markdown.ts";
import { buildPrompt } from "../src/core/prompt.ts";
import { check, type Options } from "../src/core/rules/index.ts";
import { DATASET } from "../src/core/rules/lomloe.ts";
import { listEntries, readEntry } from "../src/core/zip.ts";
import { zip } from "../tests/zip.ts";
import { reportErrors } from "./schemas.ts";

type Bytes = Uint8Array<ArrayBuffer>;

/** Random numbers that are the same for the same seed: mulberry32, seeded with FNV-1a. */
export class Random {
  #state = 0x811c9dc5;

  constructor(seed: string) {
    for (const character of seed) this.#state = Math.imul(this.#state ^ character.charCodeAt(0), 0x01000193);
  }
  next(): number {
    this.#state = (this.#state + 0x6d2b79f5) | 0;
    let t = Math.imul(this.#state ^ (this.#state >>> 15), 1 | this.#state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  }
  /** From 0 to the limit, which is left out. */
  below(limit: number): number {
    return Math.floor(this.next() * limit);
  }
  between(first: number, last: number): number {
    return first + this.below(last - first + 1);
  }
  choice<T>(values: readonly T[]): T {
    return values[this.below(values.length)]!;
  }
}

const binary = (text: string) => Buffer.from(text).toString("latin1");
const toBytes = (text: string) => new Uint8Array(Buffer.from(text, "latin1"));
const escapeXml = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** The template's checklist with a statement unwritten, as eXeLearning saves it: escape() of each unit XOR 146. */
const UNWRITTEN =
  "%E9%B0%E6%EB%E2%F7%D5%F3%FF%F7%B0%A8%B0%D1%FD%E6%F7%F8%FD%B0%BE%B0%FE%F7%E4%F7%FE%E1%B0%A8%C9%E9%B0%FB%E6%F7%FF" +
  "%B0%A8%B0%C1%7B%B2%BC%BC%BC%B2%BA%F3%E2%E0%F7%FC%F6%FB%E8%F3%F8%F7%B2%A3%B2%F6%F7%FE%B2%F0%FE%FD%E3%E7%F7%BB%BC" +
  "%B0%EF%CF%EF";
/** Fragments that have broken XML readers or the assumptions of the rules. */
const FRAGMENTS = [
  '<!DOCTYPE x [<!ENTITY e "boom">]>',
  '<!ENTITY e SYSTEM "file:///etc/passwd">',
  "&e;",
  "\0",
  "\xff\xfe",
  "\xc3",
  "]]>",
  "<![CDATA[<script>alert(1)</script>]]>",
  binary("&lt;p&gt;Instrumento: rúbrica&lt;/p&gt;"),
  "<odeNavStructure>",
  "</odeNavStructure>",
  "<odeComponent><odeIdeviceTypeName>lomloe</odeIdeviceTypeName></odeComponent>",
  "<a>".repeat(2000) + "</a>".repeat(2000),
  binary("¿Qué he aprendido? Evaluación · Portada 6.º E.P. sobre 10 "),
  "<key>visibility</key><value>false</value>",
  "<key>teacherOnly</key><value>true</value>",
  `<odeComponent><odeIdeviceTypeName>checklist</odeIdeviceTypeName><htmlView>${UNWRITTEN}</htmlView></odeComponent>`,
  UNWRITTEN,
  `${UNWRITTEN.slice(0, 40)}%uD8AF%zz%u12${"%C9".repeat(3000)}`,
  // The same checklist with «,"x":[[[…]]]» before its last brace: a game nested deep.
  `${UNWRITTEN.slice(0, -3)}%BE%B0%EA%B0%A8${"%C9".repeat(3000)}${"%CF".repeat(3000)}%EF`,
  // Accents in disorder, on which String.normalize() takes quadratic time.
  binary("a" + "\u0315\u0300\u05ae".repeat(20_000)),
  binary(" ".repeat(10_000) + "\u00a0".repeat(10_000)),
];
const criterio = (rest: object) => ({ type: "criterio", ...rest });
/** Unexpected items of lomloeSelections. */
const SELECTIONS = [
  ...[null, 1, "x", [], {}, criterio({}), { type: ["criterio"] }, { type: "otro", "": "x" }],
  criterio({ codigoCriterio: null }),
  criterio({ codigoCriterio: 5 }),
  criterio({ codigoCriterio: "PMAT02CE1.1", competenciasClave: "CCL" }),
  criterio({ codigoCriterio: "PMAT02CE1.1", competenciasClave: [1, null] }),
  criterio({ codigoCriterio: "PMAT02CE1.1", descripcionCriterio: 3, partial: "yes" }),
  { type: "saber", codigoSaber: "PMAT02SBI.1" },
  { type: "competencia", codigo: "CCL" },
  criterio({ codigoCriterio: "X".repeat(10_000) }),
];
const declaration = (summary: unknown) =>
  JSON.stringify({ lomloeDataset: DATASET, lomloeSummaryHtml: summary, lomloeSelections: [] });
/** jsonProperties of unexpected shapes. */
const PROPERTIES = [
  ...["null", "[]", "1", '"x"', "{", '{"lomloeSelections": {}}', '{"lomloeSelections": null, "lomloeDataset": 3}'],
  ...[declaration(5), declaration(["x"]), declaration('<span class="lomloe-badge">')],
  // Nested beyond what whoever walks the result can recurse.
  "[".repeat(2000) + "]".repeat(2000),
  `{"lomloeDataset": "${DATASET}", "lomloeSelections": ${"[".repeat(200_000)}${"]".repeat(200_000)}}`,
  `${'{"x": '.repeat(3000)}"dos palabras"${"}".repeat(3000)}`,
  "[".repeat(100_000),
  // A string that never closes, every quote after it escaped.
  `"${'\\"'.repeat(50_000)}`,
];

/** Changes one of the parts a tag separates; the first is what comes before the tag. */
function editPart(
  random: Random,
  xml: string,
  tag: string,
  edit: (part: string) => string,
  among: (part: string) => boolean = () => true,
) {
  const parts = xml.split(tag);
  const all = [...parts.keys()].slice(1);
  const chosen = all.filter((n) => among(parts[n]!));
  if (!all.length) return xml;
  const n = random.choice(chosen.length ? chosen : all);
  return parts.with(n, edit(parts[n]!)).join(tag);
}

/** Escaped text, from the fragments, at the start of a name or an htmlView. */
export function insertText(random: Random, xml: string): string {
  const tag = random.choice(["<htmlView>", "<pageName>", "<blockName>", "<value>"]);
  const text = new TextDecoder().decode(toBytes(random.choice(FRAGMENTS)));
  // Escaping keeps the XML well formed; a control character that XML does not allow would not.
  const allowed = [...text].filter((c) => c >= " " || "\t\n\r".includes(c)).join("");
  return editPart(random, xml, tag, (part) => binary(escapeXml(allowed)) + part);
}

/** Replaces one jsonProperties with JSON of an unexpected shape. */
export function replaceProperties(random: Random, xml: string): string {
  const selections = Array.from({ length: random.between(0, 4) }, () => random.choice(SELECTIONS));
  const value =
    random.next() < 0.5
      ? random.choice(PROPERTIES)
      : JSON.stringify({ lomloeDataset: DATASET, lomloeSelections: selections });
  // Half of the times in the declaration, where the rules read it; elsewhere only the prompt does.
  const declared = random.next() < 0.5;
  return editPart(
    random,
    xml,
    "<jsonProperties>",
    (part) => {
      const end = part.indexOf("</jsonProperties>");
      return end < 0 ? part : escapeXml(value) + part.slice(end);
    },
    (part) => !declared || part.includes("lomloeSelections"),
  );
}

const SWAPS = [
  [">true<", ">false<"],
  [">false<", ">true<"],
  ["<key>visibility<", "<key>x<"],
] as const;

/** Mutates content.xml. Well formed, it is for the rules and not only the reader to see. */
function mutateXml(random: Random, given: string, wellFormed: boolean): string {
  let xml = given;
  for (let left = random.between(1, 4); left > 0; left--) {
    const at = random.below(xml.length + 1);
    const end = at + random.between(0, 200);
    const operation = random.between(wellFormed ? 3 : 0, 6);
    if (operation === 0) xml = xml.slice(0, at) + xml.slice(end);
    else if (operation === 1) xml = xml.slice(0, at) + xml.slice(at, end).repeat(random.between(2, 5)) + xml.slice(at);
    else if (operation === 2) xml = xml.slice(0, at) + random.choice(FRAGMENTS) + xml.slice(at);
    else if (operation === 3) {
      for (const [old, changed] of SWAPS) {
        if (random.next() < 0.5) xml = xml.replace(old, changed);
      }
    } else if (operation === 4) xml = replaceProperties(random, xml);
    else if (operation === 5) xml = insertText(random, xml);
    else {
      // A page may be its own ancestor: a parent is any page.
      const ids = Array.from(xml.matchAll(/<odePageId>([^<]*)/g), ([, id]) => id!);
      if (ids.length) xml = xml.replace("<odeParentPageId>", (tag) => tag + random.choice(ids));
    }
  }
  return xml;
}

const UNSAFE = ["../evil.txt", "/abs.txt", "a/../../b", "c:\\x", "x/../../content.xml", "\\\\server\\x"];

async function mutatePackage(random: Random, data: Bytes): Promise<Bytes> {
  if (!data.length) return data; // an earlier truncation left nothing to mutate
  const operation = random.below(10);
  if (operation === 0) {
    const changed = data.slice();
    for (let left = random.between(1, 20); left > 0; left--) changed[random.below(data.length)] = random.below(256);
    return changed;
  }
  if (operation === 1) return data.slice(0, random.below(data.length));
  let entries: { name: string; data: Bytes }[];
  try {
    entries = await Promise.all(
      listEntries(data, 10_000).map(async (e) => ({ name: e.name, data: await readEntry(data, e, 2 ** 26) })),
    );
  } catch (error) {
    if (error instanceof ElpxError) return data; // an earlier mutation broke the ZIP: keep it broken
    throw error;
  }
  if (operation === 2) return zip([...entries, { name: random.choice(UNSAFE), data: "x" }]);
  if (operation === 3) {
    const inner = { name: "inner.elpx", data };
    return zip(random.next() < 0.5 ? [inner] : [inner, { name: "inner2.elpx", data }]);
  }
  if (operation === 4) return zip(entries.map((entry) => ({ ...entry, name: `wrapper/${entry.name}` })));
  return zip(
    entries.map((entry) => {
      if (!entry.name.endsWith("content.xml")) return entry;
      const xml = Buffer.from(entry.data).toString("latin1");
      return { ...entry, data: toBytes(mutateXml(random, xml, operation >= 6)) };
    }),
  );
}

export interface FuzzCase {
  data: Bytes;
  options: Options;
}

export async function buildCase(seed: number, n: number, packages: readonly Bytes[]): Promise<FuzzCase> {
  const random = new Random(`${seed}:${n}`);
  let data = random.choice(packages);
  for (let left = random.between(1, 3); left > 0; left--) data = await mutatePackage(random, data);
  // With a scope the prompt is built even when nothing is declared. XXXX99 has no criteria: there is no prompt.
  const options = {
    resourceType: random.choice(["auto", "oa", "sa"]),
    glossary: random.choice([null, "general"]),
    scope: random.choice([[], ["SBIG01"], ["XXXX99"]]),
  };
  return { data, options };
}

export interface Checker {
  readPackage: (data: Bytes) => Promise<Package>;
  check: typeof check;
}

/** Throws when the contract breaks; otherwise, whether the package was read. */
export async function verify(
  { data, options }: FuzzCase,
  curriculum: Curriculum,
  core: Checker = { readPackage, check },
): Promise<"read" | "refused"> {
  const conforms = (value: unknown) => {
    const errors = reportErrors(value);
    if (errors.length) throw new Error(`it does not follow the schema: ${errors.slice(0, 3).join("; ")}`);
  };
  let pkg: Package;
  try {
    pkg = await core.readPackage(data);
  } catch (error) {
    if (!(error instanceof ElpxError)) throw error;
    conforms({ error: { code: error.code, message: error.message } });
    return "refused";
  }
  // Compared as text, key order included.
  const report = core.check(pkg, curriculum, options);
  if (JSON.stringify(report) !== JSON.stringify(core.check(pkg, curriculum, options))) {
    throw new Error("check() is not deterministic");
  }
  conforms(JSON.parse(JSON.stringify(report)));
  render(report);
  buildPrompt(pkg, report, curriculum);
  return "read";
}
