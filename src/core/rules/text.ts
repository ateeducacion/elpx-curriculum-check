/** What a package says: its texts, encoded games included, and which of them are the author's and not the template's. */
import type { Idevice, Package, Page } from "../elpx.ts";
import { gameTexts, plainText, textBlocks } from "../html-text.ts";
import { loadJson } from "../json.ts";
import { casefold, collapse, fold, length, rx, split, strip, whole } from "../py.ts";

const ACTIVITY = new Set([
  // Assessment and tracking (except checklist, rubric and progress-report)
  ...["adaptative-quiz", "form", "guess", "interactive-video", "quick-questions"],
  ...["quick-questions-multiple-choice", "quick-questions-video", "select-media-files", "trueorfalse"],
  // Games
  ...["az-quiz-game", "challenge", "crossword", "discover", "hidden-image", "padlock", "puzzle", "trivial"],
  "word-search",
  // Interactive activities (except beforeafter and flipcards)
  ...["classify", "complete", "dragdrop", "identify", "relate", "scrambled-list", "sort"],
  // Science
  ...["mathematicaloperations", "mathproblems"],
]);
export const TOOL_OR_SELF = new Set(["checklist", "rubric"]);
/** What teachers use to value what learners produce, on lowercase text without accents. */
const OTHER_TOOL_NAMES = "\\blistas? de cotejo\\b|\\bescalas? de valoracion\\b|\\bdianas?\\b";
export const TOOL_NAMES = `\\brubricas?\\b|${OTHER_TOOL_NAMES}`;
export const OTHER_TOOLS = rx(OTHER_TOOL_NAMES);
export const TOOLS = rx(TOOL_NAMES);
export const TOOL_FIRST = rx(`^(?:${TOOL_NAMES})`);
const INFORMATIVE = new Set([
  // Information and presentation (except casestudy)
  ...["digcompedu", "download-source-file", "example", "external-website", "file-attachment", "image-gallery"],
  ...["lomloe", "magnifier", "map", "markdown-text", "slide", "text", "three-d-viewer", "three-sixty-viewer"],
  "udl-content",
  // Viewers and simulations, and a before/after slider
  ...["3dmol", "periodic-table", "electrical-circuits", "beforeafter"],
]);

export type ActivityKind =
  "actividad" | "autoevaluacion" | "herramienta" | "seguimiento" | "informativo" | "sin_interpretar";

/** Classify an iDevice by its role and teacher-only visibility. */
export function activityKind({ type, teacherOnly }: Idevice): ActivityKind {
  if (ACTIVITY.has(type)) return "actividad";
  if (TOOL_OR_SELF.has(type)) return teacherOnly ? "herramienta" : "autoevaluacion";
  if (type === "progress-report") return "seguimiento";
  return INFORMATIVE.has(type) ? "informativo" : "sin_interpretar";
}

export const TEMPLATE_HINT = rx(
  "borrar antes de publicar|si la propuesta del rea lo requiere|ejemplo de redaccion|\\(borrar\\b" +
    "|eliminar o duplicar tantas veces como sea necesario|\\bescribir aqui\\b",
);
const TEMPLATE_ADVICE = rx("\\brecomendaciones para el profesorado\\b");
/**
 * The template's example text and instructions inside «Recomendaciones para el profesorado», beyond the hints above.
 * Whole units after normalization, never partial matches: a sentence of the author that starts like one is kept.
 */
