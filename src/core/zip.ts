/**
 * The entries of a ZIP, read as Python's zipfile reads them: the archive is untrusted, so every offset and size in it
 * is checked and an entry is expanded in pieces, no further than the limit whatever size it declares.
 */
import { ElpxError } from "./errors.ts";

export interface Entry {
  readonly name: string;
  /** The name before cleaning, which the entry's own header must repeat. */
  readonly rawName: string;
  readonly flags: number;
  readonly method: number;
  readonly crc: number;
  readonly compressedSize: number;
  readonly size: number;
  readonly offset: number;
  /** Where the next entry starts. */
  end: number;
}

const END = 0x06054b50;
const END_SIZE = 22;
const END64 = 0x06064b50;
const END64_SIZE = 56;
const LOCATOR64 = 0x07064b50;
const LOCATOR64_SIZE = 20;
const CENTRAL = 0x02014b50;
const CENTRAL_SIZE = 46;
const LOCAL = 0x04034b50;
const LOCAL_SIZE = 30;
const MAX_COMMENT = 0xffff;
const MAX_VERSION = 63;
const UTF8 = 0x800;
/** Encrypted, patched or strongly encrypted. */
const UNREADABLE = 0x1 | 0x20 | 0x40;
const PIECE = 16 * 1024;
const CP437 =
  "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0";

const invalid = (detail: string) => new ElpxError("ZIP_INVALID", detail);
const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/** Bytes that must all be there. */
function take(bytes: Uint8Array, start: number, size: number): Uint8Array {
  if (start < 0 || start + size > bytes.length) throw invalid("the archive is truncated or an offset is wrong");
  return bytes.subarray(start, start + size);
}

function decodeName(bytes: Uint8Array, utf8: boolean): string {
  if (!utf8)
    return Array.from(bytes, (byte) => (byte < 0x80 ? String.fromCharCode(byte) : CP437[byte - 0x80])).join("");
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw invalid("an entry name is not UTF-8");
  }
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let bit = 0; bit < 8; bit++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1;
  return n;
});

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let n = 0; n < bytes.length; n++) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ bytes[n]!) & 0xff]!;
  return (crc ^ 0xffffffff) >>> 0;
}

/** Where the directory is, and how far the archive is from the start of the file. */
function findDirectory(bytes: Uint8Array): { start: number; size: number; shift: number } {
  const data = view(bytes);
  let at = bytes.length - END_SIZE;
  const lowest = Math.max(at - MAX_COMMENT, 0);
  while (at >= lowest && data.getUint32(at, true) !== END) at--;
  if (at < lowest) throw invalid("the file is not a ZIP");
  let size = data.getUint32(at + 12, true);
  let offset = data.getUint32(at + 16, true);

  const locator = at - LOCATOR64_SIZE;
  if (locator >= 0 && data.getUint32(locator, true) === LOCATOR64) {
    if (data.getUint32(locator + 4, true) !== 0 || data.getUint32(locator + 16, true) > 1) {
      throw invalid("the archive spans several disks");
    }
    const declared = Number(data.getBigUint64(locator + 8, true));
    const last = locator - END64_SIZE;
    if (declared > last) throw invalid("wrong zip64 locator");
    // Bytes before the archive move the record from where the locator says it is.
    at = data.getUint32(declared, true) === END64 ? declared : last;
    if (data.getUint32(at, true) !== END64) throw invalid("no zip64 record");
    size = Number(data.getBigUint64(at + 40, true));
    offset = Number(data.getBigUint64(at + 48, true));
    if (offset + size !== declared || Number(data.getBigUint64(at + 4, true)) + 12 !== locator - at) {
      throw invalid("wrong zip64 record");
    }
  }
  return { start: at - size, size, shift: at - size - offset };
}

/** Sizes and offset that do not fit in the directory, and the name in Unicode. */
function readExtra(
  extra: Uint8Array,
  found: { size: number; compressedSize: number; offset: number },
  rawName: Uint8Array,
) {
  const data = view(extra);
  let name: string | null = null;
  for (let at = 0; at + 4 <= extra.length;) {
    const kind = data.getUint16(at, true);
    const end = at + 4 + data.getUint16(at + 2, true);
    if (end > extra.length) throw invalid("wrong extra field");
    let next = at + 4;
    if (kind === 0x0001) {
      for (const key of ["size", "compressedSize", "offset"] as const) {
        if (found[key] !== 0xffffffff) continue;
        if (next + 8 > end) throw invalid("wrong zip64 extra field");
        found[key] = Number(data.getBigUint64(next, true));
        next += 8;
      }
    } else if (kind === 0x7075) {
      if (next + 5 > end) throw invalid("wrong Unicode path field");
      if (extra[next] === 1 && data.getUint32(next + 1, true) === crc32(rawName)) {
        name = decodeName(extra.subarray(next + 5, end), true) || name;
      }
    }
    at = end;
  }
  return name;
}

