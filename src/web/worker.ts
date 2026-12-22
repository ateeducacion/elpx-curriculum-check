/** Runs the checker off the page's thread. The page sends a PageRequest and gets an Answer. */
import { loadCurriculum } from "../core/curriculum.ts";
import { type PageRequest, answerer } from "./answers.ts";

const CURRICULUM = "data/curriculo.json";

const answer = answerer(async () => {
  const response = await fetch(new URL(CURRICULUM, import.meta.url));
  if (!response.ok) throw new Error(`${CURRICULUM}: HTTP ${response.status}`);
  return loadCurriculum(new Uint8Array(await response.arrayBuffer()));
});

self.addEventListener("message", async ({ data }: MessageEvent<PageRequest>) => {
  self.postMessage(await answer(data));
});
