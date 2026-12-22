/** Read-only index of a pinned release of the official assessment rubrics (Primary and ESO), by criterion. */
import { sha256 } from "./elpx.ts";

/** The official document a rubric was taken from. */
export interface RubricSource {
  titulo: string;
  url: string;
  sha256: string;
}

export interface Rubric {
  /** The achievement levels, in the order of the descriptors: Insuficiente, Suficiente/Bien, Notable, Sobresaliente. */
  levels: readonly string[];
  descriptors: readonly string[];
  source: RubricSource;
}

export interface Rubrics {
  version: string;
  sha256: string;
  /** By criterion id («crit:SBIG01CE6.1»). Stage, subject and course are those of the criterion in the curriculum. */
  byCriterion: ReadonlyMap<string, Rubric>;
}

interface RubricFile {
  version: string;
  niveles: string[];
  fuentes: Record<string, RubricSource>;
  /** In Primary a rubric is for a cycle, so for the same criterion of its two courses. */
  rubricas: { criterios: string[]; fuente: string; descriptores: string[] }[];
}

/** The file is ours and its SHA-256 is pinned: its shape is taken as it is. */
export async function loadRubrics(bytes: Uint8Array<ArrayBuffer>): Promise<Rubrics> {
  const { version, niveles, fuentes, rubricas } = JSON.parse(new TextDecoder().decode(bytes)) as RubricFile;
  const byCriterion = new Map<string, Rubric>();
  for (const { criterios, fuente, descriptores } of rubricas) {
    const rubric = { levels: niveles, descriptors: descriptores, source: fuentes[fuente]! };
    for (const criterion of criterios) byCriterion.set(criterion, rubric);
  }
  return { version, sha256: await sha256(bytes), byCriterion };
}
