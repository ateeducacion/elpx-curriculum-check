/** The site as it is built, and what the page and the rules must agree on. */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSite, EXAMPLES } from "../scripts/build-site.ts";
import { SOURCES } from "../src/cli/sources.ts";
import { sha256 } from "../src/core/elpx.ts";
import { SELF_OR_PEER_NOTE } from "../src/core/rules/assessment.ts";
import { DOWNLOAD_TIMEOUT, loadCorpus } from "./corpus.ts";
import { RUBRICS, withRubrics } from "./official.ts";

const WEB = join(import.meta.dir, "../web");
const page = await Bun.file(join(WEB, "index.html")).text();
const app = await Bun.file(join(WEB, "app.js")).text();
let dir: string;
let site: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "elpx-site-"));
  site = join(dir, "site");
  await withRubrics(undefined, () => buildSite(site));
}, DOWNLOAD_TIMEOUT);
afterAll(() => rm(dir, { recursive: true }));
const hash = async (name: string) => sha256(await Bun.file(join(site, name)).bytes());

test("the site has the page, the checker and the pinned data, and nothing else", async () => {
  const names = await readdir(site);
  expect(names.sort()).toEqual(
    [...(await readdir(WEB)), "data", "examples", "licenses.txt", "site.json", "worker.js"].sort(),
  );
  expect(await readdir(join(site, "data"))).toEqual(["curriculo.json"]);
  expect(await hash("data/curriculo.json")).toBe(SOURCES.curriculum.sha256);
  const { cases } = await loadCorpus();
  for (const [name, id] of Object.entries(EXAMPLES)) {
    expect(await hash(`examples/${name}.elpx`)).toBe(cases.find((c) => c.id === id)!.sha256);
  }
  expect(await Bun.file(join(site, "site.json")).json()).toEqual({
    curriculum: SOURCES.curriculum.version,
    corpus: SOURCES.corpus.version,
    examples: EXAMPLES,
  });
});

test("the official rubrics are in the site, and site.json says so, if sources.json has them", async () => {
  const other = join(dir, "rubrics");
  await withRubrics(RUBRICS, () => buildSite(other));
  expect(await sha256(await Bun.file(join(other, "data/rubricas.json")).bytes())).toBe(RUBRICS.sha256);
  expect(await Bun.file(join(other, "site.json")).json()).toMatchObject({ rubrics: RUBRICS.version });
  await rm(other, { recursive: true });
});

test("the checker is one file that asks for nothing outside, with the notices of what it includes", async () => {
  const worker = await Bun.file(join(site, "worker.js")).text();
  expect(worker).not.toMatch(/\bimport\s*[({"'*]|\brequire\(|\bfrom\s*["']/);
  expect(worker).not.toMatch(/\beval\(|new Function\b/);
  const licenses = await Bun.file(join(site, "licenses.txt")).text();
  expect(licenses).toContain("Ivan Nikulin");
  expect(licenses).toContain("Felix Böhm");
});

test("building again replaces the previous site", async () => {
  await Bun.write(join(site, "stale.txt"), "old");
  await buildSite(`${site}/`);
  expect(await readdir(site)).not.toContain("stale.txt");
  expect(await readdir(dir)).toEqual(["site"]);
});

test("the page only trusts its own origin", () => {
  const policy = /Content-Security-Policy"\s+content="([^"]+)"/.exec(page)![1]!;
  expect(policy).toContain("default-src 'self'; script-src 'self'; worker-src 'self'; connect-src 'self'");
  expect(policy).not.toContain("unsafe");
});

test("the page is shared with a card that is published", async () => {
  const property = (name: string) => new RegExp(`="${name}" content="([^"]+)"`).exec(page)![1];
  expect(property("og:image")).toBe(`${property("og:url")}social-card.png`);
  expect(property("twitter:image")).toBe(property("og:image"));
  const png = Buffer.from(await Bun.file(join(WEB, "social-card.png")).bytes());
  expect(png.subarray(1, 4).toString()).toBe("PNG");
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
});

test("the page speaks of a didactic proposal, not of assessment (#32)", () => {
  for (const text of [page, app]) expect(text.match(/evaluable|evalúa|proyecto/gi)).toBeNull();
});

test("the page explains missing metacognition as a review (#73)", () => {
  for (const rule of ["OA-004", "SA-008"]) {
    expect(app).toContain(`"${rule} REVIEW"`);
    expect(app).not.toContain(`"${rule} SUGGESTION"`);
  }
  // The state stays in the contract, and so in the page.
  expect(app).toContain('status === "SUGGESTION"');
});

test("the page finds the self-assessment note the rules write (#72)", () => {
  const start = /const SELF_NOTE = "([^"]+)";/.exec(app)![1]!;
  expect(SELF_OR_PEER_NOTE.trim()).toStartWith(start);
  expect(app).toContain("result.message.indexOf(SELF_NOTE)");
});

test("the prompt card takes the resource type from the report, not from the resource's text", () => {
  expect(app).not.toContain('prompt.includes("Situación de Aprendizaje');
  expect(app).toContain("effectiveKind(report.resourceType)");
});
