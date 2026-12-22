/**
 * SA-010: what the teacher's grading tools (rubrics, checklists, rating scales) value, against their criterion. Never a
 * FAIL. A tool that learners see, or one of self or peer assessment, is formative and never read.
 */
import type { Curriculum } from "../curriculum.ts";
import type { Idevice, Package } from "../elpx.ts";
import { plainText, type Table, tables } from "../html-text.ts";
import { casefold, collapse, cutAtSpace, fold, length, norm, rx, slice, strip, whole } from "../py.ts";
import type { Rubrics } from "../rubrics.ts";
import { type Aspect, aspectsOf, unrelatedAspect } from "./aspects.ts";
import { mentionsSelfOrPeer, SELF_OR_PEER_NOTE } from "./assessment.ts";
import { type Result, result, type Status, where } from "./result.ts";
import type { Glossary } from "./sa.ts";
import {
  clauses,
  gamesIn,
  guidePages,
  isGuideName,
  isTeacherAdvice,
  isTemplateGuidance,
  type Paragraph,
  plainPunctuation,
  type RubricTable,
  rubricTable,
  TOOL_FIRST,
  TOOL_OR_SELF,
  TOOLS,
} from "./text.ts";

export interface Row {
  name: string;
  /** The name of each level, and its descriptor. */
  levels: readonly string[];
  cells: readonly string[];
}
export interface Tool {
  idevice: Idevice;
  title: string;
  isRubric: boolean;
  /** Where the tool says its criterion: title, block name and what is over its rows. */
  about: string;
  rows: Row[];
}

/** Each one is a result with its page: a file with thousands would write a report of gigabytes. */
const MAX_TOOLS = 100;
const RUBRIC = rx("\\brubricas?\\b");
const NOT_A_RUBRIC = rx("\\blistas? de cotejo\\b|\\bescalas? de valoracion\\b|\\bdianas?\\b");
/** Columns of the tables of a guide that say how it is assessed or sequenced, and value nothing. */
const PLAN_COLUMN = rx("\\binstrumento|\\btecnica|\\bherramienta|\\bsesion|\\btemporalizacion\\b");
const AROUND = rx("^[\\W\\d_]+|[\\W\\d_]+(?![\\s\\S])", "g");
/** Usual names of the levels of achievement, whole and without numbers: «Excelente (9-10)», «Nivel 4», «Sí». */
const LEVEL = rx(
  whole(
    "(?:nivel )?(?:insuficiente|suficiente|(?:muy )?bien|notable|sobresaliente|excelente|(?:muy )?bueno|satisfactorio" +
      "|aceptable|adecuado|regular|mejorable|basico|medio|alto|bajo|avanzado|experto|aprendiz|iniciado|en proceso" +
      "|(?:no )?(?:conseguido|logrado|superado)|si|no|a veces|(?:casi )?(?:siempre|nunca))(?: ?/ ?bien)?|nivel",
  ),
);
/** Only the start: the name of a level is short, and trimming a long untrusted text could take quadratic time. */
const bare = (text: string) => collapse(fold(slice(text, 80)).replace(AROUND, ""));

function isLevelRow(cells: readonly string[]): boolean {
  const levels = cells.filter((cell) => LEVEL.test(bare(cell))).length;
  // Beside the name of the row there may be one more column, such as its weight.
  return levels >= 2 && levels >= cells.length - 2;
}

const textOf = (value: unknown) =>
  typeof value === "string" ? plainText(value) : typeof value === "number" ? String(value) : "";
const field = (value: unknown, key: string) =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>)[key] : undefined;

function rubricRows({ categories, scores, descriptions }: RubricTable): Row[] {
  const levels = scores.map(textOf);
  return descriptions.map((cells, n) => ({
    name: textOf(categories[n]),
    levels,
    cells: Array.isArray(cells) ? (cells as unknown[]).map((cell) => textOf(field(cell, "text"))) : [],
  }));
}

/** Where the header is: the first row of levels, unless it names what it values and the row above heads it. */
function headerIndex(rows: readonly string[][]): number {
  const first = rows.findIndex(isLevelRow);
  const [row, above] = [rows[first], rows[first - 1]];
  return row?.[0] && !LEVEL.test(bare(row[0])) && above?.length === row.length ? first - 1 : first;
}

