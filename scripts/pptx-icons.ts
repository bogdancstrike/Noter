/**
 * Cisco's PowerPoint icon library, read out of
 * `samples/iconlibrary-production-oct2016.pptx`.
 *
 * This is the raster half of the vendor's artwork, and it covers a lot
 * of kit the Visio stencils never drew: the Nexus and NCS lines, the
 * collaboration servers, TelePresence, the storage boxes. It is not
 * vector and never will be, so it is shipped as PNG — which prints
 * perfectly well at the size an icon is actually drawn, and rides
 * inside a saved note as a data URI like everything else does.
 *
 * The deck is one icon per slide: the slide title names it, and each
 * picture on it is one state at one size, with the original file name
 * kept in the shape's `descr`. Only the healthy state at the largest
 * size is wanted — `Name_default_256.png`, or `Name_256_default.png`
 * where whoever built the deck ordered it the other way.
 *
 * PNG is handled here rather than by a library so `bun run icons` stays
 * dependency-free, the way the Visio conversion in `cisco-icons.ts` is.
 * Every picture in the deck is 8-bit RGBA and not interlaced, so the
 * decoder only has to handle that one shape and says so loudly if the
 * deck ever changes.
 *
 * Used by `scripts/build-icons.ts`; the `PPTX_SET` catalogue there
 * decides which of the 129 are actually shipped, and reports any it
 * has not been told about.
 */
import { readFileSync } from "node:fs";
import { deflateSync, inflateSync } from "node:zlib";
import { unzip } from "./cisco-icons";

/* ------------------------------------------------------------------ *
 * PNG
 * ------------------------------------------------------------------ */

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export interface Bitmap {
  width: number;
  height: number;
  /** Straight (not premultiplied) RGBA, four bytes a pixel. */
  pixels: Buffer;
}

function chunks(png: Buffer): { type: string; data: Buffer }[] {
  if (!png.subarray(0, 8).equals(SIGNATURE)) throw new Error("not a PNG");
  const found: { type: string; data: Buffer }[] = [];
  let at = 8;
  while (at + 8 <= png.length) {
    const length = png.readUInt32BE(at);
    const type = png.toString("ascii", at + 4, at + 8);
    found.push({ type, data: png.subarray(at + 8, at + 8 + length) });
    at += length + 12; // length, type, data, CRC
    if (type === "IEND") break;
  }
  return found;
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

export function decodePng(png: Buffer): Bitmap {
  const parts = chunks(png);
  const header = parts.find((part) => part.type === "IHDR");
  if (!header) throw new Error("PNG has no header");
  const width = header.data.readUInt32BE(0);
  const height = header.data.readUInt32BE(4);
  const depth = header.data.readUInt8(8);
  const colour = header.data.readUInt8(9);
  const interlace = header.data.readUInt8(12);
  if (depth !== 8 || colour !== 6 || interlace !== 0) {
    throw new Error(`unsupported PNG: depth ${depth}, colour type ${colour}, interlace ${interlace}`);
  }

  const raw = inflateSync(
    Buffer.concat(parts.filter((part) => part.type === "IDAT").map((part) => part.data)),
  );
  const stride = width * 4;
  const pixels = Buffer.alloc(stride * height);

  // Undo the per-scanline filter. Each row is preceded by its filter
  // byte, and refers back to the row above it once it is unfiltered.
  for (let row = 0; row < height; row += 1) {
    const filter = raw[row * (stride + 1)]!;
    const from = row * (stride + 1) + 1;
    const to = row * stride;
    const above = to - stride;
    for (let i = 0; i < stride; i += 1) {
      const value = raw[from + i]!;
      const left = i >= 4 ? pixels[to + i - 4]! : 0;
      const up = row > 0 ? pixels[above + i]! : 0;
      const corner = row > 0 && i >= 4 ? pixels[above + i - 4]! : 0;
      const restored =
        filter === 0
          ? value
          : filter === 1
            ? value + left
            : filter === 2
              ? value + up
              : filter === 3
                ? value + ((left + up) >> 1)
                : value + paeth(left, up, corner);
      pixels[to + i] = restored & 0xff;
    }
  }
  return { width, height, pixels };
}

function crcTable(): Uint32Array {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
}

const CRC = crcTable();

function crc32(data: Buffer): number {
  let c = 0xffffffff;
  for (const byte of data) c = CRC[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "ascii");
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, tail]);
}

