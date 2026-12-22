import { afterAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Engine } from "../src/core/engine.ts";
import type { Result } from "../src/core/rules/result.ts";
import { ElpxError } from "../src/core/errors.ts";
import { compare, run, summary } from "../scripts/parity.ts";

const MODEL = { sha256: "0", idevices: [], properties: {}, pages: [] };
const REPORT = { scope: [], results: [{ rule: "OA-001", status: "PASS" }] };
const OPTIONS = { scope: [], resourceType: "auto", includesEvaluation: false, glossary: null };
const READ = { report: REPORT, markdown: "# Informe\n", prompt: null };

const folders: string[] = [];
async function temporary(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "parity-"));
  folders.push(dir);
  return dir;
}
afterAll(() => Promise.all(folders.map((dir) => rm(dir, { recursive: true }))));

/** A reference folder as scripts/parity.py writes it: a package that is read, one refused and a mutated model. */
async function reference(): Promise<string> {
  const dir = await temporary();
  await mkdir(join(dir, "packages"));
  await mkdir(join(dir, "models"));
  await Bun.write(join(dir, "manifest.json"), JSON.stringify({ curriculum: join(dir, "curriculo.json") }));
  await Bun.write(join(dir, "curriculo.json"), "{}");
  await Bun.write(join(dir, "packages/good.elpx"), "good");
  await Bun.write(join(dir, "packages/bad.elpx"), "bad");
  await Bun.write(join(dir, "models/good.json"), JSON.stringify(MODEL));
  await Bun.write(join(dir, "models/changed.json"), JSON.stringify(MODEL));
  const cases = [
    { id: "corpus/good", package: "good", model: "good", options: OPTIONS, expected: READ },
    {
      id: "corpus/bad",
      package: "bad",
      model: null,
      options: OPTIONS,
      expected: { error: { code: "XML_ENTITY", message: "XML_ENTITY: no" } },
    },
    { id: "mutation/changed", package: null, model: "changed", options: OPTIONS, expected: READ },
  ];
  await Bun.write(join(dir, "cases-1-of-1.jsonl"), cases.map((c) => JSON.stringify(c)).join("\n") + "\n");
  return dir;
}

/** An engine that answers what the reference expects, except for what a test changes. */
function engine(changes: Partial<Engine> = {}): Engine {
  return {
    loadCurriculum: () => ({}),
    readPackage: async (bytes) => {
      if (new TextDecoder().decode(bytes) === "bad") throw new ElpxError("XML_ENTITY", "no");
      return structuredClone(MODEL);
    },
    check: () => structuredClone(REPORT),
    render: () => "# Informe\n",
    buildPrompt: () => null,
    ...changes,
  };
}

const found = async (changes: Partial<Engine>) =>
  (await run(await reference(), engine(changes))).differences.map((d) => `${d.id} ${d.stage}`);

test("an engine that answers the same has no differences, and every stage is counted", async () => {
  const { differences, compared } = await run(await reference(), engine());
  expect(differences).toEqual([]);
  expect(compared).toEqual({ model: 1, error: 1, rules: 0, report: 2, markdown: 2, prompt: 2 });
});

test("a changed status is a difference, with its place", async () => {
  const check = () => ({ scope: [], results: [{ rule: "OA-001", status: "FAIL" }] });
  const { differences } = await run(await reference(), engine({ check }));
  expect(differences.map((d) => d.id)).toEqual(["corpus/good", "mutation/changed"]);
  expect(differences[0]).toMatchObject({
    stage: "report",
    at: "$.results[0].status",
    expected: '"PASS"',
    actual: '"FAIL"',
  });
});

test("the order of the keys is part of the contract", async () => {
  expect(await found({ check: () => ({ results: REPORT.results, scope: [] }) })).toEqual([
    "corpus/good report",
    "mutation/changed report",
  ]);
});

test("another error code, a package that should be refused and one that should be read are differences", async () => {
  const refuse = async () => {
    throw new ElpxError("ZIP_INVALID", "no");
  };
  expect(await found({ readPackage: refuse })).toEqual(["corpus/good error", "corpus/bad error"]);
  expect(await found({ readPackage: async () => structuredClone(MODEL) })).toEqual(["corpus/bad error"]);
});

