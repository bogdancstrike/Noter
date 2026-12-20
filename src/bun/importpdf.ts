import { inflateSync } from "node:zlib";
import { divider, list, listItem, paragraph } from "../shared/document";
import { escapeHtml } from "../shared/richtext";
import type { Block, ListBlock, ListStyle, NoterDoc } from "../shared/types";
import { blocksFromNative, noteOf } from "./importcommon";
import { nativeFormat, tryNative } from "./native";

/**
 * A PDF as a note: its text, page by page, as paragraphs, with a divider
 * where one PDF page ends and the next begins.
 *
 * `pdfTextToDoc` builds the note from text already taken out of the PDF
 * (by `pdftotext`, see importfile.ts); `readPdf` takes it out itself
 * with a small built-in reader: it inflates FlateDecode content streams,
 * follows the page tree, and reads the Tj, TJ, ' and " operators through
 * each font's ToUnicode map when there is one. That is enough for most
 * PDFs a word processor writes; a scanned PDF has no text to find.
 *
 * Both run in native code (native/src/importpdf.rs) when the module is
 * there, with the same answer; the `…Script` versions are the script's.
 */

/** Bullets fonts draw from their private-use area (Symbol, Wingdings) read as a plain bullet. */
function tidyLine(line: string): string {
  return line.replace(/[\ue000-\uf8ff]/g, "\u2022").replace(/\s+/g, " ").trim();
}

const BULLET = /^(?:[\u2022\u25aa\u25e6\u25cf\u2023\u2043\u00b7]\s*|[*\u2013-]\s+)(?=\S)/;
const NUMBERED = /^(\d{1,3}|[a-z])[.)]\s+/i;

/**
 * Paragraphs from one page of plain text. PDFs keep lines, not
 * paragraphs, so they are rebuilt: a blank line ends one, and so does a
 * line well short of the page's usual width (a heading, the last line
 * of a paragraph) or a line before a bullet or a number.
 */
export function pageParagraphs(text: string): string[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n").map(tidyLine);
  const lengths = lines.filter(Boolean).map((line) => line.length).sort((a, b) => a - b);
  const usual = lengths[Math.floor(lengths.length * 0.9)] ?? 0;
  const out: string[] = [];
  let current = "";
  const close = () => {
    if (current) out.push(current);
    current = "";
  };
  lines.forEach((line, i) => {
    if (!line) return close();
    if (BULLET.test(line) || NUMBERED.test(line)) close();
    // A word split at the end of a line comes back together.
    current = !current ? line : /[a-z]-$/i.test(current) ? current.slice(0, -1) + line : `${current} ${line}`;
    const next = lines[i + 1] ?? "";
    // Short lines all round (a list, a poem, a form) are each their own.
    if (usual < 15 || line.length < usual * 0.7) close();
    else if (next && (BULLET.test(next) || NUMBERED.test(next))) close();
  });
  close();
  return out;
}

/** A note from the text of each page; lines starting with a bullet or a number become list items. */
export function pdfTextToDoc(pages: string[], name: string): NoterDoc {
  const native = nativeFormat("pdfTextImport");
  // A lone surrogate would not survive the trip; the script keeps it.
  if (!native || !pages.every((page) => page.isWellFormed())) return pdfTextToDocScript(pages, name);
  return noteOf(name, blocksFromNative(native(pages)).blocks);
}

export function pdfTextToDocScript(pages: string[], name: string): NoterDoc {
  const blocks: Block[] = [];
  let open: ListBlock | null = null;
  for (const page of pages) {
    const paras = pageParagraphs(page);
    if (!paras.length) continue;
    if (blocks.length) {
      blocks.push(divider());
      open = null;
    }
    for (const text of paras) {
      const style: ListStyle | null = BULLET.test(text) ? "bullet" : NUMBERED.test(text) ? "ordered" : null;
      if (!style) {
        open = null;
        blocks.push(paragraph(escapeHtml(text)));
        continue;
      }
      if (!open || open.style !== style) {
        open = list(style, []);
        blocks.push(open);
      }
      open.items.push(listItem(escapeHtml(text.replace(style === "bullet" ? BULLET : NUMBERED, ""))));
    }
  }
  return noteOf(name, blocks);
}

/** `pdftotext` output: pages end in a form feed. */
export function splitPdftotext(output: string): string[] {
  const pages = output.split("\f");
  if (pages.length > 1 && !pages[pages.length - 1]!.trim()) pages.pop();
  return pages;
}

