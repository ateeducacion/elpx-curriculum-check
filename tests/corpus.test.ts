/** What the checker says of the pinned corpus: valid reports, and the statuses agreed in #39. */
import { beforeAll, expect, test } from "bun:test";
import { reportErrors, SCHEMA_RULES } from "../scripts/schemas.ts";
import type { Curriculum } from "../src/core/curriculum.ts";
import { readPackage } from "../src/core/elpx.ts";
import { ElpxError } from "../src/core/errors.ts";
import { check, type Options, type Report } from "../src/core/rules/index.ts";
import { effectiveType, type Kind } from "../src/core/rules/type.ts";
import { type Corpus, DOWNLOAD_TIMEOUT, loadCorpus, pinnedCurriculum } from "./corpus.ts";

let corpus: Corpus;
let curriculum: Curriculum;
beforeAll(async () => {
  [corpus, curriculum] = await Promise.all([loadCorpus(), pinnedCurriculum()]);
}, DOWNLOAD_TIMEOUT);
const run = async (file: string, options: Options = {}) =>
  check(await readPackage(await corpus.read(file)), curriculum, options);

test("every package gives a report or an error that follows the schema", async () => {
  for (const { id, file } of corpus.cases) {
    const answer = await run(file).catch((error: unknown) => {
      if (!(error instanceof ElpxError)) throw error;
      return { error: { code: error.code, message: error.message } };
    });
    expect([id, reportErrors(answer)]).toEqual([id, []]);
  }
});

test("the schema refuses a report that breaks the contract", async () => {
  const report = await run("valid/lomloe-with-quiz.elpx");
  const [first] = report.results;
  const { evidence: _, ...withoutEvidence } = first!;
  for (const broken of [
    { ...report, results: [{ ...first, status: "OK" }] },
    { ...report, results: [{ ...first, rule: "CUR-999" }] },
    { ...report, results: [withoutEvidence] },
    { ...report, score: 0.9 },
    { ...report, package: { sha256: "abc" } },
    { ...report, scope: ["SBIG01"] },
  ]) {
    expect(reportErrors(broken)).not.toEqual([]);
  }
  // No rule gives SUGGESTION since #73, but the state stays in the contract.
  expect(reportErrors({ ...report, results: [{ ...first, status: "SUGGESTION" }] })).toEqual([]);
});

test("the schema lists exactly the rules there are", async () => {
  const file = "valid/lomloe-interdisciplinary.elpx";
  const reports: Report[] = [
    await run(file, { resourceType: "oa", scope: ["SBIG01", "SBIG02"] }),
    await run(file, { resourceType: "sa" }),
    await run(file),
  ];
  for (const report of reports) expect(reportErrors(report)).toEqual([]);
  const given = new Set(reports.flatMap(({ results }) => results.map(({ rule }) => rule)));
  expect([...given].sort()).toEqual([...SCHEMA_RULES].sort());
});

const oa = { resourceType: "oa" };
const sa = { resourceType: "sa" };
const each = (prefix: string, count: number, status: string) =>
  Object.fromEntries(Array.from({ length: count }, (_, n) => [`${prefix}-${String(n + 1).padStart(3, "0")}`, status]));
const FINISHED = { "TERM-001": "PASS", "TPL-001": "PASS", "CUR-006": "PASS" };
const OA_ONLY = { ...FINISHED, ...each("OA", 5, "PASS"), ...each("SA", 10, "NOT_APPLICABLE") };
/** Two of the guides name a checklist and the official rubric, but none is in the resource: SA-010 has none to read. */
const SA_ONLY = {
  ...FINISHED,
  ...each("OA", 5, "NOT_APPLICABLE"),
  ...each("SA", 9, "PASS"),
  "SA-010": "NOT_APPLICABLE",
};
const NATURE = ["DEC-001 crit:PC9N06CE5.1", "DEC-001 crit:PC9N06CE5.3"];

/**
 * What the pedagogical specification of #39 expects, with its later decisions: metacognition is required (#73), an OA
 * with assessment needs no variety of instruments, and the wording of eXeLearning's dataset is a FAIL of DEC-001.
 *
 * The type is the one each case is reviewed with, and then the one detected. An OA with assessment and an SA whose guide
 * has none give signals of both types (#34): they are not detected, so their type has to be declared.
 */
