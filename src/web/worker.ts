/** Runs the checker off the page's thread. The page sends a PageRequest and gets an Answer. */
import { loadCurriculum } from "../core/curriculum.ts";
import { loadRubrics } from "../core/rubrics.ts";
import { type PageRequest, answerer } from "./answers.ts";

/** A review waits for the rubrics: a server that does not answer must not stop it for long. */
const RUBRICS_TIMEOUT = 15_000;

async function load(path: string, options: RequestInit = {}): Promise<Response> {
  const response = await fetch(new URL(path, import.meta.url), options);
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  return response;
}
const bytesOf = async (response: Response) => new Uint8Array(await response.arrayBuffer());

const answer = answerer(
  async () => loadCurriculum(await bytesOf(await load("data/curriculo.json"))),
  async () => {
    const options = { signal: AbortSignal.timeout(RUBRICS_TIMEOUT) };
    const { rubrics } = (await (await load("site.json", options)).json()) as { rubrics?: string };
    return rubrics ? loadRubrics(await bytesOf(await load("data/rubricas.json", options))) : null;
  },
);

self.addEventListener("message", async ({ data }: MessageEvent<PageRequest>) => {
  self.postMessage(await answer(data));
});
