import { PENDING_ART } from "./iconraster";
import type { IconDef } from "./icons";

/* ------------------------------------------------------------------ *
 * Recolouring a device drawing
 *
 * A status (critical, minor …) or a tint turns a device's picture that
 * colour. Topology Bench does it the way one would by hand: every pixel
 * with any real colour in it takes the new hue, keeping its own share
 * of saturation and brightness relative to the drawing's average, while
 * the white detail lines, the greys and the black shadows are left
 * exactly as they were. A blue router becomes a red router rather than
 * a red blob.
 *
 * It used to be an SVG filter. A filter only exists where something
 * draws it, and WeasyPrint does not, so a status never reached a PDF.
 * This makes a real recoloured copy of the drawing instead — a new PNG
 * for a picture, new fill colours for a vector — which every renderer
 * shows. It is plain TypeScript with no DOM and no zlib, so the editor,
 * the export renderers writing a file, and the PDF exporter all get exactly
 * the same pixels. PNG is the only format read: the build makes every
 * device picture a PNG for that reason (see `scripts/topology-icons.ts`).
 *
 * Copies are cached, so a canvas repainting sixty times a second pays
 * for each colour of each icon once.
 * ------------------------------------------------------------------ */

type Hsv = [number, number, number];

function rgbToHsv(r: number, g: number, b: number): Hsv {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d) {
    h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return [h, max ? d / max : 0, max];
}

function hsvToRgb(h: number, s: number, v: number): [number, number, number] {
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;
  const [r, g, b] =
    h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}

/** `#rgb` or `#rrggbb` as channels 0–255, or null. */
export function parseHex(colour: string): [number, number, number] | null {
  let hex = colour.trim().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(hex)) hex = hex.replace(/./g, "$&$&");
  if (!/^[0-9a-f]{6}$/i.test(hex)) return null;
  return [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16)) as [number, number, number];
}

/** Below this saturation a colour is a grey, white or black, and stays. */
const KEEP_BELOW = 0.16;
/** Colours this saturated count towards the drawing's average. */
const BODY_ABOVE = 0.3;

/**
 * The mapping from old colours to new, given the drawing's average body
 * saturation and brightness. Topology Bench's rule, to the letter.
 */
function mapper(target: string, average: { s: number; v: number }) {
  const rgb = parseHex(target) ?? [100, 116, 139];
  const [th, ts, tv] = rgbToHsv(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255);
  return (r: number, g: number, b: number): [number, number, number] | null => {
    const [, s, v] = rgbToHsv(r / 255, g / 255, b / 255);
    if (s < KEEP_BELOW) return null;
    return hsvToRgb(th, Math.min(1, (s * ts) / average.s), Math.min(1, (v * tv) / average.v));
  };
}

/* ------------------------------------------------------------------ *
 * Pictures
 * ------------------------------------------------------------------ */

function recolourPixels(pixels: Uint8Array, target: string): void {
  let ss = 0;
  let vs = 0;
  let n = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3]! < 40) continue;
    const [, s, v] = rgbToHsv(pixels[i]! / 255, pixels[i + 1]! / 255, pixels[i + 2]! / 255);
    if (s > BODY_ABOVE) {
      ss += s;
      vs += v;
      n += 1;
    }
  }
  const map = mapper(target, { s: n ? ss / n : 1, v: n ? vs / n : 1 });
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] === 0) continue;
    const next = map(pixels[i]!, pixels[i + 1]!, pixels[i + 2]!);
    if (!next) continue;
    pixels[i] = Math.round(next[0]);
    pixels[i + 1] = Math.round(next[1]);
    pixels[i + 2] = Math.round(next[2]);
  }
}

/** A PNG data URI in the new colour, or null when it cannot be read. */
export function recolourPng(uri: string, target: string): string | null {
  const comma = uri.indexOf(",");
  if (comma === -1 || !/^data:image\/png;base64$/i.test(uri.slice(0, comma))) return null;
  const image = decodePng(fromBase64(uri.slice(comma + 1)));
  if (!image) return null;
  recolourPixels(image.pixels, target);
  return `data:image/png;base64,${toBase64(encodePng(image.width, image.height, image.pixels))}`;
}