/**
 * Whether a row is the header again: the same levels, or others under an empty corner. A row that names something is
 * not, though its descriptors be names of levels too: «Puntualidad | Nunca | A veces | Siempre».
 */
function isHeaderAgain(cells: readonly string[], levels: readonly string[]): boolean {
  if (!isLevelRow(cells)) return false;
  const isSame = cells.length === levels.length && cells.every((cell, n) => bare(cell) === bare(levels[n]!));
  return isSame || !cells[0];
}

/** Rows of a table: the header names the levels of those below it; a row with a single cell names the next one. */
function tableRows({ rows }: Table): { rows: Row[]; over: string[] } {
  const found: Row[] = [];
  const over: string[] = [];
  const first = headerIndex(rows);
  let levels: readonly string[] = [];
  let title = "";
  for (const [n, cells] of rows.entries()) {
    if (
      n === first ||
      (n > first && first >= 0 && isHeaderAgain(cells, levels)) ||
      (first < 0 && n === 0 && cells.length > 1)
    ) {
      levels = cells;
    } else if (cells.length === 1 && first >= 0) {
      title = cells[0]!;
      over.push(title);
    } else if (n > first) {
      // The corner over the names of the rows may be missing.
      const isNamed = cells.length > levels.length || !LEVEL.test(bare(levels[0]!));
      const named = cells.length > levels.length ? levels : levels.slice(1);
      found.push(
        isNamed ? { name: cells[0] ?? "", levels: named, cells: cells.slice(1) } : { name: title, levels, cells },
      );
    }
  }
  return { rows: found, over };
}

const isWritten = ({ name, cells }: Row) => Boolean(name) || cells.some(Boolean);
const isToolName = (text: string) => TOOL_FIRST.test(strip(fold(text)).replace(/^(?:el|la|los|las|una?) /, ""));

function fromTable(idevice: Idevice, table: Table): Tool | null {
  const { heading, caption } = table;
  const title = [caption, heading].find(isToolName) ?? (TOOLS.test(fold(idevice.blockName)) ? idevice.blockName : "");
  const hasLevels = table.rows.some(isLevelRow);
  if (!hasLevels && !title && !TOOL_OR_SELF.has(idevice.type)) return null;
  if (!hasLevels && table.rows[0]?.some((cell) => PLAN_COLUMN.test(fold(cell)))) return null;
  const { rows, over } = tableRows(table);
  const about = [caption, heading, idevice.blockName, ...over].join(" · ");
  return {
    idevice,
    title: title || caption || idevice.blockName,
    isRubric: !NOT_A_RUBRIC.test(fold(title)),
    about,
    rows,
  };
}

function fromGame(idevice: Idevice, game: Record<string, unknown>): Tool {
  const table = rubricTable(game);
  const items = Array.isArray(game["levels"]) ? (game["levels"] as unknown[]) : [];
  const rows = table
    ? rubricRows(table)
    : items.map((level) => ({ name: textOf(field(level, "item")), levels: [], cells: [] }));
  const title = textOf(table?.title || game["title"]);
  const about = `${title} · ${idevice.blockName}`;
  return { idevice, title: title || idevice.blockName, isRubric: table !== null, about, rows };
}

/** The tools of an iDevice: what it saves encoded, or the tables of its HTML, as older versions and texts have it. */
function* toolsOf(idevice: Idevice): Generator<Tool> {
  let isEncoded = false;
  if (TOOL_OR_SELF.has(idevice.type)) {
    for (const game of gamesIn(plainText(idevice.htmlView))) {
      isEncoded = true;
      yield fromGame(idevice, game);
    }
  }
  for (const table of isEncoded ? [] : tables(idevice.htmlView)) {
    const tool = fromTable(idevice, table);
    if (tool) yield tool;
  }
}

/**
 * The tools the teacher grades with: rubrics and checklists in teacher mode, and the tables of the guide or in teacher
 * mode with levels of achievement or called a tool. Those that cannot be read are told apart: they are not absent.
 */