/** The entries in the order of the directory. */
export function listEntries(bytes: Uint8Array, limit: number): Entry[] {
  const { start, size, shift } = findDirectory(bytes);
  const directory = take(bytes, start, size);
  const data = view(directory);
  const entries: Entry[] = [];
  for (let at = 0; at < size;) {
    take(directory, at, CENTRAL_SIZE);
    if (data.getUint32(at, true) !== CENTRAL) throw invalid("wrong directory");
    if (entries.length === limit) throw new ElpxError("PACKAGE_TOO_LARGE", `more than ${limit} entries`);
    if (directory[at + 6]! > MAX_VERSION) throw invalid("unknown ZIP version");
    const flags = data.getUint16(at + 8, true);
    const nameEnd = at + CENTRAL_SIZE + data.getUint16(at + 28, true);
    const extraEnd = nameEnd + data.getUint16(at + 30, true);
    const nameBytes = directory.subarray(at + CENTRAL_SIZE, nameEnd);
    const rawName = decodeName(nameBytes, (flags & UTF8) !== 0);
    const place = {
      compressedSize: data.getUint32(at + 20, true),
      size: data.getUint32(at + 24, true),
      offset: data.getUint32(at + 42, true),
    };
    const name = readExtra(directory.subarray(nameEnd, extraEnd), place, nameBytes) ?? rawName;
    entries.push({
      name: name.split("\0", 1)[0]!, // a NUL hides the rest of the name from some programs
      rawName,
      flags,
      method: data.getUint16(at + 10, true),
      crc: data.getUint32(at + 16, true),
      ...place,
      offset: place.offset + shift,
      end: 0,
    });
    at = extraEnd + data.getUint16(at + 32, true);
  }
  let end = start;
  for (const entry of entries.toReversed().sort((a, b) => b.offset - a.offset)) {
    entry.end = end;
    end = entry.offset;
  }
  return entries;
}

/** At most the bytes asked for. The input goes in small pieces, so what is expanded and not wanted is little. */
async function inflate(compressed: Uint8Array<ArrayBuffer>, wanted: number): Promise<Uint8Array> {
  let at = 0;
  const input = new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull(controller) {
      if (at >= compressed.length) controller.close();
      else controller.enqueue(compressed.subarray(at, (at += PIECE)));
    },
  });
  const reader = input.pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const pieces: Uint8Array[] = [];
  let size = 0;
  try {
    while (size < wanted) {
      const { done, value } = await reader.read();
      if (done) break;
      pieces.push(value);
      size += value.length;
    }
  } catch {
    throw invalid("a compressed entry is corrupt");
  }
  // Not awaited: what the stream has left to say, an error included, no longer matters.
  reader.cancel().catch(() => {});
  const out = new Uint8Array(Math.min(size, wanted));
  let filled = 0;
  for (const piece of pieces) {
    out.set(piece.subarray(0, out.length - filled), filled);
    filled += Math.min(piece.length, out.length - filled);
  }
  return out;
}

export async function readEntry(
  bytes: Uint8Array<ArrayBuffer>,
  entry: Entry,
  limit: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const header = view(take(bytes, entry.offset, LOCAL_SIZE));
  if (header.getUint32(0, true) !== LOCAL) throw invalid("wrong entry header");
  const nameStart = entry.offset + LOCAL_SIZE;
  const nameEnd = nameStart + header.getUint16(26, true);
  const start = nameEnd + header.getUint16(28, true);
  if (entry.flags & UNREADABLE) throw invalid("the entry is encrypted or patched");
  if (decodeName(bytes.subarray(nameStart, nameEnd), (header.getUint16(6, true) & UTF8) !== 0) !== entry.rawName) {
    throw invalid("the directory and the entry disagree on its name");
  }
  if (start + entry.compressedSize > entry.end && entry.end !== entry.offset) throw invalid("entries overlap");
  const compressed = bytes.subarray(start, start + entry.compressedSize);
  const wanted = Math.min(entry.size, limit + 1);
  let data: Uint8Array;
  if (entry.method === 0) data = compressed.subarray(0, wanted);
  else if (entry.method === 8) data = await inflate(compressed, wanted);
  else throw invalid(`compression method ${entry.method} is not supported`);
  if ((wanted === entry.size || data.length < wanted) && crc32(data) !== entry.crc) {
    throw invalid(`wrong checksum or size of ${entry.name}`);
  }
  if (data.length > limit) throw new ElpxError("PACKAGE_TOO_LARGE", `${entry.name} expands beyond ${limit} bytes`);
  return data as Uint8Array<ArrayBuffer>;
}
