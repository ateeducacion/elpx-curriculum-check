/** What the Python tests of the rules checked, with the names they had. scripts/golden.ts wrote it. */
import { expect, test } from "bun:test";
import { join } from "node:path";
import { engine } from "../src/core/engine.ts";
import type { Options } from "../src/core/rules/index.ts";
import { compare } from "../scripts/parity.ts";

interface Golden {
  id: string;
  input: unknown;
  options: Options;
  /** Absent when the test took the pinned release. */
  curriculum?: unknown;
  expected: { report: unknown; markdown: string; prompt: string | null };
}

const packed = await Bun.file(join(import.meta.dir, "fixtures/rules.jsonl.gz")).bytes();
const text = new TextDecoder().decode(Bun.gunzipSync(packed));
const [pinned, ...cases] = text
  .split("\n")
  .filter(Boolean)
  .map((line) => JSON.parse(line) as unknown) as [unknown, ...Golden[]];
const groups = Map.groupBy(cases, ({ id }) => id.replace(/[#[].*$/s, ""));

test.each([...groups.keys()])("%s", (name) => {
  for (const { id, input, options, curriculum, expected } of groups.get(name)!) {
    expect([id, compare(expected.report, engine.check!(input, curriculum ?? pinned, options))]).toEqual([id, null]);
    expect([id, engine.render!(expected.report)]).toEqual([id, expected.markdown]);
    expect([id, engine.buildPrompt!(input, expected.report, curriculum ?? pinned)]).toEqual([id, expected.prompt]);
  }
});

test("the fixture is whole", () => {
  expect(cases.length).toBeGreaterThan(700);
});
