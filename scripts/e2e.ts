/**
 * The built site in real browsers: bun scripts/e2e.ts [chromium] [firefox] [webkit]
 *
 * It opens both examples, a damaged file, two files in a row, a file without connection, and one with the official
 * rubrics, without them and when they do not load; and it checks that nothing
 * is asked of another site. The browsers are Playwright's: bunx playwright install chromium firefox webkit
 */
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Browser, chromium, firefox, type Page, webkit } from "playwright";
import { loadCorpus } from "../tests/corpus.ts";
import { graded, RUBRICS, withRubrics } from "../tests/official.ts";
import { zip } from "../tests/zip.ts";
import { buildSite } from "./build-site.ts";

const BROWSERS = { chromium, firefox, webkit };
const temporary = await mkdtemp(join(tmpdir(), "elpx-e2e-"));
const site = join(temporary, "site");
await withRubrics(undefined, () => buildSite(site));
const compared = join(temporary, "compared");
await withRubrics(RUBRICS, () => buildSite(compared));

let curriculumFails = false;
let rubricsFail = false;
let folder = site;
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (curriculumFails && pathname === "/data/curriculo.json") return new Response("down", { status: 503 });
    if (rubricsFail && pathname === "/data/rubricas.json") return new Response("down", { status: 503 });
    const file = Bun.file(join(folder, pathname === "/" ? "index.html" : pathname));
    return (await file.exists()) ? new Response(file) : new Response("missing", { status: 404 });
  },
});
const origin = server.url.origin;
const corpus = await loadCorpus();
const read = async (id: string) => Buffer.from(await corpus.read(`${id}.elpx`));
const files = { good: await read("valid/lomloe-with-quiz"), stale: await read("edge/lomloe-stale-text") };

const idevice = (type: string, html: string, json = "") =>
  Buffer.from(
    zip([
      {
        name: "content.xml",
        data: `<ode><odeNavStructure><odePageId>p</odePageId><odePagStructure><odeComponent><odePageId>p</odePageId><odeIdeviceTypeName>${type}</odeIdeviceTypeName><htmlView>${Bun.escapeHTML(html)}</htmlView><jsonProperties>${Bun.escapeHTML(json)}</jsonProperties></odeComponent></odePagStructure></odeNavStructure></ode>`,
      },
    ]),
  );
const large = {
  "etiquetas.elpx": idevice("text", `<p>${"Instrumento: a; ".repeat(32_000)}</p>`),
  "parrafos.elpx": idevice("text", "", JSON.stringify({ text: "<p>a b</p>".repeat(130_000) })),
};

const choose = (page: Page, name: string, buffer: Buffer) =>
  page.locator("#file").setInputFiles({ name, mimeType: "application/zip", buffer });

/** Waits for the report of a file. */
async function report(page: Page, name: string): Promise<string> {
  await page.locator("#file-name", { hasText: name }).waitFor();
  return page.locator("#report").innerText();
}

const STALE = "El texto guardado no coincide con el oficial";

