/**
 * A prompt a teacher can paste into an AI of their choice for a second opinion.
 *
 * The checks only see what the author declares; whether the activities actually work each criterion needs reading the
 * resource. This builds the request for that reading: the official curriculum text of each declared element, the
 * learner-visible text of the resource, and strict rules for the answer. Nothing is sent anywhere; the answer is an
 * opinion, not a verification. The resource text is untrusted, so it is fenced and cannot contain the fence markers.
 */
import type { Curriculum, CurriculumNode } from "./curriculum.ts";
import type { Idevice, Package } from "./elpx.ts";
import { textBlocks } from "./html-text.ts";
import { loadJson } from "./json.ts";
import { EVALUATION, LOE, type Norm, STAGE_NORMS } from "./norms.ts";
import * as texts from "./prompt-text.ts";
import { collapse, compareCodePoints, cutAtSpace, length, slice } from "./py.ts";
import type { Rubrics } from "./rubrics.ts";
import type { Report } from "./rules/index.ts";
import { PREFIX, type Selection } from "./rules/lomloe.ts";
import {
  adviceText,
  decodedBlocks,
  ENCODED_BLOB,
  isTeacherAdvice,
  isTemplateGuidance,
  jsonContent,
} from "./rules/text.ts";
import { gradingTools, type Row, type Tool } from "./rules/tools.ts";
import { effectiveType, type Kind, type ResourceType } from "./rules/type.ts";

const START = "<<<INICIO DEL CONTENIDO DEL RECURSO>>>";
const END = "<<<FIN DEL CONTENIDO DEL RECURSO>>>";
const TEACHER_START = "<<<INICIO DE LA GUÍA DOCENTE>>>";
const TEACHER_END = "<<<FIN DE LA GUÍA DOCENTE>>>";
const MARKERS = [START, END, TEACHER_START, TEACHER_END];
const CODE_LENGTH = 40;
const ADVICE_LABEL = "Recomendación para el profesorado: ";
const MAX_CHARACTERS = 60_000;
const TYPE_NAME = { oa: "Objeto de Aprendizaje (OA)", sa: "Situación de Aprendizaje (SA)" };

type Nodes = Curriculum["nodes"];

/**
 * The prompt as text, or null when there is nothing to review against.
 *
 * It checks the criteria the author declares; without them, every criterion of the subjects in the report's scope,
 * asking which ones the resource works. The task, rules and answer depend on the resource type. With assessment, it
 * also asks what each grading tool values, beside the official rubrics when there are.
 */
