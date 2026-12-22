/** The evaluation set: the labels are valid, and each mutation fires exactly the rules its label expects. */
import { beforeAll, describe, expect, test } from "bun:test";
import mutations from "../evaluation/mutations.json";
import { type Finding, type Label, mutate } from "../scripts/labels.ts";
import { labelErrors, SCHEMA_RULES } from "../scripts/schemas.ts";
import type { Curriculum } from "../src/core/curriculum.ts";
import { type Package, readPackage } from "../src/core/elpx.ts";
import { check, type Options, type Report } from "../src/core/rules/index.ts";
import { effectiveType } from "../src/core/rules/type.ts";
import { type Corpus, DOWNLOAD_TIMEOUT, loadCorpus, pinnedCurriculum } from "./corpus.ts";

const LABELS = mutations as unknown as Label[];
const key = ({ rule, target, status }: Finding) => `${rule} ${target} ${status}`;

/**
 * Alignment findings. The resource type (TIP-001) is not part of a mutation, nor is TERM-001 when the vocabulary leaves
 * it out (another curriculum dataset uses the general one), nor CUR-006 without the template's cover.
 */
function findings({ results }: Report): string[] {
  const notPart = ({ rule, status }: Finding) =>
    rule === "TIP-001" || (status === "NOT_APPLICABLE" && (rule === "TERM-001" || rule === "CUR-006"));
  return [...new Set(results.filter((r) => r.status !== "PASS" && !notPart(r)).map(key))].sort();
}

test("the labels follow the schema, each with its own id", () => {
  expect(labelErrors(mutations)).toEqual([]);
  expect(new Set(LABELS.map(({ id }) => id)).size).toBe(LABELS.length);
});

test("a fixed finding is not also expected", () => {
  for (const { id, expected, fixed = [] } of LABELS) {
    const both = fixed.map(key).filter((each) => expected.map(key).includes(each));
    expect([id, both]).toEqual([id, []]);
  }
});

test("the labels only name rules of the report", () => {
  for (const { rule } of LABELS.flatMap(({ expected }) => expected)) expect(SCHEMA_RULES).toContain(rule);
});

test("both splits are used and most items are kept for evaluation", () => {
  const { tuning = [], evaluation = [] } = Object.groupBy(LABELS, ({ split }) => split);
  expect(tuning.length).toBeGreaterThan(0);
  expect(evaluation.length).toBeGreaterThan(tuning.length);
});

describe("each mutation fires exactly the expected rules", () => {
  let corpus: Corpus;
  let curriculum: Curriculum;
  beforeAll(async () => {
    [corpus, curriculum] = await Promise.all([loadCorpus(), pinnedCurriculum()]);
  }, DOWNLOAD_TIMEOUT);

  test.each(LABELS.map((label) => [label.id, label] as const))("%s", async (_, label) => {
    const { source, options = {}, fixed = [] } = label;
    const { file, sha256 } = corpus.cases.find(({ id }) => id === source.base)!;
    expect(sha256).toBe(source.sha256);

    const run = (given: Package, scope: string[]) => check(given, curriculum, { ...options, scope } as Options);
    const pkg = await readPackage(await corpus.read(file));
    const base = run(pkg, source.scope);
    const mutated = run(mutate(pkg, label.mutation), label.scope ?? source.scope);
    const [before, after] = [findings(base), findings(mutated)];
    // The base of a mutation is well aligned, unless it is reviewed as an OA or an SA.
    if (!options.resourceType) expect(before).toEqual([]);
    // It introduces each expected finding, and only takes away those the label says.
    expect(after.filter((each) => !before.includes(each))).toEqual(label.expected.map(key).sort());
    expect(before.filter((each) => !after.includes(each))).toEqual(fixed.map(key).sort());
    // The type, and what it makes applicable, do not change.
    const type = ({ resourceType: kind }: Report) => [kind.declared, effectiveType(kind), kind.includesEvaluation];
    expect(type(mutated)).toEqual(type(base));
  });
});

test("an edit whose text does not match once is an error", () => {
  const htmlView = "<p>Uno.</p><p>Dos.</p><p>Dos.</p>";
  const idevice = {
    ...{ pageId: "p", pageName: "Guía", blockId: "b", ideviceId: "i", type: "text", blockName: "" },
    ...{ jsonProperties: JSON.stringify({ textTextarea: htmlView }), learnerVisible: true, teacherOnly: false },
    htmlView,
  };
  const pkg: Package = { sha256: "", properties: {}, pages: [], idevices: [idevice] };
  const edit = (page: string, old: string) => mutate(pkg, { edit: [{ page, old, new: "" }] });
  const [changed] = edit("Guía", "<p>Uno.</p>").idevices;
  expect(changed!.htmlView).toBe("<p>Dos.</p><p>Dos.</p>");
  expect(JSON.parse(changed!.jsonProperties!)).toEqual({ textTextarea: "<p>Dos.</p><p>Dos.</p>" });
  for (const [page, old] of [
    ["Otra", "<p>Uno.</p>"],
    ["Guía", "<p>Tres.</p>"],
    ["Guía", "<p>Dos.</p>"],
  ] as const) {
    expect(() => edit(page, old)).toThrow("once");
  }
});

test("a resource labelled by teachers needs criteria and pseudonymous reviewers", () => {
  const source = { kind: "resource", sha256: "0".repeat(64), license: "CC-BY-SA-4.0", redistributable: true };
  const resource = {
    id: "res/ejemplo",
    split: "evaluation",
    source,
    scope: ["SBIG01"],
    criteria: [{ code: "crit:SBIG01CE1.1", worked: "partial", evidence: [{ idevice_id: "i" }] }],
    expected: [{ rule: "EVD-003", target: "crit:SBIG01CE1.1", status: "REVIEW" }],
    reviewers: ["R1", "R2"],
  };
  expect(labelErrors([resource])).toEqual([]);
  expect(labelErrors([{ ...resource, source: { ...source, url: "https://example.org/a" } }])).toEqual([]);
  const { criteria: _, ...unlabelled } = resource;
  for (const broken of [
    unlabelled,
    { ...resource, reviewers: ["Una Persona"] },
    { ...resource, source: { ...source, sha256: "abc" } },
    { ...resource, source: { ...source, url: "no es una dirección" } },
  ]) {
    expect(labelErrors([broken])).not.toEqual([]);
  }
});
