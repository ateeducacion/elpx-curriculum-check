/**
 * The mutation gate: would a test notice if the code were wrong?
 *
 * Coverage says a line ran; it does not say a test would fail if the line changed. Each mutant of scripts/mutants.ts
 * breaks one property, and the unit tests must fail once it is applied. A mutant that survives fails the gate, and so
 * does one that does not load: a syntax or import error proves nothing about the tests. A run that hangs is a kill.
 *
 * Checked before anything runs: the text a mutant changes occurs once in its file, so reformatting the code breaks the
 * mutant and someone re-reads whether the property still holds; and every module has a mutant, except the exempt ones.
 *
 * A mutant that no input can tell apart from the original is equivalent: remove it and say why in the pull request.
 *
 *     bun scripts/mutation.ts            # every mutant
 *     bun scripts/mutation.ts cover      # only those whose name or file contains «cover»
 *     bun scripts/mutation.ts --part 1/3 # the first of three parts: CI runs each one on a machine
 */
import { cp, mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { loadCorpus, pinnedCurriculum } from "../tests/corpus.ts";
import { MUTANTS, part, problems, type Verdict, verdict } from "./mutants.ts";

const ROOT = join(import.meta.dir, "..");
const COPIED = ["src", "tests", "scripts", "package.json", "bunfig.toml", "tsconfig.json", "sources.json", "web"];
/** Only read: what a test writes to must be copied. */
const LINKED = ["node_modules", "evaluation", "schemas", "docs"];
const TIMEOUT = 60_000;

/** The exit code, or null when it takes too long. */
async function run(directory: string, args: string[]): Promise<number | null> {
  const child = Bun.spawn([process.execPath, ...args], {
    cwd: directory,
    stdout: "ignore",
    stderr: "ignore",
    timeout: TIMEOUT,
    killSignal: "SIGKILL",
  });
  await child.exited;
  return child.signalCode ? null : child.exitCode;
}

async function judge(directory: string): Promise<Verdict> {
  const modules = ["./src/cli/main.ts", "./src/web/answers.ts"];
  const loaded = await run(directory, ["-e", modules.map((path) => `await import("${path}");`).join("")]);
  return verdict(loaded, loaded === 0 ? await run(directory, ["test", "--bail"]) : null);
}

/** What fails in a tree without any mutant. */
async function failures(directory: string): Promise<string[]> {
  const child = Bun.spawn([process.execPath, "test"], { cwd: directory, stdout: "ignore", stderr: "pipe" });
  const output = await child.stderr.text();
  const code = await child.exited;
  const lines = output.split("\n").filter((line) => /^(\(fail\)|error:)/.test(line));
  return code === 0 ? [] : [`exit code ${code}`, ...lines];
}

/** A copy of what the tests need: they import the mutated copy, not the repository. */
async function copyTree(directory: string): Promise<void> {
  for (const name of COPIED) await cp(join(ROOT, name), join(directory, name), { recursive: true });
  // It checks the text of the mutants, so it would fail with any of them applied and kill them all.
  await rm(join(directory, "tests/mutation.test.ts"));
  for (const name of [...LINKED, ".cache"]) await symlink(join(ROOT, name), join(directory, name));
}

async function main(filters: string[], which: string): Promise<number> {
  const found = await problems();
  if (found.length) {
    console.log(found.join("\n"));
    return 1;
  }
  const matching = Object.entries(MUTANTS)
    .flatMap(([file, all]) => all.map((mutant) => ({ file, mutant })))
    .filter(({ file, mutant: [name] }) => !filters.length || filters.some((f) => name.includes(f) || file.includes(f)));
  const selected = part(matching, which);
  if (!selected.length) {
    console.log(`No mutant contains ${filters.join(" or ")} in part ${which}.`);
    return 1;
  }
  // Once, into the folder that every copy links.
  await Promise.all([loadCorpus(), pinnedCurriculum()]);
  const temporary = await mkdtemp(join(tmpdir(), "elpx-mutation-"));
  const failed: string[] = [];
  try {
    const pending = selected.values();
    const jobs = Math.min(navigator.hardwareConcurrency, 8, selected.length);
    const trees = Array.from({ length: jobs }, (_, n) => join(temporary, String(n)));
    await Promise.all(trees.map((tree) => mkdir(tree).then(() => copyTree(tree))));
    // Without a mutant they must pass, or every mutant would seem dead. All at once, as the mutants run, and again at
    // the end: a test that fails when the machine is busy would kill mutants that nothing checks.
    const pass = async () => {
      const outputs = await Promise.all(trees.map(failures));
      const failing = [...new Set(outputs.flat())];
      if (!failing.length) return true;
      console.log(`The tests fail without any mutant applied: no result of this gate is valid.\n${failing.join("\n")}`);
      return false;
    };
    if (!(await pass())) return 1;
    await Promise.all(
      trees.map(async (tree) => {
        for (const { file, mutant } of pending) {
          const [name, old, changed] = mutant;
          const path = join(tree, "src", file);
          const source = await Bun.file(path).text();
          await Bun.write(
            path,
            source.replace(old, () => changed),
          );
          const result = await judge(tree);
          await Bun.write(path, source);
          console.log(`${result.padEnd(8)} ${file}: ${name}`);
          if (result !== "killed") failed.push(`- ${name} (${result})`);
        }
      }),
    );
    if (!(await pass())) return 1;
  } finally {
    await rm(temporary, { recursive: true });
  }
  console.log(`\n${selected.length - failed.length} of ${selected.length} mutants killed.`);
  if (failed.length) console.log(`No test checks these, or they do not load:\n${failed.join("\n")}`);
  return failed.length ? 1 : 0;
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({
    options: { part: { type: "string", default: "1/1" } },
    allowPositionals: true,
  });
  process.exitCode = await main(positionals, values.part);
}
