import { expect, test } from "bun:test";
import { join } from "node:path";
import { loadRubrics } from "../src/core/rubrics.ts";

/** Three rubrics copied word for word from the official documents that the file names. */
const bytes = await Bun.file(join(import.meta.dir, "fixtures/rubrics.json")).bytes();

test("a rubric is found by its criterion, with its levels, descriptors and official source", async () => {
  const { version, sha256, byCriterion } = await loadRubrics(bytes);
  expect(version).toBe("0.0.0-fixture");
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