export function gradingTools(pkg: Package): {
  tools: Tool[];
  unreadable: Idevice[];
  hasFormative: boolean;
  isCut: boolean;
} {
  const guide = guidePages(pkg);
  const tools: Tool[] = [];
  const unreadable: Idevice[] = [];
  let hasFormative = false;
  for (const idevice of pkg.idevices) {
    const isGuide = idevice.learnerVisible && (guide.has(idevice.pageId) || isGuideName(idevice.pageName));
    const isTool = TOOL_OR_SELF.has(idevice.type);
    if (!idevice.teacherOnly && (isTool || !isGuide)) continue;
    if (idevice.type === "lomloe" || isTeacherAdvice(idevice) || isTemplateGuidance(idevice)) continue;
    let isRead = false;
    let isEmpty = false;
    for (const { rows, ...tool } of toolsOf(idevice)) {
      const written = rows.filter(isWritten);
      isRead = true;
      if (mentionsSelfOrPeer(`${tool.title}. ${idevice.blockName}`)) {
        hasFormative = true;
        continue;
      }
      if (!written.length) {
        isEmpty = true;
        continue;
      }
      if (tools.length === MAX_TOOLS) return { tools, unreadable, hasFormative, isCut: true };
      tools.push({ ...tool, rows: written });
    }
    if ((isEmpty || (isTool && !isRead)) && unreadable.length < MAX_TOOLS) unreadable.push(idevice);
  }
  return { tools, unreadable, hasFormative, isCut: false };
}

const CODE = rx("\\b[A-Z0-9]+CE\\d+\\.\\d+", "g");

export interface ToolCriteria {
  codes: string[];
  /** Several are possible, and nothing says which. */
  isAmbiguous: boolean;
}

/** The declared criteria a tool may be for: those it names, those of the guide's text about such a tool, or all. */
export function criteriaOf(tool: Tool, texts: readonly Paragraph[], criteria: readonly string[]): ToolCriteria {
  const declared = new Set(criteria);
  const own = codesIn([tool.about, ...tool.rows.map(({ name }) => name)].join(" · "), declared);
  if (own.size) return { codes: [...own], isAmbiguous: false };
  const kind = tool.isRubric ? RUBRIC : NOT_A_RUBRIC;
  const told = new Set(texts.flatMap(([, text]) => (kind.test(fold(text)) ? [...codesIn(text, declared)] : [])));
  const codes = told.size ? [...told] : [...criteria];
  return { codes, isAmbiguous: codes.length > 1 };
}

const codesIn = (text: string, declared: ReadonlySet<string>) =>
  new Set(Array.from(text.matchAll(CODE), ([code]) => code).filter((code) => declared.has(code)));

/** «La rúbrica LOMLOE Canarias del criterio», «es la rúbrica oficial»; not one adapted from it, nor a denial. */
const OFFICIAL = rx(
  "\\brubricas?(?: (?!no\\b|rubrica|adapta|basad|inspirad|modific|simplific|version|curricul|ley\\b|norma|marco)\\w+){0,4}? (?:lomloe|oficial(?:es)?|de la consejeria)\\b(?!(?: \\w+){0,3}? (?:adaptad|modificad|simplificad))",
  "g",
);
const NOT_OFFICIAL = rx(
  "\\b(?:no|ni|sin|tampoco|adapta\\w*|basad\\w*|inspirad\\w*|version|partir|modific\\w*|simplific\\w*)(?: \\w+){0,4} $",
);

export function claimsOfficial(text: string): boolean {
  return clauses(text).some((clause) => {
    const folded = collapse(fold(clause));
    // A bounded slice before each mention keeps a long untrusted text linear.
    return Array.from(folded.matchAll(OFFICIAL), ({ index }) => folded.slice(Math.max(0, index - 80), index)).some(
      (before) => !NOT_OFFICIAL.test(before),
    );
  });
}

/** A descriptor without what the editor or a copy changes and nobody reads: case, spaces, quotes, final period. */
const descriptorKey = (text: string) => plainPunctuation(casefold(norm(text)));

/** Which official level a column is, by its name or its number from 1 to 4; -1 when it says neither. */
function levelIndex(label: string, official: readonly string[]): number {
  const [word = ""] = bare(label)
    .replace(/^nivel /, "")
    .split(/[^a-z]/);
  const named = official.findIndex((level) => fold(level).split("/").includes(word));
  if (named >= 0) return named;
  const number = /^\D*(\d)\D*$/.exec(label)?.[1];
  return number && Number(number) <= official.length ? Number(number) - 1 : -1;
}

