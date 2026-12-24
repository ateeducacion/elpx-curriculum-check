import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main } from "../src/cli/main.ts";
import { LIMITS } from "../src/core/elpx.ts";
import { CODE, graded, RUBRICS, withRubrics } from "./official.ts";
import { zip } from "./zip.ts";

const nodes = [
  {
    ...{ id: `crit:${CODE}`, tipo: "CriterioEvaluacion", notation: CODE, materia_curso: "asig:X01" },
    definition: "Valorar la importancia del paisaje.",
  },
  { id: "asig:X01", tipo: "MateriaCurso", notation: "X01", prefLabel: "Materia" },
  {
    id: "crit:X01CE1.1",
    tipo: "CriterioEvaluacion",
    notation: "X01CE1.1",
    definition: "Texto oficial.",
    materia_curso: "asig:X01",
  },
];
let dir: string;
let curriculum: string[];
const at = (name: string) => join(dir, name);

function resource(text: string): Uint8Array<ArrayBuffer> {
  const selection = {
    type: "criterio",
    codigoCriterio: "X01CE1.1",
    descripcionCriterio: text,
    competenciasClave: [],
  };
  const summary = '<span class="lomloe-criterio-code-badge">X01CE1.1</span>';
  const properties = Bun.escapeHTML(
    JSON.stringify({ lomloeDataset: "ES-CN", lomloeSelections: [selection], lomloeSummaryHtml: summary }),
  );
  const idevice = `<odeComponent><odeIdeviceId>i</odeIdeviceId><odeIdeviceTypeName>lomloe</odeIdeviceTypeName><htmlView></htmlView><jsonProperties>${properties}</jsonProperties></odeComponent>`;
  const block = `<odePagStructure><odeBlockId>b</odeBlockId><blockName></blockName><odeComponents>${idevice}</odeComponents></odePagStructure>`;
  const page = `<odeNavStructure><odePageId>p</odePageId><pageName>Página</pageName><odePagStructures>${block}</odePagStructures></odeNavStructure>`;
  const xml = `<ode><odeProperties></odeProperties><odeNavStructures>${page}</odeNavStructures></ode>`;
  return zip([{ name: "content.xml", data: xml }]);
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "elpx-cli-"));
  await writeFile(at("curriculo.json"), JSON.stringify({ corpus: { version: "1" }, nodos: nodes }));
  await writeFile(at("ok.elpx"), resource("Texto oficial."));
  await writeFile(at("stale.elpx"), resource("Texto antiguo."));
  await writeFile(at("broken.elpx"), "not a ZIP");
  curriculum = ["--curriculum", at("curriculo.json")];
});
afterAll(() => rm(dir, { recursive: true }));

async function run(...args: string[]) {
  let [out, err] = ["", ""];
  const code = await main(args, { write: (text) => (out += text) }, { write: (text) => (err += text) });
  return { code, out, err };
}
const report = async (...args: string[]) => JSON.parse((await run(...args, ...curriculum)).out);

test("it prints the report and exits with 1 when a rule fails", async () => {
  const { code, out, err } = await run(at("stale.elpx"), ...curriculum);
  expect([code, err]).toEqual([1, ""]);
  expect(JSON.parse(out).results).toContainEqual(expect.objectContaining({ rule: "DEC-001", status: "FAIL" }));
  expect(out).toStartWith('{\n  "reportVersion"');
  expect(out).toEndWith("}\n");
});

test("it exits with 0 when nothing fails", async () => {
  expect((await run(at("ok.elpx"), ...curriculum)).code).toBe(0);
});

test("a package it cannot read is an error of the contract, and exits with 2", async () => {
  const { code, out } = await run(at("broken.elpx"), ...curriculum);
  expect([code, JSON.parse(out).error.code]).toEqual([2, "ZIP_INVALID"]);
  expect((await run(at("broken.elpx"), ...curriculum, "--format", "markdown")).out).toStartWith(
    "# No se puede leer el paquete",
  );
});

