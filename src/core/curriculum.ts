/** Read-only index of a pinned release of the Currículo LOMLOE Canarias corpus. */
import { sha256 } from "./elpx.ts";

export interface CurriculumNode {
  id: string;
  tipo?: string;
  notation?: string;
  prefLabel?: string;
  definition?: string;
  scopeNote?: string;
  broader?: string;
  etapa?: string;
  curso?: string;
  cursos?: string[];
  materia?: string;
  materia_curso?: string;
  bloque?: string;
  descriptores?: string[];
  obsoleto?: unknown;
  sustituido_por?: string;
}

export interface Curriculum {
  version: string;
  sha256: string;
  /** By id. Every id has a prefix («crit:»), so none is a name that objects already have. */
  nodes: Record<string, CurriculumNode>;
}

/** The corpus is ours and its SHA-256 is pinned: its shape is taken as it is. */
export async function loadCurriculum(bytes: Uint8Array<ArrayBuffer>): Promise<Curriculum> {
  const corpus = JSON.parse(new TextDecoder().decode(bytes)) as {
    corpus: { version: string };
    nodos: CurriculumNode[];
  };
  return {
    version: corpus.corpus.version,
    sha256: await sha256(bytes),
    nodes: Object.fromEntries(corpus.nodos.map((node) => [node.id, node])),
  };
}