export function buildPrompt(
  pkg: Package,
  report: Report,
  { nodes, version }: Curriculum,
  maxCharacters = MAX_CHARACTERS,
  rubrics: Rubrics | null = null,
): string | null {
  const kind = report.resourceType;
  const type = effectiveType(kind);
  const general = report.glossary === "general";
  // An OA that includes assessment is asked about it like an SA; the report says whether SA-003 applied.
  const assessed =
    type === "sa" || report.results.some(({ rule, status }) => rule === "SA-003" && status !== "NOT_APPLICABLE");
  // The extra instruction only when the prompt actually carries teacher recommendations.
  const hasAdvice = pkg.idevices.some((i) => (i.learnerVisible || i.teacherOnly) && adviceText(i).length);
  const advice =
    type === "oa" && !assessed ? texts.RULES_ADVICE : `${texts.RULES_ADVICE} ${texts.RULES_ADVICE_ASSESSMENT}`;
  let selections = report.declarations.flatMap((declaration) => declaration.selections);
  const isDeclared = selections.some((selection) => selection.type === "criterio");
  // Without criteria there is nothing to compare a tool with. Formative tools are not among these.
  const tools = assessed && isDeclared ? gradingTools(pkg).tools : [];
  const rules = [
    texts.RULES_COMMON,
    ...(type ? [type === "oa" ? texts.RULES_OA : texts.RULES_SA] : []),
    ...(assessed ? [general ? texts.RULES_ASSESSMENT_GENERAL : texts.RULES_ASSESSMENT] : []),
    ...(hasAdvice ? [advice] : []),
    ...(tools.length ? [texts.RULES_TOOLS] : []),
    texts.RULES_METACOGNITION,
  ].join("\n");

  let task: string;
  let elements: string[];
  let answer: string;
  if (isDeclared) {
    task = type ? { oa: texts.TASK_OA, sa: texts.TASK_SA }[type] : texts.TASK;
    elements = selections.map((selection) => describe(selection, nodes, type));
    if (tools.length && rubrics && !general) elements.push(...officialRubrics(selections, rubrics));
    const table = general ? texts.ANSWER_ASSESSMENT_GENERAL : texts.ANSWER_ASSESSMENT;
    answer = [
      texts.ANSWER_HEAD,
      ...(assessed ? [table] : []),
      ...(tools.length ? [texts.ANSWER_TOOLS] : []),
      texts.ANSWER_TAIL,
    ].join("\n");
  } else {
    const criteria = criteriaOf(report.scope, nodes);
    if (!criteria.length) return null;
    selections = criteria.map(({ notation = "" }) => ({ type: "criterio", code: notation }));
    task = type === "oa" ? `${texts.DISCOVER_TASK} ${texts.DISCOVER_OA}` : texts.DISCOVER_TASK;
    elements = describeSubjects(criteria, nodes);
    answer = texts.DISCOVER_ANSWER;
  }

  const [content, isCut] = contentOf(pkg, maxCharacters, (i) => i.learnerVisible);
  const [guide, isGuideCut] = contentOf(pkg, Math.floor(maxCharacters / 4), (i) => i.teacherOnly);
  const note = isCut ? " El texto se ha recortado por su longitud: valora solo lo que aparece." : "";
  const parts = [
    `${texts.ROLE} ${task}`,
    rules,
    `## Currículo (LOMLOE de Canarias, versión ${version})`,
    ...elements,
    normsOf(selections, nodes, general),
    texts.CORPORA,
    answer,
    `## Contenido del recurso\n${typeLine(kind, type)}Solo lo que ve el alumnado, página a página.${note}`,
    `${START}\n${content}\n${END}`,
  ];
  const [graded, isGradedCut] = cut(withoutMarkers(describeTools(tools)), Math.floor(maxCharacters / 4));
  if (guide || graded) {
    const guideNote = isGuideCut || isGradedCut ? " Se ha recortado por su longitud." : "";
    parts.push(
      `## Guía docente\nContenido en modo docente, no visible para el alumnado.${guideNote}`,
      `${TEACHER_START}\n${[guide, graded].filter(Boolean).join("\n\n")}\n${TEACHER_END}`,
    );
  }
  return `${parts.join("\n\n")}\n`;
}

function typeLine({ declared }: ResourceType, type: Kind | null): string {
  return type ? `Tipo de recurso: ${TYPE_NAME[type]}, ${declared ? "declarado" : "detectado"}.\n` : "";
}

/** Codes in the order people count: CE1.2 before CE1.10. */
function compareNatural(a: string, b: string): number {
  const [left, right] = [a.split(/(\d+)/), b.split(/(\d+)/)];
  for (let n = 0; n < left.length && n < right.length; n++) {
    // The odd parts are the numbers.
    const order = n % 2 ? Number(left[n]) - Number(right[n]) : compareCodePoints(left[n]!, right[n]!);
    if (order) return order;
  }
  return left.length - right.length;
}

function criteriaOf(scope: readonly string[], nodes: Nodes): CurriculumNode[] {
  return Object.values(nodes)
    .filter((node) => node.tipo === "CriterioEvaluacion" && scope.includes(node.materia_curso ?? ""))
    .sort(
      (a, b) =>
        compareCodePoints(a.materia_curso ?? "", b.materia_curso ?? "") ||
        compareNatural(a.notation ?? "", b.notation ?? ""),
    );
}

