/** What the checker says of the pinned corpus: valid reports, and the statuses agreed in #39. */
import { beforeAll, expect, test } from "bun:test";
import { reportErrors, SCHEMA_RULES } from "../scripts/schemas.ts";
import type { Curriculum } from "../src/core/curriculum.ts";
import { readPackage } from "../src/core/elpx.ts";
import { ElpxError } from "../src/core/errors.ts";
import { check, type Options, type Report } from "../src/core/rules/index.ts";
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
/** The type each case is reviewed with, and the statuses the pedagogical specification expects. */
const AGREED: [file: string, options: Options, statuses: Record<string, string>][] = [
  ["valid/oa-sin-evaluacion", oa, { "OA-004": "PASS", "OA-005": "PASS", "SA-006": "NOT_APPLICABLE" }],
  [
    "valid/oa-con-evaluacion",
    { ...oa, includesEvaluation: true },
    { "OA-004": "PASS", "SA-006": "NOT_APPLICABLE", "SA-009": "PASS" },
  ],
  ["valid/sa-instrumentos-idevice", sa, { "SA-006": "PASS", "SA-008": "PASS", "SA-009": "REVIEW" }],
  ["valid/sa-instrumentos-fuera", sa, { "SA-006": "PASS", "SA-008": "PASS", "SA-009": "PASS" }],
  ["edge/sa-sin-instrumentos", sa, { "SA-003": "REVIEW", "SA-004": "REVIEW", "SA-005": "REVIEW", "SA-008": "PASS" }],
  ["edge/plantilla-sin-limpiar", oa, { "OA-004": "PASS", "OA-005": "REVIEW", "TPL-001": "REVIEW" }],
  ["pairs/portada-otra-area", oa, { "OA-004": "PASS", "CUR-006": "REVIEW" }],
];

test.each(AGREED)("%s has the statuses agreed in #39", async (file, options, statuses) => {
  const { results } = await run(`${file}.elpx`, options);
  expect(Object.fromEntries(results.map(({ rule, status }) => [rule, status]))).toMatchObject(statuses);
});
