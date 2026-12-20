import { heading, list, listItem, paragraph, quote, table, tableRow } from "../shared/document";
import { child, children, parseXml, type XmlElement } from "../shared/xml";
import type { Block, ListBlock, ListStyle, NoterDoc } from "../shared/types";
import { blocksFromNative, headingHtml, InlineBuilder, noteOf, pictureBlock, pictureType, plural, type RunStyle } from "./importcommon";
import { nativeFormat, tryNative } from "./native";
import { unzip } from "./zip";

/**
 * A Word document (.docx) as a note.
 *
 * Reads word/document.xml with styles.xml for which paragraphs are
 * headings, numbering.xml for which lists are bulleted and which
 * numbered, word/_rels for links and pictures, and word/media for the
 * pictures themselves. Headings 1–3 stay themselves (deeper ones become
 * 3, a Title is 1); bold, italic, underline and strike-through survive;
 * tables become table blocks with the first row as the header. Anything
 * it does not know is read for its text and nothing more, and it never
 * throws on an odd part — only on a file that is not a .docx at all.
 *
 * It runs in native code (native/src/importdocx.rs) when the module is
 * there, with the same answer; `readDocxScript` is the script's own.
 */

interface StyleInfo {
  heading: 0 | 1 | 2 | 3;
  quote: boolean;
  numId: string;
  ilvl: number;
  run: RunStyle;
  basedOn: string;
}

interface Context {
  styles: Map<string, StyleInfo>;
  /** numId → level → "bullet" | "ordered". */
  numbering: Map<string, Map<number, ListStyle>>;
  rels: Map<string, { target: string; external: boolean }>;
  media: Map<string, Uint8Array>;
  skippedPictures: number;
}

const decoder = new TextDecoder();

function parse(xml: string | undefined): XmlElement | undefined {
  if (!xml) return undefined;
  try {
    return parseXml(xml);
  } catch {
    return undefined;
  }
}

function on(element: XmlElement | undefined): boolean | undefined {
  if (!element) return undefined;
  const value = (element.attrs.val ?? "true").toLowerCase();
  return !(value === "0" || value === "false" || value === "none" || value === "off");
}

function runStyleOf(rPr: XmlElement | undefined): RunStyle {
  const style: RunStyle = {};
  if (!rPr) return style;
  const bold = on(child(rPr, "b"));
  const italic = on(child(rPr, "i"));
  const underline = on(child(rPr, "u"));
  const strike = on(child(rPr, "strike")) ?? on(child(rPr, "dstrike"));
  if (bold !== undefined) style.bold = bold;
  if (italic !== undefined) style.italic = italic;
  if (underline !== undefined) style.underline = underline;
  if (strike !== undefined) style.strike = strike;
  return style;
}

function headingFromName(name: string): 0 | 1 | 2 | 3 {
  const lower = name.toLowerCase().replace(/\s+/g, " ").trim();
  if (lower === "title") return 1;
  const match = /^heading ?(\d)$/.exec(lower);
  if (match) return Math.min(3, Math.max(1, Number(match[1]))) as 1 | 2 | 3;
  return 0;
}

function readStyles(root: XmlElement | undefined): Map<string, StyleInfo> {
  const styles = new Map<string, StyleInfo>();
  for (const style of children(root, "style")) {
    const id = style.attrs.styleId ?? "";
    if (!id) continue;
    const name = child(style, "name")?.attrs.val ?? id;
    const pPr = child(style, "pPr");
    const numPr = child(pPr, "numPr");
    let level = headingFromName(name) || headingFromName(id.replace(/(\d)$/, " $1"));
    const outline = child(pPr, "outlineLvl")?.attrs.val;
    if (!level && outline !== undefined && /^\d$/.test(outline) && Number(outline) < 9) level = Math.min(3, Number(outline) + 1) as 1 | 2 | 3;
    styles.set(id, {
      heading: level,
      quote: /quote/i.test(name),
      numId: child(numPr, "numId")?.attrs.val ?? "",
      ilvl: Number(child(numPr, "ilvl")?.attrs.val ?? 0) || 0,
      run: runStyleOf(child(style, "rPr")),
      basedOn: child(style, "basedOn")?.attrs.val ?? "",
    });
  }
  return styles;
}