/** The built-in reader: a note from a PDF's own bytes. Throws when it finds no text. */
export function readPdf(bytes: Uint8Array, name: string): NoterDoc {
  const native = nativeFormat("pdfImport");
  const json = native ? tryNative(() => native(bytes, name)) : null;
  return json === null ? readPdfScript(bytes, name) : noteOf(name, blocksFromNative(json).blocks);
}

export function readPdfScript(bytes: Uint8Array, name: string): NoterDoc {
  const pages = extractPdfText(bytes);
  if (!pages.some((page) => page.trim())) {
    throw new Error(`No text could be read from ${name}. It may be scanned pictures, or use fonts this reader does not know; installing pdftotext (poppler-utils) helps.`);
  }
  return pdfTextToDocScript(pages, name);
}

/* ------------------------------------------------------------------ *
 * The objects
 * ------------------------------------------------------------------ */

interface PdfObject {
  /** The object's text before any stream: its dictionary or value. */
  head: string;
  stream: Uint8Array | null;
}

/** Bytes as text, one char per byte. (TextDecoder's "latin1" is really windows-1252, which moves 0x80–0x9f.) */
const latin1 = { decode: (bytes: Uint8Array): string => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("latin1") };

function decodeStream(head: string, raw: Uint8Array): Uint8Array {
  if (!/\/Filter/.test(head)) return raw;
  // Only Flate: anything else (DCT pictures, LZW, …) is not text we can read.
  if (!/\/FlateDecode/.test(head) || /\/(LZWDecode|DCTDecode|JBIG2Decode|CCITTFaxDecode|JPXDecode)/.test(head)) return new Uint8Array();
  try {
    return new Uint8Array(inflateSync(raw));
  } catch {
    try {
      // A stream cut short still inflates up to where it broke.
      return new Uint8Array(inflateSync(raw, { finishFlush: 2 /* Z_SYNC_FLUSH */ }));
    } catch {
      return new Uint8Array();
    }
  }
}

function readObjects(bytes: Uint8Array): Map<number, PdfObject> {
  const text = latin1.decode(bytes);
  const objects = new Map<number, PdfObject>();
  const pattern = /(\d+)\s+(\d+)\s+obj\b/g;
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    const start = match.index + match[0].length;
    const end = text.indexOf("endobj", start);
    const body = text.slice(start, end < 0 ? undefined : end);
    const streamAt = /stream\r?\n/.exec(body);
    let head = body;
    let stream: Uint8Array | null = null;
    if (streamAt && body.slice(0, streamAt.index).includes("<<")) {
      head = body.slice(0, streamAt.index);
      const from = start + streamAt.index + streamAt[0].length;
      const lengthMatch = /\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(head);
      let to = lengthMatch ? from + Number(lengthMatch[1]) : -1;
      if (to < from || to > bytes.length || !/^\s*endstream/.test(text.slice(to, to + 20))) {
        to = text.indexOf("endstream", from);
        if (to < 0) to = bytes.length;
        while (to > from && (text[to - 1] === "\n" || text[to - 1] === "\r")) to -= 1;
      }
      stream = decodeStream(head, bytes.subarray(from, to));
    }
    // Later objects with the same number are updates and win.
    objects.set(Number(match[1]), { head, stream });
    if (end > 0) pattern.lastIndex = end;
  }
  // Objects packed into object streams (PDF 1.5 and later).
  for (const object of [...objects.values()]) {
    if (!/\/Type\s*\/ObjStm/.test(object.head) || !object.stream) continue;
    const content = latin1.decode(object.stream);
    const first = Number(/\/First\s+(\d+)/.exec(object.head)?.[1] ?? 0);
    const numbers = content.slice(0, first).trim().split(/\s+/).map(Number);
    for (let k = 0; k + 1 < numbers.length; k += 2) {
      const from = first + numbers[k + 1]!;
      const to = k + 3 < numbers.length ? first + numbers[k + 3]! : content.length;
      if (!objects.has(numbers[k]!)) objects.set(numbers[k]!, { head: content.slice(from, to), stream: null });
    }
  }
  return objects;
}

function refs(value: string): number[] {
  return [...value.matchAll(/(\d+)\s+\d+\s+R/g)].map((m) => Number(m[1]));
}

/** The value after `/Key` in a dictionary's text: a reference, an array or an inline dictionary. */
function entry(head: string, key: string): string {
  const at = new RegExp(`/${key}(?![A-Za-z])\\s*`).exec(head);
  if (!at) return "";
  const rest = head.slice(at.index + at[0].length);
  if (rest.startsWith("<<")) return balanced(rest, "<<", ">>");
  if (rest.startsWith("[")) return balanced(rest, "[", "]");
  return /^(\d+\s+\d+\s+R|\/[^\s/<>[\]()]+|[^\s/<>[\]]+)/.exec(rest)?.[0] ?? "";
}

