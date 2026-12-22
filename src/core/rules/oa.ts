/** Orientations for a learning object (OA). Never a FAIL. */
import type { Idevice, Package } from "../elpx.ts";
import { casefold, fold, normalize, rx, whole } from "../py.ts";
import { SELF_OR_PEER } from "./assessment.ts";
import { type Result, result, where } from "./result.ts";
import {
  activityKind,
  clauses,
  guidePages,
  isGuideName,
  isTeacherAdvice,
  isTemplateGuidance,
  namesOf,
  ownText,
  readableBlocks,
} from "./text.ts";

/**
 * As real justifications say each part: «se reconocerán patrones», «aplicando…», «para encontrar soluciones». They are
 * searched on the folded text followed by the lowercase one, which keeps the accent that tells a future («trabajarás»)
 * from «maneras» or «se considera».
 */
const JUSTIFICATION_PARTS: [string, RegExp][] = [
  ["qué se aprenderá", rx("\\baprender|\\b(?!(?:ser|estar)án?\\b)\\w+(?:ará|erá|irá)[ns]?\\b")],
  [
    "a través de qué",
    // ponytail: a list of names and nouns that end as a gerund; grow it with the false positives the corpus shows.
    rx(
      "\\ba traves del?\\b|\\bmediante\\b" +
        // «a partir de la observación», not of a moment, an age or a course: «de ahora», «de los 8 años», «de 6.º».
        "|\\ba partir del? (?!(?:(?:los|las|el|la) )?(?:\\d|primer|segund|tercer|cuart|quint|sext|ahora|hoy|manana" +
        "|entonces|aqui|est[eao]s?\\b|es[ae]s?\\b|curso|ciclo|nivel|trimestre|edad))" +
        "|\\b(?!(?:fernando|armando|orlando|rolando|comando)\\b)\\w{3,}(?:ando|iendo)\\b",
    ),
  ],
  [
    "con qué finalidad",
    rx(
      "\\bfinalidad\\b|\\bcon el fin de\\b|\\bcon el objetivo de\\b|\\bproposito\\b" +
        "|\\bpara (?:que\\b|(?!(?:primer|tercer|cualquier)\\b)\\w+[aei]r(?:se|lo|la|los|las|le|les)?\\b)",
    ),
  ],
];
const JUSTIFICATION_NAME = rx("\\bjustificacion\\b");

/**
 * A moment of reflection on the learning process. «Ha(n) aprendido» can address usted(es) or refer to a third party: an
 * explicit subject such as «el protagonista» after the verb is not evidence about the learner.
 */
const LEARNED =
  "(?:(?:he|has|hemos|hab[eé]is) aprendido\\b" +
  "|han? aprendido\\b(?=$|[?!.:,;]|\\s+(?:usted(?:es)?|hoy|en|durante|con|de|al|esta|este|y)\\b))";
const LEARNER = "(?:me|te|nos|os|les?)";
const STRATEGIES =
  `\\bestrategias\\s+(?:que\\s+)?(?:${LEARNER} (?:han ayudado|han servido|ayudaron)` +
  "|(?:he|has|hemos|hab[eé]is) (?:usado|utilizado|aplicado)\\b[^.?!]{0,80}\\baprend\\w*" +
  "|(?:us|utiliz|aplic)(?:o|as|amos|[aá]is|aste|asteis|aron(?: ustedes)?) para aprender)\\b";
