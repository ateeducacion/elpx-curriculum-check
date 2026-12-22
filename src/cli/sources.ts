/** Pinned external sources: downloaded once, checked by SHA-256, never the latest. */
import { mkdir, mkdtemp, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import manifest from "../../sources.json";
import { isUnsafe, sha256 } from "../core/elpx.ts";
import { listEntries, readEntry } from "../core/zip.ts";

export interface Source {
  version: string;
  url: string;
  sha256: string;
}
export class SourceError extends Error {
  override readonly name = "SourceError";
}

/** The official rubrics are optional: without them, SA-010 says that it could not compare. */
export const SOURCES: Record<"curriculum" | "corpus", Source> & { rubrics?: Source } = manifest;
const MAX_DOWNLOAD = 256 * 1024 * 1024;
const MAX_ENTRIES = 10_000;
/** For each wait, not for the whole download: a slow line may need longer. */
const TIMEOUT = 60_000;

/** The path of a local copy of the source whose bytes match its hash. */
export async function fetchSource(
  source: Source,
  cache: string,
  limit = MAX_DOWNLOAD,
  timeout = TIMEOUT,
): Promise<string> {
  const { url, sha256: expected } = source;
  const { protocol, pathname } = new URL(url);
  if (protocol !== "https:" && protocol !== "file:") throw new SourceError(`unsupported URL scheme: ${url}`);
  const path = join(cache, `${expected.slice(0, 16)}-${basename(pathname)}`);
  const cached = Bun.file(path);
  if ((await cached.exists()) && (await sha256(await cached.bytes())) === expected) return path;

  const data = await download(url, limit, timeout);
  const actual = await sha256(data);
  if (actual !== expected) throw new SourceError(`SHA-256 mismatch for ${url}: expected ${expected}, got ${actual}`);
  await mkdir(cache, { recursive: true });
  const temporary = await mkdtemp(join(cache, "tmp-"));
  try {
    await writeFile(join(temporary, "data"), data);
    await rename(join(temporary, "data"), path);
  } finally {
    await rm(temporary, { recursive: true });
  }
  return path;
}

async function download(url: string, limit: number, timeout: number): Promise<Uint8Array<ArrayBuffer>> {
  const controller = new AbortController();
  const waiting = async <T>(step: Promise<T>): Promise<T> => {
    const { promise: silence, reject } = Promise.withResolvers<never>();
    const timer = setTimeout(() => {
      reject(new SourceError(`${url}: no data for ${timeout / 1000} s`));
      controller.abort();
    }, timeout);
    try {
      return await Promise.race([step, silence]);
    } finally {
      clearTimeout(timer);
    }
  };
  const response = await waiting(fetch(url, { signal: controller.signal }));
  if (!response.ok) throw new SourceError(`${url}: HTTP ${response.status}`);
  const pieces: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  const reader = response.body?.getReader();
  while (reader) {
    const { done, value: piece } = await waiting(reader.read());
    if (done) break;
    size += piece.length;
    if (size > limit) {
      controller.abort();
      throw new SourceError(`${url} is larger than ${limit} bytes`);
    }
    pieces.push(piece);
  }
  return new Blob(pieces).bytes();
}

/**
 * The pinned ZIP, extracted once to CACHE/NAME-HASH; downloads go to CACHE/sources.
 *
 * It is extracted to a temporary folder and renamed at the end: an interrupted run never leaves a partial tree that a
 * later one would take for whole.
 */
export async function extract(source: Source, cache: string, name: string): Promise<string> {
  const target = join(cache, `${name}-${source.sha256.slice(0, 16)}`);
  if (await isFolder(target)) return target;
  const archive = await Bun.file(await fetchSource(source, join(cache, "sources"))).bytes();
  const entries = listEntries(archive, MAX_ENTRIES);
  const unsafe = entries.find((entry) => isUnsafe(entry.name));
  if (unsafe) throw new SourceError(`entry outside the archive: ${unsafe.name}`);
  const temporary = await mkdtemp(join(cache, "tmp-"));
  try {
    const root = join(temporary, name);
    await mkdir(root);
    for (const entry of entries.filter((e) => !e.name.endsWith("/"))) {
      const path = join(root, entry.name);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, await readEntry(archive, entry, MAX_DOWNLOAD));
    }
    // Another run may have finished first: its tree is the same.
    await rename(root, target).catch(async (error: unknown) => {
      if (!(await isFolder(target))) throw error;
    });
  } finally {
    await rm(temporary, { recursive: true });
  }
  return target;
}

const isFolder = (path: string) =>
  stat(path).then(
    (found) => found.isDirectory(),
    () => false,
  );
