/** The evaluation set: the labels are valid, and each mutation fires exactly the rules its label expects. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import mutations from "../evaluation/mutations.json";
import {
  agreement,
  labelProblems,
  type Criterion,
  type Finding,
  type Label,
  main,
  mutate,
  type ResourceLabel,
  type Typology,
  type Worked,
  type WorkedAnswer,
} from "../scripts/labels.ts";
import { labelErrors, SCHEMA_RULES } from "../scripts/schemas.ts";
import type { Curriculum } from "../src/core/curriculum.ts";
import { type Package, readPackage, sha256 } from "../src/core/elpx.ts";
import { check, type Options, type Report } from "../src/core/rules/index.ts";
import { effectiveType } from "../src/core/rules/type.ts";
import { type Corpus, DOWNLOAD_TIMEOUT, loadCorpus, pinnedCurriculum } from "./corpus.ts";
import { zip } from "./zip.ts";

const EVALUATION = join(import.meta.dir, "../evaluation");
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

const source = { kind: "resource", sha256: "0".repeat(64), license: "CC-BY-SA-4.0", redistributable: true } as const;
const answers = (first: Worked, second: Worked): WorkedAnswer[] => [
  { reviewer: "R1", worked: first },
  { reviewer: "R2", worked: second },
];
const agreed = (code: string, worked: Worked) => ({
  code: `crit:${code}`,
  ...({ worked, agreement: "unanimous", answers: answers(worked, worked) } as const),
  evidence: [{ idevice_id: "i" }],
});
const typed = (value: Typology) => ({
  ...({ value, agreement: "unanimous" } as const),
  answers: ["R1", "R2"].map((reviewer) => ({ reviewer, value })),
});
/** A made-up resource: no teacher has labelled it. */
const synthetic: ResourceLabel = {
  id: "res/ejemplo",
  split: "evaluation",
  source: { ...source, synthetic: true },
  scope: ["SBIG01"],
  resource_type: typed("oa"),
  criteria: [agreed("SBIG01CE1.1", "partial")],
  expected: [{ rule: "EVD-003", target: "crit:SBIG01CE1.1", status: "REVIEW" }],
  reviewers: ["R1", "R2"],
};

/** The same criterion, with what the guide declares to assess it. */
const assessed: Criterion = {
  ...synthetic.criteria[0]!,
  answers: answers("partial", "partial").map((answer) => ({
    ...answer,
    instruments: [{ instrument: "Cuaderno", technique: null, tool: null }],
  })),
};

test("a resource labelled by teachers keeps the answer of each pseudonymous reviewer", () => {
  const { expected: _, ...withoutExpected } = synthetic;
  const disputed = { ...synthetic.criteria[0]!, agreement: "adjudicated", answers: answers("yes", "no") };
  const decision = {
    reviewer: "R3",
    worked: "partial",
    instruments: [{ instrument: "a", technique: "b", tool: null }],
  };
  for (const valid of [
    synthetic,
    withoutExpected,
    { ...synthetic, source: { ...source, url: "https://example.org/a" } },
    { ...synthetic, criteria: [{ ...disputed, decision }] },
  ]) {
    expect(labelErrors([valid])).toEqual([]);
  }
  const { criteria: __, ...unlabelled } = synthetic;
  const { resource_type: ___, ...untyped } = synthetic;
  for (const broken of [
    unlabelled,
    untyped,
    { ...synthetic, reviewers: ["Una Persona"] },
    { ...synthetic, source: { ...source, sha256: "abc" } },
    { ...synthetic, source: { ...source, url: "no es una dirección" } },
    { ...synthetic, criteria: [disputed] }, // nobody decided
    { ...synthetic, criteria: [{ ...synthetic.criteria[0], decision }] }, // nothing to decide
    { ...synthetic, criteria: [{ ...agreed("SBIG01CE1.1", "yes"), evidence: [] }] },
    { ...synthetic, criteria: [{ ...synthetic.criteria[0], answers: [{ reviewer: "R1", worked: "partial" }] }] },
  ]) {
    expect(labelErrors([broken])).not.toEqual([]);
  }
});