/**
 * Writes the bitmap back out.
 *
 * Every row is offered to both filters that pay for themselves on flat
 * artwork — none and Paeth — and the one with the smaller sum of signed
 * byte magnitudes wins, which is the heuristic the spec itself suggests.
 */
export function encodePng(image: Bitmap): Buffer {
  const { width, height, pixels } = image;
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);

  for (let row = 0; row < height; row += 1) {
    const from = row * stride;
    const above = from - stride;
    const none = Buffer.alloc(stride);
    const filtered = Buffer.alloc(stride);
    let noneCost = 0;
    let paethCost = 0;
    for (let i = 0; i < stride; i += 1) {
      const value = pixels[from + i]!;
      const left = i >= 4 ? pixels[from + i - 4]! : 0;
      const up = row > 0 ? pixels[above + i]! : 0;
      const corner = row > 0 && i >= 4 ? pixels[above + i - 4]! : 0;
      const delta = (value - paeth(left, up, corner)) & 0xff;
      none[i] = value;
      filtered[i] = delta;
      noneCost += value < 128 ? value : 256 - value;
      paethCost += delta < 128 ? delta : 256 - delta;
    }
    const usePaeth = paethCost < noneCost;
    raw[row * (stride + 1)] = usePaeth ? 4 : 0;
    (usePaeth ? filtered : none).copy(raw, row * (stride + 1) + 1);
  }

  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.writeUInt8(8, 8); // bit depth
  header.writeUInt8(6, 9); // RGBA
  return Buffer.concat([
    SIGNATURE,
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** Drops the fully transparent border, so the icon fills its own box. */
export function trim(image: Bitmap): Bitmap {
  const { width, height, pixels } = image;
  let top = 0;
  let bottom = height - 1;
  let left = 0;
  let right = width - 1;
  const rowEmpty = (row: number) => {
    for (let x = 0; x < width; x += 1) if (pixels[(row * width + x) * 4 + 3]! > 2) return false;
    return true;
  };
  const columnEmpty = (column: number) => {
    for (let y = top; y <= bottom; y += 1) if (pixels[(y * width + column) * 4 + 3]! > 2) return false;
    return true;
  };
  while (top < bottom && rowEmpty(top)) top += 1;
  while (bottom > top && rowEmpty(bottom)) bottom -= 1;
  while (left < right && columnEmpty(left)) left += 1;
  while (right > left && columnEmpty(right)) right -= 1;

  const w = right - left + 1;
  const h = bottom - top + 1;
  if (w === width && h === height) return image;
  const cut = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    pixels.copy(cut, y * w * 4, ((top + y) * width + left) * 4, ((top + y) * width + left + w) * 4);
  }
  return { width: w, height: h, pixels: cut };
}

/**
 * Box-averages down to fit inside `limit`.
 *
 * Colour is averaged with alpha as its weight — mixing a transparent
 * pixel's colour in unweighted is what fringes a downscaled icon with
 * a pale halo — and an image already small enough is left alone.
 */
export function fit(image: Bitmap, limit: number): Bitmap {
  const scale = limit / Math.max(image.width, image.height);
  if (scale >= 1) return image;
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const pixels = Buffer.alloc(width * height * 4);

  for (let y = 0; y < height; y += 1) {
    const y0 = Math.floor((y * image.height) / height);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * image.height) / height));
    for (let x = 0; x < width; x += 1) {
      const x0 = Math.floor((x * image.width) / width);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * image.width) / width));
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let count = 0;
      for (let sy = y0; sy < y1; sy += 1) {
        for (let sx = x0; sx < x1; sx += 1) {
          const at = (sy * image.width + sx) * 4;
          const alpha = image.pixels[at + 3]!;
          r += image.pixels[at]! * alpha;
          g += image.pixels[at + 1]! * alpha;
          b += image.pixels[at + 2]! * alpha;
          a += alpha;
          count += 1;
        }
      }
      const to = (y * width + x) * 4;
      pixels[to] = a ? Math.round(r / a) : 0;
      pixels[to + 1] = a ? Math.round(g / a) : 0;
      pixels[to + 2] = a ? Math.round(b / a) : 0;
      pixels[to + 3] = Math.round(a / count);
    }
  }
  return { width, height, pixels };
}