/* ------------------------------------------------------------------ *
 * Vectors
 * ------------------------------------------------------------------ */

const COLOUR = /#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b|rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)/g;

function channelsOf(match: string): [number, number, number] | null {
  if (match.startsWith("#")) return parseHex(match);
  const parts = match.match(/\d+/g);
  return parts ? [Number(parts[0]), Number(parts[1]), Number(parts[2])] : null;
}

const hex2 = (value: number) => Math.round(Math.max(0, Math.min(255, value))).toString(16).padStart(2, "0");

/** SVG markup with every coloured paint in it moved onto the new hue. */
export function recolourSvg(body: string, target: string): string {
  const seen = new Map<string, [number, number, number]>();
  for (const match of body.matchAll(COLOUR)) {
    const rgb = channelsOf(match[0]);
    if (rgb) seen.set(match[0], rgb);
  }
  let ss = 0;
  let vs = 0;
  let n = 0;
  for (const [r, g, b] of seen.values()) {
    const [, s, v] = rgbToHsv(r / 255, g / 255, b / 255);
    if (s > BODY_ABOVE) {
      ss += s;
      vs += v;
      n += 1;
    }
  }
  const map = mapper(target, { s: n ? ss / n : 1, v: n ? vs / n : 1 });
  return body.replace(COLOUR, (whole) => {
    const rgb = seen.get(whole);
    const next = rgb && map(rgb[0], rgb[1], rgb[2]);
    return next ? `#${hex2(next[0])}${hex2(next[1])}${hex2(next[2])}` : whole;
  });
}

/* ------------------------------------------------------------------ *
 * An icon's body, recoloured
 * ------------------------------------------------------------------ */

const cache = new Map<string, string | null>();
const CACHE_LIMIT = 400;

/**
 * The body of an icon — or of one of its drawn states — in a colour.
 * Returns null for an icon that takes a paint colour directly (line and
 * glyph icons), or a picture that is not a PNG.
 */
export function recolouredBody(icon: IconDef, colour: string, state?: string): string | null {
  if (icon.render !== "raster" && icon.render !== "color") return null;
  const key = `${icon.id}|${state ?? ""}|${colour.toLowerCase()}`;
  if (cache.has(key)) return cache.get(key)!;
  const body = (state && icon.states?.[state]) || icon.body;
  // The pictures are still loading (shared/iconraster.ts): nothing to keep.
  if (body === PENDING_ART) return null;
  let result: string | null;
  if (icon.render === "color") {
    result = recolourSvg(body, colour);
  } else {
    let failed = false;
    result = body.replace(/data:image\/[a-z]+;base64,[A-Za-z0-9+/=]+/g, (uri) => {
      const next = recolourPng(uri, colour);
      if (!next) failed = true;
      return next ?? uri;
    });
    if (failed) result = null;
  }
  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value!);
  cache.set(key, result);
  return result;
}

/* ------------------------------------------------------------------ *
 * Base64, without Buffer (the view has none) or atob's string games
 * ------------------------------------------------------------------ */

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const B64_INDEX = new Int16Array(128).fill(-1);
for (let i = 0; i < B64.length; i += 1) B64_INDEX[B64.charCodeAt(i)] = i;

export function fromBase64(text: string): Uint8Array {
  const clean = text.replace(/[^A-Za-z0-9+/]/g, "");
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let o = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const a = B64_INDEX[clean.charCodeAt(i)]!;
    const b = B64_INDEX[clean.charCodeAt(i + 1)] ?? 0;
    const c = i + 2 < clean.length ? B64_INDEX[clean.charCodeAt(i + 2)]! : -1;
    const d = i + 3 < clean.length ? B64_INDEX[clean.charCodeAt(i + 3)]! : -1;
    out[o++] = (a << 2) | (b >> 4);
    if (c >= 0) out[o++] = ((b & 15) << 4) | (c >> 2);
    if (d >= 0) out[o++] = ((c & 3) << 6) | d;
  }
  return out.subarray(0, o);
}