/** A style with what it inherits filled in. */
function resolveStyle(ctx: Context, id: string): StyleInfo | undefined {
  let style = ctx.styles.get(id);
  if (!style) return undefined;
  const seen = new Set([id]);
  let merged: StyleInfo = { ...style, run: { ...style.run } };
  while (style.basedOn && !seen.has(style.basedOn)) {
    seen.add(style.basedOn);
    const parent = ctx.styles.get(style.basedOn);
    if (!parent) break;
    merged = {
      heading: merged.heading || parent.heading,
      quote: merged.quote || parent.quote,
      numId: merged.numId || parent.numId,
      ilvl: merged.numId ? merged.ilvl : parent.ilvl,
      run: { ...parent.run, ...merged.run },
      basedOn: "",
    };
    style = parent;
  }
  return merged;
}

function readNumbering(root: XmlElement | undefined): Map<string, Map<number, ListStyle>> {
  const abstract = new Map<string, Map<number, ListStyle>>();
  for (const entry of children(root, "abstractNum")) {
    const levels = new Map<number, ListStyle>();
    for (const lvl of children(entry, "lvl")) {
      const format = child(lvl, "numFmt")?.attrs.val ?? "bullet";
      levels.set(Number(lvl.attrs.ilvl ?? 0) || 0, format === "bullet" || format === "none" ? "bullet" : "ordered");
    }
    abstract.set(entry.attrs.abstractNumId ?? "", levels);
  }
  const nums = new Map<string, Map<number, ListStyle>>();
  for (const num of children(root, "num")) {
    const levels = abstract.get(child(num, "abstractNumId")?.attrs.val ?? "");
    if (levels) nums.set(num.attrs.numId ?? "", levels);
  }
  return nums;
}

function readRels(root: XmlElement | undefined): Map<string, { target: string; external: boolean }> {
  const rels = new Map<string, { target: string; external: boolean }>();
  for (const rel of children(root, "Relationship")) {
    if (rel.attrs.Id) rels.set(rel.attrs.Id, { target: rel.attrs.Target ?? "", external: rel.attrs.TargetMode === "External" });
  }
  return rels;
}

/** Every element below `element` with this name, in document order. */
function descendants(element: XmlElement, name: string, out: XmlElement[] = []): XmlElement[] {
  for (const entry of element.children) {
    if (entry.name === name) out.push(entry);
    else descendants(entry, name, out);
  }
  return out;
}

/** The picture blocks a drawing or VML picture points at. */
function pictures(ctx: Context, element: XmlElement): Block[] {
  const ids = [
    ...descendants(element, "blip").map((blip) => blip.attrs.embed ?? ""),
    ...descendants(element, "imagedata").map((data) => data.attrs.id ?? ""),
  ].filter(Boolean);
  const alt = descendants(element, "docPr")[0]?.attrs.descr ?? "";
  const blocks: Block[] = [];
  for (const id of ids) {
    const rel = ctx.rels.get(id);
    if (!rel || rel.external) continue;
    const path = rel.target.startsWith("/") ? rel.target.slice(1) : `word/${rel.target.replace(/^\.\//, "")}`;
    const block = pictureBlock(ctx.media.get(path) ?? new Uint8Array(), pictureType(path), alt);
    if (block) blocks.push(block);
    else ctx.skippedPictures += 1;
  }
  return blocks;
}

