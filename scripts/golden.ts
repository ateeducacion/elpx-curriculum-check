/**
 * Keeps what the Python tests of the rules checked as tests/fixtures/rules.jsonl.gz (#68): the package each of them
 * makes and the report, the Markdown and the prompt it got. They outlive the Python code that made them. The first line
 * has the part of the pinned curriculum they read.
 *
 *     uv run python scripts/parity.py --out .cache/parity --part 1/4
 *     bun scripts/golden.ts .cache/parity
 */
import { join } from "node:path";
import { type Curriculum, loadCurriculum } from "../src/core/curriculum.ts";
import { engine } from "../src/core/engine.ts";
import type { Case } from "./parity.ts";

const FIXTURE = join(import.meta.dir, "../tests/fixtures/rules.jsonl.gz");

if (import.meta.main) {
  const dir = process.argv[2] ?? ".cache/parity";
  const text = await Bun.file(join(dir, "cases-1-of-4.jsonl")).text();
  const manifest = (await Bun.file(join(dir, "manifest.json")).json()) as { curriculum: string };
  const pinned = await loadCurriculum(await Bun.file(manifest.curriculum).bytes());
  const read = new Set<string>();
  const nodes = new Proxy(pinned.nodes, {
    get(all, id) {
      read.add(String(id));
      return all[String(id)];
    },
  });
  const watched: Curriculum = { ...pinned, nodes };
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const line of text.split("\n").filter((each) => each.startsWith('{"id": "test/'))) {
    const { id, options, curriculum, expected, model } = JSON.parse(line) as Case;
    const input = (await Bun.file(join(dir, "models", `${model}.json`)).json()) as unknown;
    const content = JSON.stringify({ input, options, curriculum, expected });
    if (seen.has(content)) continue;
    seen.add(content);
    if (!curriculum && !("error" in expected)) {
      const report = engine.check!(input, watched, options) as { scope: string[] };
      engine.buildPrompt?.(input, report, watched);
      // Without declared criteria, the prompt goes through those of the scope.
      for (const node of Object.values(pinned.nodes)) {
        if (node.tipo === "CriterioEvaluacion" && report.scope.includes(node.materia_curso ?? "")) {
          for (const id of [node.id, node.broader, node.materia_curso, node.bloque]) if (id) read.add(id);
        }
      }
    }
    lines.push(JSON.stringify({ id: id.slice("test/".length), input, options, curriculum, expected }));
  }
  const kept = Object.entries(pinned.nodes).filter(([id]) => read.has(id));
  const first = JSON.stringify({ ...pinned, nodes: Object.fromEntries(kept) });
  await Bun.write(FIXTURE, Bun.gzipSync(`${[first, ...lines].join("\n")}\n`, { level: 9 }));
  console.log(`${lines.length} cases in ${FIXTURE}`);
}