const TEMPLATE_ADVICE_UNITS = new Set([
  "completar con propuestas o sugerencias para sacar el maximo partido al contenido de la caja que se presenta a " +
    "continuacion",
  "se recomienda...",
  "si se lleva al aula, el alumnado podra...",
  "aqui tambien se incluyen las alternativas que necesiten la organizacion del docente, no en las cajas del alumnado",
  "hacerlo con el cuerpo, con papelitos, sin ordenador...",
  'esta caja visible solo en modo docente ("visible en la exportacion", "visible solo en modo docente" y "permite ' +
    'minimizar/mostrar contenido")',
  "colocarla justo antes del idevice al que se refiere o borrarla si no hace falta",
  "se recomienda dedicar unos minutos al final del recurso a crear una actividad de metacognicion, mediante el " +
    'idevice "lista de comprobacion"',
  "no es una prueba ni recoge calificacion",
]);
/** TPL-001. Phrases only the template's indications use: they count anywhere in the text. */
export const TEMPLATE_NOTE = rx(
  "borrar antes de publicar|si la propuesta del rea lo requiere|\\(borrar\\)" +
    "|eliminar o duplicar tantas veces como sea necesario|ejemplo de redaccion \\(pulsa la papelera" +
    "|subtitulo que concreta o matiza la propuesta|\\b(?:elimina|borra)r? este mensaje\\b",
);
/** TPL-001. Placeholders left unchanged: they count only as a whole paragraph, cover line or block title. */
export const TEMPLATE_PLACEHOLDER = rx(
  whole(
    "titulo de la (?:caja de informacion|actividad)(?: \\d+)?|area, materia o ambito|nivel/ciclo/curso y etapa" +
      "|escribir aqui (?:la justificacion del rea|la informacion para el (?:alumnado|profesorado)" +
      "|el enfoque metodologico del rea)\\.?",
  ),
);

/** Whether the block is the template's «Recomendaciones para el profesorado». */
export function isTeacherAdvice(idevice: Idevice): boolean {
  return TEMPLATE_ADVICE.test(collapse(fold(idevice.blockName)));
}

const SPACE_BEFORE_DOTS = rx("\\s+\\.\\.\\.", "g");

