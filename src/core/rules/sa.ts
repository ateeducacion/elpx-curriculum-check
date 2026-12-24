/** Orientations for the assessment of a learning situation (SA). Never a FAIL. */
import type { Curriculum } from "../curriculum.ts";
import type { Idevice, Package } from "../elpx.ts";
import { collapse, cutAtSpace, escape, fold, length, rx, strip } from "../py.ts";
import type { Rubrics } from "../rubrics.ts";
import { hasSelfOrPeer, SELF_OR_PEER, SELF_OR_PEER_NOTE } from "./assessment.ts";
import { checkMetacognition } from "./oa.ts";
import { type Result, result, unique, where } from "./result.ts";
import {
  guidePages,
  isTeacherAdvice,
  isUnwrittenChecklist,
  type Paragraph,
  TOOL_FIRST,
  TOOL_OR_SELF,
  TOOLS,
  visibleActivities,
} from "./text.ts";
import { checkTools } from "./tools.ts";

export type Glossary = "canarias" | "general";

/**
 * Messages by vocabulary. Canarias names the triad (instrument, technique, tool); the general vocabulary names each
 * element by its function, because elsewhere a rubric is often called an instrument.
 */
const MESSAGES = {
  canarias: {
    declared: "Constan los instrumentos de evaluación.",
    undeclared: "No consta qué instrumentos se usan.",
    onlyTool: " Hay una herramienta de evaluación, pero no consta el producto que valora.",
    tool: "Hay herramienta de evaluación.",
    noTool: "No se encuentra ninguna herramienta de evaluación.",
    technique: "Se indican las técnicas de evaluación.",
    noTechnique: "No se indican las técnicas de evaluación.",
    varied: "Los instrumentos son variados.",
    one: "Solo consta un instrumento.",
    none: "No constan instrumentos.",
    unweighted: "No se puntúan ni ponderan los instrumentos.",
    weighted: "Se puntúa o pondera un instrumento.",
    inIdevice: "Se usa un iDevice como instrumento de evaluación: ",
    noIdevice: "Ningún iDevice se usa como instrumento de evaluación.",
  },
  general: {
    declared: "Consta lo que produce el alumnado para aportar evidencias.",
    undeclared: "No consta qué produce el alumnado para aportar evidencias.",
    onlyTool: " Hay una rúbrica o lista de cotejo, pero no consta qué producción del alumnado valora.",
    tool: "Consta con qué valora el profesorado el logro.",
    noTool: "No consta con qué valora el profesorado el logro (rúbrica, lista de cotejo, escala, diana).",
    technique: "Consta cómo recoge la información el profesorado.",
    noTechnique: "No consta cómo recoge la información el profesorado.",
    varied: "Las producciones del alumnado son variadas.",
    one: "Solo consta un tipo de producción del alumnado.",
    none: "No constan producciones del alumnado.",
    unweighted: "No se puntúan ni ponderan las producciones del alumnado.",
    weighted: "Se puntúa o pondera una producción del alumnado.",
    inIdevice: "Una actividad del recurso sirve para valorar el criterio: ",
    noIdevice: "Ninguna actividad del recurso sirve para valorar el criterio.",
  },
} as const;

/**
 * Vocabulary, matched on lowercase text without accents. Instruments are what learners produce; tools (TOOLS) are what
 * teachers use to value them; techniques are how teachers gather the information.
 */
const TECHNIQUES = rx(
  "\\banalisis de (las )?producciones\\b|\\bobservacion sistematica\\b|\\bencuestas?\\b|\\bcuestionarios?\\b" +
    "|\\bentrevistas?\\b",
);
/** Section words, not everyday ones: «el producto de dos números» or «resuelve el problema» say nothing. */
const CONTEXT = rx("\\bcontextualizacion\\b|\\bsituacion de partida\\b|\\bcontexto\\s*:");
const CHALLENGE = rx("\\breto\\b|\\bpregunta guia\\b|\\bpregunta motriz\\b|\\bdesafio\\b|\\bproblema\\s*:");
const PRODUCT = rx("\\bproducto final\\b|\\bproduccion final\\b|\\bproducto\\s*:");
const WEIGHT = rx("\\bpondera|\\bpuntuacion\\b|\\d+\\s*%");
const INSTRUMENT = rx("\\binstrumento");
/**
 * «Instrumento de evaluación» or «Instrumento:» followed, within eight words of the same clause, by a tool: Canarias
 * calls that a tool (TERM-001). «·», «;» and «.» end the clause, so a later «Herramienta: rúbrica» is fine.
 */