test("a label cannot contradict itself", () => {
  const three = { ...synthetic, reviewers: ["R1", "R2", "R3"] };
  const [criterion] = synthetic.criteria as [Criterion];
  const { resource_type: type } = synthetic;
  const disputed = { ...criterion, agreement: "adjudicated", answers: answers("yes", "no") };
  const decision = (reviewer: string, worked: Worked) => ({ reviewer, worked });
  const criteria = (change: object) => ({ ...three, criteria: [{ ...criterion, ...change }] });
  const typeOf = (change: object) => ({ ...three, resource_type: { ...type, ...change } });
  expect(labelProblems([synthetic])).toEqual([]);
  expect(labelProblems([criteria({ ...disputed, decision: decision("R3", "partial") })])).toEqual([]);
  const twoTypes = [type.answers[0], { reviewer: "R2", value: "sa" }];
  // What is not worked has nothing to declare.
  const { evidence: _, ...unworked } = agreed("SBIG01CE1.1", "no");
  const sa = { ...synthetic, resource_type: typed("sa") };
  expect(labelProblems([{ ...sa, criteria: [assessed] }])).toEqual([]);
  expect(labelProblems([{ ...sa, criteria: [unworked] }])).toEqual([]);
  const { mutation, fixed = [] } = LABELS[0]!;
  for (const [name, ...labels] of [
    ["unanimous with different answers", criteria({ answers: answers("yes", "partial") })],
    ["unanimous with another final value", criteria({ worked: "yes" })],
    ["unanimous with different types", typeOf({ answers: twoTypes })],
    ["adjudicated with the same answers", criteria({ agreement: "adjudicated", decision: decision("R3", "partial") })],
    ["one reviewer twice", criteria({ answers: [criterion.answers[0], criterion.answers[0]] })],
    ["a reviewer who decides", criteria({ ...disputed, decision: decision("R1", "partial") })],
    ["a decision that is not the final value", criteria({ ...disputed, decision: decision("R3", "yes") })],
    [
      "a decision on the type that is not the final one",
      typeOf({ agreement: "adjudicated", answers: twoTypes, decision: { reviewer: "R3", value: "sa" } }),
    ],
    ["«no» with evidence", criteria({ worked: "no", answers: answers("no", "no") })],
    ["a criterion twice", { ...synthetic, criteria: [criterion, criterion] }],
    ["a criterion without code", criteria({ code: "crit:" })],
    ["no criteria", { ...synthetic, criteria: [] }],
    ["an SA without the instruments of its guide", sa],
    ["an OA without assessment, with instruments", { ...synthetic, criteria: [assessed] }],
    ["no reviewers", { ...synthetic, reviewers: [] }],
    ["a reviewer who is not in the list", { ...synthetic, reviewers: ["R1", "R4"] }],
    ["a resource with a mutation", { ...synthetic, mutation }],
    ["a resource with fixed findings", { ...synthetic, fixed }],
    ["an id twice", synthetic, { ...synthetic, source: { ...source, sha256: "1".repeat(64) } }],
    ["a package twice", synthetic, { ...synthetic, id: "res/otro" }],
  ] as [string, ...unknown[]][]) {
    expect([name, labelProblems(labels).length > 0]).toEqual([name, true]);
  }
});

test("a mutation still needs what it expects", () => {
  const { expected: _, ...mutation } = LABELS[0]!;
  expect(labelErrors([mutation])).not.toEqual([]);
});

test("every file of the evaluation set is valid, with ids of its own and no made-up resource", async () => {
  const files = [...new Bun.Glob("*.json").scanSync(EVALUATION)];
  expect(files).toContain("mutations.json");
  const all = (await Promise.all(files.map((file) => Bun.file(join(EVALUATION, file)).json()))).flat();
  expect(labelProblems(all)).toEqual([]);
  expect(all.filter((label) => label.source.synthetic)).toEqual([]);
});

