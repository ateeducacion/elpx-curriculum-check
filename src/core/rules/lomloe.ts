/** What the lomloe iDevice declares, against the pinned curriculum. */
import type { Curriculum, CurriculumNode } from "../curriculum.ts";
import type { Idevice } from "../elpx.ts";
import { scanHtml } from "../html-text.ts";
import { loadJson } from "../json.ts";
import { compareCodePoints, norm, repr, split, strip } from "../py.ts";
import { type Evidence, type Location, type Result, result, type Status } from "./result.ts";

export const DATASET = "ES-CN";
export type SelectionType = "criterio" | "saber";
const CODE_FIELD = new Map<unknown, [SelectionType, string]>([
  ["criterio", ["criterio", "codigoCriterio"]],
  ["saber", ["saber", "nombre"]],
]);
export const PREFIX = { criterio: "crit", saber: "sb" } as const;
const SUMMARY_BADGES = new Map<string, SelectionType>([
  ["lomloe-criterio-code-badge", "criterio"],
  ["lomloe-saber-link-badge", "saber"],
]);
/** The eight key competences (Real Decreto 217/2022, anexo I); descriptors add a number (CCL1, STEM2…). */
const KEY_COMPETENCES = new Set(["CCL", "CP", "STEM", "CD", "CPSAA", "CC", "CE", "CCEC"]);

export interface Selection {
  type: SelectionType;
  code: string;
  /** Only in a criterion. */
  partial?: boolean;
}
export interface Declaration {
  location: Location;
  /** Whatever the package says: only DATASET has a pinned curriculum. */
  dataset: unknown;
  selections: Selection[];
}
/** The activities EVD-003 and OA-002 look at. */
export interface Activities {
  visible: Evidence[];
  /** Types nobody has classified yet, once each and in order. */
  uninterpreted: string[];
}

const isSubset = (some: ReadonlySet<string>, all: ReadonlySet<string>) => [...some].every((each) => all.has(each));
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const field = (record: Record<string, unknown>, name: string) =>
  Object.hasOwn(record, name) ? record[name] : undefined;

/** The declaration of an iDevice and its results; the declaration is null when it cannot be read. */
export function checkIdevice(
  { jsonProperties }: Idevice,
  curriculum: Curriculum,
  activities: Activities,
  scope: readonly string[],
  rules: readonly string[],
): { declaration: Omit<Declaration, "location"> | null; results: Result[] } {
  let properties: unknown;
  try {
    properties = loadJson(jsonProperties ?? "");
  } catch {
    properties = null;
  }
  const declared = isRecord(properties) ? field(properties, "lomloeSelections") : null;
  if (!isRecord(properties) || !Array.isArray(declared)) {
    const message = "jsonProperties no contiene una lista lomloeSelections legible.";
    return { declaration: null, results: [result("DEC-003", "FAIL", "jsonProperties", message)] };
  }
  const dataset = field(properties, "lomloeDataset") ?? null;
  if (dataset !== DATASET) {
    const message = `No hay currículo fijado para el dataset ${repr(dataset)}.`;
    const results = rules.map((rule) => result(rule, "UNKNOWN", null, message));
    return { declaration: { dataset, selections: [] }, results };
  }

  const results: Result[] = [];
  const selections: Selection[] = [];
  for (const [n, selection] of (declared as unknown[]).entries()) {
    const [type, name] = (isRecord(selection) && CODE_FIELD.get(field(selection, "type"))) || [];
    const code = type && name && isRecord(selection) ? field(selection, name) : null;
    if (!type || !isRecord(selection) || typeof code !== "string" || !code) {
      const message = "Selección sin tipo conocido (criterio o saber) o sin código; no se evalúa.";
      results.push(result("DEC-003", "FAIL", `lomloeSelections[${n}]`, message));
      continue;
    }
    const target = `${PREFIX[type]}:${code}`;
    results.push(result("DEC-003", "PASS", target, "Selección bien formada."));
    const isCriterion = type === "criterio";
    selections.push(isCriterion ? { type, code, partial: field(selection, "partial") === true } : { type, code });
    results.push(...checkSelection(type, target, selection, curriculum, scope));
    if (isCriterion) results.push(checkActivities(target, activities));
  }
  if (!selections.length && !results.length) {
    const empty = rules.filter((rule) => rule !== "DEC-002");
    results.push(...empty.map((rule) => result(rule, "NOT_APPLICABLE", null, "La declaración está vacía.")));
  }
  results.push(checkSummary(field(properties, "lomloeSummaryHtml"), selections));
  return { declaration: { dataset, selections }, results };
}

/** EVD-003: some interactive activity learners can see. Absence is never a FAIL. */
function checkActivities(target: string, { visible, uninterpreted }: Activities): Result {
  const answer = (status: Status, message: string, evidence: Evidence[] = []) =>
    result("EVD-003", status, target, message, evidence);
  if (visible.length) {
    const message = "El recurso tiene actividades interactivas visibles; no se comprueba cuál trabaja este criterio.";
    return answer("PASS", message, visible);
  }
  if (uninterpreted.length) return answer("UNKNOWN", `No se interpretan los iDevices de tipo ${repr(uninterpreted)}.`);
  return answer("REVIEW", "No hay actividades interactivas visibles; puede haber tareas dentro de los textos.");
}

