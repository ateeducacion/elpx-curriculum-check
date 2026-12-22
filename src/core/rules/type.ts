/** Whether a resource is a learning object (OA) or a learning situation (SA). */
import type { Curriculum } from "../curriculum.ts";
import type { Package } from "../elpx.ts";
import { collapse, compareCodePoints, fold, rx, strip, whole } from "../py.ts";
import type { Declaration } from "./lomloe.ts";
import { type Result, result } from "./result.ts";
import { activityKind, guidePages, isGuideName, isTeacherAdvice, isUnwrittenChecklist, ownText } from "./text.ts";

export type Kind = "oa" | "sa";
export interface ResourceType {
  declared: Kind | null;
  detected: Kind | null;
  includesEvaluation: boolean;
  confidence: "high" | "medium" | "low" | null;
  signals: { supports: Kind; reason: string }[];
}

export const TYPE_LABEL = { oa: "OA", sa: "SA" } as const;

/**
 * Page names of the official eXeLearning template («Plantillas y guía de estilo para publicar recursos»). OA and SA
 * share it, so these names say only that the template was used: they are never type signals.
 */
const GUIDE = "guia didactica";
const TEMPLATE_SECTIONS = [
  "justificacion",
  "que he aprendido",
  GUIDE,
  "fundamentacion curricular",
  "enfoque metodologico",
  "recursos",
].map((key) => [key, rx(`\\b${key}\\b`)] as const);
/**
 * Sections of an SA. The template also has «Guía didáctica > Evaluación», so «evaluacion» counts only with content of
 * its own, not the template's guidance boxes.
 */
const SA_SECTIONS = [
  "evaluacion",
  "tecnicas",
  "herramientas",
  "instrumentos",
  "sesion",
  "sesiones",
  "temporalizacion",
] as const;
type SaSection = (typeof SA_SECTIONS)[number];

/** Instruments, tools and techniques, alone or coordinated: «Técnicas, herramientas e instrumentos de evaluación». */
const TRIAD = "(?:tecnicas|herramientas|instrumentos)";
const EACH_TRIAD = rx(TRIAD, "g");
const TRIAD_SECTION = rx(whole(`${TRIAD}(?:(?:\\s*,\\s*|\\s+[ye]\\s+)${TRIAD})*(?P<of> de evaluacion)?`));
/** An explicit list of what guides title their assessment section: «Evaluación de daños» in a story is not one. */
const EVALUATION_SECTION = rx(
  whole(
    "(?:criterios de |orientaciones y )?evaluacion" +
      "(?: final| de (?:los )?aprendizajes| del aprendizaje| de la situacion de aprendizaje| del alumnado" +
      "| y orientaciones)?",
  ),
);
/** Sessions and timing may lead a title: «Sesión 1: el reto», «Temporalización y recursos». */
const SESSION_SECTION = rx(
  "^(?:(?P<sesion>sesion \\d)|(?:desarrollo de (?:las )?)?(?P<sesiones>sesiones)\\b|temporalizacion\\b)",
);
const EDGES = rx("^[\\W\\d_]+|[\\W_]+(?![\\s\\S])", "g");

/**
 * SA section keys of a page or block name, which must be the whole name as the guide titles it: «Instrumentos
 * herreños» or «Evaluación de daños» in a story are not. Instruments, tools or techniques alone count only in the
 * guide, where they are its sections; elsewhere they need «de evaluación», and with it they are also «evaluacion».
 */
function saSections(name: string, inGuide = false): Set<SaSection> {
  const bare = collapse(fold(name).replace(EDGES, ""));
  const keys = new Set<SaSection>();
  const triad = TRIAD_SECTION.exec(bare);
  const ofAssessment = Boolean(triad?.groups?.["of"]);
  if (triad && (inGuide || ofAssessment)) {
    for (const [key] of bare.matchAll(EACH_TRIAD)) keys.add(key as SaSection);
  }
  if (EVALUATION_SECTION.test(bare) || ofAssessment) keys.add("evaluacion");
  const session = SESSION_SECTION.exec(bare)?.groups;
  if (session) keys.add(session["sesion"] ? "sesion" : session["sesiones"] ? "sesiones" : "temporalizacion");
  return keys;
}

/** An «Evaluación» section, page or block, with text of its own, beyond the template's guidance boxes. */
function hasOwnEvaluation({ idevices }: Package): boolean {
  return idevices.some(
    (idevice) =>
      (saSections(idevice.pageName).has("evaluacion") || saSections(idevice.blockName).has("evaluacion")) &&
      !isTeacherAdvice(idevice) &&
      strip(ownText(idevice)) !== "",
  );
}

/** Template section keys found in page and block names, with the first name that matched each one. */
export function sections(pkg: Package): Map<string, string> {
  const guide = guidePages(pkg);
  const inGuide = (id: string, name: string) => guide.has(id) || isGuideName(name);
  const names = pkg.pages.length
    ? pkg.pages.map(({ pageId, name }) => [name, inGuide(pageId, name)] as const)
    : pkg.idevices.map(({ pageId, pageName }) => [pageName, inGuide(pageId, pageName)] as const);
  const blocks = pkg.idevices.map((i) => [i.blockName, inGuide(i.pageId, i.pageName)] as const);
  const found = new Map<string, string>();
  for (const [name, guided] of [...names, ...blocks]) {
    const folded = fold(name);
    const keys = TEMPLATE_SECTIONS.filter(([, pattern]) => pattern.test(folded)).map(([key]) => key);
    for (const key of [...keys, ...saSections(name, guided)]) if (!found.has(key)) found.set(key, collapse(name));
  }
  if (found.has("evaluacion") && !hasOwnEvaluation(pkg)) found.delete("evaluacion");
  return found;
}