const TOOL_AS_INSTRUMENT = rx(
  "\\binstrumentos?(?: de evaluacion\\b|\\s*:)(?:[^\\w·;.]+(?!herramienta|tecnica)\\w+){0,8}?[^\\w·;.]+" +
    "(rubrica|lista de cotejo|escala de valoracion|diana)\\b",
);
/** Where an instrument is done, from its own words: productions outside the resource. */
const OUTSIDE = rx(
  "\\bexposicion|\\bmaqueta|\\bcuaderno|\\bmural|\\boral\\b|\\bdebate|\\bpresentacion|\\bportafolio|\\bporfolio" +
    "|\\bcartel|\\bdramatizacion|\\bexperimento|\\ben clase\\b|\\bfuera del recurso\\b|\\ben papel\\b" +
    "|\\bpropuesta de conservacion\\b",
);
export const ARTICLE = rx("^(?:el|la|los|las|un|una|unos|unas)\\s+");
const DESCRIBED = rx("\\b(?:descrit[ao]|mencionad[ao]|explicad[ao]|referid[ao]|citad[ao])\\b");
/** «de la página X»: a masked page name that the instrument calls a page. */
const CALLED_PAGE = rx("\\bpagina\\W*\\0(\\d+)\\0", "g");
const MASKED = /\0(\d+)\0/g;
const SEPARATOR = rx(",|\\by\\b");
/** Criterion codes and brackets, which are not part of an instrument's name. */
const ASIDE = rx("\\([^)]*\\)|\\b[A-Z0-9]+CE\\d+\\.\\d+\\b", "g");

/** «Instrumento: …», «Técnica de evaluación: …»: the text after a label, up to a separator. */
const label = (name: string, flags = "i") => rx(`\\b${name}(?:\\s+de\\s+evaluaci[oó]n)?\\s*:\\s*([^·|;\\n]+)`, flags);
const INSTRUMENT_LABEL = label("instrumentos?", "gi");
const TECHNIQUE_LABEL = label("t[eé]cnicas?");
const TOOL_LABEL = label("herramientas?");

/** An instrument declared with a label: the criteria it names, where it is done, and its technique and tool. */
export interface Declared {
  codes: string[];
  row: { instrument: string; where: string; technique: string | null; tool: string | null };
  idevice: Idevice;
  /** Pages of the resource it names. */
  pages: string[];
}

const TASK = "tarea descrita en un texto";

/**
 * Where each instrument of a label is done: a page named in its own words, outside, or a described task.
 *
 * A page counts only when named as a whole word; the longest name wins. Page names are masked first, so their own «y»
 * or commas do not split them and their words do not read as outside the resource. An instrument outside the resource
 * may share its topic with a page, so it keeps the page only when it calls it a page («de la página X») and does not
 * say that the page describes or mentions it.
 */
function instrumentPlaces(instrument: string, pages: readonly string[]): string[] {
  let folded = fold(instrument);
  const named: string[] = [];
  for (const name of pages.toSorted((a, b) => length(b) - length(a))) {
    if (!strip(fold(name))) continue; // a page without a name would match anywhere
    const masked = folded.replace(rx(`(?<!\\w)${escape(fold(name))}(?!\\w)`, "g"), `\0${named.length}\0`);
    if (masked === folded) continue;
    folded = masked;
    named.push(name);
  }
  const pagesIn = (text: string, pattern: RegExp) => Array.from(text.matchAll(pattern), ([, n]) => named[Number(n)]!);
  return folded.split(SEPARATOR).flatMap((part) => {
    const words = part.replace(MASKED, " ");
    if (OUTSIDE.test(words)) {
      return ["fuera del recurso", ...(DESCRIBED.test(words) ? [] : pagesIn(part, CALLED_PAGE))];
    }
    const mine = pagesIn(part, MASKED);
    if (mine.length) return mine;
    return strip(part) ? [TASK] : [];
  });
}