function balanced(text: string, open: string, close: string): string {
  let depth = 0;
  for (let i = 0; i < text.length; ) {
    if (text.startsWith(open, i)) {
      depth += 1;
      i += open.length;
    } else if (text.startsWith(close, i)) {
      depth -= 1;
      i += close.length;
      if (depth === 0) return text.slice(0, i);
    } else i += 1;
  }
  return text;
}

/** A dictionary given inline or by reference. */
function dict(objects: Map<number, PdfObject>, value: string): string {
  if (value.startsWith("<<")) return value;
  const ref = refs(value)[0];
  return ref !== undefined ? (objects.get(ref)?.head ?? "") : "";
}

/** The pages in order: down the page tree from the catalog, or every page object when there is no tree to follow. */
function pagesOf(objects: Map<number, PdfObject>): number[] {
  const catalog = [...objects.entries()].find(([, object]) => /\/Type\s*\/Catalog/.test(object.head));
  const root = catalog ? refs(entry(catalog[1].head, "Pages"))[0] : undefined;
  const found: number[] = [];
  const seen = new Set<number>();
  const walk = (id: number) => {
    if (seen.has(id)) return;
    seen.add(id);
    const head = objects.get(id)?.head ?? "";
    if (/\/Type\s*\/Pages/.test(head)) for (const kid of refs(entry(head, "Kids"))) walk(kid);
    else if (/\/Type\s*\/Page\b/.test(head)) found.push(id);
  };
  if (root !== undefined) walk(root);
  if (found.length) return found;
  return [...objects.entries()]
    .filter(([, object]) => /\/Type\s*\/Page\b/.test(object.head))
    .map(([id]) => id)
    .sort((a, b) => a - b);
}

/* ------------------------------------------------------------------ *
 * Fonts
 * ------------------------------------------------------------------ */

interface Font {
  /** Code → text, from the font's ToUnicode map. */
  map: Map<number, string> | null;
  /** Bytes per character code: 2 for Identity-H and other two-byte CMaps. */
  width: 1 | 2;
}

function hexValue(hex: string): number {
  return parseInt(hex || "0", 16);
}

function hexText(hex: string): string {
  let out = "";
  for (let i = 0; i + 3 < hex.length + 0; i += 4) out += String.fromCharCode(parseInt(hex.slice(i, i + 4), 16));
  if (hex.length % 4) out += String.fromCharCode(parseInt(hex.slice(hex.length - (hex.length % 4)), 16));
  return out;
}

export function parseToUnicode(cmap: string): { map: Map<number, string>; width: 1 | 2 } {
  const map = new Map<number, string>();
  let width: 1 | 2 = 1;
  const space = /begincodespacerange\s*<([0-9a-f]+)>/i.exec(cmap);
  if (space && space[1]!.length >= 4) width = 2;
  for (const section of cmap.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const m of section[1]!.matchAll(/<([0-9a-f]+)>\s*<([0-9a-f]*)>/gi)) {
      if (m[1]!.length >= 4) width = 2;
      map.set(hexValue(m[1]!), hexText(m[2]!));
    }
  }
  for (const section of cmap.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const m of section[1]!.matchAll(/<([0-9a-f]+)>\s*<([0-9a-f]+)>\s*(<[0-9a-f]*>|\[[^\]]*\])/gi)) {
      if (m[1]!.length >= 4) width = 2;
      const lo = hexValue(m[1]!);
      const hi = Math.min(hexValue(m[2]!), lo + 65535);
      const target = m[3]!;
      if (target.startsWith("[")) {
        const items = [...target.matchAll(/<([0-9a-f]*)>/gi)].map((x) => hexText(x[1]!));
        items.forEach((value, k) => map.set(lo + k, value));
      } else {
        const base = target.slice(1, -1);
        const prefix = hexText(base.slice(0, -4));
        const last = hexValue(base.slice(-4));
        for (let code = lo; code <= hi; code += 1) map.set(code, prefix + String.fromCharCode(last + (code - lo)));
      }
    }
  }
  return { map, width };
}

