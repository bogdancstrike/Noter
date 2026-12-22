import { findBlock, tableRow } from "./document";
import { baseText, hiddenText, printLimit, runBase } from "./bases";
import { embedPlainLines, embedText, pageTrail } from "./embeds";
import { kindBlockText, kindFormat, kindLabel, type WordParts } from "./pluginblocks";
import { renderDiagram } from "./render";
import { sanitizeHtml, TEXT_COLOURS } from "./richtext";
import { renderSequence } from "./sequence";
import { graphSvg } from "./graphsvg";
import { cardDone, columnCards } from "./kanban";
import type {
  CommentThread,
  Block,
  ContentsBlock,
  CoverBlock,
  DocPage,
  ImageBlock,
  ListBlock,
  NoterDoc,
  PageSize,
  PrintSetup,
  ProjectBlock,
  TableBlock,
  TimelineBar,
  TimelineBlock,
} from "./types";
import { fromBase64 } from "./recolour";

/** One part of a zip (an Office file): native/src/zip.rs packs them. */
export interface ZipEntry {
  name: string;
  data: Uint8Array | string;
}

/**
 * Word export.
 *
 * The PDF is the printed note; this is the note as something to keep
 * editing somewhere else. So rather than a picture of each page, every
 * block becomes what Word itself would have made of it: headings that
 * fill the navigation pane, real lists and tables, a contents page whose
 * numbers Word works out, and one section per page so each keeps its
 * orientation and its running head. Drawings go in as pictures — SVG,
 * with a PNG beside it for anything that cannot draw SVG.
 *
 * Measurements follow the print stylesheet in `serialize.ts`, in the
 * units Word wants: twips (1/20 pt) for the page, half-points for type
 * and EMUs for pictures.
 */

export interface DocxOptions {
  /**
   * PNG data URIs by block id: the fallback for a drawing or SVG
   * picture, or the only copy of a picture Word cannot read (WebP,
   * AVIF). The view draws these, since it is the side with a canvas.
   */
  rasters?: Record<string, string>;
  /** An export preset's look, as far as Word styles carry it (see exportPresetDocxStyle). */
  style?: DocxStyle;
}

/**
 * What an export preset changes in a Word file beyond the print setup:
 * the heading font and colour, and three-slot running heads and footers
 * whose {page} and {pages} become Word's PAGE and NUMPAGES fields. The
 * static tokens ({title}, {date}…) arrive already filled in.
 */
export interface DocxStyle {
  headingFont?: string;
  /** #rrggbb */
  headingColor?: string;
  header?: { left: string; centre: string; right: string };
  footer?: { left: string; centre: string; right: string };
}

/** The Callout plugin's kinds (src/plugins/callout): the bar's colour, the wash behind, the default title. */
const CALLOUT_TONES: Record<string, { bar: string; wash: string; label: string }> = {
  note: { bar: "2563EB", wash: "EFF6FF", label: "Note" },
  tip: { bar: "16A34A", wash: "F0FDF4", label: "Tip" },
  warning: { bar: "D97706", wash: "FFFBEB", label: "Warning" },
  danger: { bar: "DC2626", wash: "FEF2F2", label: "Danger" },
};

/* ------------------------------------------------------------------ *
 * Units and small helpers
 * ------------------------------------------------------------------ */

const TWIPS_PER_MM = 1440 / 25.4;
const TWIPS_PER_PX = 15;
const EMU_PER_TWIP = 635;
const EMU_PER_PX = 9525;

const PAPER: Record<PageSize, [number, number]> = {
  A4: [11906, 16838],
  A5: [8391, 11906],
  Letter: [12240, 15840],
  Legal: [12240, 20160],
};

const MONO = "Consolas";
const LINE = "E5E7EB";
const DIM = "6B7280";

function xml(value: string): string {
  return value
    // Characters XML 1.0 cannot carry at all.
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const NAMED: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  laquo: "«",
  raquo: "»",
  copy: "©",
  reg: "®",
  trade: "™",
  middot: "·",
  bull: "•",
  rarr: "→",
  larr: "←",
};

function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] === "#") {
      const point = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(point) && point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : whole;
    }
    return NAMED[code.toLowerCase()] ?? whole;
  });
}

/** `#abc` or `#aabbcc` as Word's six digits; anything else is the fallback. */
function hex(value: string | undefined, fallback: string): string {
  const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec((value ?? "").trim());
  if (!match) return fallback;
  const digits = match[1]!;
  return (digits.length === 3 ? digits.replace(/./g, "$&$&") : digits).toUpperCase();
}