function declaredInstruments(
  texts: readonly Paragraph[],
  criteria: readonly string[],
  pages: readonly string[],
): Declared[] {
  const known = new Set(pages);
  const patterns = criteria.map((code) => [code, rx(`${escape(code)}(?!\\d)`)] as const);
  const declared: Declared[] = [];
  for (const [idevice, text] of texts) {
    const after = (pattern: RegExp) => {
      const found = pattern.exec(text)?.[1];
      return found === undefined ? null : strip(found, " .");
    };
    // Once per text, not per label: both may be thousands.
    const technique = after(TECHNIQUE_LABEL);
    const tool = after(TOOL_LABEL);
    const codes = patterns.filter(([, pattern]) => pattern.test(text)).map(([code]) => code);
    for (const [, found = ""] of text.matchAll(INSTRUMENT_LABEL)) {
      const instrument = strip(found, " .");
      const name = fold(instrument);
      // A tool called an instrument: TERM-001 says so. And self and peer assessment are neither.
      if (TOOL_FIRST.test(name.replace(ARTICLE, "")) || SELF_OR_PEER.test(name)) continue;
      const places = [...new Set(instrumentPlaces(instrument, pages))];
      const described = places.map((place) => (known.has(place) ? `iDevice de la página «${place}»` : place));
      declared.push({
        codes,
        row: {
          instrument,
          where: described.join(", ") || TASK,
          technique,
          tool,
        },
        idevice,
        pages: places.filter((place) => known.has(place)),
      });
    }
  }
  return declared;
}

/** Each instrument of a label, without criterion codes or brackets: «Exposición oral (X01CE1.1), maqueta». */
function instrumentParts(instrument: string): string[] {
  return fold(instrument.replace(ASIDE, " ")).split(SEPARATOR).map(collapse).filter(Boolean);
}

/** What the report shows for each criterion. */
export interface AssessmentRow {
  criterion: string;
  instrument: string | null;
  where: string | null;
  technique: string | null;
  tool: string | null;
}

/** One row per criterion and instrument. Instruments that name no criterion cover them all, if none names one. */
function assessmentRows(declared: readonly Declared[], criteria: readonly string[]): AssessmentRow[] {
  const linked = declared.some(({ codes }) => codes.length);
  const empty = { instrument: null, where: null, technique: null, tool: null };
  return criteria.flatMap((criterion) => {
    const mine = declared.filter(({ codes }) => !linked || codes.includes(criterion)).map(({ row }) => row);
    return (mine.length ? mine : [empty]).map((row) => ({ criterion, ...row }));
  });
}

export const SA_RULES = Array.from({ length: 10 }, (_, n) => `SA-${`${n + 1}`.padStart(3, "0")}`);
/**
 * Those about assessment, which also apply to an OA that includes it. SA-006 (variety of instruments) is a requirement
 * of an SA, not of an OA with assessment.
 */
export const SA_ASSESSMENT = ["SA-003", "SA-004", "SA-005", "SA-007", "SA-009", "SA-010"];
const PENDING = " Aparece en las recomendaciones para el profesorado: llévalo a la evaluación de la guía didáctica.";
const PENDING_INSTRUMENTS =
  " Las recomendaciones para el profesorado nombran instrumentos: llévalos a la evaluación de la guía didáctica.";

