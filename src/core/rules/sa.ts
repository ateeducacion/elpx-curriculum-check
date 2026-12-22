/** Orientations for the assessment of a learning situation (SA). Never a FAIL. */
import type { Idevice, Package } from "../elpx.ts";
import { collapse, escape, fold, length, rx, strip } from "../py.ts";
import { hasSelfOrPeer, SELF_OR_PEER, SELF_OR_PEER_NOTE } from "./assessment.ts";
import { type Result, result, unique, where } from "./result.ts";
import { guidePages, isTeacherAdvice, type Paragraph, paragraphs, visibleActivities } from "./text.ts";

export type Glossary = "canarias" | "general";

/**
 * Messages by vocabulary. Canarias names the triad (instrument, technique, tool); the general vocabulary names each
 * element by its function, because elsewhere a rubric is often called an instrument.
 */
const MESSAGES = {
  canarias: {
    varied: "Los instrumentos son variados.",
    one: "Solo consta un instrumento.",
    none: "No constan instrumentos.",
    inIdevice: "Se usa un iDevice como instrumento de evaluación: ",
    noIdevice: "Ningún iDevice se usa como instrumento de evaluación.",
  },
  general: {
    varied: "Las producciones del alumnado son variadas.",
    one: "Solo consta un tipo de producción del alumnado.",
    none: "No constan producciones del alumnado.",
    inIdevice: "Una actividad del recurso sirve para valorar el criterio: ",
    noIdevice: "Ninguna actividad del recurso sirve para valorar el criterio.",
  },
} as const;

const TOOL_FIRST = rx("^(?:\\brubricas?\\b|\\blistas? de cotejo\\b|\\bescalas? de valoracion\\b|\\bdianas?\\b)");
/** Where an instrument is done, from its own words: productions outside the resource. */
const OUTSIDE = rx(
  "\\bexposicion|\\bmaqueta|\\bcuaderno|\\bmural|\\boral\\b|\\bdebate|\\bpresentacion|\\bportafolio|\\bporfolio" +
    "|\\bcartel|\\bdramatizacion|\\bexperimento|\\ben clase\\b|\\bfuera del recurso\\b|\\ben papel\\b" +
    "|\\bpropuesta de conservacion\\b",
);
const ARTICLE = rx("^(?:el|la|los|las|un|una|unos|unas)\\s+");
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
    for (const [, found = ""] of text.matchAll(INSTRUMENT_LABEL)) {
      const instrument = strip(found, " .");
      const name = fold(instrument);
      // A tool called an instrument: TERM-001 says so. And self and peer assessment are neither.
      if (TOOL_FIRST.test(name.replace(ARTICLE, "")) || SELF_OR_PEER.test(name)) continue;
      const places = [...new Set(instrumentPlaces(instrument, pages))];
      const described = places.map((place) => (known.has(place) ? `iDevice de la página «${place}»` : place));
      declared.push({
        codes: patterns.filter(([, pattern]) => pattern.test(text)).map(([code]) => code),
        row: {
          instrument,
          where: described.join(", ") || TASK,
          technique: after(TECHNIQUE_LABEL),
          tool: after(TOOL_LABEL),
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

/** SA-006 and SA-009. The other rules about assessment will join them. */
export function checkAssessment(pkg: Package, criteria: readonly string[], glossary: Glossary): Result[] {
  const words = MESSAGES[glossary];
  const texts = paragraphs(pkg);
  // Recommendations are teacher context: they never declare the SA's assessment, but they warn of a wrong practice.
  const own = texts.filter(([idevice]) => !isTeacherAdvice(idevice));
  const advice = texts.filter(([idevice]) => isTeacherAdvice(idevice));
  // Pages where learners do activities, outside the guide and its subpages («Evaluación», «Recursos»).
  const guide = guidePages(pkg);
  const active = new Set(visibleActivities(pkg).map((idevice) => idevice.pageId));
  const pages = pkg.pages.filter(({ pageId }) => active.has(pageId) && !guide.has(pageId)).map(({ name }) => name);

  const declared = declaredInstruments(own, criteria, pages);
  const all = [...declared, ...declaredInstruments(advice, criteria, pages)];
  const instruments = new Set(declared.flatMap(({ row }) => instrumentParts(row.instrument)));
  const note = hasSelfOrPeer(pkg, own) ? SELF_OR_PEER_NOTE : "";
  const variety = instruments.size
    ? result(
        "SA-006",
        instruments.size > 1 ? "PASS" : "REVIEW",
        null,
        (instruments.size > 1 ? words.varied : words.one) + note,
      )
    : result("SA-006", "NOT_APPLICABLE", null, words.none + note);

  // Activities are usually formative: one used as an instrument decides the grade, so the teacher confirms it.
  const inIdevices = all.filter((each) => each.pages.length);
  if (!all.length) return [variety, result("SA-009", "NOT_APPLICABLE", null, words.none)];
  if (!inIdevices.length) return [variety, result("SA-009", "PASS", null, words.noIdevice)];
  const names = new Set(inIdevices.flatMap((each) => each.pages.map((name) => `«${name}»`)));
  const message = `${words.inIdevice}${[...names].join(", ")}.`;
  return [variety, result("SA-009", "REVIEW", null, message, where(unique(inIdevices.map(({ idevice }) => idevice))))];
}