/** The fonts a page names, by resource name. */
function fontsOf(objects: Map<number, PdfObject>, page: string): Map<string, Font> {
  const fonts = new Map<string, Font>();
  // Resources may be inherited from a parent Pages node.
  let resources = entry(page, "Resources");
  let parent = refs(entry(page, "Parent"))[0];
  for (let hops = 0; !resources && parent !== undefined && hops < 20; hops += 1) {
    const head = objects.get(parent)?.head ?? "";
    resources = entry(head, "Resources");
    parent = refs(entry(head, "Parent"))[0];
  }
  const fontDict = dict(objects, entry(dict(objects, resources), "Font"));
  for (const m of fontDict.matchAll(/\/([^\s/<>[\]()]+)\s+(\d+)\s+\d+\s+R/g)) {
    const head = objects.get(Number(m[2]))?.head ?? "";
    const toUnicode = refs(entry(head, "ToUnicode"))[0];
    const stream = toUnicode !== undefined ? objects.get(toUnicode)?.stream : null;
    const identity = /Identity-H|Identity-V/.test(entry(head, "Encoding")) || /\/Type0/.test(head);
    if (stream?.length) {
      const parsed = parseToUnicode(latin1.decode(stream));
      fonts.set(m[1]!, { map: parsed.map, width: identity ? 2 : parsed.width });
    } else fonts.set(m[1]!, { map: null, width: identity ? 2 : 1 });
  }
  return fonts;
}

/** WinAnsi's characters 0x80–0x9f, the ones that differ from Latin-1. */
const WIN_ANSI = new TextDecoder("windows-1252");

function decodeShown(raw: string, font: Font | undefined): string {
  if (font?.map) {
    let out = "";
    const step = font.width;
    for (let i = 0; i + step - 1 < raw.length; i += step) {
      const code = step === 2 ? (raw.charCodeAt(i) << 8) | raw.charCodeAt(i + 1) : raw.charCodeAt(i);
      out += font.map.get(code) ?? (step === 1 ? raw[i]! : "");
    }
    return out;
  }
  if (font?.width === 2) return ""; // two-byte codes with no map: glyph ids, not text
  return WIN_ANSI.decode(Uint8Array.from(raw, (c) => c.charCodeAt(0) & 0xff));
}

/* ------------------------------------------------------------------ *
 * Content streams
 * ------------------------------------------------------------------ */

type Token = { type: "str"; value: string } | { type: "num"; value: number } | { type: "name"; value: string } | { type: "op"; value: string } | { type: "array"; value: Token[] };

function readLiteral(text: string, at: number): [string, number] {
  let depth = 1;
  let out = "";
  let i = at + 1;
  while (i < text.length && depth > 0) {
    const ch = text[i]!;
    if (ch === "\\") {
      const next = text[i + 1] ?? "";
      const escapes: Record<string, string> = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", "(": "(", ")": ")", "\\": "\\" };
      if (next in escapes) {
        out += escapes[next];
        i += 2;
      } else if (/[0-7]/.test(next)) {
        const octal = /^[0-7]{1,3}/.exec(text.slice(i + 1, i + 4))![0];
        out += String.fromCharCode(parseInt(octal, 8) & 0xff);
        i += 1 + octal.length;
      } else if (next === "\r" || next === "\n") {
        i += next === "\r" && text[i + 2] === "\n" ? 3 : 2;
      } else {
        out += next;
        i += 2;
      }
      continue;
    }
    if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0) break;
    }
    out += ch;
    i += 1;
  }
  return [out, i + 1];
}

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  const stack: Token[][] = [tokens];
  const push = (token: Token) => stack[stack.length - 1]!.push(token);
  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    if (/\s/.test(ch)) i += 1;
    else if (ch === "%") {
      while (i < text.length && text[i] !== "\n" && text[i] !== "\r") i += 1;
    } else if (ch === "(") {
      const [value, next] = readLiteral(text, i);
      push({ type: "str", value });
      i = next;
    } else if (ch === "<" && text[i + 1] === "<") {
      // An inline dictionary (marked content properties): skip it whole.
      i += balanced(text.slice(i), "<<", ">>").length;
    } else if (ch === "<") {
      const end = text.indexOf(">", i);
      let hex = text.slice(i + 1, end < 0 ? text.length : end).replace(/\s+/g, "");
      if (hex.length % 2) hex += "0";
      let value = "";
      for (let k = 0; k < hex.length; k += 2) value += String.fromCharCode(parseInt(hex.slice(k, k + 2), 16));
      push({ type: "str", value });
      i = end < 0 ? text.length : end + 1;
    } else if (ch === "[") {
      const array: Token[] = [];
      push({ type: "array", value: array });
      stack.push(array);
      i += 1;
    } else if (ch === "]") {
      if (stack.length > 1) stack.pop();
      i += 1;
    } else if (ch === "/") {
      const m = /^\/[^\s/<>[\]()%{}]*/.exec(text.slice(i, i + 128))!;
      push({ type: "name", value: m[0].slice(1) });
      i += m[0].length;
    } else if (/[-+.\d]/.test(ch)) {
      const m = /^[-+]?(\d+\.?\d*|\.\d+)/.exec(text.slice(i, i + 32));
      if (m) {
        push({ type: "num", value: Number(m[0]) });
        i += m[0].length;
      } else i += 1;
    } else {
      const m = /^[^\s/<>[\]()%{}]+/.exec(text.slice(i, i + 32));
      const op = m?.[0] ?? ch;
      // Inline pictures: their bytes are not tokens.
      if (op === "ID") {
        const end = text.indexOf("EI", i + 2);
        i = end < 0 ? text.length : end + 2;
        continue;
      }
      if (stack.length === 1) push({ type: "op", value: op });
      i += op.length;
    }
  }
  return tokens;
}