/** The first real family in a CSS stack: Word takes one name, not a list. */
function firstFont(stack: string): string {
  const generic = new Set(["system-ui", "-apple-system", "blinkmacsystemfont", "sans-serif", "serif", "monospace", "ui-sans-serif", "ui-serif", "ui-monospace"]);
  for (const part of stack.split(",")) {
    const name = part.trim().replace(/^['"]|['"]$/g, "");
    if (name && !generic.has(name.toLowerCase())) return name;
  }
  return "Calibri";
}

function halfPoints(pt: number): number {
  return Math.max(2, Math.round(pt * 2));
}

/* ------------------------------------------------------------------ *
 * Pictures
 * ------------------------------------------------------------------ */

interface Picture {
  bytes: Uint8Array;
  ext: "png" | "jpeg" | "gif" | "bmp" | "svg";
}

function fromDataUri(src: string): Picture | null {
  const match = /^data:([^;,]+)(;base64)?,(.*)$/s.exec(src);
  if (!match) return null;
  const mime = match[1]!.toLowerCase();
  const body = match[3]!;
  const bytes = match[2]
    ? fromBase64(body)
    : new TextEncoder().encode(decodeURIComponent(body));
  const ext =
    mime === "image/png"
      ? "png"
      : mime === "image/jpeg" || mime === "image/jpg"
        ? "jpeg"
        : mime === "image/gif"
          ? "gif"
          : mime === "image/bmp"
            ? "bmp"
            : mime === "image/svg+xml"
              ? "svg"
              : null;
  return ext ? { bytes, ext } : null;
}

/** Pixel size read from the file's own header, for the aspect ratio. */
export function pictureSize(picture: Picture): { width: number; height: number } | null {
  const b = picture.bytes;
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  try {
    switch (picture.ext) {
      case "png":
        return { width: view.getUint32(16), height: view.getUint32(20) };
      case "gif":
        return { width: view.getUint16(6, true), height: view.getUint16(8, true) };
      case "bmp":
        return { width: view.getInt32(18, true), height: Math.abs(view.getInt32(22, true)) };
      case "jpeg": {
        let at = 2;
        while (at + 9 < b.length) {
          if (b[at] !== 0xff) return null;
          const marker = b[at + 1]!;
          const length = view.getUint16(at + 2);
          // Any start-of-frame but the DHT/JPG/DAC markers that share the range.
          if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
            return { width: view.getUint16(at + 7), height: view.getUint16(at + 5) };
          }
          at += 2 + length;
        }
        return null;
      }
      case "svg": {
        const head = new TextDecoder().decode(b.subarray(0, 4096));
        const tag = /<svg\b[^>]*>/i.exec(head)?.[0] ?? "";
        const width = parseFloat(/\swidth="([\d.]+)(px)?"/.exec(tag)?.[1] ?? "");
        const height = parseFloat(/\sheight="([\d.]+)(px)?"/.exec(tag)?.[1] ?? "");
        if (width > 0 && height > 0) return { width, height };
        const box = /viewBox="[\d.\s-]*?([\d.]+)\s+([\d.]+)"/.exec(tag);
        return box ? { width: parseFloat(box[1]!), height: parseFloat(box[2]!) } : null;
      }
    }
  } catch {
    return null;
  }
}

/** A transparent pixel: the fallback when the view could not draw one. */
const BLANK_PNG = fromBase64("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==");

/* ------------------------------------------------------------------ *
 * Inline text
 *
 * The rich text is already sanitized down to a handful of tags, so a
 * flat walk with a style stack covers all of it. `span.para` and
 * `span.indent` are lines of their own, which Word can only express as
 * separate paragraphs — so the walk hands back segments, not one run.
 * ------------------------------------------------------------------ */

interface RunStyle {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  caps?: boolean;
  mono?: boolean;
  /** Points; unset leaves it to the paragraph. */
  size?: number;
  color?: string;
  shade?: string;
  highlight?: boolean;
  vert?: "superscript" | "subscript";
  href?: string;
}

interface Segment {
  indent: boolean;
  runs: string[];
}

const COLOURS = new Map(TEXT_COLOURS.map((colour) => [colour.id, colour]));

const BADGE_INK: Record<string, string> = {
  "badge-blue": "1E40AF",
  "badge-green": "065F46",
  "badge-amber": "92400E",
  "badge-red": "991B1B",
  "badge-grey": "374151",
};

function runProps(style: RunStyle): string {
  const out: string[] = [];
  if (style.href) out.push(`<w:rStyle w:val="Hyperlink"/>`);
  if (style.mono) out.push(`<w:rFonts w:ascii="${MONO}" w:hAnsi="${MONO}" w:cs="${MONO}"/>`);
  if (style.bold) out.push(`<w:b/><w:bCs/>`);
  if (style.italic) out.push(`<w:i/><w:iCs/>`);
  if (style.caps) out.push(`<w:caps/>`);
  if (style.strike) out.push(`<w:strike/>`);
  if (style.color) out.push(`<w:color w:val="${style.color}"/>`);
  if (style.size) out.push(`<w:sz w:val="${halfPoints(style.size)}"/><w:szCs w:val="${halfPoints(style.size)}"/>`);
  if (style.highlight) out.push(`<w:highlight w:val="yellow"/>`);
  if (style.underline) out.push(`<w:u w:val="single"/>`);
  if (style.shade) out.push(`<w:shd w:val="clear" w:color="auto" w:fill="${style.shade}"/>`);
  if (style.vert) out.push(`<w:vertAlign w:val="${style.vert}"/>`);
  return out.length ? `<w:rPr>${out.join("")}</w:rPr>` : "";
}

function textRun(text: string, style: RunStyle = {}): string {
  if (!text) return "";
  const parts = text.split("\t");
  const body = parts
    .map((part, index) => (index ? "<w:tab/>" : "") + (part ? `<w:t xml:space="preserve">${xml(part)}</w:t>` : ""))
    .join("");
  return `<w:r>${runProps(style)}${body}</w:r>`;
}

/** A line of a comment as runs: its **bold** and *italic* as Word's, everything else as it was typed. */
function commentRuns(line: string): string {
  let out = "";
  let at = 0;
  for (const match of line.matchAll(/\*\*([^*]+)\*\*|(?<!\*)\*([^*]+)\*(?!\*)/g)) {
    out += textRun(line.slice(at, match.index)) + (match[1] ? textRun(match[1], { bold: true }) : textRun(match[2]!, { italic: true }));
    at = match.index + match[0].length;
  }
  return out + textRun(line.slice(at));
}

/* ------------------------------------------------------------------ *
 * Paragraph properties, written in the order the schema insists on
 * ------------------------------------------------------------------ */

interface PPr {
  style?: string;
  keepNext?: boolean;
  keepLines?: boolean;
  num?: { id: number; level: number };
  border?: string;
  shade?: string;
  tabs?: string;
  before?: number;
  after?: number;
  /** 240ths of a line, or exact twips with `lineExact`. */
  line?: number;
  lineExact?: boolean;
  left?: number;
  right?: number;
  hanging?: number;
  align?: "left" | "center" | "right" | "both";
  runSize?: number;
  sectPr?: string;
}

function pPr(p: PPr): string {
  const out: string[] = [];
  if (p.style) out.push(`<w:pStyle w:val="${p.style}"/>`);
  if (p.keepNext) out.push(`<w:keepNext/>`);
  if (p.keepLines) out.push(`<w:keepLines/>`);
  if (p.num) out.push(`<w:numPr><w:ilvl w:val="${p.num.level}"/><w:numId w:val="${p.num.id}"/></w:numPr>`);
  if (p.border) out.push(`<w:pBdr>${p.border}</w:pBdr>`);
  if (p.shade) out.push(`<w:shd w:val="clear" w:color="auto" w:fill="${p.shade}"/>`);
  if (p.tabs) out.push(`<w:tabs>${p.tabs}</w:tabs>`);
  if (p.before !== undefined || p.after !== undefined || p.line !== undefined) {
    out.push(
      `<w:spacing` +
        (p.before !== undefined ? ` w:before="${Math.round(p.before)}"` : "") +
        (p.after !== undefined ? ` w:after="${Math.round(p.after)}"` : "") +
        (p.line !== undefined ? ` w:line="${Math.round(p.line)}" w:lineRule="${p.lineExact ? "exact" : "auto"}"` : "") +
        `/>`,
    );
  }
  if (p.left !== undefined || p.right !== undefined || p.hanging !== undefined) {
    out.push(
      `<w:ind` +
        (p.left !== undefined ? ` w:left="${Math.round(p.left)}"` : "") +
        (p.right !== undefined ? ` w:right="${Math.round(p.right)}"` : "") +
        (p.hanging !== undefined ? ` w:hanging="${Math.round(p.hanging)}"` : "") +
        `/>`,
    );
  }
  if (p.align) out.push(`<w:jc w:val="${p.align}"/>`);
  if (p.runSize) out.push(`<w:rPr><w:sz w:val="${halfPoints(p.runSize)}"/></w:rPr>`);
  if (p.sectPr) out.push(p.sectPr);
  return out.length ? `<w:pPr>${out.join("")}</w:pPr>` : "";
}

function border(side: "top" | "left" | "bottom" | "right", color: string, eighths = 4, space = 4): string {
  return `<w:${side} w:val="single" w:sz="${eighths}" w:space="${space}" w:color="${color}"/>`;
}

function cellBorders(sides: Partial<Record<"top" | "left" | "bottom" | "right", string>>): string {
  const out = (["top", "left", "bottom", "right"] as const)
    .map((side) =>
      sides[side]
        ? `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="${sides[side]}"/>`
        : `<w:${side} w:val="nil"/>`,
    )
    .join("");
  return `<w:tcBorders>${out}</w:tcBorders>`;
}

/* ------------------------------------------------------------------ *
 * The writer
 * ------------------------------------------------------------------ */

interface Section {
  width: number;
  height: number;
  landscape: boolean;
  /** The text column, in twips. */
  textWidth: number;
  textHeight: number;
}

/** A header or footer slot: text runs, with {page} and {pages} as PAGE and NUMPAGES fields. */
function slotRuns(template: string, style: RunStyle): string {
  const grey = runProps(style);
  return template
    .split(/(\{page\}|\{pages\})/)
    .filter(Boolean)
    .map((piece) => {
      if (piece !== "{page}" && piece !== "{pages}") return textRun(piece, style);
      const field = piece === "{page}" ? "PAGE" : "NUMPAGES";
      return (
        `<w:r>${grey}<w:fldChar w:fldCharType="begin"/></w:r>` +
        `<w:r>${grey}<w:instrText xml:space="preserve"> ${field} </w:instrText></w:r>` +
        `<w:r>${grey}<w:fldChar w:fldCharType="separate"/></w:r>` +
        `<w:r>${grey}<w:t>1</w:t></w:r>` +
        `<w:r>${grey}<w:fldChar w:fldCharType="end"/></w:r>`
      );
    })
    .join("");
}

class DocxWriter {
  private readonly print: PrintSetup;
  private readonly base: number;
  private readonly accent: string;
  private readonly rasters: Record<string, string>;
  private readonly style: DocxStyle;

  private readonly rels: string[] = [];
  private readonly media: ZipEntry[] = [];
  private relCount = 0;
  private drawingCount = 0;
  private bookmarkCount = 0;
  private readonly bookmarks = new Map<string, string>();
  private pendingBookmarks: string[] = [];
  /** Extra `w:num` entries: one per ordered list, so each counts from 1. */
  private readonly nums: string[] = [];
  private numCount = 1; // 1 is the shared bullet instance
  usesPageRefs = false;
  /** Review threads by id (shared/comments.ts), and those whose span was written: they become Word comments. */
  private readonly threads = new Map<string, CommentThread>();
  private readonly commentIds = new Map<string, number>();
  private commentCount = 0;

  constructor(private readonly doc: NoterDoc, options: DocxOptions) {
    this.print = doc.print;
    this.base = doc.print.fontSize || 11;
    this.accent = hex(doc.print.accent, "2563EB");
    this.rasters = options.rasters ?? {};
    this.style = options.style ?? {};
    // Every page and heading can be pointed at, so bookmarks exist up
    // front: a contents entry may refer forward to a page not yet written.
    for (const page of doc.pages) for (const thread of page.threads ?? []) if (thread.comments.length) this.threads.set(thread.id, thread);
    for (const page of doc.pages) {
      this.bookmarkName(page.id);
      for (const block of page.blocks) if (block.kind === "heading") this.bookmarkName(block.id);
    }
  }

  private rel(type: string, target: string, external = false): string {
    this.relCount += 1;
    const id = `rIdX${this.relCount}`;
    this.rels.push(
      `<Relationship Id="${id}" Type="${type.includes(":") ? type : `http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}`}" ` +
        `Target="${xml(target)}"${external ? ` TargetMode="External"` : ""}/>`,
    );
    return id;
  }

  private bookmarkName(id: string): string {
    let name = this.bookmarks.get(id);
    if (!name) {
      // A leading underscore keeps it out of Word's bookmark list, the
      // way its own _Toc bookmarks are.
      name = `_Noter${this.bookmarks.size + 1}`;
      this.bookmarks.set(id, name);
    }
    return name;
  }

  /** Paragraph, with any bookmarks waiting to land on the next one. */
  private p(runs: string, props: PPr = {}): string {
    let start = "";
    let end = "";
    for (const id of this.pendingBookmarks) {
      this.bookmarkCount += 1;
      start += `<w:bookmarkStart w:id="${this.bookmarkCount}" w:name="${this.bookmarkName(id)}"/>`;
      end += `<w:bookmarkEnd w:id="${this.bookmarkCount}"/>`;
    }
    this.pendingBookmarks = [];
    return `<w:p>${pPr(props)}${start}${runs}${end}</w:p>`;
  }

  /* ------------------------------ inline ----------------------------- */

  private segments(html: string, base: RunStyle, size: number): Segment[] {
    const source = sanitizeHtml(html);
    const segments: Segment[] = [];
    const stack: { name: string; style: RunStyle; line: "para" | "indent" | null; thread?: string }[] = [];
    // A thread's span may be in pieces (its words are partly bold): its range goes from the first to the last.
    const pieces = new Map<string, number>();
    for (const [, id] of source.matchAll(/<span class="cmt" data-c="([^"]*)"/g)) if (this.threads.has(id!) && !this.commentIds.has(id!)) pieces.set(id!, (pieces.get(id!) ?? 0) + 1);
    let current: Segment = { indent: false, runs: [] };

    const style = () => stack[stack.length - 1]?.style ?? base;
    const indented = () => stack.some((entry) => entry.line === "indent");
    const flush = () => {
      if (current.runs.length) segments.push(current);
      current = { indent: indented(), runs: [] };
    };

    for (const match of source.matchAll(/<(\/?)([a-z]+)([^>]*)>|([^<]+)/gi)) {
      if (match[4] !== undefined) {
        const text = decodeEntities(match[4].replace(/[ \t\r\n]+/g, " "));
        current.runs.push(this.run(text, style()));
        continue;
      }
      const closing = match[1] === "/";
      const name = match[2]!.toLowerCase();
      if (name === "br") {
        current.runs.push(`<w:r><w:br/></w:r>`);
        continue;
      }
      if (closing) {
        const at = stack.map((entry) => entry.name).lastIndexOf(name);
        if (at === -1) continue;
        // A review comment's span ends: its range closes and its mark goes after it.
        for (const entry of stack.slice(at).reverse()) {
          if (entry.thread === undefined) continue;
          const left = pieces.get(entry.thread)! - 1;
          pieces.set(entry.thread, left);
          if (!left) current.runs.push(this.commentMarks(entry.thread, true));
        }
        const ended = stack.slice(at).some((entry) => entry.line);
        stack.length = at;
        if (ended) flush();
        continue;
      }
      const classes = (/class="([^"]*)"/.exec(match[3] ?? "")?.[1] ?? "").split(/\s+/).filter(Boolean);
      const href = /href="([^"]*)"/.exec(match[3] ?? "")?.[1];
      const next: RunStyle = { ...style() };
      const em = (factor: number) => (next.size ?? size) * factor;
      let line: "para" | "indent" | null = null;
      switch (name) {
        case "b":
          next.bold = true;
          break;
        case "i":
          next.italic = true;
          break;
        case "u":
          next.underline = true;
          break;
        case "s":
          next.strike = true;
          break;
        case "sub":
          next.vert = "subscript";
          break;
        case "sup":
          next.vert = "superscript";
          break;
        case "code":
          next.mono = true;
          next.size = em(0.9);
          next.shade = "DEDEDE";
          break;
        case "a":
          if (href) next.href = decodeEntities(href);
          break;
        case "mark": {
          const colour = classes.map((entry) => COLOURS.get(entry.replace(/^hl-/, ""))).find(Boolean);
          if (colour) next.shade = hex(colour.wash, "FFFF00");
          else next.highlight = true;
          break;
        }
        case "span":
          for (const entry of classes) {
            if (entry === "para" || entry === "indent") line = entry;
            else if (entry.startsWith("c-")) next.color = hex(COLOURS.get(entry.slice(2))?.ink, next.color ?? "");
            else if (entry === "tag") {
              next.mono = true;
              next.size = em(0.8);
              next.shade = next.shade ?? "E2E8F0";
              next.color = next.color ?? "334155";
            } else if (entry.startsWith("tag-")) {
              const colour = COLOURS.get(entry.slice(4));
              if (colour) {
                next.shade = hex(colour.wash, "E2E8F0");
                next.color = hex(colour.tagInk, "334155");
              }
            } else if (entry === "badge") {
              next.bold = true;
              next.caps = true;
              next.size = em(0.75);
            } else if (BADGE_INK[entry]) {
              next.shade = "DDDDDD";
              next.color = BADGE_INK[entry];
            }
          }
          if (line) flush();
          break;
      }
      // A review comment's anchor (`<span class="cmt" data-c>`): a Word comment over the same words.
      const thread = name === "span" && classes.includes("cmt") ? (/data-c="([^"]*)"/.exec(match[3] ?? "")?.[1] ?? "") : "";
      if (pieces.has(thread) && !this.commentIds.has(thread)) {
        const { first, count } = this.numberComments(thread);
        for (let i = 0; i < count; i += 1) current.runs.push(`<w:commentRangeStart w:id="${first + i}"/>`);
      }
      stack.push({ name, style: next, line, ...(pieces.has(thread) ? { thread } : {}) });
      if (line) current.indent = indented();
    }
    flush();
    return segments.length ? segments : [{ indent: false, runs: [] }];
  }

  private run(text: string, style: RunStyle): string {
    if (!style.href) return textRun(text, style);
    const href = style.href;
    if (href.startsWith("#")) {
      const name = this.bookmarks.get(href.slice(1));
      if (!name) return textRun(text, { ...style, href: undefined });
      return `<w:hyperlink w:anchor="${name}" w:history="1">${textRun(text, style)}</w:hyperlink>`;
    }
    const id = this.rel("hyperlink", href, true);
    return `<w:hyperlink r:id="${id}" w:history="1">${textRun(text, style)}</w:hyperlink>`;
  }

  /**
   * Rich text as one or more paragraphs. The last one takes `props`
   * as given; the lines before it keep the gap a `.para` hangs below.
   */
  private rich(html: string, props: PPr, runStyle: RunStyle = {}, size = this.base): string {
    const segments = this.segments(html, runStyle, size);
    return segments
      .map((segment, index) => {
        const last = index === segments.length - 1;
        const own: PPr = { ...props };
        if (!last) own.after = size * 0.75 * 20;
        if (segment.indent) own.left = (props.left ?? 0) + size * 2 * 20;
        if (index > 0) own.num = undefined;
        return this.p(segment.runs.join(""), own);
      })
      .join("");
  }

  /* ------------------------------ pictures ---------------------------- */

  private addMedia(picture: Picture): string {
    const name = `media/image${this.media.length + 1}.${picture.ext === "jpeg" ? "jpeg" : picture.ext}`;
    this.media.push({ name: `word/${name}`, data: picture.bytes });
    return this.rel("image", name);
  }

  /**
   * An inline picture `cx` by `cy` EMUs. With an SVG, the PNG is what
   * the blip points at and the SVG rides in Office's extension, which
   * is how Word itself stores one.
   */
  private drawing(
    raster: Picture,
    svg: Picture | null,
    cx: number,
    cy: number,
    description: string,
    framed = false,
  ): string {
    this.drawingCount += 1;
    const id = this.drawingCount;
    const rasterRel = this.addMedia(raster);
    const svgExt = svg
      ? `<a:extLst><a:ext uri="{96DAC541-7B7A-43D3-8B79-37D633B846F1}">` +
        `<asvg:svgBlip xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main" r:embed="${this.addMedia(svg)}"/>` +
        `</a:ext></a:extLst>`
      : "";
    const line = framed
      ? `<a:ln w="9525"><a:solidFill><a:srgbClr val="${LINE}"/></a:solidFill></a:ln>`
      : "";
    cx = Math.max(1, Math.round(cx));
    cy = Math.max(1, Math.round(cy));
    return (
      `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">` +
      `<wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>` +
      `<wp:docPr id="${id}" name="Picture ${id}" descr="${xml(description)}"/>` +
      `<wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr>` +
      `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">` +
      `<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
      `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
      `<pic:nvPicPr><pic:cNvPr id="${id}" name="Picture ${id}" descr="${xml(description)}"/><pic:cNvPicPr/></pic:nvPicPr>` +
      `<pic:blipFill><a:blip r:embed="${rasterRel}">${svgExt}</a:blip><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
      `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>` +
      `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${line}</pic:spPr>` +
      `</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`
    );
  }

  private rasterFor(blockId: string): Picture | null {
    const src = this.rasters[blockId];
    const picture = src ? fromDataUri(src) : null;
    return picture && picture.ext !== "svg" ? picture : null;
  }

  private caption(text: string, align: PPr["align"] = "center"): string {
    return text ? this.p(textRun(text), { style: "Caption", align }) : "";
  }

  /** A drawing at its own size, shrunk to fit the column if it must. */
  private figure(blockId: string, svgText: string, caption: string, section: Section): string {
    const svg: Picture = { bytes: new TextEncoder().encode(svgText), ext: "svg" };
    const size = pictureSize(svg) ?? { width: 600, height: 400 };
    const maxWidth = section.textWidth * EMU_PER_TWIP;
    const maxHeight = section.textHeight * EMU_PER_TWIP * 0.85;
    const scale = Math.min(1, maxWidth / (size.width * EMU_PER_PX), maxHeight / (size.height * EMU_PER_PX));
    const raster = this.rasterFor(blockId) ?? { bytes: BLANK_PNG, ext: "png" as const };
    const run = this.drawing(
      raster,
      svg,
      size.width * EMU_PER_PX * scale,
      size.height * EMU_PER_PX * scale,
      caption || "Diagram",
    );
    return (
      this.p(run, { align: "center", keepNext: !!caption, before: this.base * 1.4 * 20, after: caption ? 100 : this.base * 1.4 * 20 }) +
      (caption ? this.p(textRun(caption), { style: "Caption", align: "center", after: this.base * 1.4 * 20 }) : "")
    );
  }

  private image(block: ImageBlock, section: Section): string {
    if (!block.src) return "";
    const align: PPr["align"] = block.align === "center" ? "center" : block.align === "right" ? "right" : "left";
    const own = block.src.startsWith("data:") ? fromDataUri(block.src) : null;
    const raster = own && own.ext !== "svg" ? own : this.rasterFor(block.id);
    const svg = own?.ext === "svg" ? own : null;
    const sized = raster ?? svg;
    const size = sized && pictureSize(sized);
    if (!sized || !size || !size.width || !size.height) {
      // A picture still pointing somewhere else, or one nothing here can
      // read: say what it was rather than drop it silently.
      const label = block.alt || block.caption || block.src.slice(0, 80);
      return this.p(textRun(`[Picture: ${label}]`, { italic: true, color: DIM }), { align });
    }
    const width = section.textWidth * EMU_PER_TWIP * Math.max(10, Math.min(100, block.width)) / 100;
    const height = Math.min(width * (size.height / size.width), section.textHeight * EMU_PER_TWIP * 0.85);
    const run = this.drawing(
      raster ?? { bytes: BLANK_PNG, ext: "png" },
      svg,
      height < width * (size.height / size.width) ? height * (size.width / size.height) : width,
      height,
      block.alt || block.caption,
      block.border,
    );
    return (
      this.p(run, { align, keepNext: !!block.caption, before: this.base * 1.2 * 20, after: block.caption ? 100 : this.base * 1.2 * 20 }) +
      (block.caption ? this.p(textRun(block.caption), { style: "Caption", align, after: this.base * 1.2 * 20 }) : "")
    );
  }

  /* ------------------------------- lists ------------------------------ */

  private list(block: ListBlock): string {
    let numId = 1;
    if (block.style === "ordered") {
      this.numCount += 1;
      numId = this.numCount;
      const restarts = [0, 1, 2, 3]
        .map((level) => `<w:lvlOverride w:ilvl="${level}"><w:startOverride w:val="1"/></w:lvlOverride>`)
        .join("");
      this.nums.push(`<w:num w:numId="${numId}"><w:abstractNumId w:val="2"/>${restarts}</w:num>`);
    }
    const after = this.base * 0.4 * 20;
    return block.items
      .map((item, index) => {
        const level = Math.max(0, Math.min(3, item.indent));
        const last = index === block.items.length - 1;
        const props: PPr = { style: "ListParagraph", after: last ? this.base * 20 : after };
        if (block.style === "bullet" || block.style === "ordered") {
          props.num = { id: numId, level };
          return this.rich(item.html, props);
        }
        props.left = 720 * (level + 1) - (block.style === "todo" ? 360 : 0);
        if (block.style === "plain") return this.rich(item.html, props);
        props.hanging = 360;
        const done = item.done;
        const box = textRun(done ? "☑\t" : "☐\t", { color: done ? "16A34A" : "94A3B8" });
        const segments = this.segments(item.html, done ? { strike: true, color: DIM } : {}, this.base);
        return segments
          .map((segment, at) =>
            this.p((at === 0 ? box : "") + segment.runs.join(""), {
              ...props,
              hanging: at === 0 ? 360 : undefined,
              after: at === segments.length - 1 ? props.after : 0,
            }),
          )
          .join("");
      })
      .join("");
  }

  /* ------------------------------- tables ----------------------------- */

  private table(block: TableBlock, section: Section): string {
    const columns = Math.max(1, ...block.rows.map((row) => row.cells.length));
    if (!block.rows.length) return "";
    const small = block.style === "records" || block.style === "rows";
    const size = small ? Math.max(7, this.base * 0.75) : this.base;
    const firstShare = block.style === "rows" && columns > 1 ? 0.22 : 1 / columns;
    const widths = Array.from({ length: columns }, (_, index) =>
      Math.round(
        index === 0 ? section.textWidth * firstShare : (section.textWidth * (1 - firstShare)) / Math.max(1, columns - 1),
      ),
    );
    if (columns === 1) widths[0] = section.textWidth;

    const outer =
      block.style === "grid"
        ? (["top", "left", "bottom", "right", "insideH", "insideV"] as const)
            .map((side) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="${LINE}"/>`)
            .join("")
        : (["top", "left", "bottom", "right", "insideH", "insideV"] as const)
            .map((side) => `<w:${side} w:val="nil"/>`)
            .join("");

    let bodyIndex = 0;
    const rows = block.rows
      .map((row, rowIndex) => {
        const head = block.header && rowIndex === 0;
        if (!head) bodyIndex += 1;
        const even = !head && bodyIndex % 2 === 0;
        const fill = head
          ? block.style === "grid"
            ? "F8FAFC"
            : block.style === "records"
              ? "DEDEDE"
              : undefined
          : even && block.style === "records"
            ? "F3F3F3"
            : even && block.style === "rows"
              ? "F9F9F9"
              : undefined;
        const bottom = !head && (block.style === "records" || block.style === "rows") ? "F0F0F0" : undefined;
        const cells = Array.from({ length: columns }, (_, column) => {
          const cell = row.cells[column];
          const strong =
            head ||
            (column === 0 && block.style === "rows") ||
            (column === 0 && block.style === "records");
          const runStyle: RunStyle = {
            bold: strong || undefined,
            color: !head && !strong && block.style !== "grid" ? "333333" : undefined,
            size: small ? size : undefined,
          };
          const body = this.rich(cell?.html ?? "", { after: 0, line: 276 }, runStyle, size);
          return (
            `<w:tc><w:tcPr><w:tcW w:w="${widths[column]}" w:type="dxa"/>` +
            (block.style === "grid" ? "" : cellBorders({ bottom })) +
            (fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>` : "") +
            `</w:tcPr>${body}</w:tc>`
          );
        }).join("");
        const trPr =
          (block.style === "records" ? `<w:cantSplit/>` : "") + (head ? `<w:tblHeader/>` : "");
        return `<w:tr>${trPr ? `<w:trPr>${trPr}</w:trPr>` : ""}${cells}</w:tr>`;
      })
      .join("");

    return (
      `<w:tbl><w:tblPr><w:tblW w:w="${section.textWidth}" w:type="dxa"/>` +
      `<w:tblBorders>${outer}</w:tblBorders><w:tblLayout w:type="fixed"/>` +
      `<w:tblCellMar><w:top w:w="100" w:type="dxa"/><w:left w:w="150" w:type="dxa"/>` +
      `<w:bottom w:w="100" w:type="dxa"/><w:right w:w="150" w:type="dxa"/></w:tblCellMar>` +
      `<w:tblLook w:val="0000" w:firstRow="${block.header ? 1 : 0}" w:lastRow="0" w:firstColumn="0" w:lastColumn="0" w:noHBand="1" w:noVBand="1"/>` +
      `</w:tblPr><w:tblGrid>${widths.map((width) => `<w:gridCol w:w="${width}"/>`).join("")}</w:tblGrid>` +
      rows +
      `</w:tbl>` +
      this.p("", { after: 0, line: 120 })
    );
  }

  /* ----------------------------- front matter ------------------------- */

  private cover(block: CoverBlock, section: Section): string {
    const out: string[] = [];
    const stripe = hex(block.stripe, "");
    const stripeHeight = Math.round(52 * TWIPS_PER_MM);
    if (stripe) {
      out.push(
        `<w:tbl><w:tblPr><w:tblW w:w="${section.textWidth}" w:type="dxa"/>` +
          `<w:tblBorders><w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/></w:tblBorders>` +
          `<w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid><w:gridCol w:w="${section.textWidth}"/></w:tblGrid>` +
          `<w:tr><w:trPr><w:trHeight w:val="${stripeHeight}" w:hRule="exact"/></w:trPr>` +
          `<w:tc><w:tcPr><w:tcW w:w="${section.textWidth}" w:type="dxa"/>` +
          `<w:shd w:val="clear" w:color="auto" w:fill="${stripe}"/></w:tcPr>${this.p("", { after: 0 })}</w:tc></w:tr></w:tbl>`,
      );
    }
    // The cover sets its title low on the sheet, as the printed one does.
    const drop = Math.max(0, section.textHeight * 0.55 - (stripe ? stripeHeight : 0));
    out.push(
      this.rich(
        block.title,
        { style: "CoverTitle", before: drop, keepNext: true },
        {},
        this.base * 2.2,
      ),
    );
    if (block.subtitle) {
      out.push(this.p(textRun(block.subtitle), { style: "CoverSubtitle", keepNext: true }));
    }
    const fields = block.fields.filter((field) => field.label || field.value);
    if (fields.length) {
      const width = Math.floor(section.textWidth / fields.length);
      const size = Math.max(7, this.base * 0.75);
      const cells = fields
        .map(
          (field) =>
            `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/></w:tcPr>` +
            this.p(
              textRun(field.label, { bold: true, color: "374151", size }) +
                `<w:r><w:br/></w:r>` +
                textRun(field.value, { color: "999999", size }),
              { after: 0 },
            ) +
            `</w:tc>`,
        )
        .join("");
      out.push(
        `<w:tbl><w:tblPr><w:tblW w:w="${section.textWidth}" w:type="dxa"/>` +
          `<w:tblBorders>${["top", "left", "bottom", "right", "insideH", "insideV"].map((side) => `<w:${side} w:val="nil"/>`).join("")}</w:tblBorders>` +
          `<w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="0" w:type="dxa"/><w:right w:w="300" w:type="dxa"/></w:tblCellMar></w:tblPr>` +
          `<w:tblGrid>${fields.map(() => `<w:gridCol w:w="${width}"/>`).join("")}</w:tblGrid>` +
          `<w:tr>${cells}</w:tr></w:tbl>`,
      );
      out.push(this.p("", { after: 0 }));
    }
    return out.join("");
  }

  /**
   * A contents list. Entries with no page of their own get a PAGEREF
   * field on the bookmark they point at, and Word fills the number in
   * when it opens the file — the same promise `target-counter` makes
   * in the print stylesheet.
   */
  private contents(block: ContentsBlock, section: Section): string {
    const out: string[] = [];
    if (block.title) out.push(this.p(textRun(block.title), { style: "TOCHeading" }));
    for (const entry of block.entries) {
      const level = Math.max(0, Math.min(3, entry.level));
      const target = entry.target ? this.bookmarks.get(entry.target) : undefined;
      const label =
        (entry.number ? textRun(`${entry.number}  `, { bold: true, color: "333333", size: this.base * 0.8 }) : "") +
        textRun(entry.text);
      let page = "";
      if (entry.page) {
        page = textRun(entry.page, { color: "AAAAAA" });
      } else if (target) {
        this.usesPageRefs = true;
        const grey = runProps({ color: "AAAAAA" });
        page =
          `<w:r>${grey}<w:fldChar w:fldCharType="begin"/></w:r>` +
          `<w:r>${grey}<w:instrText xml:space="preserve"> PAGEREF ${target} \\h </w:instrText></w:r>` +
          `<w:r>${grey}<w:fldChar w:fldCharType="separate"/></w:r>` +
          `<w:r>${grey}<w:t></w:t></w:r>` +
          `<w:r>${grey}<w:fldChar w:fldCharType="end"/></w:r>`;
      }
      const inner = label + `<w:r><w:tab/></w:r>` + page;
      const runs = target ? `<w:hyperlink w:anchor="${target}" w:history="1">${inner}</w:hyperlink>` : inner;
      out.push(
        this.p(runs, {
          style: `TOC${level + 1}`,
          tabs: `<w:tab w:val="right" w:leader="dot" w:pos="${section.textWidth}"/>`,
        }),
      );
    }
    return out.join("");
  }

  /* ------------------------------ timeline ---------------------------- */

  /**
   * A Gantt chart as a table: a column per period, bars as merged cells.
   * Bars in one row that overlap go on lanes of their own, which is what
   * the grid in the HTML does by wrapping them.
   */
  private timeline(block: TimelineBlock, section: Section): string {
    const columns = block.columns.length;
    if (!columns) return "";
    const label = Math.round(Math.min(block.labelWidth * TWIPS_PER_PX, section.textWidth * 0.35));
    const column = Math.floor((section.textWidth - label) / columns);
    const size = Math.max(7, this.base * 0.72);
    const marker = "DFE5E7";
    const cellMar = `<w:tcMar><w:top w:w="60" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/></w:tcMar>`;

    const cell = (width: number, body: string, fill?: string, extra = "") =>
      `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${extra}` +
      (fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>` : "") +
      `<w:vAlign w:val="center"/></w:tcPr>${body}</w:tc>`;
    const plain = (text: string, style: RunStyle, align: PPr["align"] = "center") =>
      this.p(textRun(text, style), { after: 0, line: 240, align });

    const head =
      `<w:tr><w:trPr><w:tblHeader/></w:trPr>` +
      cell(label, plain("", {}), "0A3444") +
      block.columns
        .map((name) => cell(column, plain(name, { bold: true, color: "FFFFFF", size }), "0A3444", cellMar))
        .join("") +
      `</w:tr>`;

    const rows = block.rows
      .map((row, rowIndex) => {
        const ground = rowIndex % 2 === 0 ? "F5F5F5" : undefined;
        const lanes: TimelineBar[][] = [];
        const bars = row.bars
          .map((bar) => {
            const from = Math.max(0, Math.min(columns - 1, bar.from));
            return { ...bar, from, to: Math.max(from, Math.min(columns - 1, bar.to)) };
          })
          .sort((a, b) => a.from - b.from);
        for (const bar of bars) {
          const lane = lanes.find((existing) => existing.every((other) => other.to < bar.from || other.from > bar.to));
          if (lane) lane.push(bar);
          else lanes.push([bar]);
        }
        if (!lanes.length) lanes.push([]);
        return lanes
          .map((lane, laneIndex) => {
            const merge =
              lanes.length > 1 ? `<w:vMerge${laneIndex === 0 ? ` w:val="restart"` : ""}/>` : "";
            const cells: string[] = [
              cell(
                label,
                laneIndex === 0 ? plain(row.label, { bold: true, size }) : plain("", {}),
                ground,
                merge,
              ),
            ];
            for (let at = 0; at < columns; ) {
              const bar = lane.find((candidate) => candidate.from === at);
              if (bar) {
                const span = bar.to - bar.from + 1;
                cells.push(
                  cell(
                    column * span,
                    plain(bar.label, { color: "FFFFFF", size: Math.max(7, this.base * 0.78) }, "left"),
                    hex(bar.color, "54C6F9"),
                    (span > 1 ? `<w:gridSpan w:val="${span}"/>` : "") + cellMar,
                  ),
                );
                at += span;
              } else {
                cells.push(cell(column, plain("", {}), at === block.marker ? marker : ground));
                at += 1;
              }
            }
            return `<w:tr><w:trPr><w:cantSplit/></w:trPr>${cells.join("")}</w:tr>`;
          })
          .join("");
      })
      .join("");

    return (
      `<w:tbl><w:tblPr><w:tblW w:w="${section.textWidth}" w:type="dxa"/>` +
      `<w:tblBorders><w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/>` +
      `<w:insideH w:val="single" w:sz="4" w:space="0" w:color="DDDDDD"/>` +
      `<w:insideV w:val="single" w:sz="4" w:space="0" w:color="E6E6E6"/></w:tblBorders>` +
      `<w:tblLayout w:type="fixed"/>` +
      `<w:tblCellMar><w:left w:w="80" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar></w:tblPr>` +
      `<w:tblGrid><w:gridCol w:w="${label}"/>${block.columns.map(() => `<w:gridCol w:w="${column}"/>`).join("")}</w:tblGrid>` +
      head +
      rows +
      `</w:tbl>` +
      this.p("", { after: 0 })
    );
  }

  /* ------------------------------- callouts ----------------------------- */

  /** The Callout plugin's box: a coloured bar and wash, its title in bold, then its words. */
  private callout(data: unknown): string {
    const raw = (data && typeof data === "object" ? data : {}) as { tone?: string; title?: string; body?: string };
    const tone = raw.tone && CALLOUT_TONES[raw.tone] ? raw.tone : "note";
    const { bar, wash, label } = CALLOUT_TONES[tone]!;
    const props: PPr = { border: border("left", bar, 24, 8), shade: wash, left: 160, right: 160, keepNext: true, after: 0 };
    const lines = (raw.body ?? "").replace(/\r\n?/g, "\n").split("\n");
    const title = (raw.title ?? "").trim() || label;
    return (
      this.p(textRun(title, { bold: true, color: bar }), { ...props, before: this.base * 0.5 * 20 }) +
      lines.map((line, index) => this.p(textRun(line, {}), { ...props, keepNext: index < lines.length - 1, after: index === lines.length - 1 ? this.base * 0.75 * 20 : 0 })).join("")
    );
  }

  /* ------------------------------- comments ----------------------------- */

  /** Gives a thread's comments their numbers: its first one's, and one after the other for its replies. */
  private numberComments(threadId: string): { first: number; count: number } {
    const count = this.threads.get(threadId)!.comments.length;
    const first = this.commentIds.get(threadId) ?? this.commentCount;
    if (!this.commentIds.has(threadId)) {
      this.commentIds.set(threadId, first);
      this.commentCount += count;
    }
    return { first, count };
  }

  /** The marks of a thread's comments, a reply's beside the one it answers (as Word has them); their ranges end first when they have one. */
  private commentMarks(threadId: string, ranged: boolean): string {
    const { first, count } = this.numberComments(threadId);
    return Array.from({ length: count }, (_, i) => (ranged ? `<w:commentRangeEnd w:id="${first + i}"/>` : "") + `<w:r><w:rPr><w:rStyle w:val="CommentReference"/></w:rPr><w:commentReference w:id="${first + i}"/></w:r>`).join("");
  }

  /**
   * A page's threads whose words are gone (the margin shows them at its
   * top): on the page's first paragraph, so the file keeps them.
   */
  private lostComments(page: DocPage, written: string[]): void {
    const marks = (page.threads ?? []).filter((thread) => thread.orphaned && this.threads.has(thread.id) && !this.commentIds.has(thread.id)).map((thread) => this.commentMarks(thread.id, false));
    if (!marks.length) return;
    const at = written.findIndex((xml) => xml.includes("</w:p>"));
    if (at === -1) written.push(`<w:p>${marks.join("")}</w:p>`);
    else written[at] = written[at]!.replace("</w:p>", () => `${marks.join("")}</w:p>`);
  }

  /**
   * word/comments.xml: every comment and reply of the threads written, and
   * commentsExtended.xml: which answers which, and which are done. A
   * comment is named there by its last paragraph's id.
   */
  private commentsParts(): { comments: string; extended: string } | null {
    if (!this.commentIds.size) return null;
    const paragraphId = (n: number) => (0x10000000 + n).toString(16).toUpperCase();
    const entries: string[] = [];
    const extended: string[] = [];
    for (const [threadId, first] of this.commentIds) {
      const thread = this.threads.get(threadId)!;
      thread.comments.forEach((comment, index) => {
        const initials = comment.author.split(/\s+/).filter(Boolean).map((word) => word[0]!.toUpperCase()).join("").slice(0, 3) || "N";
        const lines = comment.text.split(/\r?\n/);
        const paragraphs = lines.map((line, at) => {
          const mark = at ? "" : `<w:r><w:rPr><w:rStyle w:val="CommentReference"/></w:rPr><w:annotationRef/></w:r>`;
          const named = at === lines.length - 1 ? ` w14:paraId="${paragraphId(first + index)}"` : "";
          return `<w:p${named}><w:pPr><w:pStyle w:val="CommentText"/></w:pPr>${mark}${commentRuns(line)}</w:p>`;
        });
        const date = /^\d{4}-\d{2}-\d{2}T/.test(comment.at) ? ` w:date="${xml(comment.at.replace(/\.\d+Z$/, "Z"))}"` : "";
        entries.push(`<w:comment w:id="${first + index}" w:author="${xml(comment.author || "Noter")}" w:initials="${xml(initials)}"${date}>${paragraphs.join("")}</w:comment>`);
        extended.push(`<w15:commentEx w15:paraId="${paragraphId(first + index)}"${index ? ` w15:paraIdParent="${paragraphId(first)}"` : ""} w15:done="${thread.resolved ? 1 : 0}"/>`);
      });
    }
    const compatible = (prefix: string, year: string, name: string) =>
      `xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:${prefix}="http://schemas.microsoft.com/office/word/${year}/${name}" mc:Ignorable="${prefix}"`;
    return {
      comments: part("w:comments", entries.join("")).replace("<w:comments ", () => `<w:comments ${compatible("w14", "2010", "wordml")} `),
      extended: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w15:commentsEx ${compatible("w15", "2012", "wordml")}>${extended.join("")}</w15:commentsEx>`,
    };
  }

  /* ------------------------------- blocks ----------------------------- */

  private block(block: Block, section: Section): string {
    switch (block.kind) {
      case "heading":
        this.pendingBookmarks.push(block.id);
        return this.rich(block.html, { style: `Heading${block.level + 1}` }, {}, this.base * [1.55, 1.26, 1.06][block.level - 1]!);
      case "paragraph":
        return sanitizeHtml(block.html) ? this.rich(block.html, {}) : "";
      case "list":
        return this.list(block);
      case "table":
        return this.table(block, section);
      case "quote": {
        const props: PPr = { style: "Quote" };
        return (
          this.rich(block.html, { ...props, after: block.cite ? 80 : undefined }) +
          (block.cite ? this.p(textRun(block.cite, { size: this.base * 0.8, color: DIM }), props) : "")
        );
      }
      case "code": {
        const lines = block.text.replace(/\r\n?/g, "\n").split("\n");
        const runs = lines
          .map((line, index) => (index ? `<w:r><w:br/></w:r>` : "") + textRun(line, {}))
          .join("");
        return this.p(runs, { style: "CodeBlock" });
      }
      case "divider":
        return this.p("", {
          border: border("bottom", LINE, 6, 1),
          before: this.base * 0.7 * 20,
          after: this.base * 1.4 * 20,
        });
      case "cover":
        return this.cover(block, section);
      case "contents":
        return this.contents(block, section);
      case "timeline":
        return this.timeline(block, section);
      case "diagram":
        this.pendingBookmarks.push(block.id);
        return this.figure(block.id, renderDiagram(block.diagram), block.caption, section);
      case "sequence":
        this.pendingBookmarks.push(block.id);
        return this.figure(block.id, renderSequence(block.sequence), block.caption, section);
      case "image":
        this.pendingBookmarks.push(block.id);
        return this.image(block, section);
      case "project":
        this.pendingBookmarks.push(block.id);
        return this.kindBlock(block, section);
      // Embeds and bases are live views of other pages; Word gets what
      // they show as text (shared/embeds.ts, shared/bases.ts).
      case "embed": {
        const host = findBlock(this.doc, block.id)?.page ?? null;
        const [head, ...lines] = [embedText(this.doc, block), ...embedPlainLines(this.doc, block, pageTrail(host))];
        return (
          this.p(textRun(head ?? "", { size: this.base * 0.85, color: DIM })) +
          lines.map((line) => this.p(textRun(line, {}))).join("")
        );
      }
      case "base": {
        const host = findBlock(this.doc, block.id)?.page.id ?? null;
        const result = runBase(this.doc, block, { hostPageId: host, ...printLimit(block) });
        const titles = result.groups.flatMap((group) => group.rows.map((row) => (row.from ? `${row.title} (${row.from.title})` : row.title)));
        if (result.hidden) titles.push(hiddenText(result));
        return (
          this.p(textRun(baseText(this.doc, block, host), { bold: true })) +
          [...new Set(titles)].map((title) => this.p(textRun(`\u2022 ${title}`, {}))).join("")
        );
      }
      // A canvas goes in as its cached SVG (and the PNG the view drew of it).
      case "canvas":
        this.pendingBookmarks.push(block.id);
        return block.svg
          ? this.figure(block.id, block.svg, block.caption, section)
          : this.p(textRun(block.caption || "Canvas", { size: this.base * 0.85, color: DIM }));
      // A graph goes in as the picture the editor and the print show.
      case "graph":
        this.pendingBookmarks.push(block.id);
        return this.figure(block.id, graphSvg(this.doc, block.pageIds, block.mode, { title: block.caption }), block.caption, section);
      // A plugin's block: its words (the plugin's own look is HTML, which Word does not take).
      case "plugin":
        if (block.type === "callout.callout") return this.callout(block.data);
        return block.text
          .split(/\n{2,}/)
          .map((part) => part.trim())
          .filter(Boolean)
          .map((part) => this.p(textRun(part, {})))
          .join("");
      // A board: each column in bold, its cards as bullets (✓ once done).
      case "board":
        return (
          (block.title ? this.p(textRun(block.title, { bold: true })) : "") +
          block.columns
            .map(
              (column) =>
                this.p(textRun(column.title, { bold: true, size: this.base * 0.85 })) +
                columnCards(block, column.id)
                  .map((card) => this.p(textRun(`${cardDone(block, card) ? "\u2713" : "\u2022"} ${card.title || "Untitled task"}${card.deadline ? ` (due ${card.deadline})` : ""}`, {})))
                  .join(""),
            )
            .join("")
        );
    }
  }

  /**
   * A block of a plugin's own kind (a plan): its plugin writes it from
   * Word parts (pluginblocks.ts `WordParts`); without the plugin, its name.
   */
  private kindBlock(block: Block, section: Section): string {
    const format = kindFormat(block.kind);
    if (format?.docx) {
      const word: WordParts = {
        figure: (id, svg, caption = "") => this.figure(id, svg, caption, section),
        table: (rows, options = {}) =>
          this.table({ kind: "table", id: options.id ?? `${block.id}-table`, header: options.header ?? true, style: "records", rows: rows.map((cells) => tableRow(cells)) }, section),
        paragraph: (text, options = {}) => this.p(textRun(text, { italic: options.italic, bold: options.bold, ...(options.italic ? { color: DIM } : {}) }), {}),
      };
      try {
        return format.docx(block, word);
      } catch (error) {
        console.error(`${block.kind} block: Word export failed`, error);
      }
    }
    const words = kindBlockText(block);
    return this.p(textRun(`${kindLabel(block.kind)}${words ? `: ${words}` : ""}`, { italic: true, color: DIM }));
  }

  /* ------------------------------ sections ---------------------------- */

  private section(page: DocPage | undefined): Section {
    const [w, h] = PAPER[this.print.size] ?? PAPER.A4;
    const landscape = page?.orientation === "landscape";
    const width = landscape ? h : w;
    const height = landscape ? w : h;
    const m = this.print.margin;
    return {
      width,
      height,
      landscape,
      textWidth: Math.round(width - (m.left + m.right) * TWIPS_PER_MM),
      textHeight: Math.round(height - (m.top + m.bottom) * TWIPS_PER_MM),
    };
  }

  private sectPr(page: DocPage | undefined, previous: DocPage | undefined, parts: HeaderParts): string {
    const s = this.section(page);
    const m = this.print.margin;
    const role = page?.role ?? "content";
    const header = role === "cover" ? parts.emptyHeader : parts.header;
    const footer = role === "content" ? parts.footer : parts.emptyFooter;
    const restart = role === "content" && previous && previous.role !== "content";
    const top = Math.round(m.top * TWIPS_PER_MM);
    const bottom = Math.round(m.bottom * TWIPS_PER_MM);
    return (
      `<w:sectPr>` +
      `<w:headerReference w:type="default" r:id="${header}"/>` +
      `<w:footerReference w:type="default" r:id="${footer}"/>` +
      `<w:type w:val="nextPage"/>` +
      `<w:pgSz w:w="${s.width}" w:h="${s.height}"${s.landscape ? ` w:orient="landscape"` : ""}/>` +
      `<w:pgMar w:top="${top}" w:right="${Math.round(m.right * TWIPS_PER_MM)}" w:bottom="${bottom}" ` +
      `w:left="${Math.round(m.left * TWIPS_PER_MM)}" w:header="${Math.round(top / 2)}" w:footer="${Math.round(bottom / 2)}" w:gutter="0"/>` +
      (restart ? `<w:pgNumType w:start="1"/>` : "") +
      `</w:sectPr>`
    );
  }

  /* ------------------------------- parts ------------------------------ */

  /**
   * The running head and the page number. Every section names its own
   * header and footer, empty ones included: a section that names none
   * inherits the one before it, and the cover must not.
   */
  private headerParts(): { parts: HeaderParts; files: ZipEntry[] } {
    const files: ZipEntry[] = [];
    const add = (kind: "header" | "footer", name: string, body: string) => {
      files.push({ name: `word/${name}`, data: part(kind === "header" ? "w:hdr" : "w:ftr", body) });
      return this.rel(kind, name);
    };
    const small: RunStyle = { size: 7.5, color: "999999" };
    const grey = runProps(small);
    const { headerLeft, headerRight, pageNumbers } = this.print;
    const emptyHeader = add("header", "header2.xml", `<w:p/>`);
    const emptyFooter = add("footer", "footer2.xml", `<w:p/>`);
    if (this.style.header || this.style.footer) {
      const slots = (row: { left: string; centre: string; right: string } | undefined) => {
        if (!row || !(row.left || row.centre || row.right)) return "";
        const tab = (alignment: string) => `<w:r>${grey}<w:ptab w:relativeTo="margin" w:alignment="${alignment}" w:leader="none"/></w:r>`;
        return `<w:p>${pPr({ after: 0 })}${slotRuns(row.left, small)}${tab("center")}${slotRuns(row.centre, small)}${tab("right")}${slotRuns(row.right, small)}</w:p>`;
      };
      const head = slots(this.style.header);
      const foot = slots(this.style.footer);
      return {
        parts: {
          header: head ? add("header", "header1.xml", head) : emptyHeader,
          footer: foot ? add("footer", "footer1.xml", foot) : emptyFooter,
          emptyHeader,
          emptyFooter,
        },
        files,
      };
    }
    const header =
      headerLeft || headerRight
        ? add(
            "header",
            "header1.xml",
            `<w:p>${pPr({ after: 0 })}${textRun(headerLeft, small)}` +
              `<w:r>${grey}<w:ptab w:relativeTo="margin" w:alignment="right" w:leader="none"/></w:r>` +
              `${textRun(headerRight, small)}</w:p>`,
          )
        : emptyHeader;
    const footer = pageNumbers
      ? add(
          "footer",
          "footer1.xml",
          `<w:p>${pPr({ align: "center", after: 0 })}` +
            `<w:r>${grey}<w:fldChar w:fldCharType="begin"/></w:r>` +
            `<w:r>${grey}<w:instrText xml:space="preserve"> PAGE </w:instrText></w:r>` +
            `<w:r>${grey}<w:fldChar w:fldCharType="separate"/></w:r>` +
            `<w:r>${grey}<w:t>1</w:t></w:r>` +
            `<w:r>${grey}<w:fldChar w:fldCharType="end"/></w:r></w:p>`,
        )
      : emptyFooter;
    return { parts: { header, footer, emptyHeader, emptyFooter }, files };
  }

  build(): ZipEntry[] {
    const { parts, files: headerFiles } = this.headerParts();
    const body: string[] = [];
    const pages = this.doc.pages;

    pages.forEach((page, index) => {
      const section = this.section(page);
      this.pendingBookmarks.push(page.id);
      if (page.showTitle && page.title) body.push(this.p(textRun(page.title), { style: "Heading1" }));
      const written = page.blocks.map((block) => this.block(block, section));
      this.lostComments(page, written);
      body.push(...written);
      if (this.pendingBookmarks.length) body.push(this.p(""));
      if (index < pages.length - 1) {
        body.push(
          `<w:p>${pPr({ after: 0, before: 0, line: 240, runSize: 1, sectPr: this.sectPr(page, pages[index - 1], parts) })}</w:p>`,
        );
      }
    });
    if (!pages.length) body.push(`<w:p/>`);
    body.push(this.sectPr(pages[pages.length - 1], pages[pages.length - 2], parts));

    const document = part("w:document", `<w:body>${body.join("")}</w:body>`);
    const styles = this.styles();
    const numbering = this.numbering();
    const comments = this.commentsParts();

    this.rel("styles", "styles.xml");
    this.rel("numbering", "numbering.xml");
    this.rel("settings", "settings.xml");
    if (comments) {
      this.rel("comments", "comments.xml");
      this.rel("http://schemas.microsoft.com/office/2011/relationships/commentsExtended", "commentsExtended.xml");
    }

    const mediaTypes = new Set(this.media.map((entry) => entry.name.split(".").pop()!));
    const contentTypes =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
      `<Default Extension="xml" ContentType="application/xml"/>` +
      [...mediaTypes]
        .map(
          (ext) =>
            `<Default Extension="${ext}" ContentType="${ext === "svg" ? "image/svg+xml" : `image/${ext}`}"/>`,
        )
        .join("") +
      `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
      `<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>` +
      `<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>` +
      `<Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>` +
      (comments ? `<Override PartName="/word/comments.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"/><Override PartName="/word/commentsExtended.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.commentsExtended+xml"/>` : "") +
      headerFiles
        .map(
          (file) =>
            `<Override PartName="/${file.name}" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${file.name.includes("header") ? "header" : "footer"}+xml"/>`,
        )
        .join("") +
      `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>` +
      `<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>` +
      `</Types>`;

    const rootRels =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
      `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>` +
      `<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>` +
      `</Relationships>`;

    const documentRels =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${this.rels.join("")}</Relationships>`;

    const settings =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
      `<w:defaultTabStop w:val="720"/>` +
      // Asks Word to work out the contents page numbers on opening.
      (this.usesPageRefs ? `<w:updateFields w:val="true"/>` : "") +
      `<w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat>` +
      `</w:settings>`;

    const core =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ` +
      `xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" ` +
      `xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">` +
      `<dc:title>${xml(this.doc.title)}</dc:title>` +
      `</cp:coreProperties>`;

    const app =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">` +
      `<Application>Noter</Application></Properties>`;

    return [
      { name: "[Content_Types].xml", data: contentTypes },
      { name: "_rels/.rels", data: rootRels },
      { name: "docProps/core.xml", data: core },
      { name: "docProps/app.xml", data: app },
      { name: "word/document.xml", data: document },
      { name: "word/_rels/document.xml.rels", data: documentRels },
      { name: "word/styles.xml", data: styles },
      { name: "word/numbering.xml", data: numbering },
      { name: "word/settings.xml", data: settings },
      ...(comments ? [{ name: "word/comments.xml", data: comments.comments }, { name: "word/commentsExtended.xml", data: comments.extended }] : []),
      ...headerFiles,
      ...this.media,
    ];
  }

  /* ------------------------------- styles ----------------------------- */

  private styles(): string {
    const font = xml(firstFont(this.print.fontFamily));
    const ink = hex(this.print.ink, "111111");
    const base = this.base;
    const tw = (em: number) => Math.round(base * em * 20);
    const headingFace = this.style.headingFont ? xml(firstFont(this.style.headingFont)) : "";
    const headingFont = headingFace ? `<w:rFonts w:ascii="${headingFace}" w:hAnsi="${headingFace}" w:cs="${headingFace}"/>` : "";
    const headingInk = this.style.headingColor ? hex(this.style.headingColor, ink) : ink;
    const heading = (id: number, name: string, em: number, extra = "") =>
      `<w:style w:type="paragraph" w:styleId="Heading${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/>` +
      `<w:next w:val="Normal"/><w:uiPriority w:val="9"/><w:qFormat/>` +
      `<w:pPr><w:keepNext/><w:keepLines/>${extra}<w:spacing w:before="${id === 1 ? 0 : tw(0.9 * em)}" w:after="${tw((id === 1 ? 0.7 : 0.3) * em)}" w:line="${id === 1 ? 300 : 312}" w:lineRule="auto"/>` +
      `<w:outlineLvl w:val="${id - 1}"/></w:pPr>` +
      `<w:rPr>${headingFont}<w:b/><w:bCs/><w:color w:val="${id === 1 ? ink : headingInk}"/><w:sz w:val="${halfPoints(base * em)}"/><w:szCs w:val="${halfPoints(base * em)}"/></w:rPr></w:style>`;
    const toc = (level: number) =>
      `<w:style w:type="paragraph" w:styleId="TOC${level}"><w:name w:val="toc ${level}"/><w:basedOn w:val="Normal"/>` +
      `<w:next w:val="Normal"/><w:uiPriority w:val="39"/>` +
      `<w:pPr><w:spacing w:before="${level === 1 ? tw(0.6) : 0}" w:after="${tw(0.25)}"/><w:ind w:left="${(level - 1) * 480}"/></w:pPr>` +
      (level === 1 ? `<w:rPr><w:b/><w:bCs/></w:rPr>` : "") +
      `</w:style>`;

    return (
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
      `<w:docDefaults><w:rPrDefault><w:rPr>` +
      `<w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:eastAsia="${font}" w:cs="${font}"/>` +
      `<w:color w:val="${ink}"/><w:sz w:val="${halfPoints(base)}"/><w:szCs w:val="${halfPoints(base)}"/>` +
      `<w:lang w:val="en-GB"/></w:rPr></w:rPrDefault>` +
      `<w:pPrDefault><w:pPr><w:spacing w:after="${tw(0.75)}" w:line="396" w:lineRule="auto"/></w:pPr></w:pPrDefault>` +
      `</w:docDefaults>` +
      `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>` +
      heading(1, "heading 1", 1.74, `<w:pBdr><w:bottom w:val="single" w:sz="4" w:space="6" w:color="${LINE}"/></w:pBdr>`) +
      heading(2, "heading 2", 1.55) +
      heading(3, "heading 3", 1.26) +
      heading(4, "heading 4", 1.06) +
      `<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/>` +
      `<w:uiPriority w:val="34"/><w:qFormat/><w:pPr><w:contextualSpacing/></w:pPr></w:style>` +
      `<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:uiPriority w:val="29"/><w:qFormat/>` +
      `<w:pPr><w:pBdr><w:left w:val="single" w:sz="18" w:space="12" w:color="${LINE}"/></w:pBdr><w:ind w:left="300"/></w:pPr>` +
      `<w:rPr><w:color w:val="475569"/></w:rPr></w:style>` +
      `<w:style w:type="paragraph" w:customStyle="1" w:styleId="CodeBlock"><w:name w:val="Code Block"/><w:basedOn w:val="Normal"/><w:qFormat/>` +
      `<w:pPr><w:keepLines/><w:pBdr>` +
      (["top", "left", "bottom", "right"] as const).map((side) => `<w:${side} w:val="single" w:sz="4" w:space="8" w:color="222222"/>`).join("") +
      `</w:pBdr><w:shd w:val="clear" w:color="auto" w:fill="222222"/><w:spacing w:before="${tw(1)}" w:after="${tw(1)}" w:line="276" w:lineRule="auto"/>` +
      `<w:ind w:left="180" w:right="180"/></w:pPr>` +
      `<w:rPr><w:rFonts w:ascii="${MONO}" w:hAnsi="${MONO}" w:cs="${MONO}"/><w:noProof/><w:color w:val="E2E8F0"/>` +
      `<w:sz w:val="${halfPoints(Math.max(7.5, base * 0.75))}"/><w:szCs w:val="${halfPoints(Math.max(7.5, base * 0.75))}"/></w:rPr></w:style>` +
      `<w:style w:type="paragraph" w:styleId="Caption"><w:name w:val="caption"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="35"/><w:qFormat/>` +
      `<w:rPr><w:i/><w:iCs/><w:color w:val="999999"/><w:sz w:val="${halfPoints(Math.max(7, base * 0.75))}"/><w:szCs w:val="${halfPoints(Math.max(7, base * 0.75))}"/></w:rPr></w:style>` +
      `<w:style w:type="paragraph" w:customStyle="1" w:styleId="CoverTitle"><w:name w:val="Cover Title"/><w:basedOn w:val="Normal"/><w:qFormat/>` +
      `<w:pPr><w:spacing w:after="200" w:line="300" w:lineRule="auto"/></w:pPr>` +
      `<w:rPr><w:b/><w:bCs/><w:sz w:val="${halfPoints(base * 2.2)}"/><w:szCs w:val="${halfPoints(base * 2.2)}"/></w:rPr></w:style>` +
      `<w:style w:type="paragraph" w:customStyle="1" w:styleId="CoverSubtitle"><w:name w:val="Cover Subtitle"/><w:basedOn w:val="Normal"/><w:qFormat/>` +
      `<w:pPr><w:spacing w:after="640"/></w:pPr>` +
      `<w:rPr><w:color w:val="${DIM}"/><w:sz w:val="${halfPoints(base * 1.1)}"/><w:szCs w:val="${halfPoints(base * 1.1)}"/></w:rPr></w:style>` +
      `<w:style w:type="paragraph" w:styleId="TOCHeading"><w:name w:val="TOC Heading"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="39"/>` +
      `<w:pPr><w:keepNext/><w:spacing w:after="${tw(0.5)}"/></w:pPr>` +
      `<w:rPr><w:b/><w:bCs/><w:sz w:val="${halfPoints(base * 1.56)}"/><w:szCs w:val="${halfPoints(base * 1.56)}"/></w:rPr></w:style>` +
      toc(1) +
      toc(2) +
      toc(3) +
      toc(4) +
      `<w:style w:type="paragraph" w:styleId="CommentText"><w:name w:val="annotation text"/><w:basedOn w:val="Normal"/><w:uiPriority w:val="99"/>` +
      `<w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:rPr><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr></w:style>` +
      `<w:style w:type="character" w:styleId="CommentReference"><w:name w:val="annotation reference"/><w:uiPriority w:val="99"/>` +
      `<w:rPr><w:sz w:val="16"/><w:szCs w:val="16"/></w:rPr></w:style>` +
      `<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:uiPriority w:val="99"/>` +
      `<w:rPr><w:color w:val="${this.accent}"/></w:rPr></w:style>` +
      `</w:styles>`
    );
  }

  private numbering(): string {
    const level = (ilvl: number, format: string, text: string, font?: string) =>
      `<w:lvl w:ilvl="${ilvl}"><w:start w:val="1"/><w:numFmt w:val="${format}"/><w:lvlText w:val="${text}"/>` +
      `<w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${720 * (ilvl + 1)}" w:hanging="360"/></w:pPr>` +
      (font ? `<w:rPr><w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:hint="default"/></w:rPr>` : "") +
      `</w:lvl>`;
    const bullets = ["•", "◦", "▪", "•"];
    const ordered: [string, string][] = [
      ["decimal", "%1."],
      ["lowerLetter", "%2."],
      ["lowerRoman", "%3."],
      ["decimal", "%4."],
    ];
    return (
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
      `<w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>` +
      bullets.map((glyph, index) => level(index, "bullet", glyph, "Arial")).join("") +
      `</w:abstractNum>` +
      `<w:abstractNum w:abstractNumId="2"><w:multiLevelType w:val="hybridMultilevel"/>` +
      ordered.map(([format, text], index) => level(index, format, text)).join("") +
      `</w:abstractNum>` +
      `<w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num>` +
      this.nums.join("") +
      `</w:numbering>`
    );
  }
}

interface HeaderParts {
  header: string;
  footer: string;
  emptyHeader: string;
  emptyFooter: string;
}

const NAMESPACES =
  `xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ` +
  `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ` +
  `xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ` +
  `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ` +
  `xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"`;

function part(root: string, body: string): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><${root} ${NAMESPACES}>${body}</${root}>`;
}

/** The note as a .docx, ready to write to disk. */
/** A .docx's parts, to be zipped (the Rust back end zips them). */
export function docxEntries(doc: NoterDoc, options: DocxOptions = {}): ZipEntry[] {
  return new DocxWriter(doc, options).build();
}