/* ------------------------------------------------------------------ *
 * The deck
 * ------------------------------------------------------------------ */

export interface PptxIcon {
  /** The picture's own file name, minus state and size. Our key. */
  stem: string;
  /** What the slide it sits on is titled. Sometimes truncated. */
  title: string;
  png: Buffer;
  width: number;
  height: number;
}

const HEALTHY = /^(?:\d+_+[A-Za-z]+_)?(.+?)_(?:(default|normal)_(\d+)|(\d+)_(default|normal))\.png$/i;

/** Strips the inventory number and the state off a picture's file name. */
function stemOf(name: string): { stem: string; size: number } | null {
  const match = HEALTHY.exec(name);
  if (!match) return null;
  return { stem: match[1]!, size: Number(match[3] ?? match[4]) };
}

function textOf(xml: string, pattern: RegExp): string {
  const match = pattern.exec(xml);
  return match ? match[1]!.replace(/\s+/g, " ").trim() : "";
}

/**
 * Every icon in the deck, keyed by its picture's file name stem, scaled
 * to fit `limit` and re-encoded.
 */
export function readPptxIcons(path: string, limit = 128): Map<string, PptxIcon> {
  const files = unzip(readFileSync(path));
  const found = new Map<string, PptxIcon>();

  for (const [name, xml] of files) {
    if (!/^ppt\/slides\/slide\d+\.xml$/.test(name)) continue;
    const slide = xml.toString("utf8");
    const rels = files.get(name.replace("slides/", "slides/_rels/") + ".rels");
    if (!rels) continue;

    const targets = new Map<string, string>();
    for (const rel of rels.toString("utf8").matchAll(/Id="(rId\d+)"[^>]*Target="([^"]+)"/g)) {
      targets.set(rel[1]!, `ppt/media/${rel[2]!.split("/").pop()}`);
    }
    const title = textOf(slide, /type="title"\/>[\s\S]*?<a:t>([\s\S]*?)<\/a:t>/);

    // Best picture on this slide: the healthy state at the largest size.
    let best: { stem: string; size: number; file: string } | null = null;
    for (const picture of slide.matchAll(/<p:pic>([\s\S]*?)<\/p:pic>/g)) {
      const body = picture[1]!;
      const descr = /descr="([^"]*)"/.exec(body)?.[1] ?? "";
      const embed = /r:embed="(rId\d+)"/.exec(body)?.[1];
      const file = embed ? targets.get(embed) : undefined;
      if (!file) continue;
      const parsed = stemOf(descr.replace(/\\/g, "/").split("/").pop() ?? "");
      if (!parsed) continue;
      if (!best || parsed.size > best.size) best = { ...parsed, file };
    }
    if (!best) continue;

    const source = files.get(best.file);
    if (!source) continue;
    const image = fit(trim(decodePng(source)), limit);
    found.set(best.stem, {
      stem: best.stem,
      title,
      png: encodePng(image),
      width: image.width,
      height: image.height,
    });
  }
  return found;
}
