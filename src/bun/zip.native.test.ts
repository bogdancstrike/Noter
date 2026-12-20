/**
 * The native zip (native/src/zip.rs) against the script one (zip.ts):
 * the same entries in the same order, each stored or deflated alike, the
 * same CRCs, sizes, names, timestamps and offsets in every header; only
 * the deflated bytes may differ (Bun's zlib is Cloudflare's fork, the
 * native one zlib-rs). And reading: the same entries out of any zip,
 * and on a broken one both throw.
 */
import { describe, expect } from "bun:test";
import { deflateRawSync } from "node:zlib";
import { corrupt, nativeTest, prefixes, random } from "../../test/helpers/nativediff";
import { PNG } from "../../test/helpers/importfixtures";
import { nativeFormat } from "./native";
import { unzip, unzipScript, zip, zipScript, type ZipEntry } from "./zip";

/** Every header field of a zip but the deflated bytes themselves. */
function headers(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.length - 22;
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const out = [];
  for (let n = 0; n < count; n += 1) {
    const nameLength = view.getUint16(at + 28, true);
    const local = view.getUint32(at + 42, true);
    out.push({
      central: Array.from(bytes.subarray(at, at + 46)).filter((_, i) => (i < 20 || i >= 24) && i < 42), // not the packed size or the offset
      name: Array.from(bytes.subarray(at + 46, at + 46 + nameLength)),
      local: Array.from(bytes.subarray(local, local + 30)).filter((_, i) => i < 18 || i >= 22),
      method: view.getUint16(at + 10, true),
    });
    at += 46 + nameLength;
  }
  return { count, out, tail: Array.from(bytes.subarray(end, end + 12)) };
}

const text = (n: number) => Array.from({ length: n }, (_, i) => `line ${i} of the note, café ${i % 7}\n`).join("");
const noise = (n: number, seed: number) => {
  const next = random(seed);
  return Uint8Array.from({ length: n }, () => Math.floor(next() * 256));
};

const SETS: ZipEntry[][] = [
  [],
  [{ name: "a.txt", data: "" }],
  [{ name: "[Content_Types].xml", data: "<Types/>" }, { name: "word/document.xml", data: text(5000) }, { name: "word/media/p.png", data: PNG }],
  [{ name: "ünïcödé/名前.xml", data: "x".repeat(100) }, { name: "noise.bin", data: noise(70_000, 3) }, { name: "half", data: text(10) + String.fromCharCode(...noise(500, 4)) }],
  [{ name: "lone \ud800 surrogate", data: "and \udc00 here" }],
  Array.from({ length: 300 }, (_, i) => ({ name: `part${i}.xml`, data: i % 3 ? text(i) : noise(i * 10, i) })),
];

describe("native zip", () => {
  const pack = nativeFormat("zipPack");
  const read = nativeFormat("zipRead");

  nativeTest("zipPack")("writes the same entries with the same headers as the script", () => {
    for (const entries of SETS) {
      const native = zip(entries);
      const script = zipScript(entries);
      expect(headers(native)).toEqual(headers(script));
      // Both read back to the entries given, by either reader.
      const want = [...unzipScript(script)];
      expect([...unzipScript(native)]).toEqual(want);
      expect([...unzip(native)]).toEqual(want);
    }
    expect(pack).not.toBeNull();
  });

  nativeTest("zipPack")("the same entries always give the same bytes", () => {
    expect(zip(SETS[2]!)).toEqual(zip(SETS[2]!));
  });

  nativeTest("zipRead")("reads every zip the script reads, the same; fails where it fails", () => {
    const zips: Uint8Array[] = [...SETS.map(zipScript), ...SETS.map(zip)];
    // A zip with a data descriptor-style entry: sizes only in the directory.
    const odd = zipScript([{ name: "a", data: "aaaa" }, { name: "a", data: "second wins" }, { name: "b", data: text(50) }]);
    zips.push(odd);
    // Another compression method (12, bzip2): left out by both.
    const bz = new Uint8Array(zipScript([{ name: "x", data: text(30) }, { name: "y", data: "keep" }]));
    bz[8] = 12;
    const view = new DataView(bz.buffer);
    const centralAt = view.getUint32(bz.length - 22 + 16, true);
    view.setUint16(centralAt + 10, 12, true);
    zips.push(bz);
    for (const bytes of zips) {
      expect([...unzip(bytes)].map(([n, d]) => [n, [...d]])).toEqual([...unzipScript(bytes)].map(([n, d]) => [n, [...d]]));
    }
  });

  nativeTest("zipRead")("truncated, corrupt and foreign bytes fail in both, or read the same", () => {
    const base = zipScript(SETS[2]!);
    const cases = [new Uint8Array(), new TextEncoder().encode("PK not really"), new Uint8Array(new ArrayBuffer(100)), ...prefixes(base, 60), ...corrupt(base, 5, 400)];
    // A deflated entry cut off inside its stream.
    const cut = deflateRawSync(new TextEncoder().encode(text(200)));
    cases.push(zipScript([{ name: "x", data: "y" }]).subarray(0, 10), cut.subarray(0, 5));
    let failed = 0;
    for (const bytes of cases) {
      let script: unknown;
      let native: unknown;
      try {
        script = [...unzipScript(bytes)].map(([n, d]) => [n, [...d]]);
      } catch {
        script = "throws";
      }
      try {
        native = [...unzip(bytes)].map(([n, d]) => [n, [...d]]);
      } catch {
        native = "throws";
      }
      if (script === "throws") failed += 1;
      expect(native).toEqual(script);
    }
    expect(failed).toBeGreaterThan(50);
  });

  nativeTest("zipRead")("the messages a reader shows are the script's", () => {
    expect(() => read!(new Uint8Array(10))).toThrow("This is not a zip file.");
    const damaged = new Uint8Array(zipScript([{ name: "a", data: "b" }]));
    const view = new DataView(damaged.buffer);
    view.setUint32(view.getUint32(damaged.length - 22 + 16, true), 0, true);
    expect(() => read!(damaged)).toThrow("The zip's directory is damaged.");
    expect(() => unzipScript(damaged)).toThrow("The zip's directory is damaged.");
  });
});
