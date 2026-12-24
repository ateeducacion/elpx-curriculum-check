/**
 * SA-010: what the teacher's grading tools (rubrics, checklists, rating scales) value, against their criterion. Never a
 * FAIL. A tool that learners see, or one of self or peer assessment, is formative and never read.
 */
import type { Curriculum } from "../curriculum.ts";
import type { Idevice, Package } from "../elpx.ts";
import { plainText, type Table, tables } from "../html-text.ts";
import { casefold, collapse, cutAtSpace, fold, length, norm, rx, slice, strip, whole } from "../py.ts";
import type { Rubric, Rubrics } from "../rubrics.ts";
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
  namesOf,
  type Paragraph,
  plainPunctuation,
  type RubricTable,
  rubricTable,
  OTHER_TOOLS,
  TOOL_FIRST,
  TOOL_NAMES,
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
  /** The heading of its part of the page, which may name the teacher's assessment too. */
  section: string;
  /** Where the tool says its criterion: title, block name and what is over its rows. */
  about: string;
  rows: Row[];
  /** What else its table says: a merged or loose cell, the corner of the header, a level with more than its name. */
  rest: string[];
}

/** Each one is a result with its page: a file with thousands would write a report of gigabytes. */
const MAX_TOOLS = 100;
const RUBRIC = rx("\\brubricas?\\b");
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
/** They also grade activities or materials: alone they do not make a table a tool. */
const GENERIC_LEVEL = rx(whole("si|no|basico|medio|alto|bajo|avanzado"));
/** Only the start: the name of a level is short, and trimming a long untrusted text could take quadratic time. */
const bare = (text: string) => collapse(fold(slice(text, 80)).replace(AROUND, ""));

function isLevelRow(cells: readonly string[]): boolean {
  const levels = cells.filter((cell) => LEVEL.test(bare(cell))).length;
  // Beside the name of the row there may be one more column, such as its weight.
  return levels >= 2 && levels >= cells.length - 2;
}

const namesLevels = (cells: readonly string[]) =>
  isLevelRow(cells) && cells.some((cell) => LEVEL.test(bare(cell)) && !GENERIC_LEVEL.test(bare(cell)));
const notLevels = (texts: readonly string[]) => texts.filter((text) => text && !LEVEL.test(bare(text)));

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

/** The names of the levels of the official rubrics: nobody writes all of them as descriptors. */
const OFFICIAL_LEVELS = ["insuficiente", "suficiente", "notable", "sobresaliente"];
const namesOfficialLevels = (cells: readonly string[]) =>
  OFFICIAL_LEVELS.every((level) => cells.some((cell) => bare(cell).startsWith(level)));

/** Where the header is: the first row of levels, unless it names what it values and the row above heads it. */
function headerIndex(rows: readonly string[][]): number {
  const first = rows.findIndex(isLevelRow);
  const [row, above] = [rows[first], rows[first - 1]];
  const isNamed = row?.[0] && !LEVEL.test(bare(row[0])) && !namesOfficialLevels(row);
  return isNamed && above?.length === row.length ? first - 1 : first;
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
function tableRows({ rows }: Table): { rows: Row[]; over: string[]; rest: string[] } {
  const found: Row[] = [];
  const over: string[] = [];
  const rest: string[] = [];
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
      rest.push(...cells);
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
    } else rest.push(...cells);
  }
  return { rows: found, over, rest: notLevels([...over, ...rest]) };
}

const isWritten = ({ name, cells }: Row) => Boolean(name) || cells.some(Boolean);
const isToolName = (text: string) => TOOL_FIRST.test(strip(fold(text)).replace(/^(?:el|la|los|las|una?) /, ""));