/** Reads a paragraph's runs into `text`; pictures it holds go to `after`. */
function readInline(ctx: Context, element: XmlElement, text: InlineBuilder, base: RunStyle, after: Block[]): void {
  let inField = false; // between a complex field's begin and separate: its code, not its text
  for (const node of element.children) {
    switch (node.name) {
      case "r": {
        const style: RunStyle = { ...base, ...(resolveStyle(ctx, child(child(node, "rPr"), "rStyle")?.attrs.val ?? "")?.run ?? {}), ...runStyleOf(child(node, "rPr")) };
        for (const part of node.children) {
          if (part.name === "fldChar") {
            const type = part.attrs.fldCharType;
            if (type === "begin") inField = true;
            else if (type === "separate" || type === "end") inField = false;
          } else if (inField) continue;
          else if (part.name === "t") text.add(part.text, style);
          else if (part.name === "tab" || part.name === "ptab") text.add(" ", style);
          else if (part.name === "br" || part.name === "cr") {
            if (part.attrs.type !== "page" && part.attrs.type !== "column") text.lineBreak();
          } else if (part.name === "noBreakHyphen") text.add("-", style);
          else if (part.name === "sym") {
            const code = parseInt(part.attrs.char ?? "", 16);
            if (Number.isFinite(code) && code >= 0x20 && code < 0xf000) text.add(String.fromCodePoint(code), style);
          } else if (part.name === "drawing" || part.name === "pict" || part.name === "object") after.push(...pictures(ctx, part));
        }
        break;
      }
      case "hyperlink": {
        const rel = ctx.rels.get(node.attrs.id ?? "");
        const href = rel?.external ? rel.target : node.attrs.anchor ? undefined : rel?.target;
        readInline(ctx, node, text, href ? { ...base, href } : base, after);
        break;
      }
      case "del":
      case "moveFrom":
      case "pPr":
      case "proofErr":
      case "bookmarkStart":
      case "bookmarkEnd":
        break;
      case "sdt":
        readInline(ctx, child(node, "sdtContent") ?? node, text, base, after);
        break;
      default:
        // ins, smartTag, fldSimple, customXml, moveTo …: what they hold.
        if (node.children.length) readInline(ctx, node, text, base, after);
    }
  }
}

interface ParaRead {
  kind: "heading" | "quote" | "paragraph" | "item";
  level: 0 | 1 | 2 | 3;
  list?: { style: ListStyle; indent: number; numId: string };
  text: InlineBuilder;
  after: Block[];
}

function readParagraph(ctx: Context, p: XmlElement): ParaRead {
  const pPr = child(p, "pPr");
  const style = resolveStyle(ctx, child(pPr, "pStyle")?.attrs.val ?? "");
  const numPr = child(pPr, "numPr");
  const numId = child(numPr, "numId")?.attrs.val ?? style?.numId ?? "";
  const ilvl = Number(child(numPr, "ilvl")?.attrs.val ?? style?.ilvl ?? 0) || 0;
  const text = new InlineBuilder();
  const after: Block[] = [];
  readInline(ctx, p, text, style?.run ?? {}, after);
  if (style?.heading) return { kind: "heading", level: style.heading, text, after };
  if (numId && numId !== "0") {
    const listStyle = ctx.numbering.get(numId)?.get(ilvl) ?? "bullet";
    return { kind: "item", level: 0, list: { style: listStyle, indent: Math.min(3, Math.max(0, ilvl)), numId }, text, after };
  }
  if (style?.quote) return { kind: "quote", level: 0, text, after };
  return { kind: "paragraph", level: 0, text, after };
}

/** A table cell's paragraphs as one piece of rich text, line by line. */
function cellHtml(ctx: Context, cell: XmlElement, after: Block[]): string {
  const lines: string[] = [];
  const walk = (element: XmlElement) => {
    for (const node of element.children) {
      if (node.name === "p") {
        const read = readParagraph(ctx, node);
        after.push(...read.after);
        if (!read.text.empty) lines.push(read.text.html());
      } else if (node.name === "tbl" || node.name === "tr" || node.name === "tc" || node.name === "sdt" || node.name === "sdtContent") walk(node);
    }
  };
  walk(cell);
  return lines.join("<br>");
}