/** SA-001 to SA-010, and what each criterion is assessed with. */
export function checkSa(
  pkg: Package,
  texts: readonly Paragraph[],
  criteria: readonly string[],
  glossary: Glossary,
  nodes: Curriculum["nodes"],
  rubrics: Rubrics | null,
): { results: Result[]; assessment: AssessmentRow[] } {
  const words = MESSAGES[glossary];
  // Recommendations are teacher context: they never declare the SA's assessment. They are read only for terminology
  // and for warnings about a wrong practice.
  const own = texts.filter(([idevice]) => !isTeacherAdvice(idevice));
  const advice = texts.filter(([idevice]) => isTeacherAdvice(idevice));
  // Pages where learners do activities, outside the guide and its subpages («Evaluación», «Recursos»).
  const guide = guidePages(pkg);
  const active = new Set(visibleActivities(pkg).map((idevice) => idevice.pageId));
  const pages = pkg.pages.filter(({ pageId }) => active.has(pageId) && !guide.has(pageId)).map(({ name }) => name);

  const declared = declaredInstruments(own, criteria, pages);
  const advised = declaredInstruments(advice, criteria, pages);
  const folded = fold(own.map(([, text]) => text).join(" "));
  const foldedAdvice = fold(advice.map(([, text]) => text).join(" "));
  const instruments = new Set(declared.flatMap(({ row }) => instrumentParts(row.instrument)));
  const note = hasSelfOrPeer(pkg, own) ? SELF_OR_PEER_NOTE : "";

  // Only the teacher's tools: rubrics and checklists in teacher-only mode, or named outside self or peer assessment. A
  // tool inside a teacher-recommendations block is context, not the SA's evaluation. The words of a checklist or rubric
  // say nothing more: eXeLearning writes «Completa la lista de cotejo…» in every new checklist for learners.
  const teacherText = own.filter(([{ type }, text]) => !TOOL_OR_SELF.has(type) && !SELF_OR_PEER.test(fold(text)));
  const hasTool =
    pkg.idevices.some(
      (i) => TOOL_OR_SELF.has(i.type) && i.teacherOnly && !isUnwrittenChecklist(i) && !isTeacherAdvice(i),
    ) || TOOLS.test(fold(teacherText.map(([, text]) => text).join(" ")));
  const namesTechnique = (all: readonly Declared[]) => all.some(({ row }) => row.technique);

  // A weighting needs an instrument in the same paragraph: by that word or by a declared instrument's name. It is a
  // warning about a wrong practice, so a recommendation that describes one still counts.
  const named = [...instruments, ...advised.flatMap(({ row }) => instrumentParts(row.instrument))];
  const weighted = [...own, ...advice].filter(([, text]) => {
    const each = fold(text);
    return WEIGHT.test(each) && (INSTRUMENT.test(each) || named.some((name) => each.includes(name)));
  });

  const answer = (rule: string, ok: boolean, yes: string, no: string) =>
    result(rule, ok ? "PASS" : "REVIEW", null, ok ? yes : no);
  const undeclared = [words.undeclared, hasTool ? words.onlyTool : "", advised.length ? PENDING_INSTRUMENTS : "", note];
  const results = [
    answer(
      "SA-001",
      CONTEXT.test(folded) && CHALLENGE.test(folded),
      "Hay contextualización y reto o pregunta guía.",
      "No se encuentran la contextualización y el reto o pregunta guía.",
    ),
    answer("SA-002", PRODUCT.test(folded), "Hay un producto final.", "No se identifica un producto final."),
    declared.length
      ? result("SA-003", "PASS", null, words.declared + note, where(unique(declared.map(({ idevice }) => idevice))))
      : result("SA-003", "REVIEW", hasTool ? "herramienta" : null, undeclared.join("")),
    answer("SA-004", hasTool, words.tool, words.noTool + (TOOLS.test(foldedAdvice) ? PENDING : "")),
    answer(
      "SA-005",
      TECHNIQUES.test(folded) || namesTechnique(declared),
      words.technique,
      words.noTechnique + (TECHNIQUES.test(foldedAdvice) || namesTechnique(advised) ? PENDING : ""),
    ),
    instruments.size
      ? answer("SA-006", instruments.size > 1, words.varied + note, words.one + note)
      : result("SA-006", "NOT_APPLICABLE", null, words.none + note),
    weighted.length
      ? result("SA-007", "REVIEW", null, words.weighted, where(unique(weighted.map(([idevice]) => idevice))))
      : result("SA-007", "PASS", null, words.unweighted),
    // One visible reflection on the learning process is enough: the same check as OA-004.
    checkMetacognition("SA-008", pkg),
    checkInIdevice([...declared, ...advised], words),
    ...checkTools(pkg, teacherText, { criteria, nodes, rubrics, glossary, note }),
  ];
  return { results, assessment: assessmentRows(declared, criteria) };
}

/**
 * SA-009. Activities are usually formative: one used as an instrument decides the grade, so the teacher confirms it. A
 * recommendation that names one is a warning too, though it declares nothing in the report.
 */
function checkInIdevice(all: readonly Declared[], words: (typeof MESSAGES)[Glossary]): Result {
  if (!all.length) return result("SA-009", "NOT_APPLICABLE", null, words.none);
  const inIdevices = all.filter(({ pages }) => pages.length);
  if (!inIdevices.length) return result("SA-009", "PASS", null, words.noIdevice);
  const names = new Set(inIdevices.flatMap(({ pages }) => pages.map((name) => `«${name}»`)));
  const evidence = where(unique(inIdevices.map(({ idevice }) => idevice)));
  return result("SA-009", "REVIEW", null, `${words.inIdevice}${[...names].join(", ")}.`, evidence);
}

/** TERM-001: a rubric, checklist, rating scale or target is a tool, not an instrument (Canarias vocabulary). */
export function checkTerms(texts: readonly Paragraph[]): Result {
  const found = texts.find(([, text]) => TOOL_AS_INSTRUMENT.test(fold(text)));
  if (!found) return result("TERM-001", "PASS", null, "No se llama instrumento a una herramienta de evaluación.");
  const [idevice, text] = found;
  const quote = length(text) <= 160 ? text : `${cutAtSpace(text, 160)} […]`;
  const message =
    `«${quote}»: los instrumentos son productos del alumnado; la rúbrica, la lista de cotejo, la escala de ` +
    "valoración y la diana son herramientas del profesorado.";
  return result("TERM-001", "REVIEW", null, message, where([idevice]));
}
