import { readPackage } from "./elpx.ts";

/** The checker as scripts/parity.ts compares it with Python. A stage that is not ported yet is absent. */
export interface Options {
  scope: string[];
  resourceType: string;
  includesEvaluation: boolean;
  glossary: string | null;
}

export interface Engine {
  /** Throws ElpxError for a package it refuses. */
  readPackage?: (bytes: Uint8Array<ArrayBuffer>) => Promise<unknown>;
  loadCurriculum?: (bytes: Uint8Array) => unknown;
  check?: (model: unknown, curriculum: unknown, options: Options) => unknown;
  render?: (report: unknown) => string;
  buildPrompt?: (model: unknown, report: unknown, curriculum: unknown) => string | null;
}

export const engine: Engine = { readPackage };
