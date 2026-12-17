/**
 * Checksums, encodings and string escapes for the escape-hash plugin.
 * Pure string functions, DOM-free, tested in escape.test.ts. Text is
 * hashed and hex-encoded as UTF-8.
 */

const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);
const fromUtf8 = (bytes: Uint8Array): string => new TextDecoder("utf-8", { fatal: true }).decode(bytes);

function hex32(value: number): string {
  return (value >>> 0).toString(16).padStart(8, "0");
}

/* ---------- MD5 (RFC 1321) ---------- */

const MD5_S = [7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21];
const MD5_K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0);

/** The MD5 digest of the text's UTF-8 bytes, as 32 hex digits. */
export function md5(text: string): string {
  const bytes = utf8(text);
  const length = bytes.length;
  const padded = new Uint8Array(((length + 8) >> 6) * 64 + 64);
  padded.set(bytes);
  padded[length] = 0x80;
  const bits = length * 8;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, bits >>> 0, true);
  view.setUint32(padded.length - 4, Math.floor(bits / 2 ** 32), true);
  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;
  const m = new Array<number>(16);
  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let i = 0; i < 16; i++) m[i] = view.getUint32(offset + i * 4, true);
    let a = a0;
    let b = b0;
    let c = c0;
    let d = d0;
    for (let i = 0; i < 64; i++) {
      let f: number;
      let g: number;
      if (i < 16) {
        f = (b & c) | (~b & d);
        g = i;
      } else if (i < 32) {
        f = (d & b) | (~d & c);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        f = b ^ c ^ d;
        g = (3 * i + 5) % 16;
      } else {
        f = c ^ (b | ~d);
        g = (7 * i) % 16;
      }
      const sum = (a + f + MD5_K[i]! + m[g]!) | 0;
      a = d;
      d = c;
      c = b;
      b = (b + ((sum << MD5_S[i]!) | (sum >>> (32 - MD5_S[i]!)))) | 0;
    }
    a0 = (a0 + a) | 0;
    b0 = (b0 + b) | 0;
    c0 = (c0 + c) | 0;
    d0 = (d0 + d) | 0;
  }
  const out = new DataView(new ArrayBuffer(16));
  [a0, b0, c0, d0].forEach((word, i) => out.setUint32(i * 4, word >>> 0, true));
  return [...new Uint8Array(out.buffer)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/* ---------- CRC-32 and Adler-32 ---------- */

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

/** CRC-32 (IEEE, as zip and PNG use it), 8 hex digits. */
export function crc32(text: string): string {
  let crc = 0xffffffff;
  for (const byte of utf8(text)) crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  return hex32(crc ^ 0xffffffff);
}

/** Adler-32 (zlib's checksum), 8 hex digits. */
export function adler32(text: string): string {
  let a = 1;
  let b = 0;
  for (const byte of utf8(text)) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  return hex32(b * 65536 + a);
}

/* ---------- hex and binary ---------- */

/** UTF-8 bytes as hex pairs: "hé" → "68c3a9". */
export function hexEncode(text: string): string {
  return [...utf8(text)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function bytesFrom(digits: string, size: number, radix: number, what: string): string {
  if (digits.length % size !== 0) throw new Error(`${what} needs groups of ${size} digits`);
  const bytes = new Uint8Array(digits.length / size);
  for (let i = 0; i < bytes.length; i++) bytes[i] = Number.parseInt(digits.slice(i * size, i * size + size), radix);
  try {
    return fromUtf8(bytes);
  } catch {
    throw new Error(`The ${what.toLowerCase()} is not UTF-8 text`);
  }
}

/** Hex back to text. Spaces, "0x" and ":" between bytes are allowed. */
export function hexDecode(text: string): string {
  const digits = text.replace(/0x/gi, "").replace(/[\s:,-]+/g, "");
  if (/[^0-9a-f]/i.test(digits)) throw new Error("Hex may only hold 0-9 and a-f");
  return bytesFrom(digits, 2, 16, "Hex");
}

/** UTF-8 bytes as 8-bit groups: "A" → "01000001". */
export function binaryEncode(text: string): string {
  return [...utf8(text)].map((byte) => byte.toString(2).padStart(8, "0")).join(" ");
}

export function binaryDecode(text: string): string {
  const digits = text.replace(/\s+/g, "");
  if (/[^01]/.test(digits)) throw new Error("Binary may only hold 0 and 1");
  return bytesFrom(digits, 8, 2, "Binary");
}

/* ---------- rotations ---------- */

export function rot13(text: string): string {
  return text.replace(/[a-z]/gi, (ch) => {
    const base = ch <= "Z" ? 65 : 97;
    return String.fromCharCode(((ch.charCodeAt(0) - base + 13) % 26) + base);
  });
}

/** ROT47: every printable ASCII character from ! to ~. */
export function rot47(text: string): string {
  return text.replace(/[!-~]/g, (ch) => String.fromCharCode(33 + ((ch.charCodeAt(0) - 33 + 47) % 94)));
}

/* ---------- string escapes ---------- */

const SIMPLE: Record<string, string> = { "\n": "\\n", "\r": "\\r", "\t": "\\t", "\b": "\\b", "\f": "\\f", "\v": "\\v", "\0": "\\0", '"': '\\"', "'": "\\'", "\\": "\\\\" };

/** A JavaScript string literal's inside: quotes, backslashes and control characters escaped; non-ASCII as \uXXXX. */
export function jsEscape(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    const code = ch.charCodeAt(0);
    if (SIMPLE[ch]) out += ch === "\0" && /[0-9]/.test(text[i + 1] ?? "") ? "\\x00" : SIMPLE[ch];
    else if (code < 0x20 || code === 0x7f) out += `\\x${code.toString(16).padStart(2, "0")}`;
    else if (code > 0x7e) out += `\\u${code.toString(16).padStart(4, "0")}`;
    else out += ch;
  }
  return out;
}

const UNSIMPLE: Record<string, string> = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", v: "\v", "0": "\0", a: "\x07", e: "\x1b", "?": "?" };

/** Undoes JavaScript escapes: \n \t \xNN \uNNNN \u{N…} \' \" \\ and escaped line breaks. */
export function jsUnescape(text: string): string {
  return text.replace(/\\(u\{([0-9a-fA-F]{1,6})\}|u([0-9a-fA-F]{4})|x([0-9a-fA-F]{2})|\r?\n|[\s\S])/g, (whole, body: string, brace?: string, four?: string, two?: string) => {
    if (brace) {
      const code = Number.parseInt(brace, 16);
      if (code > 0x10ffff) throw new Error(`${whole} is not a character`);
      return String.fromCodePoint(code);
    }
    if (four) return String.fromCharCode(Number.parseInt(four, 16));
    if (two) return String.fromCharCode(Number.parseInt(two, 16));
    if (body === "\n" || body === "\r\n") return "";
    if (body === "u" || body === "x") throw new Error(`Incomplete escape \\${body}`);
    return body !== "a" && body !== "e" && body !== "?" && UNSIMPLE[body] !== undefined ? UNSIMPLE[body]! : body;
  });
}

const C_SIMPLE: Record<string, string> = { "\n": "\\n", "\r": "\\r", "\t": "\\t", "\b": "\\b", "\f": "\\f", "\v": "\\v", "\x07": "\\a", '"': '\\"', "\\": "\\\\" };

/** A C string literal's inside: UTF-8 bytes past ASCII and control characters as octal escapes. */
export function cEscape(text: string): string {
  let out = "";
  for (const ch of text) {
    if (C_SIMPLE[ch]) {
      out += C_SIMPLE[ch];
      continue;
    }
    const code = ch.codePointAt(0)!;
    if (code >= 0x20 && code < 0x7f) out += ch;
    else for (const byte of utf8(ch)) out += `\\${byte.toString(8).padStart(3, "0")}`;
  }
  return out;
}

/** Undoes C escapes: \n \t \a \e \' \" \\ \? octal \NNN and hex \xNN (as UTF-8 bytes). */
export function cUnescape(text: string): string {
  const bytes: number[] = [];
  const flush = (into: string[]) => {
    if (!bytes.length) return;
    try {
      into.push(fromUtf8(new Uint8Array(bytes)));
    } catch {
      throw new Error("The escaped bytes are not UTF-8 text");
    }
    bytes.length = 0;
  };
  const out: string[] = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch !== "\\") {
      flush(out);
      out.push(ch);
      continue;
    }
    const next = text[i + 1];
    if (next === undefined) throw new Error("The text ends with a lone backslash");
    const octal = /^[0-7]{1,3}/.exec(text.slice(i + 1))?.[0];
    const hex = next === "x" ? /^[0-9a-fA-F]{1,2}/.exec(text.slice(i + 2))?.[0] : undefined;
    if (octal) {
      bytes.push(Number.parseInt(octal, 8) & 0xff);
      i += octal.length;
    } else if (next === "x") {
      if (!hex) throw new Error("\\x needs hex digits");
      bytes.push(Number.parseInt(hex, 16));
      i += 1 + hex.length;
    } else {
      flush(out);
      out.push(UNSIMPLE[next] ?? next);
      i += 1;
    }
  }
  flush(out);
  return out.join("");
}

/** Puts a backslash before every quote (and backslash). */
export function escapeQuotes(text: string): string {
  return text.replace(/(["'`\\])/g, "\\$1");
}

/** One POSIX shell word: 'it'\''s'. */
export function shellQuote(text: string): string {
  if (/^[\w@%+=:,./-]+$/.test(text)) return text;
  return `'${text.replace(/'/g, `'\\''`)}'`;
}

/** An SQL string literal: single quotes doubled, wrapped in quotes. */
export function sqlQuote(text: string): string {
  return `'${text.replace(/'/g, "''")}'`;
}