/** The text of one content stream, its lines broken where the text moves down. */
export function contentText(content: string, fonts: Map<string, Font> = new Map()): string {
  const tokens = tokenize(content);
  let out = "";
  let operands: Token[] = [];
  let font: Font | undefined;
  let lineY: number | null = null;
  let leading = 0;
  let lastGap = 0;
  const show = (raw: string) => {
    out += decodeShown(raw, font);
  };
  const moveTo = (y: number) => {
    if (lineY !== null && Math.abs(y - lineY) > 0.5) {
      const gap = Math.abs(y - lineY);
      // A gap well beyond the usual line spacing is a new paragraph.
      out += lastGap && gap > lastGap * 1.6 ? "\n\n" : "\n";
      if (!lastGap || gap < lastGap * 1.6) lastGap = gap;
    }
    lineY = y;
  };
  let tlY = 0; // the text line matrix's y, for Td and T*
  for (const token of tokens) {
    if (token.type !== "op") {
      operands.push(token);
      continue;
    }
    const nums = operands.filter((t): t is { type: "num"; value: number } => t.type === "num").map((t) => t.value);
    switch (token.value) {
      case "BT":
        tlY = 0;
        break;
      case "ET":
        break;
      case "Tf": {
        const fname = operands.find((t) => t.type === "name");
        font = fname ? fonts.get(fname.value as string) : undefined;
        break;
      }
      case "TL":
        leading = nums[0] ?? leading;
        break;
      case "Td":
      case "TD":
        if (token.value === "TD") leading = -(nums[1] ?? 0);
        tlY += nums[1] ?? 0;
        if (nums[1]) moveTo(tlY);
        else if ((nums[0] ?? 0) > 0 && out && !/\s$/.test(out)) out += " ";
        break;
      case "Tm":
        tlY = nums[5] ?? tlY;
        moveTo(tlY);
        break;
      case "T*":
        tlY -= leading || 12;
        moveTo(tlY);
        break;
      case "Tj":
        for (const t of operands) if (t.type === "str") show(t.value);
        break;
      case "'":
      case '"':
        tlY -= leading || 12;
        moveTo(tlY);
        for (const t of operands) if (t.type === "str") show(t.value);
        break;
      case "TJ":
        for (const t of operands) {
          if (t.type !== "array") continue;
          for (const item of t.value) {
            if (item.type === "str") show(item.value);
            else if (item.type === "num" && item.value < -180 && !/\s$/.test(out)) out += " ";
          }
        }
        break;
    }
    operands = [];
  }
  return out;
}

/** The text of every page of a PDF, as far as the built-in reader can tell. */
export function extractPdfText(bytes: Uint8Array): string[] {
  const head = latin1.decode(bytes.subarray(0, 1024));
  if (!head.includes("%PDF")) throw new Error("This is not a PDF file.");
  if (/\/Encrypt\s/.test(latin1.decode(bytes.subarray(Math.max(0, bytes.length - 4096))))) {
    throw new Error("This PDF is encrypted.");
  }
  const objects = readObjects(bytes);
  return pagesOf(objects).map((id) => {
    const page = objects.get(id)?.head ?? "";
    const fonts = fontsOf(objects, page);
    return refs(entry(page, "Contents"))
      .map((ref) => objects.get(ref)?.stream)
      .filter((stream): stream is Uint8Array => !!stream?.length)
      .map((stream) => contentText(latin1.decode(stream), fonts))
      .join("\n");
  });
}
