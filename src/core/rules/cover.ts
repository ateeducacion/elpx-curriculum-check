/** CUR-006: the template's cover («Portada») names the areas and the course the lomloe iDevice declares. */
import type { Curriculum } from "../curriculum.ts";
import type { Package } from "../elpx.ts";
import { collapse, compareCodePoints, escape, fold, length, repr, rx, whole } from "../py.ts";
import { DATASET, type Declaration } from "./lomloe.ts";
import { type Result, result, type Status, where } from "./result.ts";
import { isTemplateGuidance, ownText, ownUnits } from "./text.ts";
import { declaredCriteria } from "./type.ts";

const COVER = rx("\\bportada\\b");
/**
 * Words that do not tell one area from another: «Lengua Castellana y Literatura» → Lengua, Castellana. Matched on the
 * label as written, so the designator of «Matemáticas A» is kept.
 */
const AREA_STOPWORDS = new Set(["de", "del", "la", "las", "el", "los", "y", "e", "en", "a"]);
/**
 * «EP», «E.P.», «EI», «E.S.O.», «Bach.»: the stage as covers write it. ESO is matched on the unfolded text, in
 * capitals, so that «por eso» is not the stage.
 */
const STAGES = new Map([
  ["INF", rx("\\be\\.?\\s?i\\b\\.?|infantil")],
  ["PRI", rx("\\be\\.?\\s?p\\b\\.?|primaria")],
  ["ESO", rx("secundaria")],
  ["BAC", rx("bachillerato|\\bbach\\b")],
]);
const ESO = rx("\\bE\\.?\\s?S\\.?\\s?O\\b");
/** «6.º», «6º», «6°», «3.er», «1.ª»: the suffix goes right after the number, so «3 o 4 sesiones» is no course. */
const ORDINAL = "\\.?(?:[º°ª]|(?:o|er|a)\\b)";
const ORDINAL_WORDS = ["", "primer|primero", "segundo", "tercer|tercero", "cuarto", "quinto", "sexto"];
/** An ordinal followed by these words is not the course: «3.er ciclo», «2.º trimestre», «1.ª sesión». */
const NOT_COURSE = "(?!\\s*(?:ciclo|trimestre|sesion|evaluacion)\\b)";
/** The cover's fields of the template. Alone on a line they are unfilled; before a value, only a label. */
const FIELDS = "area, materia o ambito|nivel/ciclo/curso y etapa";
const COVER_FIELD = rx(whole(FIELDS));
const COVER_FIELDS = rx(FIELDS, "g");
const TRAILING_BRACKETS = rx("\\s*\\([^()]*\\)$");
const LANGUAGE = rx("\\(([^()]*)\\)$");
const WORDS = rx("\\w+", "g");
const ROMAN = /^[IVX]+$/;

/** «6.º», «6º» or «sexto». */
function ordinal(number: number): string {
  const words = ORDINAL_WORDS[number];
  return words ? `(?:\\b${number}${ORDINAL}|\\b(?:${words})\\b)` : `\\b${number}${ORDINAL}`;
}

/**
 * Words of an area's label that the cover must say: the language of «Lengua extranjera (Inglés)», else the first two
 * significant words without the Roman numeral of the course («Matemáticas I»).
 */
function areaWords(label: string): string[] {
  const name = label.replace(TRAILING_BRACKETS, "");
  const language = LANGUAGE.exec(name)?.[1];
  if (language !== undefined) return [fold(language)];
  const words = Array.from(name.matchAll(WORDS), ([word]) => word);
  return words
    .filter((word) => !AREA_STOPWORDS.has(word) && !ROMAN.test(word))
    .slice(0, 2)
    .map(fold);
}

