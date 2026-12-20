import { defaultPrint, divider, heading, image, list, listItem, newPage, paragraph, quote, table, tableRow } from "../shared/document";
import { escapeHtml } from "../shared/richtext";
import { DOC_VERSION, type Block, type ListStyle, type NoterDoc } from "../shared/types";

/**
 * What the document importers (importdocx, importrtf, importpdf,
 * importsheet) share: the note they build, inline formatting as the
 * editor's rich text, and pictures as data URIs.
 *
 * Every reader is pure — bytes in, a note out — and the one place that
 * decides which reader a file goes to, and runs any outside program, is
 * `importfile.ts`.
 */

/** "Report.final.docx" → "Report.final". */
export function stemOf(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? name;
  return base.replace(/\.[^.]+$/, "") || base || "Imported";
}

/** A new note of one page, titled after the file, holding `blocks`. */
export function noteOf(name: string, blocks: Block[]): NoterDoc {
  const title = stemOf(name);
  return {
    version: DOC_VERSION,
    title,
    print: defaultPrint(),
    pages: [newPage(title, blocks.length ? blocks : [paragraph()])],
  };
}

/** The look of a stretch of text. */
export interface RunStyle {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  href?: string;
}

/** A link the editor keeps: web, mail and in-document anchors only. */
export function safeHref(href: string | undefined): string | undefined {
  const value = (href ?? "").trim();
  return /^(https?:|mailto:|#)/i.test(value) ? value : undefined;
}

/**
 * Builds rich text from styled runs: neighbouring runs with the same look
 * share their tags, so "<b>a</b><b>b</b>" never happens.
 */
export class InlineBuilder {
  private parts: { text: string; style: RunStyle; br?: boolean }[] = [];

  add(text: string, style: RunStyle = {}): void {
    if (!text) return;
    const last = this.parts[this.parts.length - 1];
    if (last && !last.br && sameStyle(last.style, style)) last.text += text;
    else this.parts.push({ text, style: { ...style } });
  }

  lineBreak(): void {
    this.parts.push({ text: "", style: {}, br: true });
  }

  /** Whether there is any visible text. */
  get empty(): boolean {
    return !this.parts.some((part) => part.text.trim());
  }

  get plain(): string {
    return this.parts.map((part) => (part.br ? "\n" : part.text)).join("");
  }

  html(): string {
    // Trailing line breaks would leave an empty line at the end of the block.
    const parts = [...this.parts];
    while (parts.length && parts[parts.length - 1]!.br) parts.pop();
    return parts
      .map((part) => {
        if (part.br) return "<br>";
        let out = escapeHtml(part.text);
        const { style } = part;
        if (style.strike) out = `<s>${out}</s>`;
        if (style.underline) out = `<u>${out}</u>`;
        if (style.italic) out = `<i>${out}</i>`;
        if (style.bold) out = `<b>${out}</b>`;
        const href = safeHref(style.href);
        if (href) out = `<a href="${escapeHtml(href)}">${out}</a>`;
        return out;
      })
      .join("");
  }
}

function sameStyle(a: RunStyle, b: RunStyle): boolean {
  return !!a.bold === !!b.bold && !!a.italic === !!b.italic && !!a.underline === !!b.underline && !!a.strike === !!b.strike && (a.href ?? "") === (b.href ?? "");
}

const PICTURE_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  jpe: "image/jpeg",
  gif: "image/gif",
  bmp: "image/bmp",
  webp: "image/webp",
  svg: "image/svg+xml",
};

/** The MIME type of a picture the view can show, from its file name; null for EMF, WMF, TIFF and the like. */
export function pictureType(name: string): string | null {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? "";
  return PICTURE_TYPES[ext] ?? null;
}

export function toBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");
}

/** An image block from a picture's bytes, or null when the view cannot show its kind. */
export function pictureBlock(bytes: Uint8Array, mime: string | null, alt = ""): Block | null {
  if (!mime || !bytes.length) return null;
  const block = image(`data:${mime};base64,${toBase64(bytes)}`, alt);
  return block.src ? block : null;
}

/** A heading's rich text without a bold that covers all of it: a heading is bold anyway. */
export function headingHtml(html: string): string {
  const match = /^<b>([\s\S]*)<\/b>$/.exec(html);
  return match && !match[1]!.includes("</b>") ? match[1]! : html;
}

/** "2 pictures" / "1 picture". */
export function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/**
 * A block as a native reader (native/src/importcommon.rs) describes it:
 * everything but the id, which the same factories as the script readers'
 * then make.
 */
export type NativeBlock =
  | { k: "p"; html: string }
  | { k: "h"; html: string; level: 1 | 2 | 3 }
  | { k: "q"; html: string }
  | { k: "l"; style: ListStyle; items: [string, number][] }
  | { k: "t"; rows: string[][] }
  | { k: "i"; mime: string; alt: string }
  | { k: "hr" };

/**
 * A native reader's answer: its blocks, made into the editor's, and its
 * notes for the reader. Pictures come beside the JSON, as bytes in the
 * order of their blocks, and get their data URI here as the script's do
 * (one cut out of the JSON would be a slower two-byte string whenever the
 * text has a letter beyond Latin-1).
 */
export function blocksFromNative(answer: string | { json: string; pictures: Uint8Array[] }): { blocks: Block[]; notes: string[] } {
  const { json, pictures } = typeof answer === "string" ? { json: answer, pictures: [] } : answer;
  const out = JSON.parse(json) as { blocks: NativeBlock[]; notes: string[] };
  const blocks: Block[] = [];
  let picture = 0;
  for (const spec of out.blocks) {
    switch (spec.k) {
      case "p":
        blocks.push(paragraph(spec.html));
        break;
      case "h":
        blocks.push(heading(spec.html, spec.level));
        break;
      case "q":
        blocks.push(quote(spec.html));
        break;
      case "l": {
        const block = list(spec.style, []);
        block.items = spec.items.map(([html, indent]) => listItem(html, indent));
        blocks.push(block);
        break;
      }
      case "t": {
        const block = table(0, 0, "grid");
        block.rows = spec.rows.map((row) => tableRow(row));
        blocks.push(block);
        break;
      }
      case "i":
        blocks.push(image(`data:${spec.mime};base64,${toBase64(pictures[picture++] ?? new Uint8Array())}`, spec.alt));
        break;
      case "hr":
        blocks.push(divider());
        break;
    }
  }
  return { blocks, notes: out.notes };
}
