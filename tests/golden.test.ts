/**
 * What the tests of the first version, in Python, checked, with the names they had, and what it answered (#68). The code
 * that wrote the fixture is under the tag python-final. A rule that changes on purpose changes its cases here too.
 */
import { expect, test } from "bun:test";
import { join } from "node:path";
import type { Curriculum } from "../src/core/curriculum.ts";
import { type Package, sha256 } from "../src/core/elpx.ts";
import { render } from "../src/core/markdown.ts";
import { buildPrompt } from "../src/core/prompt.ts";
import { RULES_ADVICE_ASSESSMENT } from "../src/core/prompt-text.ts";
import { check, type Options, type Report } from "../src/core/rules/index.ts";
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

/** Changed on purpose since then (#39): an OA without assessment is not asked where its technique or tool is. */
function expectedPrompt({ report, prompt }: Golden["expected"]): string | null {
  const assessed = report.results.some(({ rule, status }) => rule === "SA-003" && status !== "NOT_APPLICABLE");
  if (effectiveType(report.resourceType) !== "oa" || assessed) return prompt;
  return prompt?.replace(` ${RULES_ADVICE_ASSESSMENT}`, "") ?? null;
}

test.each([...groups.keys()])("%s", (name) => {
  for (const { id, input, options, curriculum, expected } of groups.get(name)!) {
    // As text: the order of the keys is part of the contract.
    const report = JSON.stringify(check(input, curriculum ?? pinned, options), null, 1);
    expect([id, report]).toEqual([id, JSON.stringify(expected.report, null, 1)]);
    expect([id, render(expected.report)]).toEqual([id, expected.markdown]);
    expect([id, buildPrompt(input, expected.report, curriculum ?? pinned)]).toEqual([id, expectedPrompt(expected)]);
  }
});

test("the fixture is whole, and nobody changed it unnoticed", async () => {
  expect(await sha256(packed)).toBe(FIXTURE_SHA256);
  expect(cases.length).toBeGreaterThan(700);
});
