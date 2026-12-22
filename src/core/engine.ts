import { type Curriculum, loadCurriculum } from "./curriculum.ts";
import { type Package, readPackage } from "./elpx.ts";
import { check, type Options } from "./rules/index.ts";

/** The checker as scripts/parity.ts compares it with Python. A stage that is not ported yet is absent. */
export interface Engine {
  /** Throws ElpxError for a package it refuses. */
  readPackage?: (bytes: Uint8Array<ArrayBuffer>) => Promise<unknown>;
  loadCurriculum?: (bytes: Uint8Array<ArrayBuffer>) => Promise<unknown>;
  check?: (model: unknown, curriculum: unknown, options: Options) => unknown;
  render?: (report: unknown) => string;
  buildPrompt?: (model: unknown, report: unknown, curriculum: unknown) => string | null;
}

export const engine: Engine = {
  readPackage,
  loadCurriculum,
  check: (model, curriculum, options) => check(model as Package, curriculum as Curriculum, options),
};