export function toBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!;
    const b = bytes[i + 1];
    const c = bytes[i + 2];
    out += B64[a >> 2]! + B64[((a & 3) << 4) | ((b ?? 0) >> 4)]!;
    out += b === undefined ? "=" : B64[((b & 15) << 2) | ((c ?? 0) >> 6)]!;
    out += c === undefined ? "=" : B64[c & 63]!;
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * PNG
 * ------------------------------------------------------------------ */

interface Image {
  width: number;
  height: number;
  /** RGBA, 8 bits a channel. */
  pixels: Uint8Array;
}

function u32(bytes: Uint8Array, at: number): number {
  return ((bytes[at]! << 24) | (bytes[at + 1]! << 16) | (bytes[at + 2]! << 8) | bytes[at + 3]!) >>> 0;
}

/**
 * Reads a non-interlaced 8-bit PNG — grey, grey and alpha, RGB, RGBA or
 * palette — into RGBA. Anything else comes back null and is drawn as it
 * is, uncoloured.
 */
export function decodePng(bytes: Uint8Array): Image | null {
  const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
  if (SIGNATURE.some((value, i) => bytes[i] !== value)) return null;
  let width = 0;
  let height = 0;
  let type = 0;
  let palette: Uint8Array | null = null;
  let alpha: Uint8Array | null = null;
  const data: Uint8Array[] = [];
  let at = 8;
  while (at + 8 <= bytes.length) {
    const length = u32(bytes, at);
    const name = String.fromCharCode(bytes[at + 4]!, bytes[at + 5]!, bytes[at + 6]!, bytes[at + 7]!);
    const chunk = bytes.subarray(at + 8, at + 8 + length);
    if (name === "IHDR") {
      width = u32(chunk, 0);
      height = u32(chunk, 4);
      type = chunk[9]!;
      if (chunk[8] !== 8 || chunk[12] !== 0) return null;
    } else if (name === "PLTE") palette = chunk;
    else if (name === "tRNS") alpha = chunk;
    else if (name === "IDAT") data.push(chunk);
    else if (name === "IEND") break;
    at += 12 + length;
  }
  const channels = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[type];
  if (!width || !height || !channels || (type === 3 && !palette)) return null;

  const total = data.reduce((sum, part) => sum + part.length, 0);
  const packed = new Uint8Array(total);
  let offset = 0;
  for (const part of data) {
    packed.set(part, offset);
    offset += part.length;
  }
  const stride = width * channels;
  let raw: Uint8Array;
  try {
    raw = inflate(packed, height * (stride + 1));
  } catch {
    return null;
  }
  if (raw.length < height * (stride + 1)) return null;

  // Undo the per-row filters in place, into a buffer without them.
  const rows = new Uint8Array(height * stride);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)]!;
    const source = y * (stride + 1) + 1;
    const row = y * stride;
    for (let x = 0; x < stride; x += 1) {
      const value = raw[source + x]!;
      const left = x >= channels ? rows[row + x - channels]! : 0;
      const up = y ? rows[row - stride + x]! : 0;
      const corner = y && x >= channels ? rows[row - stride + x - channels]! : 0;
      let predicted = 0;
      if (filter === 1) predicted = left;
      else if (filter === 2) predicted = up;
      else if (filter === 3) predicted = (left + up) >> 1;
      else if (filter === 4) {
        const p = left + up - corner;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - corner);
        predicted = pa <= pb && pa <= pc ? left : pb <= pc ? up : corner;
      }
      rows[row + x] = (value + predicted) & 255;
    }
  }

  const pixels = new Uint8Array(width * height * 4);
  for (let i = 0, p = 0; i < width * height; i += 1, p += 4) {
    const s = i * channels;
    if (type === 6) {
      pixels.set(rows.subarray(s, s + 4), p);
    } else if (type === 2) {
      pixels[p] = rows[s]!;
      pixels[p + 1] = rows[s + 1]!;
      pixels[p + 2] = rows[s + 2]!;
      pixels[p + 3] = 255;
    } else if (type === 3) {
      const index = rows[s]!;
      pixels[p] = palette![index * 3] ?? 0;
      pixels[p + 1] = palette![index * 3 + 1] ?? 0;
      pixels[p + 2] = palette![index * 3 + 2] ?? 0;
      pixels[p + 3] = alpha?.[index] ?? 255;
    } else {
      const grey = rows[s]!;
      pixels[p] = pixels[p + 1] = pixels[p + 2] = grey;
      pixels[p + 3] = type === 4 ? rows[s + 1]! : 255;
    }
  }
  return { width, height, pixels };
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

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) c = CRC_TABLE[(c ^ bytes[i]!) & 255]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Writes RGBA as a PNG. The image data goes into stored (uncompressed)
 * deflate blocks: a device icon is a few thousand pixels, and writing a
 * real compressor for that would buy a few kilobytes per coloured icon.
 */