/** One kind of quotes, dashes and ellipses, and no final period. */
export function plainPunctuation(unit: string): string {
  const text = unit
    .replaceAll("…", "...")
    .replace(SPACE_BEFORE_DOTS, "...")
    .replace(/[«»“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[–—]/g, "-");
  return text.endsWith(".") && !text.endsWith("...") ? strip(text.slice(0, -1)) : text;
}

/** A text unit normalized for comparing it with the template's known units. */
function adviceKey(unit: string): string {
  return plainPunctuation(collapse(fold(unit)));
}

/** Whether a text unit is the template's own: an indication, a note to delete or a placeholder unchanged. */
function isTemplateText(unit: string): boolean {
  const folded = collapse(fold(unit));
  return !folded || [TEMPLATE_HINT, TEMPLATE_PLACEHOLDER, TEMPLATE_NOTE].some((pattern) => pattern.test(folded));
}

/** Also for the example text the template brings inside its teacher recommendations. */
function isAdviceTemplateText(unit: string): boolean {
  return isTemplateText(unit) || TEMPLATE_ADVICE_UNITS.has(adviceKey(unit));
}

/** The author's own units of a teacher-recommendations block, without the template's text. */
export function adviceText(idevice: Idevice): string[] {
  if (!isTeacherAdvice(idevice)) return [];
  return textBlocks(idevice.htmlView, { splitBreaks: true }).filter((unit) => !isAdviceTemplateText(unit));
}

/** Plain text of the iDevice that is the author's: in teacher recommendations, only its own units. */
export function ownText(idevice: Idevice): string {
  if (isTeacherAdvice(idevice)) return adviceText(idevice).join(" ");
  return isTemplateGuidance(idevice) ? "" : plainText(idevice.htmlView);
}

/** Text units of the iDevice that are the author's. */
export function ownUnits(idevice: Idevice): string[] {
  if (isTeacherAdvice(idevice)) return adviceText(idevice);
  return isTemplateGuidance(idevice) ? [] : textBlocks(idevice.htmlView, { splitBreaks: true });
}

/**
 * What the official template brings for its author to delete or to write, never content of the resource: its guidance
 * boxes, its «Recomendaciones para el profesorado» while they keep the template's text, and its checklist with the
 * statements unwritten.
 */
export function isTemplateGuidance(idevice: Idevice): boolean {
  if (isTeacherAdvice(idevice)) return !adviceText(idevice).length;
  return TEMPLATE_HINT.test(fold(plainText(idevice.htmlView))) || isUnwrittenChecklist(idevice);
}

const GUIDE = rx("\\bguia\\b");

/** Whether a page or its name is the guide's. */
export function isGuideName(name: string): boolean {
  return GUIDE.test(fold(name));
}

/** Ids of the guide's page and its subpages («Evaluación», «Recursos»): about the resource, not for learners. */
export function guidePages({ pages }: Package): Set<string> {
  const byId = new Map(pages.map((page) => [page.pageId, page]));
  // What is known of each page, so that a chain of thousands is climbed once, and without recursion.
  const known = new Map<string, boolean>();
  function inGuide(start: string): boolean {
    const path: string[] = [];
    let id = start;
    for (let page = byId.get(id); page && !known.has(id); page = byId.get(id)) {
      path.push(id);
      const named = isGuideName(page.name);
      known.set(id, named); // also what ends a cycle
      if (!named) id = page.parentId;
    }
    const found = known.get(id) ?? false;
    for (const each of path) known.set(each, found);
    return found;
  }
  return new Set(pages.filter((page) => isGuideName(page.name) || inGuide(page.parentId)).map((page) => page.pageId));
}

/** Names of the iDevice's page and block, and of the pages above it. */
export function* namesOf(idevice: Idevice, byId: ReadonlyMap<string, Page>): Generator<string> {
  yield idevice.pageName;
  yield idevice.blockName;
  const seen = new Set([idevice.pageId]);
  let page = byId.get(idevice.pageId);
  while (page && !seen.has(page.parentId)) {
    page = byId.get(page.parentId);
    if (!page) return;
    seen.add(page.pageId);
    yield page.name;
  }
}

/** JSON keys whose strings an iDevice shows as content, not metadata, configuration or interface text. */
const CONTENT_KEYS = new Set(
  (
    "texttextarea datagame question questions questionsgame item items statement statements instruction instructions " +
    "exegameinstructions feedback suggestion answer answers option options content html description criterion " +
    "criteria descriptor descriptors rubric text"
  ).split(" "),
);
/** Branches that hold configuration, metadata or interface text, even when a key inside is called «description». */
const NON_CONTENT_KEYS = new Set(
  "configuration config settings metadata meta msgs messages ideviceid fabric".split(" "),
);

/** How the data of the games call theirs, too: «quextion» is a question, and in a trivial, «q» and its options, «o». */
const GAME_KEYS = new Set([
  ...CONTENT_KEYS,
  ...(
    "wordsgame selectsgame phrasesgame cardsgame puzzlesgame challengesgame temas nombrestemas cards data groups clues " +
    "points map pts slides quextion q o definition wording clue etext etextbk texttext subtitle footer"
  ).split(" "),
]);

/** A key that names content an iDevice shows: the known ones, and padlock fields except its messages. */
function isContentKey(name: string, keys: ReadonlySet<string>): boolean {
  return keys.has(name) || (name.startsWith("candado") && !name.includes("msg"));
}

/** Strings under a key that names content an iDevice shows; metadata and unknown branches are left out. */
export function* jsonContent(data: unknown, key = "", keys = CONTENT_KEYS): Generator<string> {
  if (typeof data === "string") {
    if (isContentKey(key, keys)) yield data;
  } else if (Array.isArray(data)) {
    for (const value of data) yield* jsonContent(value, key, keys);
  } else if (typeof data === "object" && data !== null) {
    for (const [original, value] of Object.entries(data)) {
      const name = casefold(original);
      if (NON_CONTENT_KEYS.has(name)) continue;
      // «levels» holds content below it, but its own strings are not.
      if (isContentKey(name, keys) || name === "levels") yield* jsonContent(value, name, keys);
    }
  }
}

/** Two %XX escapes in a row: an encoded payload, not a short text such as "%" or "%15". */
const ENCODED_BLOB = /^(?:%[0-9A-Fa-f]{2}){2}/;
/** Two of them anywhere: the instructions of a rubric or the author of a GeoGebra activity, which are only escaped. */
const ESCAPED = /^(?!https?:)\S*?%[0-9A-F]{2}\S*?%[0-9A-F]{2}/i;
/** Text that eXeLearning saves encoded: a single word, but neither a web address nor a short text such as «%15». */
export const isEncoded = (text: string): boolean => !text.includes(" ") && ESCAPED.test(text);
/** Encoded, a question about an electrical circuit takes some 70,000 with its drawing, and an official rubric, more. */
const MAX_GAME_CHARACTERS = 1_000_000;
/** How «{» starts a payload that eXeLearning only escapes: with the key, it starts otherwise. */
const PLAIN_JSON = /^%7B/i;
/**
 * The template's «Lista de comprobación» as it comes: statements to write, «Sé ... (aprendizaje 1 del bloque).», and
 * one it brings written, «Sé explicar cómo lo he conseguido.». On folded text, spaces collapsed.
 */
const UNWRITTEN = "se (?:\\.{3}|…) \\(aprendizaje \\d+ del bloque\\)\\.?";
const UNWRITTEN_STATEMENT = rx(whole(UNWRITTEN));
const TEMPLATE_STATEMENT = rx(whole(`${UNWRITTEN}|se explicar como lo he conseguido\\.?`));

/** What eXeLearning's decrypt() gives: JavaScript's unescape(), with each unit XOR 146. Without the key, unescape(). */
function unescaped(encoded: string, key: number): string {
  return encoded
    .replace(/%u([0-9A-Fa-f]{4})|%([0-9A-Fa-f]{2})|[^]/gu, (character, long?: string, short?: string) => {
      const code = long ?? short;
      return String.fromCodePoint((code ? Number.parseInt(code, 16) : character.codePointAt(0)!) ^ key);
    })
    .toWellFormed();
}

/** The JSON of a game. A rubric has no key, and nine kinds of games, such as the trivial, are not encoded at all. */
function gameText(saved: string): string {
  if (saved.startsWith("{")) return saved;
  return length(saved) > MAX_GAME_CHARACTERS ? "" : unescaped(saved, PLAIN_JSON.test(saved) ? 0 : 146);
}

/**
 * Data of a game, checklist or rubric, as eXeLearning saves it in the HTML, encoded or not. Null when it is not one.
 * Padlock games («candado») have no typeGame: their keys say what they are.
 */
export function gameData(encoded: string): Record<string, unknown> | null {
  let data: unknown;
  try {
    data = loadJson(gameText(encoded));
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) return null;
  const game = data as Record<string, unknown>;
  if (PLAIN_JSON.test(encoded)) return rubricTable(game) ? game : null;
  return Object.keys(game).some((key) => key === "typeGame" || key.startsWith("candado")) ? game : null;
}

export interface RubricTable {
  title: unknown;
  /** Names of the rows and of the columns, and a descriptor {text, weight} for each. */
  categories: unknown[];
  scores: unknown[];
  descriptions: unknown[];
}

/** The table of a rubric: under «table», or in the data itself in older versions. Null when it is not a rubric. */
export function rubricTable(game: Record<string, unknown>): RubricTable | null {
  const table = (typeof game["table"] === "object" && game["table"] ? game["table"] : game) as Record<string, unknown>;
  const isTable = ["categories", "scores", "descriptions"].every((key) => Array.isArray(table[key]));
  return isTable ? (table as unknown as RubricTable) : null;
}

/** The games of an HTML fragment: in the element of their data, or encoded anywhere else. */
export function* gamesIn(markup: string | null): Generator<Record<string, unknown>> {
  const loose = split(plainText(markup)).filter((token) => ENCODED_BLOB.test(token));
  for (const saved of [...gameTexts(markup), ...loose]) {
    const game = gameData(saved.trim());
    if (game) yield game;
  }
}

const bare = (markup: string) => collapse(fold(plainText(markup)));

/** Read payloads even in hidden containers, but only visible text inside each decoded activity. */
export function decodedBlocks(markup: string | null, { includeTitle = false } = {}): string[] {
  const decoded: string[] = [];
  for (const game of gamesIn(markup)) {
    // A rubric values what learners do; its rows are neither an activity nor a reflection. See tools.ts.
    if (rubricTable(game)) continue;
    const values = [...jsonContent(game, "", GAME_KEYS)];
    // The title provides context in the prompt but is not evidence of reflection.
    if (includeTitle && typeof game["title"] === "string") values.unshift(game["title"]);
    for (const value of values) {
      // Some texts are escaped inside the data, too: the cards of «relate», the text of «complete».
      const text = value.includes(" ") ? value : unescaped(value, 0);
      // A statement of the template's checklist left to write is nobody's text.
      for (const part of textBlocks(text, { skipHidden: true })) {
        if (!UNWRITTEN_STATEMENT.test(bare(part))) decoded.push(part);
      }
    }
  }
  return decoded;
}

/**
 * Independent blocks of text the author wrote, from HTML, JSON properties and encoded games or checklists. They are
 * kept apart so that a verb in one field and its object in another cannot make an artificial match.
 */
export function readableBlocks(idevice: Idevice): string[] {
  const advice = isTeacherAdvice(idevice);
  const authorUnits = (value: string | null) =>
    textBlocks(value, { skipHidden: true }).filter((unit) => !(advice && isAdviceTemplateText(unit)));
  // A game's payload often sits in a hidden element: decode what the HTML carries, hidden or not.
  const blocks = [...authorUnits(idevice.htmlView), ...decodedBlocks(idevice.htmlView)];
  let data: unknown = null;
  try {
    data = loadJson(idevice.jsonProperties || "null");
  } catch {
    // Broken properties do not hide what the HTML says.
  }
  const values = [...jsonContent(data)];
  return blocks.concat(values.flatMap((value) => [...authorUnits(value), ...decodedBlocks(value)]));
}

/** The template's checklist as it comes: a self-assessment once one of its statements is the author's. */
export function isUnwrittenChecklist(idevice: Idevice): boolean {
  if (idevice.type !== "checklist") return false;
  const statements: string[] = [];
  for (const { levels } of gamesIn(idevice.htmlView)) {
    for (const level of Array.isArray(levels) ? (levels as unknown[]) : []) {
      const item = typeof level === "object" && level !== null && "item" in level ? level.item : null;
      if (typeof item === "string" && strip(item)) statements.push(item);
    }
  }
  return statements.length > 0 && statements.every((statement) => TEMPLATE_STATEMENT.test(bare(statement)));
}

/** iDevices with an interactive activity that learners can see. */
export function visibleActivities({ idevices }: Package): Idevice[] {
  return idevices.filter((i) => i.learnerVisible && activityKind(i) === "actividad" && !isTeacherAdvice(i));
}

export type Paragraph = readonly [idevice: Idevice, text: string];

/**
 * Each paragraph that learners or teachers see, without the template's guidance boxes. A teacher recommendation
 * contributes only its own units, split as adviceText does.
 */
export function paragraphs({ idevices }: Package): Paragraph[] {
  const found: Paragraph[] = [];
  for (const idevice of idevices) {
    if (!(idevice.learnerVisible || idevice.teacherOnly) || isTemplateGuidance(idevice)) continue;
    if (isTeacherAdvice(idevice)) {
      for (const unit of adviceText(idevice)) found.push([idevice, unit]);
      continue;
    }
    for (const text of textBlocks(idevice.htmlView, { byParagraph: true })) {
      // The «%20» of an encoded payload are no percentages.
      if (isEncoded(text)) continue;
      if (!TEMPLATE_HINT.test(fold(text))) found.push([idevice, text]);
    }
  }
  return found;
}

const SENTENCE_END = rx("(?<=[.;?!])\\s+|\\s+(?=(?:pero|sino|aunque)\\b)");

/** Sentences of a text, split also before a contrast («pero», «sino», «aunque»). */
export function clauses(text: string): string[] {
  return collapse(text).split(SENTENCE_END);
}