/** The descriptors of a row in the order of the official levels, whatever the order of its columns. */
function rowKey({ levels, cells }: Row, official: readonly string[]): string | null {
  if (cells.length !== official.length || levels.length !== official.length) return null;
  const ordered: string[] = [];
  for (const [n, label] of levels.entries()) {
    const index = levelIndex(label, official);
    if (index < 0 || ordered[index] !== undefined) return null;
    ordered[index] = descriptorKey(cells[n]!);
  }
  return JSON.stringify(ordered);
}

/** By vocabulary: outside Canarias its official rubrics say nothing, and a tool is not called one. */
const MESSAGES = {
  canarias: {
    unrelated: "La herramienta valora aspectos que no están en el criterio: ",
    unknown: "La herramienta valora aspectos que no suelen estar en un criterio: ",
    unreadable: "No se puede leer la herramienta de evaluación: no se sabe qué valora.",
    none: "No hay en el recurso ninguna rúbrica o lista de cotejo del profesorado que comparar con el criterio.",
  },
  general: {
    unrelated: "La rúbrica o lista de cotejo valora aspectos que no están en el criterio: ",
    unknown: "La rúbrica o lista de cotejo valora aspectos que no suelen estar en un criterio: ",
    unreadable: "No se puede leer la rúbrica o lista de cotejo: no se sabe qué valora.",
    none: "No hay en el recurso ninguna rúbrica o lista de cotejo del profesorado que comparar con el criterio.",
  },
} as const;
const OFFICIAL_TEXT = "Es la rúbrica oficial del criterio.";
const DIFFERS = "La rúbrica no coincide con la oficial del criterio.";
const NOT_COMPARED =
  "Se dice que es la rúbrica oficial, pero no se dispone de la oficial del criterio para compararla.";
/** Teachers may put the official rubric into a tool of their own (Instrucciones 2026/2027, Segunda, 7): no error. */
const OWN = "Es una herramienta propia, que puede concretar la rúbrica oficial si cada fila valora el criterio.";
const NO_OFFICIAL = "No se dispone de la rúbrica oficial del criterio para compararla.";
const CHECK_ROWS = "No se han encontrado aspectos ajenos: comprueba que cada fila valora lo que describe el criterio.";
const NO_CRITERION = "No se conoce el texto del criterio, así que no se puede comparar con él.";

const short = (text: string, max = 160) => (length(text) <= max ? text : `${cutAtSpace(text, max)} […]`);

export interface ToolContext {
  criteria: readonly string[];
  nodes: Curriculum["nodes"];
  rubrics: Rubrics | null;
  glossary: Glossary;
  /** What to add when the resource has self or peer assessment. */
  note: string;
}

