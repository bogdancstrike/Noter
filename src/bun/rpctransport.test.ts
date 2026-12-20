import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { preloadScript } from "../../node_modules/electrobun/dist/api/bun/preload/.generated/compiled";

/*
 * The RPC's base64 (patches/electrobun@1.18.1.patch): every message between
 * the Bun process and the view is AES-GCM encrypted and sent as base64.
 * Electrobun decoded it into an array of one string per byte and encoded
 * it a character at a time (a 20 MB note took seconds and a gigabyte in
 * the web process); the patch decodes and encodes in one pass. Same bytes.
 */

/** The view's two helpers, from the preload Electrobun injects; `plain` hides the engine's own base64. */
function helpers(plain: boolean): [(text: string) => Uint8Array, (bytes: Uint8Array) => string] {
  let source = /function base64ToUint8Array[\s\S]*?\n}\nfunction uint8ArrayToBase64[\s\S]*?\n}/.exec(preloadScript)![0];
  if (plain) source = source.replace("Uint8Array.fromBase64", "undefined").replace("uint8Array.toBase64", "undefined");
  return new Function(`${source}; return [base64ToUint8Array, uint8ArrayToBase64];`)();
}

test("the view's base64 gives the same bytes as Node's, with and without the engine's own", () => {
  expect(preloadScript).not.toContain('split(\\"\\").map');
  for (const plain of [false, true]) {
    const [decode, encode] = helpers(plain);
    for (const size of [0, 1, 2, 3, 4, 5, 255, 32767, 32768, 32769, 100_000, 1_000_003]) {
      const bytes = new Uint8Array(size);
      for (let i = 0; i < size; i += 1) bytes[i] = (i * 131 + 7) & 255;
      const text = encode(bytes);
      expect(text).toBe(Buffer.from(bytes).toString("base64"));
      expect(Buffer.from(decode(text)).equals(Buffer.from(bytes))).toBe(true);
    }
  }
});

test("the Bun side decodes natively", () => {
  const socket = readFileSync(join(import.meta.dir, "..", "..", "node_modules", "electrobun", "dist", "api", "bun", "core", "Socket.ts"), "utf8");
  expect(socket).toContain('Buffer.from(base64, "base64")');
  expect(socket).not.toMatch(/^\s+\.split\(""\)/m);
});