function isOnCover(text: string, raw: string, { nodes }: Curriculum, subject: string): boolean {
  // ponytail: the area's first two significant words, «Conocimiento del Medio» for its long name, or its official
  // acronym; an initialism of the long name (CMNSC) is not recognised.
  const node = nodes[subject];
  const area = nodes[node?.materia ?? ""];
  const words = areaWords(area?.prefLabel ?? "");
  // A one-letter designator goes right after its word: «Matemáticas A», not any «a» on the cover.
  const named =
    words.length > 0 &&
    words.every((word, n) =>
      rx(length(word) === 1 ? `\\b${words[n - 1] ?? ""} ${word}\\b` : `\\b${word}\\b`).test(text),
    );
  // The acronym is the Materia's notation («PC9N»), also without the stage letter («C9N»): a whole word in capitals.
  const acronym = area?.notation ?? "";
  const pattern = `(?<![\\w.])${acronym.slice(0, 1)}?${escape(acronym.slice(1))}(?![\\w.])`;
  if (!named && !(acronym && rx(pattern).test(raw))) return false;

  const number = Number(nodes[node?.curso ?? ""]?.notation?.slice(1) ?? 0);
  const stage = (node?.etapa ?? "").replace(/^etapa:/, "");
  if (!STAGES.get(stage)?.test(text) && !(stage === "ESO" && ESO.test(raw))) return false;
  const said = [ordinal(number) + NOT_COURSE];
  // Primaria has three two-year cycles; Infantil, two of three years (0-3 and 3-6), and its courses go by age: the 4th
  // is the class of 3-year-olds.
  if (stage === "PRI") said.push(`${ordinal(Math.floor((number + 1) / 2))}\\s*ciclo\\b`);
  if (stage === "INF") said.push(`${ordinal(number <= 3 ? 1 : 2)}\\s*ciclo\\b`, `\\b${number - 1}\\s*anos?\\b`);
  return said.some((source) => rx(source).test(text));
}

/** In Primaria and Infantil it may give the cycle instead: the 3rd cycle of Primaria is 5th and 6th. */
export function checkCover(pkg: Package, curriculum: Curriculum, declarations: readonly Declaration[]): Result {
  const answer = (status: Status, message: string, evidence = where([])) =>
    result("CUR-006", status, null, message, evidence);
  const { subjects } = declaredCriteria(declarations, curriculum);
  const foreign = declarations.map(({ dataset }) => dataset).filter((dataset) => dataset !== DATASET);
  const other = [...new Set(foreign.map((each) => (typeof each === "string" ? each : repr(each))))];
  if (!subjects.length && !other.length) {
    return answer("NOT_APPLICABLE", "No hay criterios declarados con los que comparar.");
  }
  // The template's instructions box on the cover lists every cycle and course: not what the cover says. A hidden
  // iDevice is not published.
  const cover = pkg.idevices.filter((i) => i.learnerVisible && COVER.test(fold(i.pageName)) && !isTemplateGuidance(i));
  if (!cover.length) return answer("NOT_APPLICABLE", "El recurso no tiene la portada de la plantilla oficial.");
  if (!subjects.length) {
    const names = other.sort(compareCodePoints).join(", ");
    return answer("UNKNOWN", `No hay currículo fijado para el dataset ${names}.`);
  }
  const units = cover.flatMap(ownUnits).map((unit) => collapse(fold(unit)));
  if (units.some((unit) => COVER_FIELD.test(unit))) {
    return answer("NOT_APPLICABLE", "La portada conserva los textos de la plantilla (TPL-001).");
  }
  if (!units.length) return answer("UNKNOWN", "No se puede leer el texto de la portada.");
  const unknown = subjects.filter((subject) => !curriculum.nodes[subject]);
  if (unknown.length) return answer("UNKNOWN", `No están en el currículo: ${unknown.join(", ")}.`);

  const raw = cover.map(ownText).join(" ");
  const text = units.join(" ").replace(COVER_FIELDS, " ");
  const missing = subjects.filter((subject) => !isOnCover(text, raw, curriculum, subject));
  if (!missing.length) return answer("PASS", "La portada indica el área y el curso declarados.", where(cover));
  const labels = missing.map((subject) => curriculum.nodes[subject]?.prefLabel ?? subject).join(", ");
  const message = `La portada no coincide con la fundamentación curricular, que marca ${labels}.`;
  return answer("REVIEW", message, where(cover));
}