const descriptorsOf = ({ descriptores = [] }: CurriculumNode) =>
  descriptores.length ? [`Descriptores operativos: ${descriptores.join(", ")}`] : [];

/** The explanation of the criterion's competence block: context to read it, never a referent instead of it. */
function blockOf({ bloque = "" }: CurriculumNode, nodes: Nodes): string[] {
  const { notation = "", scopeNote } = nodes[bloque] ?? {};
  return scopeNote ? [`Explicación del bloque competencial ${notation}: ${scopeNote}`] : [];
}

/** Each specific competence once, then its criteria: the subject's criteria share a few competences. */
function describeSubjects(criteria: readonly CurriculumNode[], nodes: Nodes): string[] {
  const parts: string[] = [];
  const seen = new Set<string>();
  for (const node of criteria) {
    const { broader = "", definition = "", notation = "" } = node;
    const competence = nodes[broader];
    if (competence?.definition && !seen.has(broader)) {
      seen.add(broader);
      const subject = nodes[node.materia_curso ?? ""]?.prefLabel ?? "";
      const title = `### Competencia específica ${competence.notation ?? ""} (${subject})`;
      parts.push(`${title}\n${competence.definition}`);
    }
    const lines = [`### Criterio de evaluación ${notation}`, `Texto oficial: ${definition}`];
    parts.push([...lines, ...descriptorsOf(node), ...blockOf(node, nodes)].join("\n"));
  }
  return parts;
}

/** Not "": what is around a marker could then make another one. */
const withoutMarkers = (text: string) => MARKERS.reduce((all, marker) => all.replaceAll(marker, "[…]"), text);

/** A code that is not the curriculum's is a text of the resource, and here it is outside the fence: one short line. */
const unknownCode = (code: string) => slice(withoutMarkers(collapse(code)), CODE_LENGTH);

function describe({ type, code, partial }: Selection, nodes: Nodes, resource: Kind | null): string {
  const isCriterion = type === "criterio";
  const label = isCriterion ? "Criterio de evaluación" : "Saber básico";
  const title = `### ${label} ${code}`;
  const node = nodes[`${PREFIX[type]}:${code}`];
  if (!node) return `### ${label} ${unknownCode(code)}\nEste código no existe en el currículo fijado: no lo valores.`;
  const lines = [title, `Texto oficial: ${node.definition ?? ""}`];
  const subject = nodes[node.materia_curso ?? ""]?.prefLabel;
  if (subject) lines.push(`Materia y curso: ${subject}`);
  const competence = nodes[node.broader ?? ""];
  if (isCriterion && competence?.definition) {
    lines.push(`Competencia específica ${competence.notation ?? ""}: ${competence.definition}`);
  }
  lines.push(...descriptorsOf(node));
  if (isCriterion) lines.push(...blockOf(node, nodes));
  // The «Parcial» mark is neither asked for nor read in an OA.
  if (partial && resource !== "oa") {
    lines.push(
      resource
        ? "La persona autora indica que esta SA trabaja solo una parte de este criterio."
        : "El docente indica que lo trabaja solo en parte.",
    );
  }
  return lines.join("\n");
}

function normsOf(selections: readonly Selection[], nodes: Nodes, general: boolean): string {
  const stages = selections.map(({ type, code }) => nodes[`${PREFIX[type]}:${code}`]?.etapa ?? "");
  const norms = new Set<Norm>([LOE, ...stages.flatMap((stage) => STAGE_NORMS.get(stage) ?? [])]);
  if (!general) norms.add(EVALUATION);
  const lines = [...norms].map(({ title, official, markdown }) => {
    const extra = markdown ? ` (texto en Markdown: ${markdown})` : "";
    return `- ${title}. Fuente oficial: ${official}${extra}`;
  });
  return ["## Normativa aplicable", ...lines, ...(general ? [texts.NO_REGIONAL_NORMS] : [])].join("\n");
}

