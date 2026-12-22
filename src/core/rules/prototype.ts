/** The rules ported so far, for scripts/parity.ts. check() will take their place (#68). */
import type { Package } from "../elpx.ts";
import { compareCodePoints } from "../py.ts";
import { checkJustification, checkMetacognition } from "./oa.ts";
import type { Result } from "./result.ts";
import { checkAssessment, type Glossary } from "./sa.ts";

/** What these rules take from the rest of the report. */
export interface Context {
  glossary: Glossary;
  declarations: { selections: { type: string; code: string }[] }[];
}

export function checkPorted(pkg: Package, { glossary, declarations }: Context): Result[] {
  const codes = declarations.flatMap(({ selections }) => selections.filter(({ type }) => type === "criterio"));
  const criteria = [...new Set(codes.map(({ code }) => code))].sort(compareCodePoints);
  return [
    checkMetacognition("OA-004", pkg),
    checkJustification(pkg),
    checkMetacognition("SA-008", pkg),
    ...checkAssessment(pkg, criteria, glossary),
  ];
}