function checkSelection(
  type: SelectionType,
  target: string,
  selection: Record<string, unknown>,
  { nodes }: Curriculum,
  scope: readonly string[],
): Result[] {
  const node = nodes[target];
  if (!node) {
    return [result("CUR-001", "FAIL", target, "El código no existe en la versión fijada del currículo.")];
  }
  const results = [result("CUR-001", "PASS", target, "El código existe en la versión fijada del currículo.")];
  if (scope.length) {
    const owner = node.materia_curso;
    const inside = owner !== undefined && scope.includes(owner);
    const message = inside
      ? `Pertenece a ${owner}, dentro del alcance.`
      : `Pertenece a ${owner ?? "None"}, fuera del alcance ${repr(scope)}. ` +
        "Si el recurso es interdisciplinar, declara también esa materia.";
    results.push(result("CUR-002", inside ? "PASS" : "FAIL", target, message));
  }
  if (node.obsoleto) {
    const replacement = node.sustituido_por;
    const message = replacement
      ? `Elemento retirado; lo sustituye ${replacement}.`
      : "Elemento retirado sin sustituto.";
    results.push(result("CUR-004", "REVIEW", target, message));
  } else {
    results.push(result("CUR-004", "PASS", target, "Elemento vigente."));
  }
  if (type === "criterio") results.push(checkCopy(target, selection, node));
  return results;
}

/** The codes a selection copied: none if it has nothing, null if it is not a list of texts. */
function copiedCodes(value: unknown): Set<string> | null {
  const isNothing = !value || (isRecord(value) && !Object.keys(value).length);
  if (isNothing) return new Set();
  if (!Array.isArray(value) || !value.every((code) => typeof code === "string")) return null;
  return new Set(value);
}

/** DEC-001: the text and descriptors the package copied are those of the pinned release. */
function checkCopy(target: string, selection: Record<string, unknown>, node: CurriculumNode): Result {
  const sameText = norm(field(selection, "descripcionCriterio")) === norm(node.definition);
  const official = new Set(node.descriptores ?? []);
  const copied = copiedCodes(field(selection, "competenciasClave"));
  const sameDescriptors = copied !== null && copied.size === official.size && isSubset(copied, official);
  if (sameText && sameDescriptors) {
    return result("DEC-001", "PASS", target, "Texto y descriptores coinciden con los oficiales.");
  }
  if (sameText && copied?.size && isSubset(copied, KEY_COMPETENCES)) {
    const message =
      "La copia guarda las competencias clave en lugar de los descriptores operativos: vuelve a marcar el criterio. " +
      "Es deriva del dataset, no error pedagógico.";
    return result("DEC-001", "FAIL", target, message);
  }
  const differs = [...(sameText ? [] : ["el texto"]), ...(sameDescriptors ? [] : ["los descriptores"])].join(" y ");
  const message = `La copia difiere de la versión fijada en ${differs}: deriva del dataset, no error pedagógico.`;
  return result("DEC-001", "FAIL", target, message);
}

/** CUR-005: the declared subject is taught in the declared course (Anexo 5 of Decreto 30/2023). */
export function checkCourse(target: string, { nodes }: Curriculum): Result {
  if (nodes[target]) return result("CUR-005", "PASS", target, "La materia se imparte en ese curso.");
  const notation = target.replace(/^asig:/, "");
  const subject = nodes[`materia:${notation.slice(0, -2)}`];
  const course = `curso:${notation.slice(0, 1)}${notation.slice(-2)}`;
  const message =
    subject && nodes[course]
      ? `${subject.prefLabel ?? "None"} no se imparte en ${course}; se imparte en ${repr(subject.cursos ?? null)}.`
      : "No es una materia y curso de la versión fijada del currículo.";
  return result("CUR-005", "FAIL", target, message);
}

/** DEC-002: the summary the editor wrote shows the same codes. */
function checkSummary(html: unknown, selections: readonly Selection[]): Result {
  const key = ({ type, code, partial = false }: Selection) => JSON.stringify([type, code, partial]);
  const shown = new Map(summaryCodes(typeof html === "string" ? html : "").map((each) => [key(each), each.code]));
  const declared = new Map(selections.map((each) => [key(each), each.code]));
  const only = (some: ReadonlyMap<string, string>, others: ReadonlyMap<string, string>) =>
    [...some].flatMap(([each, code]) => (others.has(each) ? [] : [code])).sort(compareCodePoints);
  const [extra, missing] = [only(shown, declared), only(declared, shown)];
  if (!extra.length && !missing.length) {
    return result("DEC-002", "PASS", "lomloeSummaryHtml", "El resumen coincide con las selecciones.");
  }
  return result(
    "DEC-002",
    "FAIL",
    "lomloeSummaryHtml",
    "El resumen no coincide con las selecciones (mandan las selecciones). " +
      `Solo en el resumen: ${repr(extra)}; solo en las selecciones: ${repr(missing)}.`,
  );
}

/** Codes shown in lomloeSummaryHtml, as the editor renders them (badge spans). */
function summaryCodes(html: string): Selection[] {
  const codes: Selection[] = [];
  const partial = new Set<string>();
  let type: SelectionType | null = null;
  let text = "";
  let lastCriterion = "";
  function flush() {
    const code = strip(text);
    if (type && code) {
      codes.push({ type, code });
      if (type === "criterio") lastCriterion = code;
    }
    type = null;
    text = "";
  }
  scanHtml(html, {
    start(tag, attributes, selfClosing) {
      const classes = split(attributes.get("class") ?? "");
      if (classes.includes("lomloe-partial-indicator") && lastCriterion) partial.add(lastCriterion);
      const badge = classes.map((name) => SUMMARY_BADGES.get(name)).find(Boolean);
      if (badge) {
        flush();
        type = badge;
      }
      if (selfClosing && tag === "span") flush();
    },
    end(tag) {
      if (tag === "span") flush();
    },
    text(more) {
      if (type) text += more;
    },
  });
  flush();
  return codes.map(({ type: kind, code }) => ({
    type: kind,
    code,
    partial: kind === "criterio" && partial.has(code),
  }));
}
