import { describe, expect, test } from "bun:test";
import { deflateSync } from "node:zlib";
import type { IconDef } from "./icons";
import { decodePng, inflate, recolouredBody } from "./recolour";

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

function chunk(name: string, data: Uint8Array): number[] {
  const length = data.length;
  // The decoder does not check CRCs, so four zero bytes stand in.
  return [
    (length >>> 24) & 255, (length >>> 16) & 255, (length >>> 8) & 255, length & 255,
    ...[...name].map((char) => char.charCodeAt(0)),
    ...data,
    0, 0, 0, 0,
  ];
}

/** A PNG of colour `type`, 8-bit, from unfiltered rows of raw samples. */
function png(width: number, height: number, type: number, rows: number[][], extra: number[][] = [], idat?: Uint8Array): Uint8Array {
  const header = new Uint8Array(13);
  new DataView(header.buffer).setUint32(0, width);
  new DataView(header.buffer).setUint32(4, height);
  header[8] = 8;
  header[9] = type;
  const raw = new Uint8Array(rows.flatMap((row) => [0, ...row]));
  return new Uint8Array([
    ...SIGNATURE,
    ...chunk("IHDR", header),
    ...extra.flat(),
    ...chunk("IDAT", idat ?? new Uint8Array(deflateSync(raw))),
    ...chunk("IEND", new Uint8Array()),
  ]);
}

describe("decoding other kinds of PNG", () => {
  test("RGB gets an opaque alpha", () => {
    const image = decodePng(png(2, 1, 2, [[10, 20, 30, 40, 50, 60]]))!;
    expect([...image.pixels]).toEqual([10, 20, 30, 255, 40, 50, 60, 255]);
  });

  test("a palette image looks its colours up, with tRNS alpha where given", () => {
    const palette = chunk("PLTE", new Uint8Array([255, 0, 0, 0, 0, 255]));
    const alpha = chunk("tRNS", new Uint8Array([128]));
    const image = decodePng(png(2, 1, 3, [[0, 1]], [palette, alpha]))!;
    expect([...image.pixels]).toEqual([255, 0, 0, 128, 0, 0, 255, 255]);
  });

  test("a palette image without a palette is refused", () => {
    expect(decodePng(png(1, 1, 3, [[0]]))).toBeNull();
  });

  test("grey and grey with alpha spread to RGB", () => {
    expect([...decodePng(png(1, 1, 0, [[90]]))!.pixels]).toEqual([90, 90, 90, 255]);
    expect([...decodePng(png(1, 1, 4, [[90, 7]]))!.pixels]).toEqual([90, 90, 90, 7]);
  });

  test("image data that will not inflate gives null", () => {
    expect(decodePng(png(1, 1, 2, [[1, 2, 3]], [], new Uint8Array([0x78, 0x9c, 7])))).toBeNull();
  });
});

/** Bits, first to last, packed least significant first as deflate reads them. */
function packBits(bits: number[]): Uint8Array {
  const bytes = new Uint8Array(Math.ceil(bits.length / 8) + 4);
  bits.forEach((bit, i) => {
    if (bit) bytes[i >> 3]! |= 1 << (i & 7);
  });
  return new Uint8Array([0x78, 0x9c, ...bytes]);
}

describe("inflate rejects broken streams", () => {
  test("a reserved block type", () => {
    expect(() => inflate(packBits([1, 1, 1]))).toThrow("bad block");
  });

  test("a Huffman code the tree does not hold", () => {
    // Last block, dynamic codes: 257 literals, 1 distance, 4 code-length codes
    // of which only symbol 0 has a code ("0"); then a run of 1s, which no code matches.
    const header = [1, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    const lengths = [0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0];
    expect(() => inflate(packBits([...header, ...lengths, ...Array(20).fill(1)]))).toThrow("bad code");
  });

  test("a stream that ends early", () => {
    expect(() => inflate(new Uint8Array([0x78, 0x9c]))).toThrow("truncated");
  });
});

describe("recolouring a colour icon", () => {
  test("an SVG drawn in colour moves onto the new hue, the black outline kept", () => {
    const icon: IconDef = {
      id: "test:colour",
      name: "Colour",
      set: "test",
      group: "Test",
      viewBox: "0 0 10 10",
      body: '<path fill="#ff0000" d="M0 0h5v5z"/><path stroke="#000000" d="M0 0h1"/>',
      render: "color",
    };
    const body = recolouredBody(icon, "#0000ff")!;
    expect(body).not.toContain("#ff0000");
    expect(body).toContain("#000000");
    expect(body).toMatch(/fill="#0000ff"/i);
  });
});
