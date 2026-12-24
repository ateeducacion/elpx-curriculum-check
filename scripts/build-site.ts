/**
 * Builds the static web app: bun scripts/build-site.ts _site
 *
 * The page runs the checker in the browser. Everything it loads comes from the site itself: the curriculum, the official
 * rubrics, if there are, and the examples come from sources.json and are checked by SHA-256.
 */
import { cp, mkdir, rename, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { extract, fetchSource, SOURCES } from "../src/cli/sources.ts";

const ROOT = join(import.meta.dir, "..");
const CACHE = join(ROOT, ".cache");
/** Corpus cases offered as examples: one that passes and one with things to fix. */
export const EXAMPLES = { bien: "valid/lomloe-with-quiz", mal: "edge/lomloe-stale-text" };
/** What the bundle includes, whose licenses ask for their notice to go with it. */
const BUNDLED = ["parse5", "entities"];

export async function buildSite(path: string): Promise<void> {
  const out = resolve(path);
  // Built aside: a build that fails leaves the previous site as it was.
  const next = `${out}.tmp`;
  await rm(next, { recursive: true, force: true });
  await cp(join(ROOT, "web"), next, { recursive: true });
  await Bun.build({
    entrypoints: [join(ROOT, "src/web/worker.ts")],
    outdir: next,
    target: "browser",
    minify: true,
  });
  const licenses = BUNDLED.map(async (name) => {
    const text = await Bun.file(join(ROOT, "node_modules", name, "LICENSE")).text();
    return `${name}\n\n${text.trim()}\n`;
  });
  await Bun.write(join(next, "licenses.txt"), (await Promise.all(licenses)).join(`\n${"-".repeat(72)}\n\n`));

  await mkdir(join(next, "data"));
  await cp(await fetchSource(SOURCES.curriculum, join(CACHE, "sources")), join(next, "data/curriculo.json"));
  if (SOURCES.rubrics) {
    await cp(await fetchSource(SOURCES.rubrics, join(CACHE, "sources")), join(next, "data/rubricas.json"));
  }
  const corpus = await extract(SOURCES.corpus, CACHE, "corpus");
  for (const [name, id] of Object.entries(EXAMPLES)) {
    await cp(join(corpus, `corpus/${id}.elpx`), join(next, `examples/${name}.elpx`));
  }
  // Without rubrics, no `rubrics`: the worker does not ask for them.
  const versions = {
    curriculum: SOURCES.curriculum.version,
    corpus: SOURCES.corpus.version,
    rubrics: SOURCES.rubrics?.version,
    examples: EXAMPLES,
  };
  await Bun.write(join(next, "site.json"), JSON.stringify(versions));
  await rm(out, { recursive: true, force: true });
  await rename(next, out);
}

if (import.meta.main) {
  const out = process.argv[2] ?? "_site";
  await buildSite(out);
  console.log(out);
}
