/**
 * Compares the TypeScript core with the results scripts/parity.py wrote from the Python one (#68).
 *
 *     uv run python scripts/parity.py --out .cache/parity
 *     bun scripts/parity.ts .cache/parity
 *
 * Each stage starts from what Python gave, not from what the previous stage gave here: a wrong model does not hide
 * whether the rules are right. The comparison is exact, key order included.
 */
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { engine as core, type Engine, type Options } from "../src/core/engine.ts";
import { ElpxError } from "../src/core/errors.ts";

/** Their message comes from the ZIP and XML libraries, so only the code can be the same. */
const LIBRARY_DETAIL = new Set(["ZIP_INVALID", "XML_MALFORMED"]);
const SHOWN = 20;

interface Curriculum {
  version: string;
  sha256: string;
  nodes: Record<string, unknown>;
}
interface Read {
  report: { results: { rule: string; message: string }[] };
  markdown: string;
  prompt: string | null;
}
interface Case {
  id: string;
  package: string | null;
  model: string | null;
  options: Options;
  /** The curriculum of a test that brings its own; otherwise, the pinned one. */
  curriculum?: Curriculum;
  expected: Read | { error: { code: string; message: string } };
}

export type Stage = "model" | "error" | "rules" | "report" | "markdown" | "prompt";
export interface Mismatch {
  at: string;
  expected: string;
  actual: string;
}
export interface Difference extends Mismatch {
  id: string;
  stage: Stage;
}

/** A rule that does not apply to this type of resource says so before looking at the package. */
const NOT_REQUIRED = "No se exige en ";

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
const show = (value: unknown) => (value === undefined ? "undefined" : (JSON.stringify(value) ?? String(value)));

/** The first place where two JSON values differ, or null. */
export function compare(expected: unknown, actual: unknown, at = "$"): Mismatch | null {
  if (!isObject(expected) || !isObject(actual) || Array.isArray(expected) !== Array.isArray(actual)) {
    return Object.is(expected, actual) ? null : { at, expected: show(expected), actual: show(actual) };
  }
  const place = (key: string) => (Array.isArray(expected) ? `${at}[${key}]` : `${at}.${key}`);
  const [wanted, given] = [Object.keys(expected), Object.keys(actual)];
  for (const key of wanted) {
    if (!Object.hasOwn(actual, key)) return { at: place(key), expected: show(expected[key]), actual: "missing" };
    const inside = compare(expected[key], actual[key], place(key));
    if (inside) return inside;
  }
  const extra = given.find((key) => !Object.hasOwn(expected, key));
  if (extra !== undefined) return { at: place(extra), expected: "missing", actual: show(actual[extra]) };
  const moved = wanted.some((key, n) => key !== given[n]);
  return moved ? { at, expected: `keys ${wanted.join()}`, actual: `keys ${given.join()}` } : null;
}

async function readCases(dir: string): Promise<Case[]> {
  const files = (await readdir(dir)).filter((name) => /^cases-\d+-of-\d+\.jsonl$/.test(name)).sort();
  // «cases-2-of-4.jsonl»: the four must be there, or what is missing would look like parity.
  const parts = files.map((name) => name.match(/\d+/g)!.map(Number));
  const total = parts[0]?.[1] ?? 0;
  if (files.length && (files.length !== total || parts.some(([k, n]) => n !== total || k! > total))) {
    throw new Error(`incomplete reference in ${dir}: ${files.join(", ")}`);
  }
  const texts = await Promise.all(files.map((name) => Bun.file(join(dir, name)).text()));
  const cases = texts.flatMap((text) => text.split("\n").filter(Boolean)).map((line) => JSON.parse(line) as Case);
  if (!cases.length) throw new Error(`no cases in ${dir}: run scripts/parity.py first`);
  return cases;
}

