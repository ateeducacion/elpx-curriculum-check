/** Self and peer assessment. They inform learners and teachers, but only the teacher's assessment decides. */
import type { Package } from "../elpx.ts";
import { fold, rx } from "../py.ts";
import { clauses, isTemplateGuidance, namesOf, type Paragraph, TOOL_OR_SELF } from "./text.ts";

const SELF_OR_PEER_SOURCE = "\\b(?:auto|co)-?evalu";
export const SELF_OR_PEER = rx(SELF_OR_PEER_SOURCE);
const EACH_SELF_OR_PEER = rx(SELF_OR_PEER_SOURCE, "g");
/**
 * What denies it, right before it: «sin», «ni ninguna», «no hay», «no se incluyen actividades de». A «no» about
 * something else («no hay examen: …», «sin embargo, …») does not.
 */
const NO_SELF_OR_PEER = rx(
  "\\b(?:sin|ni|no\\s+(?:se\\s+)?(?:hay|habra|hace|incluy|contempl|tien|contien|plante|propon|preve|exist|realiz|llev" +
    "|us)\\w*)(?:\\s+(?:ni|la|el|las|una?|ningun|ninguna|hacer|incluir|actividad|actividades|momentos?|de))*\\s*$",
);
/** Whether the criterion provides for them is left to a person: the rules never guess it (#72). */
export const SELF_OR_PEER_NOTE =
  " La autoevaluación y la coevaluación no cuentan para calificar, salvo que el criterio de evaluación lo contemple. " +
  "Si es el caso, revísalo.";

/** Whether a text mentions self or peer assessment without denying it. Each mention is read on its own. */
export function mentionsSelfOrPeer(text: string): boolean {
  return clauses(text).some((clause) => {
    const folded = fold(clause);
    let start = 0;
    for (const match of folded.matchAll(EACH_SELF_OR_PEER)) {
      // Only the 80 characters before it, of one or two units: a bounded slice keeps a long untrusted text linear.
      const before = [...folded.slice(Math.max(start, match.index - 160), match.index)].slice(-80).join("");
      if (!NO_SELF_OR_PEER.test(before)) return true;
      start = match.index + match[0].length;
    }
    return false;
  });
}

/**
 * Whether the resource has self or peer assessment: a checklist or rubric for learners, one of their blocks or pages
 * (or a page above it) named so, or a text that mentions it without denying it. The lomloe iDevice is left out: the
 * official text of a criterion is not something the resource does.
 */
export function hasSelfOrPeer({ pages, idevices }: Package, texts: readonly Paragraph[]): boolean {
  const byId = new Map(pages.map((page) => [page.pageId, page]));
  const shown = idevices.filter((i) => i.learnerVisible && i.type !== "lomloe" && !isTemplateGuidance(i));
  return (
    shown.some((i) => TOOL_OR_SELF.has(i.type) || [...namesOf(i, byId)].some(mentionsSelfOrPeer)) ||
    texts.some(([idevice, text]) => idevice.type !== "lomloe" && mentionsSelfOrPeer(text))
  );
}
