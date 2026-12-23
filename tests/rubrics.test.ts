import { expect, test } from "bun:test";
import { join } from "node:path";
import { fetchSource, SOURCES } from "../src/cli/sources.ts";
import { loadRubrics } from "../src/core/rubrics.ts";
import { CACHE, DOWNLOAD_TIMEOUT, pinnedCurriculum } from "./corpus.ts";

/** Three rubrics copied word for word from the official documents that the file names. */
const bytes = await Bun.file(join(import.meta.dir, "fixtures/rubrics.json")).bytes();

test("a rubric is found by its criterion, with its levels, descriptors and official source", async () => {
  const { sha256, byCriterion } = await loadRubrics(bytes);
  expect(sha256).toMatch(/^[0-9a-f]{64}$/);
  const rubric = byCriterion.get("crit:SBIG01CE6.1")!;
  expect(rubric.levels).toEqual(["Insuficiente", "Suficiente/Bien", "Notable", "Sobresaliente"]);
  expect(rubric.descriptors).toHaveLength(4);
  expect(rubric.descriptors[1]).toStartWith("Valora");
  expect(rubric.source.titulo).toBe("Rúbricas de Biología y Geología (ESO)");
});

test("the rubric of a Primary cycle is the one of its two courses, and a criterion without rubric has none", async () => {
  const { byCriterion } = await loadRubrics(bytes);
  expect(byCriterion.get("crit:PC9N05CE5.1")).toBe(byCriterion.get("crit:PC9N06CE5.1")!);
  expect(byCriterion.get("crit:SBIG03CE1.1")).toBeUndefined();
});

test(
  "the pinned rubrics are complete, and each one is of a criterion of the pinned curriculum",
  async () => {
    const path = await fetchSource(SOURCES.rubrics!, join(CACHE, "sources"));
    const { byCriterion } = await loadRubrics(await Bun.file(path).bytes());
    const { nodes } = await pinnedCurriculum();
    expect(byCriterion.size).toBe(1588);
    for (const [criterion, { levels, descriptors, source }] of byCriterion) {
      expect([criterion, criterion in nodes, levels.length]).toEqual([criterion, true, 4]);
      expect([criterion, descriptors.filter((text) => text.trim()).length]).toEqual([criterion, 4]);
      expect(source.url).toStartWith("https://www.gobiernodecanarias.org/");
    }
  },
  DOWNLOAD_TIMEOUT,
);