function readTable(ctx: Context, tbl: XmlElement, out: Block[]): void {
  const after: Block[] = [];
  const rows: string[][] = [];
  for (const tr of children(tbl, "tr")) {
    const cells: string[] = [];
    for (const tc of children(tr, "tc")) {
      cells.push(cellHtml(ctx, tc, after));
      // A merged cell spans columns: keep the grid square.
      const span = Number(child(child(tc, "tcPr"), "gridSpan")?.attrs.val ?? 1) || 1;
      for (let i = 1; i < span; i += 1) cells.push("");
    }
    if (cells.length) rows.push(cells);
  }
  if (rows.length) {
    const width = Math.max(...rows.map((row) => row.length));
    const block = table(0, 0, "grid");
    block.rows = rows.map((row) => tableRow([...row, ...Array.from({ length: width - row.length }, () => "")]));
    out.push(block);
  }
  out.push(...after);
}

function readBody(ctx: Context, body: XmlElement): Block[] {
  const out: Block[] = [];
  let open: { block: ListBlock; numId: string } | null = null;
  const walk = (element: XmlElement) => {
    for (const node of element.children) {
      if (node.name === "p") {
        const read = readParagraph(ctx, node);
        if (read.kind === "item" && read.list) {
          if (!open || open.block.style !== read.list.style || (open.numId !== read.list.numId && read.list.indent === 0)) {
            const block = list(read.list.style, []);
            out.push(block);
            open = { block, numId: read.list.numId };
          }
          open.block.items.push(listItem(read.text.html(), read.list.indent));
          out.push(...read.after);
          continue;
        }
        open = null;
        if (read.kind === "heading" && !read.text.empty) out.push(heading(headingHtml(read.text.html()), read.level as 1 | 2 | 3));
        else if (read.kind === "quote" && !read.text.empty) out.push(quote(read.text.html()));
        else if (!read.text.empty) out.push(paragraph(read.text.html()));
        out.push(...read.after);
      } else if (node.name === "tbl") {
        open = null;
        readTable(ctx, node, out);
      } else if (node.name === "sdt") walk(child(node, "sdtContent") ?? node);
      else if (node.name === "customXml" || node.name === "ins" || node.name === "smartTag") walk(node);
    }
  };
  walk(body);
  return out;
}

/** The parts of a .docx: throws only when it is not a zip with a word/document.xml. */
function partsOf(bytes: Uint8Array, name: string): Map<string, Uint8Array> {
  let parts: Map<string, Uint8Array>;
  try {
    parts = unzip(bytes);
  } catch {
    throw new Error(`${name} is not a Word document (.docx).`);
  }
  if (!parts.has("word/document.xml")) throw new Error(`${name} has no word/document.xml; it is not a Word document.`);
  return parts;
}

/**
 * A .docx as a note titled after the file. `notes` collects anything
 * worth telling the reader, such as pictures in a kind the view cannot show.
 */
export function readDocx(bytes: Uint8Array, name: string, notes: string[] = []): NoterDoc {
  const native = nativeFormat("docxImport");
  const json = native ? tryNative(() => native(bytes, name)) : null;
  if (json === null) return readDocxScript(bytes, name, notes);
  const out = blocksFromNative(json);
  notes.push(...out.notes);
  return noteOf(name, out.blocks);
}

export function readDocxScript(bytes: Uint8Array, name: string, notes: string[] = []): NoterDoc {
  const parts = partsOf(bytes, name);
  const text = (path: string) => {
    const data = parts.get(path);
    return data ? decoder.decode(data) : undefined;
  };
  const media = new Map<string, Uint8Array>();
  for (const [path, data] of parts) if (path.startsWith("word/media/")) media.set(path, data);
  const ctx: Context = {
    styles: readStyles(parse(text("word/styles.xml"))),
    numbering: readNumbering(parse(text("word/numbering.xml"))),
    rels: readRels(parse(text("word/_rels/document.xml.rels"))),
    media,
    skippedPictures: 0,
  };
  const root = parse(text("word/document.xml"));
  const body = child(root, "body");
  const blocks = body ? readBody(ctx, body) : [];
  if (ctx.skippedPictures) notes.push(`${plural(ctx.skippedPictures, "picture")} in a format Noter cannot show (EMF, WMF, TIFF) left out`);
  return noteOf(name, blocks);
}