test("a package that is too large is refused by its size, with its name", async () => {
  await writeFile(at("grande.elpx"), "");
  await truncate(at("grande.elpx"), LIMITS.packageBytes + 1);
  const { code, out } = await run(at("grande.elpx"), ...curriculum);
  expect([code, JSON.parse(out).error]).toEqual([
    2,
    {
      code: "PACKAGE_TOO_LARGE",
      message: `PACKAGE_TOO_LARGE: grande.elpx is larger than ${LIMITS.packageBytes} bytes`,
    },
  ]);
});

test("the options reach the rules", async () => {
  expect((await report(at("ok.elpx"), "--scope", "X01", "--scope=X02")).scope).toEqual(["asig:X01", "asig:X02"]);
  const { resourceType } = await report(at("ok.elpx"), "--type", "oa", "--includes-evaluation");
  expect([resourceType.declared, resourceType.includesEvaluation]).toEqual(["oa", true]);
  expect((await report(at("ok.elpx"))).resourceType.declared).toBeNull();
  expect((await report(at("ok.elpx"), "--glossary", "general")).glossary).toBe("general");
  expect((await run(at("ok.elpx"), ...curriculum, "--format", "markdown")).out).toStartWith("# Informe de alineación");
});

test("SA-010 compares with the official rubrics if sources.json has them, and says so if not", async () => {
  await writeFile(at("graded.elpx"), graded);
  const tool = async () => {
    const { results } = await report(at("graded.elpx"), "--type", "oa", "--includes-evaluation");
    return results.find(({ rule }: { rule: string }) => rule === "SA-010");
  };
  expect(await withRubrics(RUBRICS, tool)).toMatchObject({ status: "PASS", target: `crit:${CODE}` });
  expect(await withRubrics(undefined, tool)).toMatchObject({
    status: "REVIEW",
    message: expect.stringContaining("No se dispone de la rúbrica oficial"),
  });
});

test("rubrics that are not the pinned ones are an error, not a report without them", async () => {
  const { code, out, err } = await withRubrics({ ...RUBRICS, sha256: "0".repeat(64) }, () =>
    run(at("ok.elpx"), ...curriculum),
  );
  expect([code, out]).toEqual([2, ""]);
  expect(err).toContain("SHA-256 mismatch");
});

test("wrong arguments say why and how it is used, and exit with 2", async () => {
  for (const [args, why] of [
    [[], "package"],
    [["a.elpx", "b.elpx"], "package"],
    [["a.elpx", "--type", "xx"], "--type"],
    [["a.elpx", "--glossary", "xx"], "--glossary"],
    [["a.elpx", "--format", "xx"], "--format"],
    [["a.elpx", "--unknown"], "--unknown"],
    [["a.elpx", "--scope"], "--scope"],
  ] as [string[], string][]) {
    const { code, out, err } = await run(...args);
    expect([args, code, out]).toEqual([args, 2, ""]);
    expect(err).toStartWith("usage: elpx-curriculum-check");
    expect(err.split("error: ")[1]).toContain(why);
  }
});

test("a file that is not there, or is no curriculum, is told without a trace", async () => {
  for (const args of [
    [at("nope.elpx"), ...curriculum],
    [at("ok.elpx"), "--curriculum", at("nope.json")],
    [at("ok.elpx"), "--curriculum", at("ok.elpx")],
    [dir, ...curriculum],
  ]) {
    const { code, out, err } = await run(...args);
    expect([code, out]).toEqual([2, ""]);
    expect(err).toMatch(/^elpx-curriculum-check: error: [^\n]+\n$/);
  }
});

test("the help goes to the output and exits with 0", async () => {
  const { code, out } = await run("--help");
  expect(code).toBe(0);
  for (const option of ["--curriculum", "--scope", "--type", "--includes-evaluation", "--glossary", "--format"]) {
    expect(out).toContain(option);
  }
});
