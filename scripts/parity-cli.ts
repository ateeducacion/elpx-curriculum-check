/**
 * Run the two command lines, Python's and TypeScript's, with the same arguments, and compare the output and the exit
 * code: the corpus packages in both formats, and each option.
 *
 *     bun scripts/parity-cli.ts
 */
import { join } from "node:path";
import { extract, SOURCES } from "../src/cli/sources.ts";

const PYTHON = ["uv", "run", "--quiet", "python", "-m", "elpx_curriculum_check"];
const TYPESCRIPT = [process.execPath, "src/cli/main.ts"];
const JOBS = Math.min(navigator.hardwareConcurrency, 8);

const corpus = join(await extract(SOURCES.corpus, ".cache", "corpus"), "corpus");
const example = join(corpus, "valid/lomloe-with-quiz.elpx");
const packages = (await Array.fromAsync(new Bun.Glob("**/*.elpx").scan(corpus))).sort();
const cases = [
  ...packages.map((path) => [join(corpus, path)]),
  ...packages.map((path) => ["--format", "markdown", "--type", "sa", join(corpus, path)]),
  ["--scope", "SBIG02", example],
  ["--scope=SBIG01", "--scope", "asig:SBIG02", example],
  ["--type", "oa", "--includes-evaluation", example],
  ["--glossary", "general", example, "--format", "markdown"],
];

async function run(command: string[]) {
  const child = Bun.spawn(command, { stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([child.stdout.text(), child.stderr.text(), child.exited]);
  // Python's libraries word these two in their own way: the contract is the code.
  return { out: out.replace(/((?:ZIP\\?_INVALID|XML\\?_MALFORMED): ).*/g, "$1…"), err, code };
}

let different = 0;
const pending = cases.values();
async function work() {
  for (const args of pending) {
    const [python, typescript] = await Promise.all([run([...PYTHON, ...args]), run([...TYPESCRIPT, ...args])]);
    if (python.code === typescript.code && python.out === typescript.out && !typescript.err) continue;
    different++;
    console.log(`${args.join(" ")}\n  exit codes ${python.code} and ${typescript.code}. ${typescript.err}`);
    const [a, b] = [python.out.split("\n"), typescript.out.split("\n")];
    const line = a.findIndex((text, n) => text !== b[n]);
    if (line >= 0) console.log(`  line ${line + 1}\n  - ${a[line]}\n  + ${b[line]}`);
  }
}
await Promise.all(Array.from({ length: JOBS / 2 }, work));
console.log(`${cases.length} command lines, ${different} differences.`);
process.exitCode = different ? 1 : 0;
