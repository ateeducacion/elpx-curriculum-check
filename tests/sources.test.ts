import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { extract, fetchSource, SourceError } from "../src/cli/sources.ts";
import { sha256 } from "../src/core/elpx.ts";
import { zip } from "./zip.ts";

let dir: string;
let cache: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "elpx-sources-"));
  cache = join(dir, "cache");
});
afterEach(() => rm(dir, { recursive: true }));

async function sourceFor(data: Uint8Array<ArrayBuffer> | string, hash?: string) {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  const origin = join(dir, "origin.json");
  await writeFile(origin, bytes);
  return { version: "1", url: pathToFileURL(origin).href, sha256: hash ?? (await sha256(bytes)) };
}

test("a source is downloaded to the cache with the pinned hash", async () => {
  const path = await fetchSource(await sourceFor("{}"), cache);
  expect(await Bun.file(path).text()).toBe("{}");
  expect(dirname(path)).toBe(cache);
  expect(basename(path)).toEndWith("-origin.json");
});

test("bytes that do not match the pinned hash are refused and not kept", async () => {
  const source = await sourceFor("{}", "0".repeat(64));
  await expect(fetchSource(source, cache)).rejects.toThrow("SHA-256");
  expect(await readdir(cache).catch(() => [])).toEqual([]);
});

test("a cached copy that was altered is downloaded again", async () => {
  const source = await sourceFor("{}");
  await writeFile(await fetchSource(source, cache), "tampered");
  expect(await Bun.file(await fetchSource(source, cache)).text()).toBe("{}");
});

test("a cached copy that is right needs no network", async () => {
  const source = await sourceFor("{}");
  await fetchSource(source, cache);
  await rm(join(dir, "origin.json"));
  expect(await Bun.file(await fetchSource(source, cache)).text()).toBe("{}");
});

test("plain HTTP and other schemes are refused before connecting", async () => {
  const connect = spyOn(globalThis, "fetch").mockRejectedValue(new Error("connected"));
  try {
    for (const scheme of ["http", "ftp", "data"]) {
      const source = { version: "1", url: `${scheme}://example.org/x.json`, sha256: "0".repeat(64) };
      await expect(fetchSource(source, cache)).rejects.toThrow("scheme");
    }
    expect(connect).not.toHaveBeenCalled();
  } finally {
    connect.mockRestore();
  }
});

test("an answer that is not the file, or is too large, is an error", async () => {
  const source = { version: "1", url: "https://example.org/x.json", sha256: "0".repeat(64) };
  const connect = spyOn(globalThis, "fetch");
  try {
    connect.mockResolvedValueOnce(new Response("no", { status: 404 }));
    await expect(fetchSource(source, cache)).rejects.toThrow("HTTP 404");
    connect.mockResolvedValueOnce(new Response("12345"));
    await expect(fetchSource(source, cache, 4)).rejects.toThrow("larger than 4 bytes");
  } finally {
    connect.mockRestore();
  }
});

test("the pinned archive is extracted once, whole", async () => {
  const source = await sourceFor(
    zip([{ name: "corpus/" }, { name: "corpus/index.json", data: "{}" }, { name: "corpus/a/b.txt", data: "b" }]),
  );
  const root = await extract(source, cache, "corpus");
  expect(root).toBe(join(cache, `corpus-${source.sha256.slice(0, 16)}`));
  expect(await Bun.file(join(root, "corpus/a/b.txt")).text()).toBe("b");
  await writeFile(join(root, "corpus/index.json"), "kept");
  await extract(source, cache, "corpus");
  expect(await Bun.file(join(root, "corpus/index.json")).text()).toBe("kept");
  expect((await readdir(cache)).sort()).toEqual([basename(root), "sources"]);
});

test("two runs that extract at once both find the tree", async () => {
  const source = await sourceFor(zip([{ name: "a.txt", data: "a" }]));
  const [one, two] = await Promise.all([extract(source, cache, "corpus"), extract(source, cache, "corpus")]);
  expect(one).toBe(two);
  expect(await Bun.file(join(one, "a.txt")).text()).toBe("a");
  expect((await readdir(cache)).sort()).toEqual([basename(one), "sources"]);
});

test("an archive with a path outside is refused and leaves nothing extracted", async () => {
  const source = await sourceFor(
    zip([
      { name: "ok.txt", data: "x" },
      { name: "../evil.txt", data: "x" },
    ]),
  );
  await expect(extract(source, cache, "corpus")).rejects.toThrow(SourceError);
  await mkdir(cache, { recursive: true });
  expect((await readdir(cache)).filter((name) => name !== "sources")).toEqual([]);
  expect(await readdir(dir)).not.toContain("evil.txt");
});

test("a slow download is waited for while it goes on, and given up when it stops", async () => {
  const text = "0123456789";
  const slow = (pauses: number[]) =>
    new Response(
      new ReadableStream({
        async pull(controller) {
          const pause = pauses.shift();
          if (pause === undefined) return controller.close();
          await Bun.sleep(pause);
          controller.enqueue(new TextEncoder().encode(text));
        },
      }),
    );
  const data = new TextEncoder().encode(text.repeat(5));
  const source = { version: "1", url: "https://example.org/slow.json", sha256: await sha256(data) };
  const connect = spyOn(globalThis, "fetch");
  try {
    connect.mockResolvedValueOnce(slow([1, 3000]));
    await expect(fetchSource(source, cache, 1000, 300)).rejects.toThrow("no data for 0.3 s");
    // Longer in all than the limit, which is only for each wait.
    connect.mockResolvedValueOnce(slow([100, 100, 100, 100, 100]));
    expect(await Bun.file(await fetchSource(source, cache, 1000, 300)).text()).toBe(text.repeat(5));
    expect(connect.mock.lastCall![1]!.signal!.aborted).toBe(false);
  } finally {
    connect.mockRestore();
  }
});
