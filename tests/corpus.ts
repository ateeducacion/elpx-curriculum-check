/** The pinned corpus and curriculum. The first time they are downloaded and checked; then they stay in .cache. */
import { join } from "node:path";
import { extract, fetchSource, SOURCES } from "../src/cli/sources.ts";
import { type Curriculum, loadCurriculum } from "../src/core/curriculum.ts";

export const CACHE = join(import.meta.dir, "../.cache");
/** For the hooks that download. */
export const DOWNLOAD_TIMEOUT = 120_000;

export interface CorpusCase {
  id: string;
  file: string;
  sha256: string;
  expected: { errors: string[]; idevices: number };
}

export interface Corpus {
  cases: CorpusCase[];
  read: (file: string) => Promise<Uint8Array<ArrayBuffer>>;
}

export async function loadCorpus(): Promise<Corpus> {
  const root = join(await extract(SOURCES.corpus, CACHE, "corpus"), "corpus");
  const { cases } = (await Bun.file(join(root, "index.json")).json()) as { cases: CorpusCase[] };
  return { cases, read: (file) => Bun.file(join(root, file)).bytes() };
}

export async function pinnedCurriculum(): Promise<Curriculum> {
  return loadCurriculum(await Bun.file(await fetchSource(SOURCES.curriculum, join(CACHE, "sources"))).bytes());
}