test("an exception that is not the reader's is a difference, not a crash of the comparison", async () => {
  const check = () => {
    throw new TypeError("boom");
  };
  const { differences } = await run(await reference(), engine({ check }));
  expect(differences.map((d) => d.actual)).toEqual(["TypeError: boom", "TypeError: boom"]);
});

test("a stage that is not ported is not compared, and says so with a count of zero", async () => {
  const reader = { readPackage: engine().readPackage } as Engine;
  const { differences, compared } = await run(await reference(), reader);
  expect(differences).toEqual([]);
  expect(compared).toEqual({ model: 1, error: 1, rules: 0, report: 0, markdown: 0, prompt: 0 });
});

test("each ported rule is compared with its own result, except where Python did not require it", async () => {
  const dir = await reference();
  const results = [
    { rule: "OA-004", message: "a" },
    { rule: "OA-005", message: "b" },
    { rule: "SA-006", message: "No se exige en un objeto de aprendizaje." },
    { rule: "TIP-001", message: "c" },
  ];
  const line = { id: "x", package: null, model: "good", options: OPTIONS, expected: { ...READ, report: { results } } };
  await Bun.write(join(dir, "cases-1-of-1.jsonl"), JSON.stringify(line));
  const checkPorted = () =>
    [
      { rule: "OA-004", message: "a" },
      { rule: "OA-005", message: "other" },
      { rule: "SA-006", message: "other" },
    ] as unknown as Result[];
  const { differences, compared } = await run(dir, { checkPorted } as Engine);
  expect(compared.rules).toBe(2);
  expect(differences).toMatchObject([{ stage: "rules", at: "$.message", expected: '"b"', actual: '"other"' }]);
});

test("a missing part of the reference is an error, not parity", async () => {
  const dir = await reference();
  await Bun.write(join(dir, "cases-2-of-3.jsonl"), "{}");
  await expect(run(dir, engine())).rejects.toThrow("incomplete");
});

test("a folder without cases is an error: comparing nothing must not look like parity", async () => {
  const dir = await temporary();
  await Bun.write(join(dir, "manifest.json"), "{}");
  await expect(run(dir, engine())).rejects.toThrow("no cases");
});

test("a missing key and an undefined value differ from null", () => {
  expect(compare({ a: null }, {})).toMatchObject({ at: "$.a", expected: "null", actual: "missing" });
  expect(compare({ a: null }, { a: undefined })).toMatchObject({ at: "$.a", actual: "undefined" });
  expect(compare({}, { a: 1 })).toMatchObject({ at: "$.a", expected: "missing", actual: "1" });
  expect(compare([1], [1, 2])).toMatchObject({ at: "$[1]", expected: "missing" });
  expect(compare("á", "a\u0301")).toMatchObject({ at: "$" });
  expect(compare({ a: [1, { b: "x" }] }, { a: [1, { b: "x" }] })).toBeNull();
});

test("the detail of a broken ZIP or XML is the library's: only its code is compared", async () => {
  const dir = await reference();
  const line = (code: string) =>
    JSON.stringify({
      id: "x",
      package: "bad",
      model: null,
      options: OPTIONS,
      expected: { error: { code, message: `${code}: python` } },
    });
  const fails = (code: string) =>
    engine({
      readPackage: async () => {
        throw new ElpxError(code, "bun");
      },
    });
  await Bun.write(join(dir, "cases-1-of-1.jsonl"), line("ZIP_INVALID"));
  expect((await run(dir, fails("ZIP_INVALID"))).differences).toEqual([]);
  await Bun.write(join(dir, "cases-1-of-1.jsonl"), line("UNSAFE_PATH"));
  expect((await run(dir, fails("UNSAFE_PATH"))).differences).toMatchObject([{ stage: "error", at: "$.message" }]);
});

test("the summary tells what was not compared from what is equal, and shows where each difference is", async () => {
  const check = () => ({ scope: [], results: [{ rule: "OA-001", status: "FAIL" }] });
  const text = summary(await run(await reference(), { check, readPackage: engine().readPackage! }));
  expect(text).toContain('corpus/good [report] $.results[0].status\n  Python:     "PASS"\n  TypeScript: "FAIL"');
  expect(text).toContain("model: 1 compared, 0 different");
  expect(text).toContain("report: 2 compared, 2 different");
  expect(text).toContain("prompt: not compared");
  expect(text).toEndWith("3 cases, 2 differences.");
});