async function review(page: Page): Promise<void> {
  const open = () => page.goto(origin, { waitUntil: "load" });
  const isReady = () => page.locator("#scope-add option").nth(100).waitFor({ state: "attached" });

  await open();
  await isReady();
  assert.match(await page.locator("#versions").innerText(), /Currículo \d/);
  await page.locator('[data-example="bien"]').click();
  assert.doesNotMatch(await report(page, "ejemplo"), new RegExp(STALE));
  await open();
  await isReady();
  await page.locator('[data-example="mal"]').click();
  assert.match(await report(page, "ejemplo-con-errores.elpx"), new RegExp(STALE));

  await open();
  await choose(page, "roto.elpx", files.good.subarray(0, 500));
  assert.match(await report(page, "roto.elpx"), /No se ha podido abrir el archivo/);

  // Two files in a row: the report is the second's.
  await open();
  await isReady();
  await choose(page, "uno.elpx", files.good);
  await choose(page, "dos.elpx", files.stale);
  assert.match(await report(page, "dos.elpx"), new RegExp(STALE));

  // Once loaded, a file is reviewed without connection: it does not leave the computer.
  await open();
  await isReady();
  await page.context().setOffline(true);
  await choose(page, "sin-red.elpx", files.stale);
  assert.match(await report(page, "sin-red.elpx"), new RegExp(STALE));
  await page.context().setOffline(false);

  // The official rubrics: compared, also without connection once loaded; not compared, and said so, if they do not load.
  const official = "Es la rúbrica oficial del criterio";
  const notCompared = "No se dispone de la rúbrica oficial";
  const reviewGraded = async (name: string) => {
    await page.locator('input[name="kind"][value="oa"]').check();
    await page.locator("#includes-evaluation").check();
    await choose(page, name, Buffer.from(graded));
    await report(page, name);
    return page.locator("#report").textContent();
  };
  await open();
  await isReady();
  assert.match((await reviewGraded("sin-oficiales.elpx"))!, new RegExp(notCompared));
  folder = compared;
  const loaded = page.waitForResponse((response) => response.url().endsWith("/data/rubricas.json"));
  await open();
  await isReady();
  await (await loaded).finished();
  await page.context().setOffline(true);
  assert.match((await reviewGraded("oficial.elpx"))!, new RegExp(official));
  await page.context().setOffline(false);
  rubricsFail = true;
  await open();
  await isReady();
  assert.match((await reviewGraded("oficiales-caidas.elpx"))!, new RegExp(notCompared));
  rubricsFail = false;
  assert.match((await reviewGraded("oficiales-de-vuelta.elpx"))!, new RegExp(official));
  folder = site;

  // The curriculum does not load: the page says so, and choosing the file again retries.
  curriculumFails = true;
  await open();
  await page.locator("#status", { hasText: "No se ha podido preparar el revisor" }).waitFor();
  curriculumFails = false;
  await choose(page, "otra-vez.elpx", files.good);
  await report(page, "otra-vez.elpx");
  // Left empty, or choosing the same file would not be a change and so would not retry.
  assert.equal(await page.locator("#file").inputValue(), "");

  // A file chosen before the failure is reviewed, with the subjects loaded, when its type is declared after it.
  curriculumFails = true;
  await open();
  await choose(page, "tipo.elpx", files.good);
  await page.locator("#status", { hasText: "No se ha podido preparar el revisor" }).waitFor();
  curriculumFails = false;
  await page.locator('input[name="kind"][value="oa"]').check();
  await report(page, "tipo.elpx");
  await isReady();

  // More than a call admits in V8, and thousands of instruments in one text: small files that exhausted the memory.
  for (const [name, buffer] of Object.entries(large)) {
    await open();
    await isReady();
    await page.locator('input[name="kind"][value="sa"]').check();
    await choose(page, name, buffer);
    assert.match(await report(page, name), /Lo que está bien/);
  }

  // A browser without what the checker needs is told so, in words a teacher understands.
  await page.addInitScript(() => Reflect.deleteProperty(Map, "groupBy"));
  await open();
  await page.locator("#status", { hasText: "El revisor no funciona en este navegador" }).waitFor();
}

let failed = 0;
const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(BROWSERS);
for (const name of names) {
  const problems: string[] = [];
  let browser: Browser | null = null;
  try {
    browser = await BROWSERS[name as keyof typeof BROWSERS].launch();
    const page = await (await browser.newContext()).newPage();
    page.setDefaultTimeout(15_000);
    page.on("request", (request) => {
      const url = request.url();
      if (!url.startsWith(`${origin}/`) && !url.startsWith("data:")) problems.push(`it asks for ${url}`);
    });
    page.on("pageerror", (error) => problems.push(`error in the page: ${error.message}`));
    page.on("console", (message) => {
      if (message.type() === "error" && !message.text().includes("503")) problems.push(message.text());
    });
    await review(page);
  } catch (error) {
    problems.push(String(error).slice(0, 500));
  }
  console.log(`${name} ${browser?.version() ?? "?"}: ${problems.length ? `\n- ${problems.join("\n- ")}` : "ok"}`);
  failed += problems.length;
  await browser?.close();
}
await server.stop(true);
await rm(temporary, { recursive: true });
process.exitCode = failed ? 1 : 0;
