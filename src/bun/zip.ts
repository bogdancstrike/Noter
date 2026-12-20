import { deflateRawSync, inflateRawSync } from "node:zlib";
import { nativeFormat } from "./native";

/**
 * Just enough of a zip writer for a .docx.
 *
 * An Office file is a zip of XML parts and nothing more exotic: no
 * encryption, no zip64, no streaming. Writing one by hand is a page of
 * code, which is cheaper than carrying a library for it.
 *
 * The native module (native/src/zip.rs) writes the same entries when it
 * is there, compressing them on every core at once; `zipScript` is the
 * writer in script.
 */

export interface ZipEntry {
  name: string;
  data: Uint8Array | string;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) crc = CRC_TABLE[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** A fixed timestamp, so the same note always zips to the same bytes. */
const DOS_TIME = 0;
const DOS_DATE = (2020 - 1980) << 9 | 1 << 5 | 1;

export function zip(entries: ZipEntry[]): Uint8Array {
  const native = nativeFormat("zipPack");
  if (!native) return zipScript(entries);
  const encoder = new TextEncoder();
  const bytes = (data: Uint8Array | string) => (typeof data === "string" ? encoder.encode(data) : data);
  const out = native(
    entries.map((entry) => encoder.encode(entry.name)),
    entries.map((entry) => bytes(entry.data)),
  );
  return new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
}

export function zipScript(entries: ZipEntry[]): Uint8Array {
  const encoder = new TextEncoder();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const name = encoder.encode(entry.name);
    const raw = typeof entry.data === "string" ? encoder.encode(entry.data) : entry.data;
    const packed = new Uint8Array(deflateRawSync(raw));
    // Pictures are already compressed; storing them saves the work of
    // making them a few bytes larger.
    const stored = packed.length >= raw.length;
    const body = stored ? raw : packed;
    const crc = crc32(raw);

    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // names are UTF-8
    local.setUint16(8, stored ? 0 : 8, true);
    local.setUint16(10, DOS_TIME, true);
    local.setUint16(12, DOS_DATE, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, body.length, true);
    local.setUint32(22, raw.length, true);
    local.setUint16(26, name.length, true);
    local.setUint16(28, 0, true);

    const central = new DataView(new ArrayBuffer(46));
    central.setUint32(0, 0x02014b50, true);
    central.setUint16(4, 20, true);
    central.setUint16(6, 20, true);
    central.setUint16(8, 0x0800, true);
    central.setUint16(10, stored ? 0 : 8, true);
    central.setUint16(12, DOS_TIME, true);
    central.setUint16(14, DOS_DATE, true);
    central.setUint32(16, crc, true);
    central.setUint32(20, body.length, true);
    central.setUint32(24, raw.length, true);
    central.setUint16(28, name.length, true);
    central.setUint32(42, offset, true);

    locals.push(new Uint8Array(local.buffer), name, body);
    centrals.push(new Uint8Array(central.buffer), name);
    offset += 30 + name.length + body.length;
  }

  const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);

  const parts = [...locals, ...centrals, new Uint8Array(end.buffer)];
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/**
 * Reads a zip: every entry's name and bytes. Enough for an .xlsx from
 * Excel, LibreOffice or Google Sheets: stored and deflated entries, the
 * sizes taken from the central directory so data descriptors are fine.
 * No zip64, no encryption.
 */
export function unzip(bytes: Uint8Array): Map<string, Uint8Array> {
  const native = nativeFormat("zipRead");
  if (!native) return unzipScript(bytes);
  const entries = new Map<string, Uint8Array>();
  for (const entry of native(bytes)) {
    const data = entry.data ? new Uint8Array(entry.data.buffer, entry.data.byteOffset, entry.data.byteLength) : bytes.subarray(entry.start, entry.end);
    entries.set(entry.name, data);
  }
  return entries;
}

export function unzipScript(bytes: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const entries = new Map<string, Uint8Array>();
  // The end-of-central-directory record is in the last 64 KiB.
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65_557); i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error("This is not a zip file.");
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const decoder = new TextDecoder();
  for (let n = 0; n < count; n += 1) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error("The zip's directory is damaged.");
    const method = view.getUint16(at + 10, true);
    const packed = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    const localName = view.getUint16(local + 26, true);
    const localExtra = view.getUint16(local + 28, true);
    const start = local + 30 + localName + localExtra;
    const body = bytes.subarray(start, start + packed);
    if (method === 0) entries.set(name, body);
    else if (method === 8) entries.set(name, new Uint8Array(inflateRawSync(body)));
    at += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}
