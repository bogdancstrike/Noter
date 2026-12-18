/**
 * Plain-text files, the way a text editor opens them: a .txt, .html,
 * .json, .py, a log or a config file opens as its exact text in one
 * code block filling the page, in the language its name says, and
 * saving writes that text back as it was read — the same line endings,
 * the same byte-order mark — so only what was edited changes.
 *
 * DOM-free; the open and save paths use it (and the file-type registry).
 */
import { code, emptyDoc, newPage } from "./document";
import { languageFor } from "./codelangs";
import type { CodeBlock, NoterDoc } from "./types";

/** How the file wrote its text, so saving can write it the same way. */
export interface TextShape {
  /** "\r\n" (Windows), "\r" (old Mac) or "\n". */
  eol: "\n" | "\r\n" | "\r";
  /** It began with a UTF-8 byte-order mark. */
  bom: boolean;
  /** It ended with a line break. */
  finalNewline: boolean;
}

const UTF8_BOM = [0xef, 0xbb, 0xbf];

/**
 * True when the bytes read as text: no NUL byte and mostly valid UTF-8
 * in the first 64 KiB. An empty file is text.
 */
export function looksLikeText(bytes: Uint8Array): boolean {
  const sample = bytes.subarray(0, 65536);
  if (sample.length === 0) return true;
  // UTF-16 with its byte-order mark is text, though full of NULs.
  if ((sample[0] === 0xff && sample[1] === 0xfe) || (sample[0] === 0xfe && sample[1] === 0xff)) return true;
  let control = 0;
  for (const byte of sample) {
    if (byte === 0) return false;
    if (byte < 9 || (byte > 13 && byte < 32 && byte !== 27)) control++;
  }
  // Bytes above 127 that are not UTF-8 are a legacy code page (é in
  // Windows-1252), still text; binaries give themselves away by NULs
  // and control bytes.
  return control / sample.length <= 0.02;
}

/** The file's text and the shape to write it back in. */
export function decodeText(bytes: Uint8Array): { text: string; shape: TextShape } {
  let text: string;
  let bom = false;
  if (bytes[0] === 0xff && bytes[1] === 0xfe) text = new TextDecoder("utf-16le").decode(bytes.subarray(2));
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) text = new TextDecoder("utf-16be").decode(bytes.subarray(2));
  else {
    bom = UTF8_BOM.every((byte, i) => bytes[i] === byte);
    const body = bom ? bytes.subarray(3) : bytes;
    const strict = new TextDecoder("utf-8", { fatal: true });
    try {
      text = strict.decode(body);
    } catch {
      // Not UTF-8: Windows-1252, which is what such files mostly are.
      text = new TextDecoder("windows-1252").decode(body);
    }
  }
  const crlf = (text.match(/\r\n/g) ?? []).length;
  const lf = (text.match(/(?<!\r)\n/g) ?? []).length;
  const cr = (text.match(/\r(?!\n)/g) ?? []).length;
  const eol = crlf > lf && crlf >= cr ? "\r\n" : cr > lf ? "\r" : "\n";
  const normal = text.replace(/\r\n?/g, "\n");
  const finalNewline = normal.endsWith("\n");
  return { text: finalNewline ? normal.slice(0, -1) : normal, shape: { eol, bom, finalNewline } };
}

/** The text back as bytes, in the shape it was read in. */
export function encodeText(text: string, shape: TextShape): Uint8Array {
  let body = text.replace(/\r\n?/g, "\n");
  if (shape.finalNewline && !body.endsWith("\n")) body += "\n";
  if (shape.eol !== "\n") body = body.replace(/\n/g, shape.eol);
  const encoded = new TextEncoder().encode(body);
  if (!shape.bom) return encoded;
  const out = new Uint8Array(encoded.length + 3);
  out.set(UTF8_BOM, 0);
  out.set(encoded, 3);
  return out;
}

/** The language a file's name says ("text" for plain text). */
export function languageOfFile(name: string): string {
  return languageFor(name)?.id ?? "text";
}

/** A note holding the file's text: one page named after the file, one code block. */
export function textDoc(text: string, name: string, language = languageOfFile(name)): NoterDoc {
  const doc = emptyDoc(name);
  doc.pages = [newPage(name, [code(text, language)])];
  return doc;
}

/** The text a text note holds: its first code block's (what saving writes back). */
export function textOfDoc(doc: NoterDoc): string | null {
  for (const page of doc.pages) {
    const block = page.blocks.find((entry): entry is CodeBlock => entry.kind === "code");
    if (block) return block.text;
  }
  return null;
}
