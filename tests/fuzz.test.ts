import { beforeAll, expect, test } from "bun:test";
import { buildCase, type Checker, insertText, Random, replaceProperties, verify } from "../scripts/fuzz-cases.ts";
import type { Curriculum } from "../src/core/curriculum.ts";
import { readPackage } from "../src/core/elpx.ts";
import { check } from "../src/core/rules/index.ts";
import { DOWNLOAD_TIMEOUT, loadCorpus, pinnedCurriculum } from "./corpus.ts";

let packages: Uint8Array<ArrayBuffer>[];
let curriculum: Curriculum;
beforeAll(async () => {
  const corpus = await loadCorpus();
  packages = await Promise.all(corpus.cases.map(({ file }) => corpus.read(file)));
  curriculum = await pinnedCurriculum();
}, DOWNLOAD_TIMEOUT);

/** The first case of the seed that the reader reads. */
async function firstRead() {
  for (let n = 0; ; n++) {
    const given = await buildCase(5, n, packages);
    if ((await verify(given, curriculum)) === "read") return given;
  }
}

test("a case is the same every time it is replayed, and another seed gives another", async () => {
  expect(await buildCase(7, 11, packages)).toEqual(await buildCase(7, 11, packages));
  expect(await buildCase(7, 11, packages)).not.toEqual(await buildCase(7, 12, packages));
  expect(await buildCase(7, 11, packages)).not.toEqual(await buildCase(8, 11, packages));
});

test("some cases reach the rules and some are refused", async () => {
  const ended = [];
  for (let n = 0; n < 60; n++) ended.push(await verify(await buildCase(5, n, packages), curriculum));
  expect(ended).toContain("read");
  expect(ended).toContain("refused");
});

test("what breaks the contract is a failure", async () => {
  const given = await firstRead();
  const report = check(await readPackage(given.data), curriculum, given.options);
  let runs = 0;
  const broken: [Partial<Checker>, string][] = [
    [{ readPackage: () => Promise.reject(new TypeError("not a refusal")) }, "not a refusal"],
    [
      {
        check: () => {
          throw new RangeError("the rules fail");
        },
      },
      "the rules fail",
    ],
    [{ check: () => ({ ...report, scope: [`asig:X${runs++}`] }) }, "not deterministic"],
    [{ check: () => ({ ...report, scope: ["no prefix"] }) }, "does not follow the schema"],
  ];
  for (const [core, message] of broken) {
    await expect(verify(given, curriculum, { readPackage, check, ...core })).rejects.toThrow(message);
  }
});

test("mutated text keeps the XML well formed", () => {
  for (let n = 0; n < 300; n++) {
    const out = insertText(new Random(String(n)), "<htmlView>x</htmlView>");
    expect([...out].every((c) => c >= " " || "\t\n\r".includes(c))).toBe(true);
  }
});

test("mutated declarations are about the pinned dataset, so the rules read them", () => {
  const datasets = new Set<unknown>();
  for (let n = 0; n < 200; n++) {
    const out = replaceProperties(new Random(String(n)), "<jsonProperties>{}</jsonProperties>");
    const json = out.slice(16, -17).replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
    if (/^\{"lomloeDataset":/.test(json)) datasets.add((JSON.parse(json) as { lomloeDataset: unknown }).lomloeDataset);
  }
  expect([...datasets]).toEqual(["ES-CN"]);
});
