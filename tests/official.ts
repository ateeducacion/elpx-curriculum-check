/** The rubrics of tests/fixtures as the optional source of sources.json, and a resource graded with one of them. */
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { type Source, SOURCES } from "../src/cli/sources.ts";
import { sha256 } from "../src/core/elpx.ts";
import { loadRubrics } from "../src/core/rubrics.ts";
import { zip } from "./zip.ts";

const FIXTURE = join(import.meta.dir, "fixtures/rubrics.json");
const bytes = await Bun.file(FIXTURE).bytes();
export const rubrics = await loadRubrics(bytes);
export const RUBRICS: Source = {
  version: rubrics.version,
  url: pathToFileURL(FIXTURE).href,
  sha256: await sha256(bytes),
};

/** With the source given, or without any, whatever sources.json says. */
export async function withRubrics<T>(source: Source | undefined, run: () => Promise<T>): Promise<T> {
  const { rubrics: pinned } = SOURCES;
  const set = (value: Source | undefined) => {
    if (value) SOURCES.rubrics = value;
    else delete SOURCES.rubrics;
  };
  set(source);
  try {
    return await run();
  } finally {
    set(pinned);
  }
}

export const CODE = "SBIG01CE6.1";
const { levels, descriptors } = rubrics.byCriterion.get(`crit:${CODE}`)!;
const row = (cells: readonly string[]) => `<tr>${cells.map((cell) => `<td>${cell}</td>`).join("")}</tr>`;
const idevice = (type: string, html: string, json: unknown) =>
  `<odeComponent><odePageId>p</odePageId><odeIdeviceTypeName>${type}</odeIdeviceTypeName><htmlView>${Bun.escapeHTML(html)}</htmlView><jsonProperties>${Bun.escapeHTML(JSON.stringify(json))}</jsonProperties></odeComponent>`;
/** A learning object whose guide has the official rubric of its criterion: SA-010 gives PASS only if it compares it. */
export const graded = zip([
  {
    name: "content.xml",
    data: `<ode><odeNavStructure><odePageId>p</odePageId><pageName>Guía didáctica</pageName><odePagStructure>${idevice(
      "lomloe",
      "",
      { lomloeDataset: "ES-CN", lomloeSelections: [{ type: "criterio", codigoCriterio: CODE }] },
    )}${idevice("text", `<h3>Rúbrica de ${CODE}</h3><table>${row(levels)}${row(descriptors)}</table>`, {})}</odePagStructure></odeNavStructure></ode>`,
  },
]);