describe("the agreement between reviewers", () => {
  const pairs = (given: [Worked, Worked][], reviewers = ["R1", "R2"]) => ({
    ...synthetic,
    criteria: given.map(([a, b], n) => ({
      ...agreed(`SBIG01CE1.${n}`, "partial"),
      answers: answers(a, b).map((answer, i) => ({ ...answer, reviewer: reviewers[i]! })),
    })),
  });

  test("is Cohen's kappa over the answers before the decision", () => {
    // Observed 3/5; by chance (3·2 + 1·1 + 1·2)/25.
    const five = pairs([
      ...([
        ["yes", "yes"],
        ["yes", "yes"],
        ["yes", "partial"],
        ["partial", "no"],
        ["no", "no"],
      ] as [Worked, Worked][]),
    ]);
    const [found] = agreement([five]);
    expect(found).toMatchObject({ pair: "R1 y R2", criteria: 5, same: 3 });
    expect(found!.kappa).toBeCloseTo((3 / 5 - 9 / 25) / (1 - 9 / 25), 10);
  });

  test("has no kappa when every answer is the same", () => {
    expect(agreement([pairs([["yes", "yes"]])])).toEqual([{ pair: "R1 y R2", criteria: 1, same: 1, kappa: null }]);
  });

  test("is of each pair, whichever of the two comes first", () => {
    const labels = [pairs([["yes", "no"]]), pairs([["no", "yes"]], ["R2", "R1"]), pairs([["no", "no"]], ["R1", "R10"])];
    expect(agreement(labels)).toEqual([
      { pair: "R1 y R2", criteria: 2, same: 0, kappa: 0 },
      { pair: "R1 y R10", criteria: 1, same: 1, kappa: null },
    ]);
  });
});