export function encodePng(width: number, height: number, pixels: Uint8Array): Uint8Array {
  const stride = width * 4;
  const raw = new Uint8Array(height * (stride + 1));
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0;
    raw.set(pixels.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  // zlib: header, stored blocks of at most 65535 bytes, Adler-32.
  const blocks = Math.max(1, Math.ceil(raw.length / 65535));
  const zlib = new Uint8Array(2 + raw.length + blocks * 5 + 4);
  zlib[0] = 0x78;
  zlib[1] = 0x01;
  let o = 2;
  for (let b = 0; b < blocks; b += 1) {
    const start = b * 65535;
    const size = Math.min(65535, raw.length - start);
    zlib[o++] = b === blocks - 1 ? 1 : 0;
    zlib[o++] = size & 255;
    zlib[o++] = size >> 8;
    zlib[o++] = ~size & 255;
    zlib[o++] = (~size >> 8) & 255;
    zlib.set(raw.subarray(start, start + size), o);
    o += size;
  }
  let a = 1;
  let s = 0;
  for (let i = 0; i < raw.length; i += 1) {
    a = (a + raw[i]!) % 65521;
    s = (s + a) % 65521;
  }
  const adler = ((s << 16) | a) >>> 0;
  zlib[o++] = adler >>> 24;
  zlib[o++] = (adler >>> 16) & 255;
  zlib[o++] = (adler >>> 8) & 255;
  zlib[o++] = adler & 255;

  const chunk = (name: string, body: Uint8Array): Uint8Array => {
    const out = new Uint8Array(12 + body.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, body.length);
    for (let i = 0; i < 4; i += 1) out[4 + i] = name.charCodeAt(i);
    out.set(body, 8);
    view.setUint32(8 + body.length, crc32(out.subarray(4, 8 + body.length)));
    return out;
  };
  const header = new Uint8Array(13);
  const hv = new DataView(header.buffer);
  hv.setUint32(0, width);
  hv.setUint32(4, height);
  header[8] = 8;
  header[9] = 6;
  const parts = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", zlib.subarray(0, o)),
    chunk("IEND", new Uint8Array(0)),
  ];
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let p = 0;
  for (const part of parts) {
    out.set(part, p);
    p += part.length;
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * Inflate (RFC 1950/1951), small and synchronous
 * ------------------------------------------------------------------ */

interface Tree {
  counts: Uint16Array;
  symbols: Uint16Array;
}

function tree(lengths: Uint8Array | number[], offset: number, count: number): Tree {
  const counts = new Uint16Array(16);
  const symbols = new Uint16Array(count);
  for (let i = 0; i < count; i += 1) counts[lengths[offset + i]!] += 1;
  counts[0] = 0;
  const starts = new Uint16Array(16);
  for (let i = 1, sum = 0; i < 16; i += 1) {
    starts[i] = sum;
    sum += counts[i]!;
  }
  for (let i = 0; i < count; i += 1) {
    const length = lengths[offset + i]!;
    if (length) symbols[starts[length]++] = i;
  }
  return { counts, symbols };
}

const LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LENGTH_BITS = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_BITS = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

const FIXED = (() => {
  const lengths = new Uint8Array(320);
  for (let i = 0; i < 144; i += 1) lengths[i] = 8;
  for (let i = 144; i < 256; i += 1) lengths[i] = 9;
  for (let i = 256; i < 280; i += 1) lengths[i] = 7;
  for (let i = 280; i < 288; i += 1) lengths[i] = 8;
  for (let i = 288; i < 320; i += 1) lengths[i] = 5;
  return { literal: tree(lengths, 0, 288), distance: tree(lengths, 288, 32) };
})();

export function inflate(input: Uint8Array, expected = 0): Uint8Array {
  let pos = 2; // past the zlib header
  let bitBuffer = 0;
  let bitCount = 0;
  let out = new Uint8Array(Math.max(expected, input.length * 4, 1024));
  let o = 0;

  const ensure = (more: number) => {
    if (o + more <= out.length) return;
    const bigger = new Uint8Array(Math.max(out.length * 2, o + more));
    bigger.set(out.subarray(0, o));
    out = bigger;
  };
  const bits = (n: number): number => {
    while (bitCount < n) {
      if (pos >= input.length) throw new Error("truncated");
      bitBuffer |= input[pos++]! << bitCount;
      bitCount += 8;
    }
    const value = bitBuffer & ((1 << n) - 1);
    bitBuffer >>>= n;
    bitCount -= n;
    return value;
  };
  const decode = (t: Tree): number => {
    let code = 0;
    let first = 0;
    let index = 0;
    for (let length = 1; length < 16; length += 1) {
      code |= bits(1);
      const count = t.counts[length]!;
      if (code - count < first) return t.symbols[index + (code - first)]!;
      index += count;
      first += count;
      first <<= 1;
      code <<= 1;
    }
    throw new Error("bad code");
  };

  let last = 0;
  while (!last) {
    last = bits(1);
    const type = bits(2);
    if (type === 0) {
      bitBuffer = 0;
      bitCount = 0;
      const length = input[pos]! | (input[pos + 1]! << 8);
      pos += 4;
      ensure(length);
      out.set(input.subarray(pos, pos + length), o);
      o += length;
      pos += length;
      continue;
    }
    let literal = FIXED.literal;
    let distance = FIXED.distance;
    if (type === 2) {
      const hlit = bits(5) + 257;
      const hdist = bits(5) + 1;
      const hclen = bits(4) + 4;
      const codeLengths = new Uint8Array(19);
      for (let i = 0; i < hclen; i += 1) codeLengths[ORDER[i]!] = bits(3);
      const codeTree = tree(codeLengths, 0, 19);
      const lengths = new Uint8Array(hlit + hdist);
      for (let i = 0; i < hlit + hdist; ) {
        const symbol = decode(codeTree);
        if (symbol < 16) lengths[i++] = symbol;
        else if (symbol === 16) {
          const previous = lengths[i - 1]!;
          for (let n = bits(2) + 3; n > 0; n -= 1) lengths[i++] = previous;
        } else if (symbol === 17) i += bits(3) + 3;
        else i += bits(7) + 11;
      }
      literal = tree(lengths, 0, hlit);
      distance = tree(lengths, hlit, hdist);
    } else if (type !== 1) {
      throw new Error("bad block");
    }
    for (;;) {
      const symbol = decode(literal);
      if (symbol < 256) {
        ensure(1);
        out[o++] = symbol;
      } else if (symbol === 256) {
        break;
      } else {
        const l = symbol - 257;
        const length = LENGTH_BASE[l]! + bits(LENGTH_BITS[l]!);
        const d = decode(distance);
        const back = DIST_BASE[d]! + bits(DIST_BITS[d]!);
        ensure(length);
        for (let i = 0; i < length; i += 1, o += 1) out[o] = out[o - back]!;
      }
    }
  }
  return out.subarray(0, o);
}
