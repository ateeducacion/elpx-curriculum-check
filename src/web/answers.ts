/** What the page asks of the checker, and what it is answered. */
import type { Curriculum } from "../core/curriculum.ts";
import { readPackage } from "../core/elpx.ts";
import { ElpxError } from "../core/errors.ts";
import { type ReadError, render } from "../core/markdown.ts";
import { buildPrompt } from "../core/prompt.ts";
import type { Rubrics } from "../core/rubrics.ts";
import { check, type Report } from "../core/rules/index.ts";
import { PREFIX } from "../core/rules/lomloe.ts";

export interface CheckRequest {
  type: "check";
  /** The answer repeats it: the page ignores those of a file it no longer shows. */
  id: number;
  bytes: ArrayBuffer;
  scope: string[];
  resourceType?: string;
  includesEvaluation?: boolean;
  glossary?: string;
}
export type PageRequest = { type: "init" } | CheckRequest;

/** A subject in a course, for the scope picker. */
export interface Subject {
  id: string;
  subject: string;
  course: string;
  courseId: string;
}
/** Official text and subject of a declared code, for people: the report itself only has codes. */
export type Details = Record<string, { text: string; subject: string }>;

export type Answer =
  | { type: "ready"; subjects: Subject[] }
  | {
      type: "result";
      id: number;
      report: Report | ReadError;
      markdown: string;
      details: Details;
      prompt: string | null;
    }
  | { type: "failure"; id?: number; message: string };

export function subjects({ nodes }: Curriculum): Subject[] {
  return Object.values(nodes)
    .filter(({ tipo }) => tipo === "MateriaCurso")
    .map(({ id, notation = "", materia = "", curso = "" }) => ({
      id,
      subject: nodes[materia]?.prefLabel ?? notation,
      course: nodes[curso]?.prefLabel ?? "",
      courseId: curso,
    }));
}

export function details(report: Report, { nodes }: Curriculum): Details {
  const selections = report.declarations.flatMap((declaration) => declaration.selections);
  return Object.fromEntries(
    selections.flatMap(({ type, code }) => {
      const node = nodes[`${PREFIX[type]}:${code}`];
      if (!node) return [];
      const subject = nodes[node.materia_curso ?? ""]?.prefLabel ?? "";
      return [[code, { text: node.definition ?? "", subject }]];
    }),
  );
}

async function answerCheck(request: CheckRequest, curriculum: Curriculum, rubrics: Rubrics | null): Promise<Answer> {
  const { id, bytes, scope, resourceType = "auto", includesEvaluation = false, glossary } = request;
  try {
    const pkg = await readPackage(new Uint8Array(bytes));
    const options = { scope, resourceType, includesEvaluation, glossary: glossary || null };
    const report = check(pkg, curriculum, options, rubrics);
    const prompt = buildPrompt(pkg, report, curriculum, undefined, rubrics);
    return { type: "result", id, report, markdown: render(report), details: details(report, curriculum), prompt };
  } catch (error) {
    if (!(error instanceof ElpxError)) throw error;
    const report = { error: { code: error.code, message: error.message } };
    return { type: "result", id, report, markdown: render(report), details: {}, prompt: null };
  }
}

/**
 * Answers every request, in the order they come. The curriculum is loaded once; if that fails, the next one retries.
 *
 * The official rubrics are asked for once it is ready, not to delay it, and before any file, to review without connection
 * later. A review waits for them; without them it goes on, SA-010 says that it did not compare, and the next one retries.
 */
export function answerer(
  load: () => Promise<Curriculum>,
  loadOfficial: () => Promise<Rubrics | null> = async () => null,
): (request: PageRequest) => Promise<Answer> {
  let curriculum: Promise<Curriculum> | null = null;
  let rubrics: Promise<Rubrics | null> | null = null;
  const official = () =>
    (rubrics ??= loadOfficial().catch(() => {
      rubrics = null;
      return null;
    }));
  return async (request) => {
    try {
      const loaded = await (curriculum ??= load().catch((error: unknown) => {
        curriculum = null;
        throw error;
      }));
      if (request.type === "init") {
        void official();
        return { type: "ready", subjects: subjects(loaded) };
      }
      return await answerCheck(request, loaded, await official());
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { type: "failure", ...("id" in request ? { id: request.id } : {}), message };
    }
  };
}
