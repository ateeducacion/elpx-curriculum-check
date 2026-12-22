/** Builds ZIP files byte by byte, so that a test can lie in any field. */
import { crc32, deflateRawSync } from "node:zlib";

export interface Entry {
  name: string | Uint8Array;
  data?: string | Uint8Array;
  method?: number;
  flags?: number;
  size?: number;
  crc?: number;
  localName?: string;
  offset?: number;
  extra?: Uint8Array;
  /** Version needed to extract, and the byte after it, which is of another field. */
  version?: number;
}

/** The zip64 record, with what a test wants it to say instead of the truth. */
export interface Zip64 {
  locator?: number;
  disks?: number;
  offset?: number;
  recordSize?: number;
}

const bytes = (value: string | Uint8Array) => (typeof value === "string" ? new TextEncoder().encode(value) : value);

export function zip(
  entries: Entry[],
  { prefix = "", comment = "", zip64 }: { prefix?: string; comment?: string; zip64?: Zip64 } = {},
): Uint8Array<ArrayBuffer> {
  const parts: Uint8Array[] = [bytes(prefix)];
  const directory: Uint8Array[] = [];
  let at = parts[0]!.length;
  const start = at;
  for (const entry of entries) {
    const { method = 8, flags = 0x800, extra = new Uint8Array() } = entry;
    const [name, data] = [bytes(entry.name), bytes(entry.data ?? "")];
    const packed = method === 8 ? deflateRawSync(data) : data;
    const [crc, size] = [entry.crc ?? crc32(data), entry.size ?? data.length];
    const localName = bytes(entry.localName ?? entry.name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(localName.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(entry.version ?? 20, 6);
    central.writeUInt16LE(flags, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(size, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(extra.length, 30);
    central.writeUInt32LE(entry.offset ?? at - start, 42);
    parts.push(local, localName, packed);
    at += local.length + localName.length + packed.length;
    directory.push(central, name, extra);
  }
  const size = directory.reduce((sum, part) => sum + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(size, 12);
  end.writeUInt32LE(at - start, 16);
  end.writeUInt16LE(comment.length, 20);
  const wide: Uint8Array[] = [];
  if (zip64) {
    const record = Buffer.alloc(56);
    record.writeUInt32LE(0x06064b50, 0);
    record.writeBigUInt64LE(BigInt(zip64.recordSize ?? 44), 4);
    record.writeBigUInt64LE(BigInt(entries.length), 24);
    record.writeBigUInt64LE(BigInt(entries.length), 32);
    record.writeBigUInt64LE(BigInt(size), 40);
    record.writeBigUInt64LE(BigInt(zip64.offset ?? at - start), 48);
    const locator = Buffer.alloc(20);
    locator.writeUInt32LE(0x07064b50, 0);
    locator.writeBigUInt64LE(BigInt(zip64.locator ?? at - start + size), 8);
    locator.writeUInt32LE(zip64.disks ?? 1, 16);
    wide.push(record, locator);
    end.fill(0xff, 8, 20);
  }
  return new Uint8Array(Buffer.concat([...parts, ...directory, ...wide, end, bytes(comment)]));
}