function fromTable(idevice: Idevice, table: Table): Tool | null {
  const { heading, section, caption } = table;
  const title =
    [caption, heading, section].find(isToolName) ?? (TOOLS.test(fold(idevice.blockName)) ? idevice.blockName : "");
  const hasLevels = table.rows.some(namesLevels);
  if (!hasLevels && !title && !TOOL_OR_SELF.has(idevice.type)) return null;
  if (!hasLevels && table.rows[0]?.some((cell) => PLAN_COLUMN.test(fold(cell)))) return null;
  const { rows, over, rest } = tableRows(table);
  const about = [caption, heading, idevice.blockName, ...over].join(" · ");
  return {
    idevice,
    title: title || caption || idevice.blockName,
    isRubric: !OTHER_TOOLS.test(fold(title)),
    section,
    about,
    rows,
    rest,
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
  // A name with no descriptors is text all the same.
  const rest = table ? notLevels([...table.scores, ...table.categories.slice(rows.length)].map(textOf)) : [];
  return { idevice, title: title || idevice.blockName, isRubric: table !== null, section: "", about, rows, rest };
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

/** «Evaluación y autoevaluación»: the page or its part may also have what the teacher grades with. */
const TEACHERS = rx("(?<!-)\\b(?:hetero)?evaluacion\\b|\\bcalifica");
const isFormativePart = (name: string) => mentionsSelfOrPeer(name) && !TEACHERS.test(fold(name));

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
  const byId = new Map(pkg.pages.map((page) => [page.pageId, page]));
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
      if (mentionsSelfOrPeer(tool.about) || [tool.section, ...namesOf(idevice, byId)].some(isFormativePart)) {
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
const codesIn = (text: string) => [...new Set(Array.from(text.matchAll(CODE), ([code]) => code))];

/** What a tool is for, «rúbrica de la maqueta»; not «rúbrica del criterio», nor of a code. */
const ARTICLE = "(?:el|la|los|las|su|sus|un|una)";
const SUBJECT = rx(
  `(?:${TOOL_NAMES}) (?:del?|para) (?:${ARTICLE} )?(?!${ARTICLE}\\b|criterio|evalua|califica|valora|lomloe|consejeria|\\w*\\d)(\\w+)`,
  "g",
);
const subjectsIn = (folded: string) => Array.from(folded.matchAll(SUBJECT), ([, subject]) => subject!);

/** What a paragraph of the guide says of a tool. */
interface Mention {
  isRubric: boolean;
  isOther: boolean;
  isOfficial: boolean;
  codes: string[];
  subjects: string[];
}

/** Once for the whole guide: it may be long, and the tools many. */
function mentionsIn(texts: readonly Paragraph[]): Mention[] {
  return texts.flatMap(([{ type }, text]) => {
    const folded = fold(text);
    if (type === "lomloe" || !TOOLS.test(folded)) return [];
    const [isRubric, isOther] = [RUBRIC.test(folded), OTHER_TOOLS.test(folded)];
    const mention = { isRubric, isOther, isOfficial: claimsOfficial(text), codes: codesIn(text) };
    return mention.isOfficial || mention.codes.length ? [{ ...mention, subjects: subjectsIn(folded) }] : [];
  });
}

/** Those that may be of a tool: a rubric «del cuaderno» is not that «de la maqueta». */
function mentionsOf(tool: Tool, mentions: readonly Mention[]): Mention[] {
  const own = subjectsIn(fold(tool.title));
  return mentions.filter(
    ({ isRubric, isOther, subjects }) =>
      (tool.isRubric ? isRubric : isOther) &&
      (!own.length || !subjects.length || own.some((subject) => subjects.includes(subject))),
  );
}

interface ToolCriteria {
  codes: string[];
  /** Several are possible, and nothing says which. */
  isAmbiguous: boolean;
}

/** The criteria a tool may be for: those it names, those the guide says of it, or all the declared ones. */
function criteriaOf(tool: Tool, mentions: readonly Mention[], criteria: readonly string[]): ToolCriteria {
  const own = codesIn([tool.section, tool.about, ...tool.rest, ...tool.rows.map(({ name }) => name)].join(" · "));
  if (own.length) return { codes: own, isAmbiguous: false };
  const told = new Set(mentions.flatMap(({ codes }) => codes));
  const codes = told.size ? [...told] : [...criteria];
  return { codes, isAmbiguous: codes.length > 1 };
}

/** «Distinta de la oficial», «alineada con la LOMLOE», «consulta las rúbricas oficiales»: it speaks of another one. */
const OTHER = "distint|diferent|difier|sustitu|consult|compar|aline|concret";
/** «La rúbrica LOMLOE Canarias del criterio», «es la rúbrica oficial»; not one adapted from it, nor a denial. */
const OFFICIAL = rx(
  `\\brubricas?(?: (?!no\\b|rubrica|adapta|basad|inspirad|modific|simplific|version|curricul|ley\\b|norma|marco|${OTHER})\\w+){0,4}? (?:lomloe|oficial(?:es)?|de la consejeria)\\b(?!(?: \\w+){0,3}? (?:adaptad|modificad|simplificad))`,
  "g",
);
const NOT_OFFICIAL = rx(
  `\\b(?:no|ni|sin|tampoco|adapta\\w*|basad\\w*|inspirad\\w*|version|partir|modific\\w*|simplific\\w*|(?:${OTHER})\\w*)(?: \\w+){0,4} $`,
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

const INVISIBLE = /[\u200B-\u200D\u2060\uFEFF]/g;
/** The number of a criterion in its subject and course: «6.1» in SBIG01CE6.1. */
const numberOf = (code: string) => code.slice(code.lastIndexOf("CE") + 2);

/**
 * A descriptor without what the editor or a copy changes and nobody reads: case, spaces, quotes and final period. Apart,
 * the number that some official rubrics write before each one: it only counts for nothing if it is the criterion's own.
 */
function descriptorKey(text: string): { key: string; number: string } {
  const key = plainPunctuation(casefold(norm(text.replace(INVISIBLE, ""))));
  const [start = "", number = ""] = /^(\d+\.\d+)(?:\.(?!\d))? ?/.exec(key) ?? [];
  return { key: key.slice(start.length), number };
}
const isOwn = (number: string, code: string) => !number || number === numberOf(code);
/** «Criterio 6.1»: the number of a label. A long text says itself what it is, and an official table has one misnumbered. */
const NUMBER = rx("^\\W*(?:criterio (?:de evaluacion )?)?(\\d+\\.\\d+)");
const numberIn = (text: string) => (wordsOf(text).length > 3 ? "" : (NUMBER.exec(fold(text))?.[1] ?? ""));

/** The criteria of a tool that a row may be for: those its name says, or all. */
function codesOfRow({ name }: Row, codes: readonly string[]): readonly string[] {
  const named = codesIn(name);
  return named.length
    ? codes.filter((code) => named.includes(code))
    : codes.filter((code) => isOwn(numberIn(name), code));
}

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

/** The descriptors of a row in the order of the official levels, whatever the order of its columns, and their numbers. */
function rowKey({ levels, cells }: Row, official: readonly string[]): { key: string; numbers: string[] } | null {
  if (cells.length !== official.length || levels.length !== official.length) return null;
  const ordered: { key: string; number: string }[] = [];
  for (const [n, label] of levels.entries()) {
    const index = levelIndex(label, official);
    if (index < 0 || ordered[index] !== undefined) return null;
    ordered[index] = descriptorKey(cells[n]!);
  }
  return { key: JSON.stringify(ordered.map(({ key }) => key)), numbers: ordered.map(({ number }) => number) };
}

/** Whether it has the descriptors of an official rubric, or most, in columns that cannot be told: a weight, no levels. */
function isLaidOutOtherwise({ rows, rest }: Tool, code: string, { levels, descriptors }: Rubric): boolean {
  if (rows.every((row) => rowKey(row, levels) !== null)) return false;
  const all = [...rest, ...rows.flatMap(({ cells }) => cells)].map(descriptorKey);
  const texts = new Set(all.filter(({ number }) => isOwn(number, code)).map(({ key }) => key));
  return descriptors.filter((text) => texts.has(descriptorKey(text).key)).length > descriptors.length / 2;
}

/** By their start: an official table says «adoptando» where the curriculum says «adoptar». */
const wordsOf = (text: string) => (fold(text).match(/[a-z]\w{2,}/g) ?? []).map((word) => word.slice(0, 6));
/** Words of the headings of an official table, besides those of its criterion, its competence, its subject and levels. */
const HEADINGS = `del los las una con por para que criterio criterios evaluacion competencia especifica descriptor descriptores
  operativo operativos aspecto aspectos indicador indicadores item items categoria categorias nivel niveles logro puntos
  rubrica rubricas oficial lomloe canarias curso ciclo primer segundo tercer cuarto quinto sexto educacion infantil primaria
  secundaria obligatoria eso bachillerato pdc`;
const DESCRIPTOR_CODE = rx(whole("(?:ccl|cp|stem|cd|cpsaa|cc|ce|ccec)\\d"));

const WEIGHT = rx("\\d ?%");

/** A text beside the official descriptors that is not a heading of theirs: it may change what they value. */
function textBeside(
  { rest }: Tool,
  codes: readonly string[],
  official: readonly Rubric[],
  nodes: Curriculum["nodes"],
): string | undefined {
  const about = codes.flatMap((code) => {
    const node = nodes[`crit:${code}`];
    return [
      code,
      node?.definition,
      nodes[node?.broader ?? ""]?.definition,
      nodes[node?.materia_curso ?? ""]?.prefLabel,
    ];
  });
  const words = new Set(
    [HEADINGS, ...about, ...official.flatMap(({ descriptors }) => descriptors)].flatMap((text) => wordsOf(text ?? "")),
  );
  return rest.find(
    (text) =>
      !codes.some((code) => isOwn(numberIn(text), code)) ||
      WEIGHT.test(text) ||
      wordsOf(text).some((word) => !words.has(word) && !DESCRIPTOR_CODE.test(word)),
  );
}

/** By vocabulary: outside Canarias its official rubrics say nothing, and a tool is not called one. */
const MESSAGES = {
  canarias: {
    unrelated: "La herramienta valora aspectos que no están en el criterio: ",
    unknown: "La herramienta valora aspectos que no suelen estar en un criterio: ",
    unreadable: "No se puede leer la herramienta de evaluación: no se sabe qué valora.",
    none: "No se ha podido leer en el recurso ninguna rúbrica o lista de cotejo del profesorado que comparar con el criterio.",
  },
  general: {
    unrelated: "La rúbrica o lista de cotejo valora aspectos que no están en el criterio: ",
    unknown: "La rúbrica o lista de cotejo valora aspectos que no suelen estar en un criterio: ",
    unreadable: "No se puede leer la rúbrica o lista de cotejo: no se sabe qué valora.",
    none: "No se ha podido leer en el recurso ninguna rúbrica o lista de cotejo del profesorado que comparar con el criterio.",
  },
} as const;
const OFFICIAL_TEXT = "Es la rúbrica oficial del criterio.";
const HAS_OFFICIAL = "Tiene los descriptores de la rúbrica oficial del criterio.";
const LAID_OUT_OTHERWISE =
  "Tiene descriptores de la rúbrica oficial, pero está dispuesta de otra forma y no se puede comparar con ella.";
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
  const mentions = mentionsIn(texts);
  const read = tools.map((tool) => {
    const about = mentionsOf(tool, mentions);
    const { codes, isAmbiguous } = criteriaOf(tool, about, criteria);
    // Who copies a rubric need not say whose it is: an official one of a declared criterion says it itself.
    const matches = tool.rows.map((row) => {
      const ofRow = codesOfRow(row, codes);
      return official.match(row).filter((code) => ofRow.includes(code));
    });
    const matched = matches.every((each) => each.length) ? [...new Set(matches.flat())] : [];
    const claims = about.filter(({ isOfficial }) => isOfficial).map((mention) => mention.codes);
    const isSure = !isAmbiguous || matched.length > 0;
    return { tool, codes: matched.length ? matched : codes, isAmbiguous: !isSure, matched, claims };
  });
  // What the guide calls official is the tool that is, if there is one; another tool beside it claims nothing.
  const proven = new Set(read.flatMap(({ matched }) => matched));
  const declared = new Set(criteria);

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
  for (const { tool, codes, isAmbiguous, matched, claims } of read) {
    const isKnown = codes.length > 0 && codes.every((code) => nodes[`crit:${code}`]?.definition);
    const allowedFor = (some: readonly string[]) => new Set(some.flatMap((code) => [...aspectsIn(code)]));
    const allowed = allowedFor(codes);
    const quotes = new Set(
      [
        ...tool.rows.map((row) => {
          const ofRow = codesOfRow(row, codes);
          return { texts: [row.name, ...row.cells], own: ofRow.length ? allowedFor(ofRow) : allowed };
        }),
        ...tool.rest.map((text) => ({ texts: [text], own: allowed })),
      ].flatMap(({ texts, own }) => texts.find((text) => unrelatedAspect(text, own) !== null) ?? []),
    );
    const ofCodes = codes.flatMap((code) => rubrics?.byCriterion.get(`crit:${code}`) ?? []);
    const hasOfficial = codes.length > 0 && ofCodes.length === codes.length;
    const undeclared = isAmbiguous ? [] : codes.filter((code) => !declared.has(code));
    const isComparable = !isAmbiguous && !undeclared.length;
    const isClaimed =
      glossary === "canarias" &&
      tool.isRubric &&
      !matched.length &&
      isComparable &&
      (claimsOfficial(`${tool.section} · ${tool.about}`) ||
        claims.some((said) =>
          said.length ? said.some((code) => codes.includes(code) && !proven.has(code)) : !proven.size,
        ));
    const isOtherwise =
      isComparable &&
      !matched.length &&
      hasOfficial &&
      codes.some((code, n) => isLaidOutOtherwise(tool, code, ofCodes[n]!));
    const beside = matched.length ? textBeside(tool, codes, ofCodes, nodes) : undefined;

    const parts: string[] = [];
    let status: Status = "REVIEW";
    if (matched.length) parts.push(quotes.size || beside ? HAS_OFFICIAL : OFFICIAL_TEXT);
    else if (undeclared.length)
      parts.push(`Corresponde a un criterio que el recurso no declara (${short(undeclared.join(", "), 80)}).`);
    else if (isOtherwise) parts.push(LAID_OUT_OTHERWISE);
    else if (isClaimed) parts.push(hasOfficial ? DIFFERS : NOT_COMPARED);
    if (quotes.size) {
      const quoted = [...quotes].slice(0, 3).map((quote) => `«${short(quote)}»`);
      parts.push(`${isKnown ? words.unrelated : words.unknown}${quoted.join(", ")}.`);
      if (!isKnown) parts.push(NO_CRITERION);
    } else if (beside) {
      parts.push(`Hay en ella otro texto que no se ha comparado: «${short(beside)}».`);
    } else if (matched.length) {
      status = "PASS";
    } else if (undeclared.length || isOtherwise) {
      parts.push(isKnown ? CHECK_ROWS : NO_CRITERION);
    } else if (!isKnown) {
      status = "UNKNOWN";
      parts.push(NO_CRITERION);
    } else if (isClaimed) {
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
    const key = JSON.stringify(rubric.descriptors.map((text) => descriptorKey(text).key));
    byKey.set(key, [...(byKey.get(key) ?? []), code]);
  }
  return {
    match(row: Row): string[] {
      const read = byKey.size ? rowKey(row, levels) : null;
      if (!read) return [];
      return (byKey.get(read.key) ?? []).filter((code) => read.numbers.every((number) => isOwn(number, code)));
    },
  };
}
