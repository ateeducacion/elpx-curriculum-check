/** A process of scripts/fuzz.ts: it is sent the number of a case and answers how it ended. */
import { loadCorpus, pinnedCurriculum } from "../tests/corpus.ts";
import { buildCase, verify } from "./fuzz-cases.ts";

const seed = Number(process.argv[2]);
const [corpus, curriculum] = await Promise.all([loadCorpus(), pinnedCurriculum()]);
const files = corpus.cases.map(({ file }) => file).sort();
const packages = await Promise.all(files.map(corpus.read));

process.on("message", async (n: number) => {
  let answer: { ended: string } | { failure: string };
  try {
    answer = { ended: await verify(await buildCase(seed, n, packages), curriculum) };
  } catch (error) {
    answer = { failure: error instanceof Error ? (error.stack ?? error.message) : String(error) };
  }
  process.send!(answer);
});
process.send!("ready");