/** Remove only the knowledge check, leaving any reflection that follows it in the same paragraph. */
const KNOWLEDGE_PROMPT = rx(
  "\\b(?:comprueba|comprueben|recuerda|recuerden|repasa|repasen|" +
    `demuestra|demuestren|verifica|verifiquen)\\s+qué\\s+${LEARNED}`,
  "g",
);
/** A question about the learning process, on text that keeps its accents: «qué» asks, «que» relates. */
const METACOGNITION_QUESTION = rx(
  `\\bqué\\s+${LEARNED}` +
    `|\\bqué\\s+${STRATEGIES}` +
    `|\\bqué (?:es lo que )?(?:más )?${LEARNER} ha (?:costado (?:más )?|ayudado a )aprender\\b` +
    "|\\bqué\\s+dificultades\\b[^.]{0,120}\\b(?:he|has|hemos|hab[eé]is)\\b[^.]{0,60}\\bsuper(?:ado|ó|ar)\\w*" +
    `|\\bcómo\\s+(?:lo\\s+)?${LEARNED}` +
    "|\\bqué\\s+cambiarías en tu manera de aprender\\b",
);
/** What makes a verb's object a reflection on learning, not just a text about strategies or difficulties. */
const LEARNING_CONTEXT =
  "(?:\\b(?:tu|mi|nuestro|vuestro)\\s+(?:propio\\s+)?(?:proceso de\\s+)?aprendizaje\\b" +
  `|${STRATEGIES}` +
  "|\\b(?:he|has|hemos|hab[eé]is)\\b[^.]{0,60}\\bsuper\\w*\\s+(?:mis|tus|nuestras|vuestras) dificultades\\b)";
/** An instruction that asks the learner to reflect, on folded text. */
const METACOGNITION_INSTRUCTION = rx(
  "\\b(?:reflexiona|reflexionar|piensa|piensan|piensen|pensar|escribe|escribir|identifica|identificar|" +
    "valora|valorar|analiza|analizar|compara|comparar|explica|explicar|describe|describir|justifica|justificar|" +
    "argumenta|argumentar|responde|responder|anota|anotar|completa|completar|señala|señalar|marca|marcar|" +
    "ordena|ordenar|clasifica|clasificar|relaciona|relacionar|dibuja|dibujar|crea|crear|elabora|elaborar|" +
    "propone|proponer|propón|enumera|enumerar|resume|resumir)\\b" +
    `[^.]{0,120}${LEARNING_CONTEXT}` +
    "|\\b(?:reflexiona|reflexionar|piens\\w*|pens\\w*|escribe|escribir|identifica|identificar|valora|valorar|" +
    `analiza|analizar|justifica|justificar)\\w*[^.]{0,120}\\b(?:lo aprendido|lo que ${LEARNED})\\b`,
);
/** A heading about the learner's own learning helps interpret an instruction below, never on its own. */
const LEARNING_NAME = rx(
  "\\b(?:que (?:he|has|hemos|han) aprendido|metacogni|(?:mi|tu|nuestro|vuestro) (?:proceso de )?aprendizaje" +
    "|diario de aprendizaje)",
);
/** Only an open response can rely on the heading for its subject. */
const SHORT_RESPONSE = rx(
  whole(
    "(?:escribe|anota|enumera|resume) (?:una |dos |tres |\\d+ |tus? )?(?:ideas?|reflexiones|reflexion|aprendizajes?)" +
      "(?: clave| principales)?[.!]?",
  ),
);
/** An activity that asks for knowledge, not for a reflection on how it was learned. */
const KNOWLEDGE_ACTIVITY = rx("\\b(?:cuestionario|test|examen|prueba|quiz|comprueba|recuerda|repasa)\\b");
/** A clause that denies or forbids a reflection is not positive evidence. */
const NEGATION = rx("\\b(?:sin|ni|no(?!\\s+obstante))\\b");
const NEGATED_TERM = rx(
  "\\b(?:explic|expliq|escrib|reflexion|piens|pens|respond|contest|dig|mencion|valora|analiz|incluy|hay|contien|tien|" +
    "promuev|fomenta|existe|es)\\w*|\\b(?:autoevaluacion|coevaluacion|metacognicion)\\b",
  "g",
);

