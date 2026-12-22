import { type Package, readPackage } from "./elpx.ts";
import { type Context, checkPorted } from "./rules/prototype.ts";
import type { Result } from "./rules/result.ts";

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
  /** Some rules, while check() is not complete. They take what they need of the other rules from the report. */
  checkPorted?: (model: unknown, report: unknown) => Result[];
  render?: (report: unknown) => string;
  buildPrompt?: (model: unknown, report: unknown, curriculum: unknown) => string | null;
}

export const engine: Engine = {
  readPackage,
  checkPorted: (model, report) => checkPorted(model as Package, report as Context),
};