const AGREED: [file: string, options: Options, detected: string | null, statuses: object, fails: string[]][] = [
  ["valid/oa-sin-evaluacion", oa, "oa", OA_ONLY, ["DEC-001 crit:PC9N06CE5.2"]],
  [
    "valid/oa-con-evaluacion",
    { ...oa, includesEvaluation: true },
    null,
    {
      ...OA_ONLY,
      // The rules about assessment answer instead of it.
      "OA-003": "NOT_APPLICABLE",
      ...{ "SA-003": "PASS", "SA-004": "PASS", "SA-005": "PASS", "SA-007": "PASS", "SA-009": "PASS" },
      // The guide says that its rubric is the official one, and `run` has none to compare it with.
      "SA-010": "UNKNOWN",
    },
    [],
  ],
  ["valid/sa-instrumentos-idevice", sa, "sa", { ...SA_ONLY, "SA-009": "REVIEW" }, NATURE],
  ["valid/sa-instrumentos-fuera", sa, "sa", SA_ONLY, NATURE],
  [
    "edge/sa-sin-instrumentos",
    sa,
    null,
    {
      ...SA_ONLY,
      ...{ "SA-003": "REVIEW", "SA-004": "REVIEW", "SA-005": "REVIEW" },
      // There is no instrument to count or to place.
      ...{ "SA-006": "NOT_APPLICABLE", "SA-009": "NOT_APPLICABLE" },
    },
    NATURE,
  ],
  [
    "edge/plantilla-sin-limpiar",
    oa,
    "oa",
    { ...OA_ONLY, "OA-005": "REVIEW", "TPL-001": "REVIEW" },
    ["DEC-001 crit:PC9N06CE5.2"],
  ],
  ["pairs/portada-otra-area", oa, "oa", { ...OA_ONLY, "CUR-006": "REVIEW" }, ["DEC-001 crit:PC9N06CE5.2"]],
];

test.each(AGREED)("%s has the statuses agreed in #39", async (file, options, _, statuses, fails) => {
  const { results } = await run(`${file}.elpx`, options);
  expect(Object.fromEntries(results.map(({ rule, status }) => [rule, status]))).toMatchObject(statuses);
  const failed = results.filter(({ status }) => status === "FAIL").map(({ rule, target }) => `${rule} ${target}`);
  expect(failed.sort()).toEqual(fails);
});

test.each(AGREED)("%s is detected as what it is, or not at all", async (file, _, detected) => {
  const { resourceType, results } = await run(`${file}.elpx`);
  expect(effectiveType(resourceType)).toBe(detected as Kind | null);
  const applied = (prefix: string) => results.some(({ rule }) => rule.startsWith(prefix));
  expect([applied("OA-"), applied("SA-")]).toEqual(detected ? [true, true] : [false, false]);
});

/** Of the guide: the criterion each instrument is for, what it is and where it is done. */
const OUTSIDE = "fuera del recurso";
const PROPOSAL = ["PC9N06CE5.3", /^propuesta de conservaci[oó]n/i, OUTSIDE] as const;
const SPEECH = ["PLCL06CE3.1", /^exposici[oó]n/i, OUTSIDE] as const;
const NOTEBOOK = /^cuaderno de campo/i;
const INSTRUMENTS: [file: string, options: Options, rows: (readonly [string, RegExp, string])[]][] = [
  ["valid/oa-con-evaluacion", { ...oa, includesEvaluation: true }, [["SBIG01CE6.1", NOTEBOOK, OUTSIDE]]],
  [
    "valid/sa-instrumentos-idevice",
    sa,
    [["PC9N06CE5.1", /./, "iDevice de la página «Especies protegidas de mi isla»"], PROPOSAL, SPEECH],
  ],
  ["valid/sa-instrumentos-fuera", sa, [["PC9N06CE5.1", NOTEBOOK, OUTSIDE], PROPOSAL, SPEECH]],
];

test.each(INSTRUMENTS)("%s: each criterion has the instrument of the guide", async (file, options, rows) => {
  const { assessment } = await run(`${file}.elpx`, options);
  // One each: the self-assessment and the peer assessment are not instruments.
  expect(assessment.map(({ criterion, where }) => [criterion, where])).toEqual(rows.map(([code, , at]) => [code, at]));
  for (const [n, { instrument, technique, tool }] of assessment.entries()) {
    expect(instrument).toMatch(rows[n]![1]);
    expect([technique, tool]).toEqual([expect.stringMatching(/./), expect.stringMatching(/./)]);
  }
});

test("without instruments, a self-assessment checklist is neither an instrument nor a tool", async () => {
  const { assessment, results } = await run("edge/sa-sin-instrumentos.elpx", sa);
  expect(assessment.map(({ instrument, tool }) => [instrument, tool])).toEqual([
    [null, null],
    [null, null],
    [null, null],
  ]);
  const { target, message } = results.find(({ rule }) => rule === "SA-003")!;
  expect(target).toBeNull();
  expect(message).toStartWith("No consta qué instrumentos se usan.");
});

test("each leftover of the template is found on its page", async () => {
  const { results } = await run("edge/plantilla-sin-limpiar.elpx", oa);
  const { message, evidence } = results.find(({ rule }) => rule === "TPL-001")!;
  expect(message).toContain("sin borrar en «Portada», «Justificación» y «Enfoque metodológico».");
  expect(message).toContain("de «Un archipiélago volcánico» las ve el alumnado: pásalas a modo docente.");
  // The justification has two: the example and the text to write over.
  expect(evidence.map(({ page_name }) => page_name).sort()).toEqual([
    "Enfoque metodológico",
    "Justificación",
    "Justificación",
    "Portada",
    "Un archipiélago volcánico",
  ]);
});