describe("the measurement", () => {
  let dir: string;
  let labels: ResourceLabel[];
  const written = async (value: unknown) => {
    await Bun.write(join(dir, "resources.json"), JSON.stringify(value));
    return join(dir, "resources.json");
  };
  const run = async (args: string[], path: string) => {
    let out = "";
    const code = await main(args, (text) => (out += `${text}\n`), path);
    return { code, out };
  };

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "elpx-evaluation-"));
    const corpus = await loadCorpus();
    // Cases of the test corpus: they are made up too, but what each one is, is known.
    const label = async (id: string, value: Typology, rest: Partial<ResourceLabel>): Promise<ResourceLabel> => {
      const { file, sha256 } = corpus.cases.find((each) => each.id === id)!;
      await Bun.write(join(dir, "packages", file), await corpus.read(file));
      const { expected: _, ...unexpected } = synthetic;
      const criteria = value === "oa" ? synthetic.criteria : [assessed];
      const own = { id, source: { ...synthetic.source, sha256 }, resource_type: typed(value), criteria };
      return { ...unexpected, ...own, ...rest };
    };
    labels = await Promise.all([
      label("valid/oa-sin-evaluacion", "oa", { scope: ["PC9N06"] }),
      label("valid/oa-con-evaluacion", "oa_with_evaluation", {}),
      label("valid/lomloe-with-quiz", "sa", {
        expected: [
          { rule: "SA-001", target: null, status: "REVIEW" },
          { rule: "CUR-001", target: "crit:SBIG01CE1.1", status: "FAIL" },
        ],
      }),
      label("valid/sa-instrumentos-fuera", "sa", { split: "tuning", scope: ["PC9N06"] }),
    ]);
  }, DOWNLOAD_TIMEOUT);
  afterAll(() => rm(dir, { recursive: true }));

  test("says that there is nothing to measure, and gives no number", async () => {
    const missing = await run([join(dir, "packages")], join(dir, "none.json"));
    expect(missing.code).toBe(0);
    expect(missing.out).toContain("Todavía no hay recursos etiquetados por docentes");
    expect(missing.out).not.toMatch(/\d/);
  });

  test("keeps made-up resources apart from the teachers' data", async () => {
    const { code, out } = await run([join(dir, "packages")], await written(labels));
    expect(code).toBe(0);
    expect(out).toStartWith("Todavía no hay recursos etiquetados por docentes");
    const [teachers, madeUp] = out.split("# Recursos sintéticos: no son datos docentes");
    expect(teachers).not.toMatch(/\d/);
    expect(madeUp).toContain("Recursos: 4.");
    expect(madeUp).toContain("R1 y R2: coinciden en 4 de 4 criterios");
  });

  test("compares the detected type and the rules with the labels, by split", async () => {
    const { out } = await run([join(dir, "packages")], await written(labels));
    const [, evaluation, tuning] = out.split(/^## Reservados para evaluar|^## De ajuste/m);
    expect(evaluation).toContain("valid/oa-sin-evaluacion: OA sin evaluación; se detecta OA sin evaluación.");
    // A type the rules would not act on is not a hit: low confidence is not a detection.
    expect(evaluation).toContain(
      "valid/oa-con-evaluacion: OA con evaluación; no se detecta; parece SA, con confianza baja",
    );
    expect(evaluation).toContain("OA o SA: acierta 1 de 3; no detecta 2.");
    expect(evaluation).toContain("en los OA detectados como OA: acierta 1 de 1.");
    expect(evaluation).toContain(
      "(recursos comparados: 1): 1 resultados esperados salen, 1 faltan y 5 salen sin esperarse",
    );
    expect(evaluation).toContain("valid/lomloe-with-quiz: sobra SA-002 (recurso) REVIEW");
    expect(evaluation).toContain("valid/lomloe-with-quiz: falta CUR-001 crit:SBIG01CE1.1 FAIL");
    expect(evaluation).toContain(
      "Sin resultados esperados, así que no se comparan: valid/oa-sin-evaluacion, valid/oa-con-evaluacion",
    );
    // The rules would assess an OA that teachers see without assessment: that is an error of detection, not of theirs.
    const unlike = { ...labels[1]!, resource_type: typed("oa"), criteria: synthetic.criteria, expected: [] };
    const apart = await run([join(dir, "packages")], await written([unlike]));
    expect(apart.out).toContain("no se comparan: valid/oa-con-evaluacion");
    expect(apart.out).not.toContain("sobra");
    // The type teachers gave wins over the options of the label.
    const other = { ...labels[2]!, options: { resourceType: "oa" as const, glossary: "canarias" as const } };
    const again = await run([join(dir, "packages")], await written([other]));
    expect(again.out).toContain("valid/lomloe-with-quiz: sobra SA-002 (recurso) REVIEW");
    expect(tuning).toContain("valid/sa-instrumentos-fuera: SA; se detecta SA");
    expect(tuning).toContain("no hay ningún OA detectado como OA");
    expect(tuning).toContain("OA o SA: acierta 1 de 1; no detecta 0.");
  });

  test("prints no control character of a package", async () => {
    const properties = Bun.escapeHTML(
      JSON.stringify({
        lomloeDataset: "ES-CN",
        lomloeSelections: [{ type: "criterio", codigoCriterio: "X\u001b[2J\nY", descripcionCriterio: "" }],
      }),
    );
    const idevice = `<odeComponent><odeIdeviceId>i</odeIdeviceId><odeIdeviceTypeName>lomloe</odeIdeviceTypeName><jsonProperties>${properties}</jsonProperties></odeComponent>`;
    const page = `<odeNavStructure><odePageId>p</odePageId><odePagStructures><odePagStructure>${idevice}</odePagStructure></odePagStructures></odeNavStructure>`;
    const bytes = zip([{ name: "content.xml", data: `<ode><odeNavStructures>${page}</odeNavStructures></ode>` }]);
    await Bun.write(join(dir, "packages/control.elpx"), bytes);
    const label = { ...synthetic, source: { ...synthetic.source, sha256: await sha256(bytes) } };
    const { out } = await run([join(dir, "packages")], await written([label]));
    expect(out).toContain("sobra CUR-001 crit:X [2J Y FAIL");
    expect(out).not.toContain("\u001b");
  });

  test("names the resources it cannot measure", async () => {
    await Bun.write(join(dir, "packages/roto.elpx"), "not a ZIP");
    const broken = new Bun.CryptoHasher("sha256").update("not a ZIP").digest("hex");
    const { out } = await run(
      [join(dir, "packages")],
      await written([
        { ...synthetic, id: "res/fuera" },
        { ...synthetic, id: "res/roto", source: { ...synthetic.source, sha256: broken } },
      ]),
    );
    expect(out).toContain("res/fuera: ningún .elpx de la carpeta tiene su SHA-256");
    expect(out).toContain("res/roto: no se puede leer (ZIP_INVALID");
    expect(out).not.toContain("acierta");
  });

  test("refuses labels that do not follow the schema, and a call without a folder", async () => {
    expect(await run([dir], await written([{ id: "x" }]))).toMatchObject({ code: 1 });
    expect(await run([dir], await written([{ ...synthetic, reviewers: ["R1", "R4"] }]))).toMatchObject({ code: 1 });
    expect(await run([], await written(labels))).toEqual({ code: 2, out: "Uso: bun scripts/labels.ts CARPETA\n" });
  });
});
