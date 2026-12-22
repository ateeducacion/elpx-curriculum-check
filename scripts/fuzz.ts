/**
 * Seeded fuzz contract for the reader and the rules.
 *
 * Every input is a package of the pinned corpus, mutated at random (scripts/fuzz-cases.ts). For each:
 *
 * - the reader returns a package or throws ElpxError, never anything else;
 * - check() does not throw, its report follows schemas/report.schema.json and is the same on a second run, and the
 *   Markdown and the prompt are built;
 * - the case ends within LIMIT. It runs in another process, which is stopped if it does not.
 *
 *     bun scripts/fuzz.ts --cases 3000 --seed 1
 *     bun scripts/fuzz.ts --replay 1:417 --save case.elpx
 */
import { parseArgs } from "node:util";
import { extract, SOURCES } from "../src/cli/sources.ts";
import { loadCorpus } from "../tests/corpus.ts";
import { buildCase } from "./fuzz-cases.ts";

const LIMIT = 20_000;

type Answer = "ready" | { ended: "read" | "refused" } | { failure: string };

/** A process, and what it answers to each case. */
class Runner {
  #answered: (answer: Answer) => void = () => {};
  #process: Bun.Subprocess;

  constructor(seed: number) {
    this.#process = Bun.spawn([process.execPath, `${import.meta.dir}/fuzz-worker.ts`, String(seed)], {
      stdio: ["ignore", "inherit", "inherit"],
      ipc: (answer) => this.#answered(answer as Answer),
      onExit: (_, code, signal) => this.#answered({ failure: `the process ended: ${signal ?? code}` }),
    });
  }
  /** What it says next, or a failure if it says nothing in time. */
  next(): Promise<Answer> {
    const { promise, resolve } = Promise.withResolvers<Answer>();
    const timer = setTimeout(() => resolve({ failure: `it took more than ${LIMIT / 1000} s` }), LIMIT);
    this.#answered = resolve;
    return promise.finally(() => clearTimeout(timer));
  }
  run(n: number): Promise<Answer> {
    const answer = this.next();
    this.#process.send(n);
    return answer;
  }
  stop(): void {
    this.#process.kill("SIGKILL");
  }
}

async function run(seed: number, numbers: number[]) {
  const counts = { read: 0, refused: 0 };
  const failures: { n: number; failure: string }[] = [];
  const pending = numbers.values();
  async function work() {
    let runner: Runner | null = null;
    for (const n of pending) {
      if (!runner) {
        runner = new Runner(seed);
        const ready = await runner.next();
        if (ready !== "ready") throw new Error(`The process does not start: ${JSON.stringify(ready)}`);
      }
      const answer = await runner.run(n);
      if (answer === "ready") throw new Error("The process started twice.");
      if ("ended" in answer) counts[answer.ended]++;
      else {
        failures.push({ n, failure: answer.failure });
        runner.stop(); // it may be busy, or gone
        runner = null;
      }
    }
    runner?.stop();
  }
  const jobs = Math.min(navigator.hardwareConcurrency, 8, numbers.length);
  await Promise.all(Array.from({ length: jobs }, work));
  return { counts, failures: failures.sort((a, b) => a.n - b.n) };
}

const { values } = parseArgs({
  options: {
    seed: { type: "string", default: "1" },
    cases: { type: "string", default: "500" },
    replay: { type: "string" },
    save: { type: "string" },
  },
});
if (values.save && !values.replay) throw new Error("--save needs --replay");
const [seed = 1, only] = (values.replay ?? values.seed).split(":").map(Number);
const numbers = only === undefined ? Array.from({ length: Number(values.cases) }, (_, n) => n) : [only];
if (!numbers.every(Number.isSafeInteger) || !Number.isSafeInteger(seed)) throw new Error("a number was expected");
if (!numbers.length) throw new Error("no cases to run");

await extract(SOURCES.corpus, ".cache", "corpus"); // once, before the processes ask for it
if (values.save) {
  const corpus = await loadCorpus();
  const files = corpus.cases.map(({ file }) => file).sort();
  const { data, options } = await buildCase(seed, numbers[0]!, await Promise.all(files.map(corpus.read)));
  await Bun.write(values.save, data);
  console.log(`Saved to ${values.save}; its options: ${JSON.stringify(options)}`);
}
const { counts, failures } = await run(seed, numbers);
for (const { n, failure } of failures) console.log(`--- case ${seed}:${n} (--replay ${seed}:${n})\n${failure}`);
console.log(`${counts.read} read, ${counts.refused} refused, ${failures.length} broke the contract (seed ${seed}).`);
process.exitCode = failures.length ? 1 : 0;
