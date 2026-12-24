/** Deterministic checks of a package: what it declares, and orientations for its type. */
import type { Curriculum } from "../curriculum.ts";
import type { Package } from "../elpx.ts";
import { compareCodePoints } from "../py.ts";
import type { Rubrics } from "../rubrics.ts";
import { checkCover } from "./cover.ts";
import { type Activities, checkCourse, checkIdevice, DATASET, type Declaration } from "./lomloe.ts";
import { checkOa, OA_RULES } from "./oa.ts";
import { locationOf, type Result, result, where } from "./result.ts";
import { type AssessmentRow, checkSa, checkTerms, type Glossary, SA_ASSESSMENT, SA_RULES } from "./sa.ts";
import { checkTemplate } from "./template.ts";
import { activityKind, isTeacherAdvice, paragraphs, visibleActivities } from "./text.ts";
import { checkType, declaredCriteria, effectiveType, type ResourceType, resourceType, sections } from "./type.ts";

export const REPORT_VERSION = "0.6.0";
export const RULESET_VERSION = "0.19.0";
/** Rules each lomloe iDevice answers. The others are about the whole resource and are answered once. */
const DECLARATION_RULES = ["DEC-003", "CUR-001", "CUR-004", "DEC-001", "DEC-002", "EVD-003"];
/** Rules about the scope the user declares: checked once per resource, never inferred from the declarations. */
const SCOPE_RULES = ["CUR-002", "CUR-005"];
const NO_SCOPE = "No se ha declarado el alcance (--scope): no se infiere de las declaraciones.";
const LIMITATIONS = [
  "Se comprueban las declaraciones y si hay actividades interactivas visibles, no qué actividad trabaja cada criterio.",
  "DEC-001 compara el texto y los descriptores de los criterios; el texto copiado de los saberes no se compara.",
  "Solo hay currículo fijado para el dataset ES-CN.",
];

export interface Options {
  /** Subject-course codes (SBIG01 or asig:SBIG01) the resource is meant for. */
  scope?: readonly string[];
  /** The declared type wins over the one detected from the package. */
  resourceType?: string;
  includesEvaluation?: boolean;
  /** Assessment vocabulary; by default Canarias, unless the declarations use another curriculum dataset. */
  glossary?: string | null;
}

/** schemas/report.schema.json */
export interface Report {
  reportVersion: string;
  rulesetVersion: string;
  package: { sha256: string };
  curriculum: { version: string; sha256: string };
  scope: string[];
  resourceType: ResourceType;
  glossary: Glossary;
  declarations: Declaration[];
  assessment: AssessmentRow[];
  results: Result[];
  limitations: string[];
}

function activitiesOf(pkg: Package): Activities {
  const uninterpreted = pkg.idevices.filter(
    (i) => i.learnerVisible && activityKind(i) === "sin_interpretar" && !isTeacherAdvice(i),
  );
  return {
    visible: where(visibleActivities(pkg)),
    uninterpreted: [...new Set(uninterpreted.map(({ type }) => type))].sort(compareCodePoints),
  };
}

function chooseGlossary(given: string | null | undefined, declarations: readonly Declaration[]): Glossary {
  if (given === "canarias" || given === "general") return given;
  const datasets = declarations.map(({ dataset }) => dataset).filter((dataset) => dataset !== null);
  return datasets.length && !datasets.includes(DATASET) ? "general" : "canarias";
}

/** Without the official rubrics, SA-010 says that it could not compare with them. */
export function check(
  pkg: Package,
  curriculum: Curriculum,
  options: Options = {},
  rubrics: Rubrics | null = null,
): Report {
  const scope = (options.scope ?? []).map((code) => (code.startsWith("asig:") ? code : `asig:${code}`));
  // Without a scope, CUR-002 is answered once for the resource.
  const rules = scope.length ? [...DECLARATION_RULES, "CUR-002"] : DECLARATION_RULES;
  const notApplicable = (all: readonly string[], message: string) =>
    all.map((rule) => result(rule, "NOT_APPLICABLE", null, message));
  const activities = activitiesOf(pkg);
  const declarations: Declaration[] = [];
  let results: Result[] = [];
  const lomloe = pkg.idevices.filter(({ type }) => type === "lomloe");
  for (const idevice of lomloe) {
    const location = locationOf(idevice);
    const { declaration, results: found } = checkIdevice(idevice, curriculum, activities, scope, rules);
    if (declaration) declarations.push({ location, ...declaration });
    // One by one: with a hundred thousand, push(...found) throws in V8.
    for (const each of found) results.push({ ...each, location });
  }
  if (!lomloe.length) results.push(...notApplicable(rules, "El recurso no incluye el iDevice lomloe."));
  if (scope.length) results.push(...scope.map((target) => checkCourse(target, curriculum)));
  else results.push(...notApplicable(SCOPE_RULES, NO_SCOPE));

  const found = sections(pkg);
  const { resourceType: given = "auto", includesEvaluation = false } = options;
  const kind = resourceType(pkg, found, curriculum, declarations, { resourceType: given, includesEvaluation });
  results.push(checkType(kind));
  // OA and SA rules only appear once the type is known. In an OA, OA-002 replaces EVD-003, and the SA rules about
  // assessment apply only if it includes assessment.
  const effective = effectiveType(kind);
  const glossary = chooseGlossary(options.glossary, declarations);
  const texts = paragraphs(pkg);
  const { criteria, subjects } = declaredCriteria(declarations, curriculum);
  let assessment: AssessmentRow[] = [];
  if (effective === "oa") {
    const evaluated = kind.includesEvaluation || found.has("evaluacion");
    const applied = evaluated ? SA_ASSESSMENT : [];
    results = results.filter(({ rule }) => rule !== "EVD-003");
    results.push(...checkOa(pkg, { criteria, subjects, activities, evaluated }));
    const others = SA_RULES.filter((rule) => !applied.includes(rule));
    results.push(...notApplicable(others, "No se exige en un Objeto de Aprendizaje."));
    if (evaluated) {
      const sa = checkSa(pkg, texts, criteria, glossary, curriculum.nodes, rubrics);
      assessment = sa.assessment;
      results.push(...sa.results.filter(({ rule }) => applied.includes(rule)));
    }
  } else if (effective === "sa") {
    results.push(...notApplicable(OA_RULES, "No se exige en una Situación de Aprendizaje."));
    const sa = checkSa(pkg, texts, criteria, glossary, curriculum.nodes, rubrics);
    assessment = sa.assessment;
    results.push(...sa.results);
  }
  if (glossary === "canarias") results.push(checkTerms(texts));
  else results.push(...notApplicable(["TERM-001"], "Solo se aplica con la terminología de Canarias."));
  results.push(checkTemplate(pkg), checkCover(pkg, curriculum, declarations));
  return {
    reportVersion: REPORT_VERSION,
    rulesetVersion: RULESET_VERSION,
    package: { sha256: pkg.sha256 },
    curriculum: { version: curriculum.version, sha256: curriculum.sha256 },
    scope,
    resourceType: kind,
    glossary,
    declarations,
    assessment,
    results,
    limitations: LIMITATIONS,
  };
}