/** The text of the pages, and whether it was cut. */
function contentOf(pkg: Package, max: number, include: (idevice: Idevice) => boolean): [string, boolean] {
  const pages = new Map<string, Set<string>>();
  for (const idevice of pkg.idevices) {
    if (!include(idevice) || idevice.type === "lomloe" || isTemplateGuidance(idevice)) continue;
    const page = pages.get(idevice.pageName) ?? new Set();
    pages.set(idevice.pageName, page);
    const isAdvice = isTeacherAdvice(idevice);
    const lines = isAdvice ? adviceText(idevice).map((unit) => `${ADVICE_LABEL}${unit}`) : linesOf(idevice);
    for (const line of lines) page.add(line);
  }
  const text = [...pages]
    .filter(([, lines]) => lines.size)
    .map(([name, lines]) => `## Página: ${name}\n${[...lines].join("\n")}`)
    .join("\n\n");
  return cut(withoutMarkers(text), max);
}

const cut = (text: string, max: number): [string, boolean] =>
  length(text) > max ? [`${cutAtSpace(text, max)} […]`, true] : [text, false];

/** The rows of each grading tool, one per line. They are the resource's: only for inside the fence. */
function describeTools(tools: readonly Tool[]): string {
  const row = ({ name, levels, cells }: Row) => {
    const descriptors = cells.flatMap((cell, n) => (cell ? [`${levels[n] || `Nivel ${n + 1}`}: ${cell}`] : []));
    return `- ${[`Fila: ${name || "sin nombre"}`, ...descriptors].join(" | ")}`;
  };
  const parts = tools.map(({ title, idevice, rows, rest }, n) =>
    [
      `### Tabla ${n + 1}: ${title} (página «${idevice.pageName}»)`,
      ...rows.map(row),
      ...rest.map((text) => `- Otro texto de la tabla: ${text}`),
    ].join("\n"),
  );
  return parts.length ? [texts.TOOLS_TITLE, ...parts].join("\n") : "";
}

/** The official rubric of each declared criterion that has one, from the pinned release. */
function officialRubrics(selections: readonly Selection[], { byCriterion }: Rubrics): string[] {
  const codes = new Set(selections.flatMap(({ type, code }) => (type === "criterio" ? [code] : [])));
  return [...codes].flatMap((code) => {
    const rubric = byCriterion.get(`${PREFIX.criterio}:${code}`);
    if (!rubric) return [];
    const { levels, descriptors, source } = rubric;
    const lines = descriptors.map((descriptor, n) => `- ${levels[n]}: ${descriptor}`);
    return [
      [`### Rúbrica oficial del criterio ${code}`, `Fuente: ${source.titulo}, ${source.url}`, ...lines].join("\n"),
    ];
  });
}

const isSentence = (line: string) => line.includes(" ");

/** Readable text of an iDevice: its visible HTML and the content of its JSON, plus decoded games. */
function linesOf({ htmlView, jsonProperties }: Idevice): string[] {
  const gameLines = (markup: string | null) => decodedBlocks(markup, { includeTitle: true }).filter(isSentence);
  // Short percentages stay; raw encoded blobs do not, not even the unreadable ones.
  const visible = textBlocks(htmlView, { skipHidden: true });
  const lines = visible.filter((line) => isSentence(line) || !ENCODED_BLOB.test(line));
  for (const line of gameLines(htmlView)) lines.push(line);
  let data: unknown = null;
  try {
    data = loadJson(jsonProperties || "null");
  } catch {
    // Broken properties do not hide what the HTML says.
  }
  for (const value of jsonContent(data)) {
    // One by one: with a hundred thousand, push(...lines) throws in V8.
    for (const line of textBlocks(value, { skipHidden: true })) if (isSentence(line)) lines.push(line);
    for (const line of gameLines(value)) lines.push(line);
  }
  return lines;
}