/** Whether a clause denies or forbids a reflection. A difficulty may itself be negated («lo que no has entendido»). */
function isDenial(clause: string): boolean {
  const folded = fold(clause);
  const negation = NEGATION.exec(folded);
  if (!negation) return false;
  NEGATED_TERM.lastIndex = negation.index + negation[0].length;
  return NEGATED_TERM.exec(folded) !== null;
}

/** Whether a plain text invites reflection on the learning process, rather than merely mentioning it. */
export function reflects(text: string): boolean {
  const kept = clauses(text)
    .filter((clause) => !isDenial(clause))
    .join(" ");
  const composed = casefold(normalize(kept, "NFC")).replace(KNOWLEDGE_PROMPT, "");
  return METACOGNITION_QUESTION.test(composed) || METACOGNITION_INSTRUCTION.test(fold(composed));
}

const ASSESSED = new Set(["actividad", "autoevaluacion", "herramienta"]);

/** iDevices where learners can reflect on their own learning, with the same criteria for an OA and an SA. */
function metacognition(pkg: Package): Idevice[] {
  const byId = new Map(pkg.pages.map((page) => [page.pageId, page]));
  const guide = guidePages(pkg);
  return pkg.idevices.filter((idevice) => {
    // What learners see: not teacher-only, not the guide, not a template box nor a teacher recommendation.
    if (idevice.type === "lomloe" || !idevice.learnerVisible || idevice.teacherOnly) return false;
    if (isTeacherAdvice(idevice) || isTemplateGuidance(idevice)) return false;
    if (guide.has(idevice.pageId) || isGuideName(idevice.pageName)) return false;
    const blocks = readableBlocks(idevice);
    if (blocks.some(reflects)) return true;
    // A page or block name is context, not proof: a quiz or a self-assessment named «Reflexión» still needs text that
    // invites reflection, and an expository text does not become an activity by its title.
    if (!blocks.some((block) => SHORT_RESPONSE.test(fold(block)))) return false;
    if (![...namesOf(idevice, byId)].some((name) => LEARNING_NAME.test(fold(name)))) return false;
    const folded = fold(blocks.join(" "));
    return !(ASSESSED.has(activityKind(idevice)) || SELF_OR_PEER.test(folded) || KNOWLEDGE_ACTIVITY.test(folded));
  });
}

/** OA-004 and SA-008: the same visible moment of reflection satisfies both; its absence is a REVIEW. */
export function checkMetacognition(rule: "OA-004" | "SA-008", pkg: Package): Result {
  const evidence = where(metacognition(pkg));
  if (evidence.length) {
    return result(rule, "PASS", null, "Hay un momento visible de reflexión sobre el propio aprendizaje.", evidence);
  }
  return result(
    rule,
    "REVIEW",
    null,
    "No se identifica un momento visible de reflexión sobre el propio aprendizaje. Revísalo: una autoevaluación " +
      "o una coevaluación solo cuentan si invitan a reflexionar sobre cómo se aprende.",
  );
}

/** OA-005, visible or in teacher mode: the justification says what the OA is for, whoever reads it. */
export function checkJustification({ idevices }: Package): Result {
  const justification = idevices.filter(
    (i) => (i.learnerVisible || i.teacherOnly) && JUSTIFICATION_NAME.test(fold(i.pageName)) && !isTemplateGuidance(i),
  );
  if (!justification.length) {
    return result("OA-005", "REVIEW", null, "No se encuentra una página de justificación.");
  }
  const raw = justification.map(ownText).join(" ");
  const text = `${fold(raw)}\n${casefold(normalize(raw, "NFC"))}`;
  const missing = JUSTIFICATION_PARTS.filter(([, pattern]) => !pattern.test(text)).map(([part]) => part);
  const evidence = where(justification);
  if (missing.length) {
    return result("OA-005", "REVIEW", null, `A la justificación le falta: ${missing.join(", ")}.`, evidence);
  }
  const message = "La justificación dice qué se aprenderá, a través de qué y para qué.";
  return result("OA-005", "PASS", null, message, evidence);
}