/** SA-010, one result per tool. The texts are the teacher's: without self or peer assessment nor recommendations. */
export function checkTools(pkg: Package, texts: readonly Paragraph[], context: ToolContext): Result[] {
  const { criteria, nodes, glossary, note } = context;
  const words = MESSAGES[glossary];
  const rubrics = glossary === "canarias" ? context.rubrics : null;
  const { tools, unreadable, hasFormative, isCut } = gradingTools(pkg);
  const answer = (status: Status, message: string, idevices: Idevice[] = [], target: string | null = null) =>
    result("SA-010", status, target, message, where(idevices));
  const results = unreadable.map((idevice) => answer("UNKNOWN", words.unreadable, [idevice]));
  if (isCut) results.push(answer("UNKNOWN", `Hay más de ${MAX_TOOLS} herramientas: solo se revisan las primeras.`));
  if (!tools.length && !results.length)
    return [answer("NOT_APPLICABLE", words.none + (hasFormative ? SELF_OR_PEER_NOTE : note))];

  const official = officialRows(criteria, rubrics);
  const guide = texts.filter(([{ type }]) => type !== "lomloe");
  const read = tools.map((tool) => {
    const { codes, isAmbiguous } = criteriaOf(tool, guide, criteria);
    // Who copies a rubric need not say whose it is: an official one of a declared criterion says it itself.
    const matches = tool.rows.map((row) => official.match(row).filter((code) => codes.includes(code)));
    const matched = matches.every((each) => each.length) ? [...new Set(matches.flat())] : [];
    return { tool, codes: matched.length ? matched : codes, isAmbiguous: isAmbiguous && !matched.length, matched };
  });
  // What the guide calls official is the tool that is, if there is one; another tool beside it claims nothing.
  const proven = new Set(read.flatMap(({ matched }) => matched));
  const declared = new Set(criteria);
  const claims = guide.filter(([, text]) => claimsOfficial(text)).map(([, text]) => [...codesIn(text, declared)]);
  const claimed = new Set(claims.flat().filter((code) => !proven.has(code)));
  const isAnyClaimed = !proven.size && claims.some((codes) => !codes.length);

  const known = new Map<string, Set<Aspect>>();
  const aspectsIn = (code: string) => {
    let aspects = known.get(code);
    if (!aspects) {
      aspects = aspectsOf(
        nodes[`crit:${code}`]?.definition ?? "",
        rubrics?.byCriterion.get(`crit:${code}`)?.descriptors,
      );
      known.set(code, aspects);
    }
    return aspects;
  };
  for (const { tool, codes, isAmbiguous, matched } of read) {
    const isKnown = codes.length > 0 && codes.every((code) => nodes[`crit:${code}`]?.definition);
    const allowed = new Set(codes.flatMap((code) => [...aspectsIn(code)]));
    const quotes = new Set(tool.rows.flatMap((row) => unrelatedText(row, allowed) ?? []));
    const hasOfficial = codes.length > 0 && codes.every((code) => rubrics?.byCriterion.has(`crit:${code}`));
    const isClaimed =
      glossary === "canarias" &&
      tool.isRubric &&
      !matched.length &&
      (claimsOfficial(tool.about) || isAnyClaimed || codes.some((code) => claimed.has(code)));

    const parts: string[] = [];
    let status: Status = "REVIEW";
    if (matched.length) parts.push(OFFICIAL_TEXT);
    else if (isClaimed && !isAmbiguous) parts.push(hasOfficial ? DIFFERS : NOT_COMPARED);
    if (quotes.size) {
      const quoted = [...quotes].slice(0, 3).map((quote) => `«${short(quote)}»`);
      parts.push(`${isKnown ? words.unrelated : words.unknown}${quoted.join(", ")}.`);
      if (!isKnown) parts.push(NO_CRITERION);
    } else if (matched.length) {
      status = "PASS";
    } else if (!isKnown) {
      status = "UNKNOWN";
      parts.push(NO_CRITERION);
    } else if (isClaimed && !isAmbiguous) {
      if (!hasOfficial) status = "UNKNOWN";
    } else {
      if (glossary === "canarias" && !isAmbiguous) parts.push(hasOfficial ? OWN : NO_OFFICIAL);
      parts.push(CHECK_ROWS);
    }
    if (isAmbiguous) {
      const names = `${codes.slice(0, 3).join(", ")}${codes.length > 3 ? "…" : ""}`;
      parts.push(`No consta a qué criterio corresponde (${short(names, 80)}): indícalo en su título o en la guía.`);
    }
    if (tool.title) parts.push(`Título: «${short(tool.title)}».`);
    const target = codes.length === 1 ? `crit:${codes[0]}` : null;
    results.push(answer(status, parts.join(" "), [tool.idevice], target));
  }
  return results;
}

/** Finds the declared criteria whose official rubric a row is. */
function officialRows(criteria: readonly string[], rubrics: Rubrics | null) {
  const byKey = new Map<string, string[]>();
  let levels: readonly string[] = [];
  for (const code of criteria) {
    const rubric = rubrics?.byCriterion.get(`crit:${code}`);
    if (!rubric) continue;
    levels = rubric.levels;
    const key = JSON.stringify(rubric.descriptors.map(descriptorKey));
    byKey.set(key, [...(byKey.get(key) ?? []), code]);
  }
  return { match: (row: Row) => (byKey.size && byKey.get(rowKey(row, levels) ?? "")) || [] };
}

/** The name of the row, or its first descriptor, that values something else. */
function unrelatedText({ name, cells }: Row, allowed: ReadonlySet<Aspect>): string | undefined {
  return [name, ...cells].find((text) => unrelatedAspect(text, allowed) !== null);
}
