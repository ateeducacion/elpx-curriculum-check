import { expect, test } from "bun:test";
import type { Curriculum } from "../src/core/curriculum.ts";
import { answerer, type CheckRequest } from "../src/web/answers.ts";
import type { Rubrics } from "../src/core/rubrics.ts";
import { CODE, graded, rubrics } from "./official.ts";
import { zip } from "./zip.ts";

const curriculum: Curriculum = {
  version: "1",
  sha256: "0".repeat(64),
  nodes: {
    "materia:X": { id: "materia:X", tipo: "Materia", prefLabel: "Biología" },
    "curso:1": { id: "curso:1", tipo: "Curso", prefLabel: "1.º" },
    "asig:X01": {
      ...{ id: "asig:X01", tipo: "MateriaCurso", notation: "X01", prefLabel: "Biología de 1.º" },
      ...{ materia: "materia:X", curso: "curso:1" },
    },
    "asig:Y01": { id: "asig:Y01", tipo: "MateriaCurso", notation: "Y01" },
    "crit:X01CE1.1": {
      ...{ id: "crit:X01CE1.1", tipo: "CriterioEvaluacion", notation: "X01CE1.1", definition: "Texto oficial." },
      materia_curso: "asig:X01",
    },
  },
};
const properties = Bun.escapeHTML(
  JSON.stringify({
    lomloeDataset: "ES-CN",
    lomloeSelections: ["X01CE1.1", "X01CE9.9"].map((codigoCriterio) => ({ type: "criterio", codigoCriterio })),
  }),
);
const resource = zip([
  {
    name: "content.xml",
    data: `<ode><odeNavStructure><odePageId>p</odePageId><odePagStructure><odeComponent><odePageId>p</odePageId><odeIdeviceTypeName>lomloe</odeIdeviceTypeName><jsonProperties>${properties}</jsonProperties></odeComponent></odePagStructure></odeNavStructure></ode>`,
  },
]);
const request = (id: number, bytes: Uint8Array<ArrayBuffer>, rest: Partial<CheckRequest> = {}): CheckRequest => ({
  type: "check",
  id,
  bytes: bytes.buffer,
  scope: [],
  ...rest,
});

test("it is ready with the subjects of the curriculum", async () => {
  expect(await answerer(async () => curriculum)({ type: "init" })).toEqual({
    type: "ready",
    subjects: [
      { id: "asig:X01", subject: "Biología", course: "1.º", courseId: "curso:1" },
      { id: "asig:Y01", subject: "Y01", course: "", courseId: "" },
    ],
  });
});

test("two files in a row: each answer has the id of its request", async () => {
  const answer = answerer(async () => curriculum);
  const given = { scope: ["asig:X01"], resourceType: "oa", includesEvaluation: true, glossary: "general" };
  const [first, second] = await Promise.all([
    answer(request(1, resource, given)),
    answer(request(2, new Uint8Array([1, 2, 3]))),
  ]);
  expect(first).toMatchObject({
    type: "result",
    id: 1,
    report: {
      scope: ["asig:X01"],
      glossary: "general",
      resourceType: { declared: "oa", includesEvaluation: true },
    },
    markdown: expect.stringContaining("# Informe de alineación curricular"),
    prompt: expect.stringContaining("Texto oficial."),
  });
  // Only the codes that exist have an official text.
  expect("details" in first && first.details).toEqual({
    "X01CE1.1": { text: "Texto oficial.", subject: "Biología de 1.º" },
  });
  expect(second).toMatchObject({
    ...{ type: "result", id: 2, details: {}, prompt: null },
    report: { error: { code: "ZIP_INVALID" } },
    markdown: expect.stringContaining("# No se puede leer el paquete"),
  });
});

test("a curriculum that does not load is a failure, and the next request tries again", async () => {
  let tries = 0;
  const answer = answerer(async () => {
    if (++tries === 1) throw new Error("data/curriculo.json: HTTP 503");
    return curriculum;
  });
  expect(await answer({ type: "init" })).toEqual({ type: "failure", message: "data/curriculo.json: HTTP 503" });
  expect(await answer(request(7, resource))).toMatchObject({ type: "result", id: 7 });
  expect(await answer({ type: "init" })).toMatchObject({ type: "ready" });
  expect(tries).toBe(2);
});

const withCriterion: Curriculum = {
  ...curriculum,
  nodes: {
    ...curriculum.nodes,
    [`crit:${CODE}`]: { id: `crit:${CODE}`, tipo: "CriterioEvaluacion", definition: "Valorar el paisaje." },
  },
};
const tool = async (answer: ReturnType<typeof answerer>) => {
  const given = await answer(request(1, graded, { resourceType: "oa", includesEvaluation: true }));
  if (given.type !== "result" || !("results" in given.report)) throw new Error("no report");
  const { status, message } = given.report.results.find(({ rule }) => rule === "SA-010")!;
  return { status, message, prompt: given.prompt };
};

test("the official rubrics are asked for once, when it is ready, and a review waits for them", async () => {
  const { promise, resolve } = Promise.withResolvers<Rubrics>();
  let asked = 0;
  const answer = answerer(
    async () => withCriterion,
    () => {
      asked += 1;
      return promise;
    },
  );
  expect(asked).toBe(0);
  // It is ready without them.
  expect(await answer({ type: "init" })).toMatchObject({ type: "ready" });
  expect(asked).toBe(1);
  const review = tool(answer);
  resolve(rubrics);
  const { status, prompt } = await review;
  expect(status).toBe("PASS");
  expect(prompt).toContain("Rúbrica oficial");
  await tool(answer);
  expect(asked).toBe(1);
});

test("without the official rubrics the review says that it did not compare, and the next one tries again", async () => {
  let tries = 0;
  const answer = answerer(
    async () => withCriterion,
    async () => {
      if (++tries === 1) throw new Error("data/rubricas.json: HTTP 503");
      return rubrics;
    },
  );
  const { status, message, prompt } = await tool(answer);
  expect(status).toBe("REVIEW");
  expect(message).toContain("No se dispone de la rúbrica oficial");
  expect(prompt).not.toContain("Rúbrica oficial");
  expect((await tool(answer)).status).toBe("PASS");
  expect((await tool(answerer(async () => withCriterion))).status).toBe("REVIEW");
});

test("an unexpected error is a failure of its request", async () => {
  const broken = { ...curriculum, nodes: null } as unknown as Curriculum;
  expect(await answerer(async () => broken)(request(3, resource))).toMatchObject({ type: "failure", id: 3 });
});