export async function run(dir: string, engine: Engine) {
  const cases = await readCases(dir);
  const differences: Difference[] = [];
  const compared: Record<Stage, number> = { model: 0, error: 0, rules: 0, report: 0, markdown: 0, prompt: 0 };
  const model = async (name: string): Promise<unknown> => Bun.file(join(dir, "models", `${name}.json`)).json();

  async function stage(id: string, name: Stage, expected: unknown, actual: () => unknown) {
    compared[name]++;
    let found: Mismatch | null;
    try {
      found = compare(expected, await actual());
    } catch (error) {
      found = { at: "$", expected: show(expected).slice(0, 200), actual: String(error) };
    }
    if (found) differences.push({ id, stage: name, ...found });
  }

  let curriculum: unknown;
  if (engine.loadCurriculum) {
    const manifest = (await Bun.file(join(dir, "manifest.json")).json()) as { curriculum: string };
    curriculum = engine.loadCurriculum(await Bun.file(manifest.curriculum).bytes());
  }

  const read = new Set<string>(); // many cases share a package: it is read once
  for (const { id, package: name, model: modelName, options, expected, curriculum: own } of cases) {
    if (engine.readPackage && name && !read.has(name)) {
      read.add(name);
      let result: { model: unknown } | { error: { code: string; message: string } };
      try {
        result = {
          model: await engine.readPackage(await Bun.file(join(dir, "packages", `${name}.elpx`)).bytes()),
        };
      } catch (error) {
        // Anything but ElpxError breaks the reader's contract: it shows as a code no reference has.
        const code = error instanceof ElpxError ? error.code : "NOT_AN_ELPX_ERROR";
        result = { error: { code, message: error instanceof ElpxError ? error.message : String(error) } };
      }
      if ("error" in expected) {
        const { code, message } = expected.error;
        await stage(id, "error", LIBRARY_DETAIL.has(code) ? { code } : { code, message }, () => {
          if (!("error" in result)) return "read";
          return LIBRARY_DETAIL.has(result.error.code) ? { code: result.error.code } : result.error;
        });
      } else if ("error" in result) {
        await stage(id, "error", "read", () => result.error);
      } else {
        await stage(id, "model", await model(modelName ?? ""), () => result.model);
      }
    }
    if ("error" in expected) continue;
    const { checkPorted, check, render, buildPrompt } = engine;
    if (checkPorted) {
      const actual = await model(modelName ?? "").then((input) => checkPorted(input, expected.report));
      const ported = new Set(actual.map(({ rule }) => rule));
      const wanted = expected.report.results.filter((r) => ported.has(r.rule) && !r.message.startsWith(NOT_REQUIRED));
      for (const each of wanted) await stage(id, "rules", each, () => actual.find(({ rule }) => rule === each.rule));
    }
    if (check) {
      const input = await model(modelName ?? "");
      await stage(id, "report", expected.report, () => check(input, own ?? curriculum, options));
    }
    if (render) await stage(id, "markdown", expected.markdown, () => render(expected.report));
    if (buildPrompt) {
      const input = await model(modelName ?? "");
      await stage(id, "prompt", expected.prompt, () => buildPrompt(input, expected.report, own ?? curriculum));
    }
  }
  return { differences, compared, cases: cases.length };
}

/** What the comparison found, for people: the first differences, each stage and the total. */
export function summary({ differences, compared, cases }: Awaited<ReturnType<typeof run>>): string {
  const shown = differences
    .slice(0, SHOWN)
    .map(
      ({ id, stage, at, expected, actual }) =>
        `${id} [${stage}] ${at}\n  Python:     ${expected.slice(0, 300)}\n  TypeScript: ${actual.slice(0, 300)}`,
    );
  const stages = Object.entries(compared).map(([stage, count]) => {
    const wrong = differences.filter((d) => d.stage === stage).length;
    return `${stage}: ${count ? `${count} compared, ${wrong} different` : "not compared"}`;
  });
  return [...shown, ...stages, `${cases} cases, ${differences.length} differences.`].join("\n");
}

if (import.meta.main) {
  const result = await run(process.argv[2] ?? ".cache/parity", core);
  console.log(summary(result));
  process.exit(result.differences.length ? 1 : 0);
}