/** Codes of the declared criteria, once each and in order, and the subject and course of those that exist. */
export function declaredCriteria(declarations: readonly Declaration[], { nodes }: Curriculum) {
  const codes = declarations.flatMap(({ selections }) => selections.filter(({ type }) => type === "criterio"));
  const criteria = [...new Set(codes.map(({ code }) => code))].sort(compareCodePoints);
  const owners = criteria.flatMap((code) => nodes[`crit:${code}`]?.materia_curso ?? []);
  return { criteria, subjects: [...new Set(owners)].sort(compareCodePoints) };
}

interface Signal {
  supports: Kind;
  reason: string;
}

const TITLE = rx("^(SA|OA)(?![A-Za-zÁÉÍÓÚáéíóúÑñÜü])");

function typeSignals(
  pkg: Package,
  found: ReadonlyMap<string, string>,
  curriculum: Curriculum,
  declarations: readonly Declaration[],
): Signal[] {
  const signals: Signal[] = [];
  const assessment = SA_SECTIONS.flatMap((key) => found.get(key) ?? []);
  if (found.has(GUIDE) && !assessment.length) {
    signals.push({ supports: "oa", reason: "su guía didáctica no tiene evaluación con contenido propio" });
  }
  if (assessment.length) {
    const quoted = [...new Set(assessment)].slice(0, 3).map((name) => `«${name}»`);
    signals.push({ supports: "sa", reason: `tiene apartados de evaluación o de secuencia (${quoted.join(", ")})` });
  }
  const { criteria, subjects } = declaredCriteria(declarations, curriculum);
  if (criteria.length >= 3) {
    signals.push({ supports: "sa", reason: `declara ${criteria.length} criterios` });
  } else if (criteria.length && subjects.length < 2) {
    signals.push({ supports: "oa", reason: `declara ${criteria.length === 1 ? "un solo criterio" : "dos criterios"}` });
  }
  if (subjects.length >= 2)
    signals.push({ supports: "sa", reason: `declara criterios de ${subjects.length} materias` });
  if (pkg.idevices.some((i) => activityKind(i) === "herramienta" && !isTeacherAdvice(i) && !isUnwrittenChecklist(i))) {
    signals.push({ supports: "sa", reason: "tiene una rúbrica o lista de cotejo solo para el profesorado" });
  }
  return signals;
}

/** Declared and detected type (OA or SA). Detection is a heuristic over names and declarations, never proof. */
export function resourceType(
  pkg: Package,
  found: ReadonlyMap<string, string>,
  curriculum: Curriculum,
  declarations: readonly Declaration[],
  { resourceType: given, includesEvaluation }: { resourceType: string; includesEvaluation: boolean },
): ResourceType {
  const declared: Kind | null = given === "oa" || given === "sa" ? given : null;
  // Only an OA may or may not include assessment; an SA always does.
  const base = { declared, includesEvaluation: includesEvaluation && declared === "oa" };
  const title = TITLE.exec(strip(pkg.properties["pp_title"] ?? ""))?.[1];
  if (title) {
    const supports = title === "OA" ? "oa" : "sa";
    const signals = [{ supports, reason: `el título empieza por «${title}»` } as const];
    return ordered({ ...base, detected: supports, confidence: "high", signals: [...signals] });
  }
  const signals = typeSignals(pkg, found, curriculum, declarations);
  // ponytail: signal count, not weights; tune once the evaluation set has labelled OA and SA.
  const gap = signals.reduce((sum, { supports }) => sum + (supports === "oa" ? 1 : -1), 0);
  if (!gap) return ordered({ ...base, detected: null, confidence: null, signals });
  return ordered({
    ...base,
    detected: gap > 0 ? "oa" : "sa",
    confidence: Math.abs(gap) >= 2 ? "medium" : "low",
    signals,
  });
}

/** With its keys in the order of the report. */
const ordered = ({ declared, detected, includesEvaluation, confidence, signals }: ResourceType): ResourceType => ({
  declared,
  detected,
  includesEvaluation,
  confidence,
  signals,
});

/** The declared type, or the detected one when its confidence is enough to apply the rules of that type. */
export function effectiveType({ declared, detected, confidence }: ResourceType): Kind | null {
  return declared ?? (confidence === "high" || confidence === "medium" ? detected : null);
}

/** TIP-001: the resource type is declared, or detected with medium or high confidence. */
export function checkType(kind: ResourceType): Result {
  if (kind.declared) return result("TIP-001", "PASS", null, `Tipología declarada: ${TYPE_LABEL[kind.declared]}.`);
  const detected = effectiveType(kind);
  if (detected) {
    const confidence = kind.confidence === "high" ? "alta" : "media";
    const message = `Tipología detectada: ${TYPE_LABEL[detected]} (confianza ${confidence}).`;
    return result("TIP-001", "PASS", null, message);
  }
  return result(
    "TIP-001",
    "UNKNOWN",
    null,
    "La tipología no está declarada ni se detecta con confianza suficiente; no se aplican reglas OA- ni SA-.",
  );
}
