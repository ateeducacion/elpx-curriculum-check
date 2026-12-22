import { expect, test } from "bun:test";
import { loadCurriculum } from "../src/core/curriculum.ts";

test("the nodes are found by id, with the version and the SHA-256 of the file", async () => {
  const corpus = { corpus: { version: "1.2.3" }, nodos: [{ id: "crit:X01CE1.1", definition: "Leer" }] };
  const { version, sha256, nodes } = await loadCurriculum(new TextEncoder().encode(JSON.stringify(corpus)));
  expect(version).toBe("1.2.3");
  expect(sha256).toMatch(/^[0-9a-f]{64}$/);
  expect(nodes["crit:X01CE1.1"]?.definition).toBe("Leer");
});
