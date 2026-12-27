/**
 * What the tests of the first version, in Python, checked, with the names they had, and what it answered (#68). The code
 * that wrote the fixture is in commit a47f7e3.
 * The fixture is not written again: a rule that changes on purpose is listed below.
 */
import { expect, test } from "bun:test";
import { join } from "node:path";
import type { Curriculum } from "../src/core/curriculum.ts";
import { type Package, sha256 } from "../src/core/elpx.ts";
import { render } from "../src/core/markdown.ts";
import { buildPrompt } from "../src/core/prompt.ts";
import { ANSWER_TOOLS, RULES_ADVICE_ASSESSMENT, RULES_TOOLS, TOOLS_TITLE } from "../src/core/prompt-text.ts";
import { check, type Options, type Report, RULESET_VERSION } from "../src/core/rules/index.ts";
import { effectiveType } from "../src/core/rules/type.ts";

const FIXTURE_SHA256 = "af87a6787d5d2ec8d47cb5e586aee280681b40e560031d24355c8789ecf4225b";

interface Golden {
  id: string;
  input: Package;
  options: Options;
  /** Absent when the test took the pinned release. */
  curriculum?: Curriculum;
  expected: { report: Report; markdown: string; prompt: string | null };
}

const packed = await Bun.file(join(import.meta.dir, "fixtures/rules.jsonl.gz")).bytes();
const text = new TextDecoder().decode(Bun.gunzipSync(packed));
const [pinned, ...cases] = text
  .split("\n")
  .filter(Boolean)
  .map((line) => JSON.parse(line) as unknown) as [Curriculum, ...Golden[]];
const groups = Map.groupBy(cases, ({ id }) => id.replace(/[#[].*$/s, ""));

/**
 * What changed on purpose since the fixture was written, and nothing else: any other difference is an error.
 *
 * - The version of the rules.
 * - SA-010 (#77) is new: its results are left out here, and tested in tools.test.ts.
 * - OA-003 names the rules that review an OA with assessment, and SA-010 is one more.
 * - The prompt of an OA without assessment does not ask where its technique or tool is (#39).
 * - The prompt asks what each grading tool values (#77), only when there is one to read: tested in prompt.test.ts.
 * - The prompt has the texts of the games under eXeLearning's own names, such as «quextion»: here, these two.
 * - A game may be longer: a question about an electrical circuit was over the limit. Tested in rules.test.ts.
 */
const NO_LONGER = "test_a_game_longer_than_the_limit_is_dropped";
const GAME_TEXTS = /^(?:Elemento uno|River cycle energy energy poem water river cycle energy water\.)\n/m;
const OA_003 = "El OA incluye evaluación: se revisa con las reglas SA-003 a SA-005, SA-007 y SA-009.";
const OA_003_NOW = "El OA incluye evaluación: se revisa con las reglas SA-003 a SA-005, SA-007, SA-009 y SA-010.";
const withoutNew = (report: Report): Report => ({
  ...report,
  results: report.results.filter(({ rule }) => rule !== "SA-010"),
});
const updated = (report: Report): Report => ({
  ...report,
  rulesetVersion: RULESET_VERSION,
  results: report.results.map((each) =>
    each.rule === "OA-003" && each.message === OA_003 ? { ...each, message: OA_003_NOW } : each,
  ),
});
function expectedPrompt({ report, prompt }: Golden["expected"]): string | null {
  const assessed = report.results.some(({ rule, status }) => rule === "SA-003" && status !== "NOT_APPLICABLE");
  if (effectiveType(report.resourceType) !== "oa" || assessed) return prompt;
  return prompt?.replace(` ${RULES_ADVICE_ASSESSMENT}`, "") ?? null;
}

const withoutTools = (prompt: string | null) =>
  prompt
    ?.replace(`${RULES_TOOLS}\n`, "")
    .replace(`${ANSWER_TOOLS}\n`, "")
    .replace(GAME_TEXTS, "")
    .replace(new RegExp(`\n\n${TOOLS_TITLE}\n[^]*(?=\n<<<FIN DE LA GUÍA DOCENTE>>>)`), "") ?? null;

test.each([...groups.keys()].filter((name) => name !== NO_LONGER))("%s", (name) => {
  for (const { id, input, options, curriculum, expected } of groups.get(name)!) {
    // As text: the order of the keys is part of the contract.
    const now = check(input, curriculum ?? pinned, options);
    expect(now.results.filter(({ rule, status }) => rule === "SA-010" && status === "FAIL")).toEqual([]);
    const report = JSON.stringify(withoutNew(now), null, 1);
    expect([id, report]).toEqual([id, JSON.stringify(updated(expected.report), null, 1)]);
    expect([id, render(expected.report)]).toEqual([id, expected.markdown]);
    expect([id, withoutTools(buildPrompt(input, expected.report, curriculum ?? pinned))]).toEqual([
      id,
      expectedPrompt(expected),
    ]);
  }
});

test("the fixture is whole, and nobody changed it unnoticed", async () => {
  expect(await sha256(packed)).toBe(FIXTURE_SHA256);
  expect(cases.length).toBeGreaterThan(700);
});
