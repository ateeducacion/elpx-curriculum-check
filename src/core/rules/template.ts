/** TPL-001: the template's indications are for whoever prepares the resource and must go before publishing. */
import type { Idevice, Package } from "../elpx.ts";
import { textBlocks } from "../html-text.ts";
import { collapse, fold } from "../py.ts";
import { type Result, result, unique, where } from "./result.ts";
import { isTeacherAdvice, isUnwrittenChecklist, TEMPLATE_NOTE, TEMPLATE_PLACEHOLDER } from "./text.ts";

/** Names of the iDevices' pages: «A», «B» y «C». */
function pagesOf(idevices: readonly Idevice[]): string {
  const names = [...new Map(idevices.map((i) => [i.pageId, i.pageName])).values()].map((name) => `«${name}»`);
  const last = names.pop() ?? "";
  return names.length ? `${names.join(", ")} y ${last}` : last;
}

/**
 * The template's «Recomendaciones para el profesorado» stay, in teacher mode. A hidden iDevice is never published: it
 * passes.
 */
export function checkTemplate({ idevices }: Package): Result {
  const indications: Idevice[] = [];
  const advice: Idevice[] = [];
  const shown: Idevice[] = [];
  for (const idevice of idevices) {
    if (!(idevice.learnerVisible || idevice.teacherOnly)) continue;
    const title = collapse(fold(idevice.blockName));
    const units = textBlocks(idevice.htmlView, { splitBreaks: true }).map((unit) => collapse(fold(unit)));
    const isAdvice = isTeacherAdvice(idevice);
    if (TEMPLATE_NOTE.test(units.join(" "))) {
      indications.push(idevice);
    } else if ([title, ...units].some((unit) => TEMPLATE_PLACEHOLDER.test(unit)) || isUnwrittenChecklist(idevice)) {
      // In the teacher recommendations only the placeholder goes: the box stays.
      (isAdvice ? advice : indications).push(idevice);
    }
    if (isAdvice && idevice.learnerVisible) shown.push(idevice);
  }
  const parts: string[] = [];
  if (indications.length) {
    parts.push(`Quedan indicaciones de la plantilla sin borrar en ${pagesOf(indications)}.`);
  }
  if (advice.length) {
    parts.push(
      `En las «Recomendaciones para el profesorado» de ${pagesOf(advice)} queda el texto de la plantilla: ` +
        "sustitúyelo por la recomendación; la caja se queda.",
    );
  }
  if (shown.length) {
    parts.push(
      `Las «Recomendaciones para el profesorado» de ${pagesOf(shown)} las ve el alumnado: pásalas a modo docente.`,
    );
  }
  if (!parts.length) return result("TPL-001", "PASS", null, "No quedan indicaciones de la plantilla.");
  const evidence = where(unique([...indications, ...advice, ...shown]));
  return result("TPL-001", "REVIEW", null, parts.join(" "), evidence);
}
