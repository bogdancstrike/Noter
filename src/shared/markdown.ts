/**
 * Markdown, both ways: the "no lock-in" format.
 *
 * A note is one HTML file, which is good for printing and sharing and
 * bad for living beside other tools. Markdown is what every other notes
 * app (Obsidian above all) keeps its notes in, so a page goes out as an
 * Obsidian-flavoured `.md` file and comes back in from one:
 *
 *   - page properties are YAML front matter;
 *   - a link to another page is `[[Page title]]` (or `[[Page|label]]`);
 *   - highlights are `==text==`, tasks `- [ ]`, tables GFM pipes,
 *     callouts `> [!note]` (read as a quote);
 *   - pictures are attachments (`![[name.png]]`) or data URIs inline;
 *   - drawings, sequences and plans become SVG attachments, since
 *     Markdown has no drawing of its own.
 *
 * Reading is two passes. `markdownToPages` turns one file into a page;
 * a `[[link]]` in it becomes a pending anchor, `<a href="#wiki:Title">`,
 * because the page it names may not have been read yet. Once every page
 * of an import exists, `resolveWikiLinks` points each one at its page
 * (`<a href="#pg…">`, the note's own link format — see `links.ts`) or,
 * when nothing has that title, puts `[[Title]]` back as plain text,
 * which the writer emits untouched so it stays a (dangling) link.
 *
 * DOM-free and dependency-free: the view reads vaults with it (over the files the back end gathered),
 * the view reads a dropped file with it, and the tests run it.
 */
import { kindBlockMarkdown, pluginBlockMarkdown } from "./pluginblocks";
import { parseThreadsMarkdown, syncAnchors, THREADS_MARKDOWN, threadsMarkdown } from "./comments";
import { copyBlocks, gatherContents, BLOCK_LABEL, blockSummary, code as codeBlock, divider, heading, image, imageSource, listItem, newPage, paragraph, quote, tableRow } from "./document";
import { newId } from "./diagram";
import { renderDiagram } from "./render";
import { renderSequence } from "./sequence";
import { graphPages, graphSvg } from "./graphsvg";
import { cardDone, columnCards, walkSubtasks } from "./kanban";
import { coerce, inferType } from "./properties";
import { escapeHtml, plainText, sanitizeHtml } from "./richtext";
import { pageIdOfHref } from "./links";
import { decodeEntities } from "./encode";
import { wrapped } from "./mdemphasis";
import { HTML_BLOCK, htmlToBlocks } from "./mdhtml";
import { parseInline } from "./mdinline";
import { cutTail, IMAGE_FILE, safeDecode } from "./mdlinks";
import { baseMarkdown, embedMarkdown, type PageMarkdown } from "./mdpages";
import { isTableRule, splitRow } from "./mdtable";
import { DOC_VERSION, type Block, type DocPage, type ListBlock, type ListStyle, type NoterDoc, type PageProperty, type TableBlock } from "./types";
import { defaultPrint } from "./document";
import { lookup } from "./lookup";

export { parseInline };

/* ================================================================== *
 * Writing
 * ================================================================== */

/** A file a page's Markdown refers to: a picture, or a drawing as SVG. */
export interface MarkdownAttachment {
  /** File name, unique within the export (`attachments/` holds them all). */
  name: string;
  mime: string;
  /** Binary content as base64 (pictures), or … */
  base64?: string;
  /** … text content (SVG drawings). */
  text?: string;
}

export interface MarkdownWriteOptions {
  /**
   * `files` (default): pictures and drawings become attachments, named
   * in the result and referred to as `![[name]]`. `inline`: they ride
   * in the Markdown as data URIs, so a single file needs nothing else.
   */
  attachments?: "files" | "inline";
  /**
   * The `[[target]]` a page is linked by. A vault export gives each page
   * its file name; by default it is the page title. Returning null
   * writes the link's words only (the page is not part of the export).
   */
  linkName?: (pageId: string) => string | null;
  /** Attachment names already taken (lower case), shared across pages. */
  usedNames?: Set<string>;
  /** Write the page's properties as YAML front matter. Default true. */
  frontMatter?: boolean;
  /** Extra front matter, written before the properties (e.g. `kind`). */
  extraFrontMatter?: Record<string, string>;
  /** Added to every heading level (single-file export nests pages). */
  headingShift?: number;
}

export interface MarkdownResult {
  markdown: string;
  attachments: MarkdownAttachment[];
}

/** One page as an Obsidian-flavoured Markdown file. */
export function pageToMarkdown(doc: NoterDoc, page: DocPage, options: MarkdownWriteOptions = {}): MarkdownResult {
  const ctx = writeContext(doc, options);
  ctx.page = page;
  const parts: string[] = [];
  if (options.frontMatter !== false) {
    const yaml = frontMatter(page.properties, options.extraFrontMatter);
    if (yaml) parts.push(yaml);
  }
  // Review comments ride along as one HTML comment at the end (shared/comments.ts).
  const body = [blocksToMarkdown(page.blocks, ctx), threadsMarkdown(page)].filter(Boolean).join("\n\n");
  if (body) parts.push(body);
  // Obsidian writes the body straight under the closing `---`.
  return { markdown: parts.join("") + (body ? "\n" : ""), attachments: ctx.attachments };
}

/**
 * The whole note as one Markdown file: each page becomes a heading at
 * its depth in the page tree, its blocks' headings nested below it, its
 * properties as `key:: value` lines (Dataview's inline fields, since a
 * file has only one front matter). Pictures and drawings are inline by
 * default, so the file stands alone.
 */
export function noteToMarkdown(doc: NoterDoc, options: MarkdownWriteOptions = {}): MarkdownResult {
  // A link to another page is a link to its heading in this same file.
  const titles = new Map(doc.pages.map((page) => [page.id, `#${page.title || "Untitled page"}`]));
  const ctx = writeContext(doc, { attachments: "inline", linkName: (id) => titles.get(id) ?? null, ...options });
  const parts: string[] = [frontMatter([{ key: "title", type: "text", value: doc.title }])];
  for (const page of doc.pages) {
    const depth = Math.min(6, (page.level ?? 0) + 1);
    ctx.shift = depth;
    ctx.page = page;
    parts.push(headingLine(0, escapeLineStart(escapeMd(page.title || "Untitled page")), ctx));
    const fields = [
      ...(page.folderKind ? [`kind:: ${page.folderKind}`] : []),
      ...page.properties.map((property) => `${property.key}:: ${propertyText(property)}`),
    ];
    if (fields.length) parts.push(fields.join("\n"));
    const body = blocksToMarkdown(page.blocks, ctx);
    if (body) parts.push(body);
    const review = threadsMarkdown(page);
    if (review) parts.push(review);
  }
  return { markdown: parts.join("\n\n").replace(/\n{3,}/g, "\n\n") + "\n", attachments: ctx.attachments };
}

interface WriteContext {
  doc: NoterDoc;
  /** The page being written. */
  page: DocPage | null;
  mode: "files" | "inline";
  linkName: (pageId: string) => string | null;
  used: Set<string>;
  attachments: MarkdownAttachment[];
  shift: number;
}

function writeContext(doc: NoterDoc, options: MarkdownWriteOptions): WriteContext {
  // The page titles, only when the default link names need them: a vault
  // export writes every page with its own `linkName`, and building this
  // for each of 20,000 pages made the export quadratic (39 s).
  let titles: Map<string, string> | null = null;
  const byTitle = (id: string): string | null => {
    titles ??= new Map(doc.pages.map((page) => [page.id, page.title || "Untitled page"]));
    return titles.get(id) ?? null;
  };
  return {
    doc,
    page: null,
    mode: options.attachments ?? "files",
    linkName: options.linkName ?? byTitle,
    used: options.usedNames ?? new Set(),
    attachments: [],
    shift: options.headingShift ?? 0,
  };
}

/* ------------------------------ front matter ------------------------------ */

/** YAML front matter for some properties; empty when there are none. */
export function frontMatter(properties: PageProperty[], extra: Record<string, string> = {}): string {
  const lines: string[] = [];
  for (const [key, value] of Object.entries(extra)) if (value) lines.push(`${yamlKey(key)}: ${yamlString(value)}`);
  for (const property of properties) {
    const key = yamlKey(property.key);
    const { value, type } = property;
    if (type === "list") {
      const items = Array.isArray(value) ? value : [];
      if (!items.length) lines.push(`${key}: []`);
      else lines.push(`${key}:`, ...items.map((item) => `  - ${yamlString(item)}`));
    } else if (type === "checkbox") lines.push(`${key}: ${value ? "true" : "false"}`);
    else if (type === "number") lines.push(`${key}:${value === null || value === undefined ? "" : ` ${value}`}`);
    else if (type === "date") {
      // A day stands bare, which is what makes it a date; other words are text, quoted where they must be.
      const text = String(value ?? "");
      lines.push(`${key}:${!text ? "" : /^\d{4}-\d{2}-\d{2}$/.test(text) ? ` ${text}` : ` ${yamlString(text)}`}`);
    }
    else lines.push(`${key}: ${yamlString(String(value ?? ""))}`);
  }
  return lines.length ? `---\n${lines.join("\n")}\n---\n` : "";
}

function yamlKey(key: string): string {
  return /^[A-Za-z_][\w .-]*$/.test(key) && !/\s$/.test(key) ? key : JSON.stringify(key);
}

/**
 * A string as a YAML scalar: bare when it cannot be mistaken for
 * anything else, double-quoted (JSON is valid YAML) otherwise — a text
 * property that reads "42", "true" or "2024-01-01" stays text.
 */
function yamlString(value: string): string {
  if (
    value === "" ||
    /^[\s\-?:,[\]{}#&*!|>'"%@`~]/.test(value) ||
    /:\s|\s#|:$|\s$|\n/.test(value) ||
    /^(true|false|yes|no|null|on|off)$/i.test(value) ||
    /^[-+]?(\d[\d_]*)?(\.\d+)?([eE][-+]?\d+)?$/.test(value) ||
    /^\d{4}-\d{2}-\d{2}/.test(value)
  ) {
    return JSON.stringify(value);
  }
  return value;
}

function propertyText(property: PageProperty): string {
  const { value } = property;
  if (Array.isArray(value)) return value.join(", ");
  if (typeof value === "boolean") return value ? "true" : "false";
  return value === null || value === undefined ? "" : String(value);
}

/* --------------------------------- blocks --------------------------------- */

function blocksToMarkdown(blocks: Block[], ctx: WriteContext): string {
  const out: string[] = [];
  for (const block of blocks) {
    const text = blockToMarkdown(block, ctx);
    if (text.trim()) out.push(text.replace(/\s+$/, ""));
  }
  return out.join("\n\n");
}

function headingLine(level: number, text: string, ctx: WriteContext): string {
  // Marks at the end of a heading are read as its closing: those of "C #" are words.
  return `${"#".repeat(Math.max(1, Math.min(6, level + ctx.shift)))} ${text.replace(/(?<![^ \t])#+$/, "\\$&")}`;
}

function blockToMarkdown(block: Block, ctx: WriteContext): string {
  switch (block.kind) {
    case "heading":
      return headingLine(block.level, inlineMd(block.html, ctx, { br: " " }), ctx);
    case "paragraph":
      return prose(block.html, ctx);
    case "list":
      return listToMarkdown(block, ctx);
    case "table":
      return tableToMarkdown(block, ctx);
    case "quote": {
      const lines = inlineMd(block.html, ctx, { br: "\n" }).split("\n").map(escapeLineStart);
      if (block.cite.trim()) lines.push("", `— ${escapeMd(block.cite.trim())}`);
      return lines.map((line) => (line ? `> ${line}` : ">")).join("\n");
    }
    case "code":
      return fenced(block.text, block.language);
    // A plugin's block: its plugin's Markdown, else its words (shared/pluginblocks.ts).
    case "plugin":
      return pluginBlockMarkdown(block);
    case "divider":
      return "---";
    case "image": {
      if (!block.src) return "";
      const alt = block.alt || block.caption;
      return picture(block.src, alt, alt || "picture", ctx);
    }
    case "diagram":
      return drawing(renderDiagram(block.diagram), block.caption || "Diagram", ctx);
    case "sequence":
      return drawing(renderSequence(block.sequence), block.caption || "Sequence diagram", ctx);
    // A canvas is written as its cached SVG; the scene itself stays in Noter.
    case "canvas":
      if (block.svg) return drawing(block.svg, block.caption || "Canvas", ctx);
      return `> [!info] Canvas${block.caption ? `: ${escapeMd(block.caption)}` : ""}`;
    // A graph is written as its picture and a list of the pages in it,
    // as [[links]], so it still connects them in Obsidian's own graph.
    case "graph": {
      const name = block.caption || "Graph";
      const links = graphPages(ctx.doc, block.pageIds)
        .map((page) => ctx.linkName(page.id))
        .filter((target): target is string => !!target)
        .map((target) => `- ${wikiLink(target, "")}`);
      return [drawing(graphSvg(ctx.doc, block.pageIds, block.mode, { title: block.caption }), name, ctx), ...(links.length ? ["", ...links] : [])].join("\n");
    }
    // A plugin's own kind (a plan): its plugin's Markdown, else its name (pluginblocks.ts).
    case "project":
      return kindBlockMarkdown(block, { drawing: (svg, name) => drawing(svg, name, ctx), table: gfmTable, cell: escapeCell });
    case "cover": {
      const lines = [headingLine(1, inlineMd(block.title, ctx, { br: " " }) || "Untitled", ctx)];
      if (block.subtitle.trim()) lines.push("", `*${escapeMd(block.subtitle.trim())}*`);
      const fields = block.fields.filter((field) => field.label.trim() || field.value.trim());
      if (fields.length) lines.push("", ...fields.map((field) => `- **${escapeMd(field.label)}**: ${escapeMd(field.value)}`));
      return lines.join("\n");
    }
    case "contents": {
      const entries = block.auto ? gatherContents(ctx.doc, block.depth) : block.entries;
      const lines = [`**${escapeMd(block.title || "Contents")}**`, ""];
      for (const entry of entries) {
        const page = ctx.doc.pages.find((candidate) => candidate.id === entry.target);
        const target = page ? ctx.linkName(page.id) : null;
        const words = `${entry.number ? `${entry.number} ` : ""}${entry.text}`.trim();
        const label = target ? wikiLink(target, words) : escapeMd(words);
        lines.push(`${"\t".repeat(Math.min(3, entry.level))}- ${label}`);
      }
      return lines.join("\n");
    }
    // A board: a heading per column and its cards as a task list, the
    // subtasks nested under each (ticked as they are), a card in the last
    // column ticked as done. The board itself stays in Noter.
    case "board": {
      const lines: string[] = block.title ? [`**${escapeMd(block.title)}**`] : [];
      for (const column of block.columns) {
        lines.push("", headingLine(3, escapeMd(column.title), ctx), "");
        const cards = columnCards(block, column.id);
        if (!cards.length) lines.push("*No cards*");
        for (const card of cards) {
          const due = card.deadline ? ` (due ${card.deadline})` : "";
          const tags = card.labels.map((label) => ` #${label.replace(/\s+/g, "-")}`).join("");
          lines.push(`- [${cardDone(block, card) ? "x" : " "}] ${escapeMd(card.title || "Untitled task")}${due}${tags}`);
          for (const { task, depth } of walkSubtasks(card.subtasks)) {
            lines.push(`${"\t".repeat(depth + 1)}- [${task.done ? "x" : " "}] ${escapeMd(task.title)}`.trimEnd());
          }
        }
      }
      return lines.join("\n").trim();
    }
    case "timeline": {
      const rows: string[][] = [];
      for (const row of block.rows) {
        for (const bar of row.bars) {
          rows.push([escapeCell(row.label), escapeCell(bar.label), escapeCell(block.columns[bar.from] ?? ""), escapeCell(block.columns[bar.to] ?? "")]);
        }
        if (!row.bars.length) rows.push([escapeCell(row.label), "", "", ""]);
      }
      return gfmTable(["Row", "Bar", "From", "To"], rows);
    }
    case "embed":
      return embedMarkdown(block, pageMarkdown(ctx));
    case "base":
      return baseMarkdown(block, pageMarkdown(ctx));
    default: {
      // A block kind Markdown has no form for: say what was here.
      const anyBlock = block as Block;
      const label = (BLOCK_LABEL as Record<string, string>)[anyBlock.kind] ?? anyBlock.kind;
      const summary = blockSummary(anyBlock);
      return `> [!info] ${escapeMd(label)}${summary ? `: ${escapeMd(summary)}` : ""}\n> This Noter block has no Markdown form.`;
    }
  }
}

function pageMarkdown(ctx: WriteContext): PageMarkdown {
  return {
    doc: ctx.doc,
    host: ctx.page,
    line: (text) => escapeLineStart(escapeMd(text)),
    cell: escapeCell,
    link: (pageId, words) => {
      const target = ctx.linkName(pageId);
      return target ? wikiLink(target, words) : null;
    },
    table: gfmTable,
  };
}

/** A paragraph: soft line breaks, each line guarded against reading as a block. */
function prose(html: string, ctx: WriteContext): string {
  return inlineMd(html, ctx, { br: "\n" })
    .split("\n")
    .map((line) => escapeLineStart(line.trim()))
    .join("\n")
    .trim();
}

function listToMarkdown(block: ListBlock, ctx: WriteContext): string {
  const counters: number[] = [];
  const lines: string[] = [];
  for (const item of block.items) {
    const depth = Math.max(0, Math.min(3, item.indent));
    counters.length = depth + 1;
    counters[depth] = (counters[depth] ?? 0) + 1;
    const marker =
      block.style === "ordered"
        ? `${counters[depth]}.`
        : block.style === "todo"
          ? `- [${item.done ? "x" : " "}]`
          : "-";
    lines.push(`${"\t".repeat(depth)}${marker} ${escapeLineStart(inlineMd(item.html, ctx, { br: "<br>" }))}`.trimEnd());
  }
  return lines.join("\n");
}

function tableToMarkdown(block: TableBlock, ctx: WriteContext): string {
  const width = Math.max(1, ...block.rows.map((row) => row.cells.length));
  const cells = block.rows.map((row) =>
    Array.from({ length: width }, (_, i) => inlineMd(row.cells[i]?.html ?? "", ctx, { br: "<br>", table: true })),
  );
  // GFM needs a header row; a table without one gets an empty one, which
  // the reader recognises and drops again.
  const head = block.header && cells.length ? cells.shift()! : Array.from({ length: width }, () => "");
  return gfmTable(head, cells);
}

function gfmTable(head: string[], rows: string[][]): string {
  const line = (cells: string[]) => `| ${cells.map((cell) => cell || " ").join(" | ")} |`;
  return [line(head), `|${head.map(() => " --- ").join("|")}|`, ...rows.map(line)].join("\n");
}

function escapeCell(text: string): string {
  return escapeMd(text).replace(/\|/g, "\\|");
}

/** A fence longer than any run of backticks inside. */
function fenced(text: string, language: string): string {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map((match) => match[0].length));
  const fence = "`".repeat(longest + 1);
  return `${fence}${language.trim().replace(/\s+/g, "-")}\n${text.replace(/\n$/, "")}\n${fence}`;
}

/* ------------------------------- attachments ------------------------------ */

const EXTENSION: Record<string, string> = lookup({
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/avif": "avif",
  "image/bmp": "bmp",
  "image/svg+xml": "svg",
});

/** A safe, unique attachment name for a stem and an extension. */
function claimName(stem: string, extension: string, ctx: WriteContext): string {
  const base = safeFileName(stem).slice(0, 60) || "attachment";
  let name = `${base}.${extension}`;
  for (let n = 2; ctx.used.has(name.toLowerCase()); n += 1) name = `${base} ${n}.${extension}`;
  ctx.used.add(name.toLowerCase());
  return name;
}

function picture(src: string, alt: string, stem: string, ctx: WriteContext): string {
  const data = /^data:([a-z0-9.+/-]+);base64,(.*)$/is.exec(src);
  if (!data || ctx.mode === "inline") return `![${escapeMd(alt)}](${linkTarget(src)})`;
  const mime = data[1]!.toLowerCase();
  const name = claimName(stem, EXTENSION[mime] ?? "bin", ctx);
  ctx.attachments.push({ name, mime, base64: data[2]!.replace(/\s+/g, "") });
  return `![[${name}]]`;
}

function drawing(svg: string, caption: string, ctx: WriteContext): string {
  const text = svg.startsWith("<?xml") ? svg : `<?xml version="1.0" encoding="UTF-8"?>\n${svg}`;
  if (ctx.mode === "inline") return `![${escapeMd(caption)}](data:image/svg+xml;base64,${utf8ToBase64(text)})`;
  const name = claimName(caption, "svg", ctx);
  ctx.attachments.push({ name, mime: "image/svg+xml", text });
  return `![[${name}]]`;
}

/** Base64 of a string's UTF-8 bytes, without Buffer (the view has none). */
export function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** A file name with nothing a file system or Obsidian objects to. */
export function safeFileName(value: string): string {
  return value
    .replace(/[\\/:*?"<>|#^[\]\u0000-\u001f]/g, "-")
    .replace(/\s+/g, " ")
    .replace(/^[.\s-]+|[.\s]+$/g, "")
    .trim();
}

function linkTarget(url: string): string {
  return /[\s()<>]/.test(url) ? `<${url.replace(/>/g, "%3E")}>` : url;
}

/* --------------------------------- inline --------------------------------- */

interface InlineOptions {
  /** What `<br>` becomes: a soft line break, a space, or a literal `<br>`. */
  br: string;
  /** Escape pipes, for a table cell. */
  table?: boolean;
}

interface HtmlNode {
  tag: string;
  attrs: string;
  children: (HtmlNode | string)[];
}

const VOID_TAGS = new Set(["br"]);

/** Sanitised rich text as a small tree; the sanitizer guarantees it nests. */
function htmlTree(html: string): HtmlNode {
  const root: HtmlNode = { tag: "", attrs: "", children: [] };
  const stack = [root];
  let cursor = 0;
  for (const match of html.matchAll(/<(\/?)([a-zA-Z][a-zA-Z0-9]*)([^>]*)>/g)) {
    if (match.index > cursor) stack[stack.length - 1]!.children.push(decodeEntities(html.slice(cursor, match.index)));
    cursor = match.index + match[0].length;
    const tag = match[2]!.toLowerCase();
    if (match[1]) {
      const at = stack.map((node) => node.tag).lastIndexOf(tag);
      if (at > 0) stack.length = at;
      continue;
    }
    const node: HtmlNode = { tag, attrs: match[3] ?? "", children: [] };
    stack[stack.length - 1]!.children.push(node);
    if (!VOID_TAGS.has(tag) && !match[3]?.endsWith("/")) stack.push(node);
  }
  if (cursor < html.length) stack[stack.length - 1]!.children.push(decodeEntities(html.slice(cursor)));
  return root;
}

function attr(attrs: string, name: string): string {
  const match = new RegExp(`${name}\\s*=\\s*"([^"]*)"`, "i").exec(attrs);
  return match ? decodeEntities(match[1]!) : "";
}

function nodeText(node: HtmlNode | string): string {
  if (typeof node === "string") return node;
  if (node.tag === "br") return " ";
  return node.children.map(nodeText).join("");
}

/** The text without the `<br>`s at its end; one that is written (`\<br>`) is words. */
function withoutLastBreaks(text: string): string {
  let end = text.length;
  while (text.endsWith("<br>", end)) end -= 4;
  let slashes = 0;
  while (text[end - slashes - 1] === "\\") slashes += 1;
  return text.slice(0, slashes % 2 && end < text.length ? end + 4 : end);
}

/** Rich text (the sanitizer's subset of HTML) as Markdown inline text. */
export function inlineMd(html: string, ctx: Pick<WriteContext, "linkName">, options: InlineOptions): string {
  const tree = htmlTree(html);
  const render = (node: HtmlNode | string): string => {
    if (typeof node === "string") {
      const text = escapeMd(node);
      return options.table ? text.replace(/\|/g, "\\|") : text;
    }
    const inner = () => node.children.map(render).join("");
    switch (node.tag) {
      case "br":
        return options.br;
      case "b":
        return wrapped(inner(), "**");
      case "i":
        return wrapped(inner(), "*");
      case "s":
        return wrapped(inner(), "~~");
      case "mark":
        return wrapped(inner(), "==");
      case "u":
      case "sub":
      case "sup":
        return `<${node.tag}>${inner()}</${node.tag}>`;
      case "code":
        return codeSpan(nodeText(node));
      case "a": {
        const href = attr(node.attrs, "href");
        const pageId = pageIdOfHref(href);
        if (pageId) {
          const target = ctx.linkName(pageId);
          const label = nodeText(node);
          return target ? wikiLink(target, label) : escapeMd(label);
        }
        if (href.startsWith("#wiki:")) return wikiLink(safeDecodeComponent(href.slice(6)), nodeText(node));
        const text = inner() || escapeMd(href);
        return `[${text}](${linkTarget(href)})`;
      }
      case "span": {
        const classes = attr(node.attrs, "class").split(/\s+/);
        if (classes.includes("tag")) {
          const words = nodeText(node).trim();
          return words.startsWith("#") ? words.replace(/\s+/g, "-") : `#${words.replace(/\s+/g, "-")}`;
        }
        if (classes.includes("para") || classes.includes("indent")) return `${inner()}${options.br}`;
        return inner();
      }
      default:
        return inner();
    }
  };
  let out = tree.children.map(render).join("");
  if (options.br === "<br>") out = withoutLastBreaks(out);
  // A lone no-break space between words is the editor's (a space typed
  // before bold or at a line's end is kept as one): plain Markdown has a
  // plain space there. Runs of them are kept, they are spacing on purpose.
  out = out.replace(/(?<=[^\s\u00a0])\u00a0(?=[^\s\u00a0])/g, " ");
  return out.trim();
}

function codeSpan(text: string): string {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((match) => match[0].length));
  const fence = "`".repeat(longest + 1);
  const pad = text.startsWith("`") || text.endsWith("`") ? " " : "";
  return `${fence}${pad}${text}${pad}${fence}`;
}

function wikiLink(target: string, label: string): string {
  const clean = target.replace(/[[\]|]/g, "");
  return label && label !== target ? `[[${clean}|${label.replace(/[[\]|]/g, "")}]]` : `[[${clean}]]`;
}

/**
 * Escapes what Markdown would read as formatting. `[[…]]` is left as it
 * is: in Noter's text it is a link that found no page, and it should
 * stay a link in the vault.
 */
export function escapeMd(text: string): string {
  const pieces = text.split(/(\[\[[^\]\n]+\]\])/);
  return pieces
    .map((piece, index) => {
      if (index % 2 === 1) return piece;
      // Only the characters that can need a backslash are looked at; the
      // text between them is copied whole (a character at a time was most
      // of a big Markdown export).
      let out = "";
      let from = 0;
      ESCAPABLE.lastIndex = 0;
      for (let match = ESCAPABLE.exec(piece); match; match = ESCAPABLE.exec(piece)) {
        const i = match.index;
        const c = piece[i]!;
        const prev = piece[i - 1] ?? " ";
        const next = piece[i + 1] ?? " ";
        let escaped = false;
        if ("\\`*[]<".includes(c)) escaped = true;
        else if ((c === "~" && next === "~") || (c === "=" && next === "=")) escaped = true;
        else if (c === "_") escaped = !(WORD.test(prev) && WORD.test(next));
        else if (c === "#") escaped = /\s/.test(prev) && TAG_CHAR.test(next);
        else if (c === "%") escaped = next === "%";
        else if (c === "$") escaped = /\S/.test(next);
        if (!escaped) continue;
        out += `${piece.slice(from, i)}\\${c}`;
        from = i + 1;
      }
      out = from ? out + piece.slice(from) : piece;
      // A tag at the very start of the text, too.
      return out.charCodeAt(0) === 35 ? out.replace(/^#(?=[\p{L}\p{N}_/-])/u, "\\#") : out;
    })
    .join("");
}

/** The characters `escapeMd` may put a backslash before. */
const ESCAPABLE = /[\\`*[\]<~=_#%$]/g;

const WORD = /[\p{L}\p{N}]/u;
const TAG_CHAR = /[\p{L}\p{N}_/-]/u;

/** Guards a line that would otherwise start a heading, a list, a quote… */
function escapeLineStart(line: string): string {
  // A rule, the line under a table's head, or the one that makes a heading of the line above.
  if (RULE.test(line) || isTableRule(line) || /^\s*=+\s*$/.test(line)) return line.replace(/\S/, "\\$&");
  return line
    .replace(/^(#{1,6})(\s|$)/, "\\$1$2")
    .replace(/^([+-])(\s|$)/, "\\$1$2")
    .replace(/^(\d{1,9})([.)])(\s|$)/, "$1\\$2$3")
    .replace(/^(>|~~~|\|)/, "\\$1");
}

/* ================================================================== *
 * Reading
 * ================================================================== */

export interface MarkdownReadOptions {
  /**
   * Turns an embedded file reference (`![[x.png]]`, `![](img/x.png)`)
   * into a data URI, or null when it cannot be found or read. Without
   * it only `data:` and `http(s)` pictures come in.
   */
  resolveAttachment?: (reference: string) => string | null;
  /** Turns an embedded `.canvas` reference into a diagram block (vault import). */
  resolveCanvas?: (reference: string) => Block | null;
}

/**
 * Splits YAML front matter off a file. Only the shapes Obsidian writes
 * are read: `key: scalar`, `key: [a, b]`, a key followed by `- item`
 * lines, and `|`/`>` blocks. Quoted strings are remembered as quoted,
 * so "42" stays text.
 */
export function parseFrontMatter(source: string): { data: { key: string; value: unknown; quoted: boolean }[]; body: string } {
  const text = source.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  const match = /^---[ \t]*\n([\s\S]*?)\n(?:---|\.\.\.)[ \t]*(?:\n|$)/.exec(text);
  if (!match) return { data: [], body: text };
  const lines = match[1]!.split("\n");
  const data: { key: string; value: unknown; quoted: boolean }[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (!line.trim() || line.trimStart().startsWith("#") || /^\s/.test(line)) continue;
    const pair = keyAndValue(line);
    if (!pair) continue;
    // A key is text whatever it looks like (`2024:`, `true:`).
    const written = pair.key.trim();
    const read = unquote(written);
    const key = read.quoted ? String(read.value) : written;
    const raw = pair.value.trim();
    if (raw === "" || raw === "|" || raw === ">" || raw === "|-" || raw === ">-") {
      const items: string[] = [];
      const block: string[] = [];
      while (i + 1 < lines.length && (/^\s/.test(lines[i + 1]!) || !lines[i + 1]!.trim())) {
        i += 1;
        const inner = lines[i]!.trim();
        if (!inner) continue;
        if (raw === "" && inner.startsWith("- ")) items.push(String(unquote(inner.slice(2).trim()).value ?? ""));
        else if (raw === "" && inner === "-") items.push("");
        else block.push(inner);
      }
      if (items.length) data.push({ key, value: items.filter(Boolean), quoted: false });
      else if (block.length) data.push({ key, value: block.join(raw.startsWith(">") ? " " : "\n"), quoted: true });
      else data.push({ key, value: null, quoted: false });
      continue;
    }
    if (raw.startsWith("[") && raw.endsWith("]")) {
      const inner = raw.slice(1, -1).trim();
      const items = inner ? splitFlow(inner).map((item) => String(unquote(item.trim()).value ?? "")) : [];
      data.push({ key, value: items.filter(Boolean), quoted: false });
      continue;
    }
    const scalar = unquote(withoutComment(raw));
    data.push({ key, value: scalar.value, quoted: scalar.quoted });
  }
  return { data, body: text.slice(match[0].length) };
}

/** `key: value` as written; a quoted key may hold a colon. */
function keyAndValue(line: string): { key: string; value: string } | null {
  const quoted = /^("(?:[^"\\]|\\.)*"|'[^']*')\s*:(?:\s+(.*))?$/.exec(line);
  if (quoted) return { key: quoted[1]!, value: quoted[2] ?? "" };
  const colon = line.indexOf(":");
  const value = line.slice(colon + 1);
  if (colon < 1 || (value && !/^\s/.test(value)) || /[\r\u2028\u2029]/.test(value.trim())) return null;
  return { key: line.slice(0, colon), value };
}

/** A value without the `# comment` after it; a `#` between quotes is part of the value. */
function withoutComment(raw: string): string {
  const quoted = /^(?:"(?:[^"\\]|\\[\s\S])*"|'(?:[^']|'')*')(?=\s+#|$)/.exec(raw);
  if (quoted) return quoted[0];
  const at = raw.search(/(?<=\s)#/);
  return at === -1 ? raw : raw.slice(0, at).trimEnd();
}

function splitFlow(text: string): string[] {
  const out: string[] = [];
  let current = "";
  let quote = "";
  for (const c of text) {
    if (quote) {
      current += c;
      if (c === quote) quote = "";
    } else if (c === '"' || c === "'") {
      quote = c;
      current += c;
    } else if (c === ",") {
      out.push(current);
      current = "";
    } else current += c;
  }
  out.push(current);
  return out;
}

function unquote(raw: string): { value: unknown; quoted: boolean } {
  if (raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2) {
    try {
      return { value: JSON.parse(raw), quoted: true };
    } catch {
      return { value: raw.slice(1, -1), quoted: true };
    }
  }
  if (raw.startsWith("'") && raw.endsWith("'") && raw.length >= 2) return { value: raw.slice(1, -1).replace(/''/g, "'"), quoted: true };
  if (/^(true|false)$/i.test(raw)) return { value: raw.toLowerCase() === "true", quoted: false };
  if (/^(null|~)$/i.test(raw)) return { value: null, quoted: false };
  if (/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(raw)) return { value: Number(raw), quoted: false };
  return { value: raw, quoted: false };
}

/** Front matter as page properties, each typed by what it holds. */
export function propertiesOf(data: { key: string; value: unknown; quoted: boolean }[]): PageProperty[] {
  const seen = new Set<string>();
  const out: PageProperty[] = [];
  for (const { key, value, quoted } of data) {
    const name = key.trim();
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    const type = quoted ? "text" : value === null ? "text" : inferType(value);
    out.push({ key: name, type, value: coerce(value, type) });
  }
  return out;
}

/**
 * One Markdown file as pages of a note — one page, titled after the
 * file. Front matter becomes its properties; a first `# Heading` that
 * only repeats the title is dropped, since the page prints its title.
 * `[[links]]` are left pending: run `resolveWikiLinks` over every page
 * of the import afterwards (`markdownToDoc` does both).
 */
export function markdownToPages(source: string, title: string, options: MarkdownReadOptions = {}): DocPage[] {
  const { data, body: text } = parseFrontMatter(source);
  // A review exported with the page (`threadsMarkdown`) comes back as its threads.
  const review = text.includes("\n-->") ? THREADS_MARKDOWN.exec(text) : null;
  const body = review ? text.replace(THREADS_MARKDOWN, "") : text;
  const blocks = parseBlocks(body.split("\n"), options);
  const first = blocks[0];
  if (first?.kind === "heading" && first.level === 1 && plainText(first.html).toLowerCase() === title.trim().toLowerCase()) {
    blocks.shift();
  }
  const page = newPage(title || "Untitled page", blocks.length ? blocks : [paragraph()]);
  page.properties = propertiesOf(data);
  if (review) {
    const threads = parseThreadsMarkdown(review[1]!, newId);
    if (threads.length) {
      page.threads = threads;
      syncAnchors(page, { rewrap: true });
    }
  }
  return [page];
}

/** A Markdown file as a whole note, its links resolved. */
export function markdownToDoc(source: string, title: string, options: MarkdownReadOptions = {}): NoterDoc {
  const pages = markdownToPages(source, title, options);
  resolveWikiLinks(pages);
  return { version: DOC_VERSION, title: title || "Untitled note", print: defaultPrint(), pages };
}

/* --------------------------------- blocks --------------------------------- */

const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const LIST = /^([ \t]*)([-*+]|\d{1,9}[.)])(?:[ \t]+(.*)|[ \t]*$)/;
const QUOTE = /^ {0,3}>/;
const EMBED = /^\s*!\[\[([^\]]+)\]\]\s*$/;

/** ```` ```lang ````: the marks that open a code block and its language, or null. */
function fenceOf(line: string): { mark: string; language: string } | null {
  const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line);
  if (!mark) return null;
  const info = line.slice(mark[0].length);
  return info.includes("`") ? null : { mark: mark[1]!, language: info.trim().split(/\s/, 1)[0]! };
}

/** A line that is only a picture, `![alt](url "title")`: its alt text and address. */
function pictureOf(line: string): { alt: string; url: string } | null {
  const text = line.trim();
  const close = text.startsWith("![") ? text.indexOf("](", 2) : -1;
  if (close === -1 || !text.endsWith(")") || text.indexOf("]", 2) !== close) return null;
  let url = text.slice(close + 2, -1).trim();
  const title = url.endsWith('"') ? url.lastIndexOf('"', url.length - 2) : -1;
  if (title === 0 || (title > 0 && /\s/.test(url[title - 1]!))) url = url.slice(0, title).trimEnd();
  url = url.replace(/^</, "").replace(/>$/, "");
  return /[)>]/.test(url) ? null : { alt: text.slice(2, close), url: url.trim() };
}

/**
 * `## Heading ##`: its level and words, or null. The closing marks and
 * the spaces around the words are dropped; `#tag` is not a heading.
 */
function headingOf(line: string): { level: number; text: string } | null {
  const start = /^ {0,3}(#{1,6})(?=[ \t]|$)/.exec(line);
  // A line of one of the rarer line ends is not one line.
  if (!start || /[\r\u2028\u2029]/.test(line)) return null;
  const blank = (at: number) => line[at] === " " || line[at] === "\t";
  let from = start[0].length;
  let to = line.length;
  while (from < to && blank(from)) from += 1;
  while (to > from && blank(to - 1)) to -= 1;
  let marks = to;
  while (marks > from && line[marks - 1] === "#") marks -= 1;
  if (marks < to && marks > from && blank(marks - 1)) {
    to = marks;
    while (to > from && blank(to - 1)) to -= 1;
  }
  return { level: Math.min(3, start[1]!.length), text: line.slice(from, to) };
}

function startsBlock(line: string, next: string | undefined): boolean {
  return (
    !!fenceOf(line) ||
    !!headingOf(line) ||
    RULE.test(line) ||
    QUOTE.test(line) ||
    (LIST.test(line) && !!LIST.exec(line)![3]) ||
    /^\s*\$\$\s*$/.test(line) ||
    (line.includes("|") && next !== undefined && isTableRule(next))
  );
}

/**
 * True when the file's paragraphs are hard-wrapped prose (a README at
 * 72 or 80 columns): their line ends are then only where the writer's
 * editor wrapped, and join with a space, as GitHub shows them. A file
 * whose paragraphs are one line each (Noter's own, Obsidian's) keeps a
 * single line end as a line break, as Obsidian does.
 */
export function looksHardWrapped(lines: string[]): boolean {
  let paragraphs = 0;
  let wrapped = 0;
  let run: string[] = [];
  let fenced = false;
  const close = () => {
    if (run.length > 1) {
      paragraphs += 1;
      const body = run.slice(0, -1);
      if (body.every((line) => line.trim().length >= 40 && line.length <= 110 && !/( {2}|\\)$/.test(line))) wrapped += 1;
    }
    run = [];
  };
  for (const line of lines) {
    if (fenceOf(line)) {
      fenced = !fenced;
      close();
      continue;
    }
    if (fenced) continue;
    const plain = line.trim() && !headingOf(line) && !LIST.test(line) && !QUOTE.test(line) && !line.includes("|") && !/^\s*</.test(line);
    if (plain) run.push(line);
    else close();
  }
  close();
  return paragraphs >= 3 && wrapped / paragraphs >= 0.6;
}

/** A table cell that is only a picture, maybe linked: `![alt](x.png)` or `[![alt](x.png)](x.png)`. */
const CELL_IMAGE = /^\s*(?:\[\s*)?!\[([^\]]*)\]\(\s*<?([^)>\s]+)>?(?:\s+"[^"]*")?\s*\)(?:\s*\]\([^)]*\))?\s*$/;

/**
 * A table of screenshots (a README's gallery: a row of labels, a row of
 * pictures under them) as the pictures one after another, each with its
 * label as the caption. Null when the table is not mostly pictures.
 */
function galleryOf(rows: string[][], options: MarkdownReadOptions, inline: (text: string) => string): Block[] | null {
  const cells = rows.flat().filter((cell) => cell.trim());
  const pictures = cells.filter((cell) => CELL_IMAGE.test(cell));
  if (pictures.length < 2 || pictures.length * 3 < cells.length) return null;
  const blocks: Block[] = [];
  let labels: string[] = [];
  for (const row of rows) {
    if (!row.some((cell) => CELL_IMAGE.test(cell))) {
      labels = row.map((cell) => plainText(inline(cell)).trim());
      continue;
    }
    row.forEach((cell, column) => {
      const found = CELL_IMAGE.exec(cell);
      if (!found) return;
      const url = found[2]!;
      const src = imageSource(url) || options.resolveAttachment?.(safeDecode(url)) || "";
      const caption = labels[column] || found[1]!;
      if (!src) {
        blocks.push(paragraph(inline(caption)));
        return;
      }
      const picture = image(src, found[1]!);
      picture.caption = caption;
      picture.border = true;
      blocks.push(picture);
    });
    labels = [];
  }
  return blocks;
}

function parseBlocks(lines: string[], options: MarkdownReadOptions): Block[] {
  const blocks: Block[] = [];
  let i = 0;
  const inline = (text: string) => sanitizeHtml(parseInline(text));
  const softWraps = looksHardWrapped(lines);
  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Obsidian comments: %% … %%, possibly over several lines.
    if (line.trim().startsWith("%%")) {
      const rest = line.trim().slice(2);
      if (rest.includes("%%")) {
        i += 1;
        continue;
      }
      i += 1;
      while (i < lines.length && !lines[i]!.includes("%%")) i += 1;
      i += 1;
      continue;
    }

    const fence = fenceOf(line);
    if (fence) {
      const { mark } = fence;
      const closes = new RegExp(`^ {0,3}${mark[0]}{${mark.length},}\\s*$`);
      const body: string[] = [];
      i += 1;
      while (i < lines.length && !closes.test(lines[i]!)) {
        body.push(lines[i]!);
        i += 1;
      }
      i += 1;
      blocks.push(codeBlock(body.join("\n"), fence.language));
      continue;
    }

    if (/^\s*\$\$\s*$/.test(line)) {
      const body: string[] = [];
      i += 1;
      while (i < lines.length && !/^\s*\$\$\s*$/.test(lines[i]!)) body.push(lines[i++]!);
      i += 1;
      blocks.push(codeBlock(body.join("\n"), "math"));
      continue;
    }

    if (HTML_BLOCK.test(line)) {
      const body: string[] = [];
      while (i < lines.length && lines[i]!.trim()) body.push(lines[i++]!);
      blocks.push(...htmlToBlocks(body.join("\n"), (url) => options.resolveAttachment?.(url), inline));
      continue;
    }

    const head = headingOf(line);
    if (head) {
      blocks.push(heading(inline(head.text), head.level as 1 | 2 | 3));
      i += 1;
      continue;
    }

    if (RULE.test(line)) {
      blocks.push(divider());
      i += 1;
      continue;
    }

    if (line.includes("|") && i + 1 < lines.length && isTableRule(lines[i + 1]!)) {
      const rows: string[][] = [splitRow(line)];
      i += 2;
      while (i < lines.length && lines[i]!.trim() && lines[i]!.includes("|")) rows.push(splitRow(lines[i++]!));
      const width = rows[0]!.length;
      const gallery = galleryOf(rows, options, inline);
      if (gallery) {
        blocks.push(...gallery);
        continue;
      }
      const headerBlank = rows[0]!.every((cell) => !cell.trim());
      if (headerBlank) rows.shift();
      const table: TableBlock = {
        kind: "table",
        id: newId("tb"),
        header: !headerBlank,
        style: "grid",
        rows: rows.map((cells) => tableRow(Array.from({ length: width }, (_, c) => inline(cells[c] ?? "")))),
      };
      if (!table.rows.length) table.rows.push(tableRow(Array.from({ length: width }, () => "")));
      blocks.push(table);
      continue;
    }

    if (QUOTE.test(line)) {
      const body: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i]!)) body.push(lines[i++]!.replace(/^ {0,3}> ?/, ""));
      let cite = "";
      const callout = /^\[!([\w-]+)\][+-]?\s*(.*)$/.exec(body[0] ?? "");
      if (callout) {
        body.shift();
        cite = callout[2]!.trim() || callout[1]!.charAt(0).toUpperCase() + callout[1]!.slice(1);
      } else {
        const last = body.length > 1 ? body[body.length - 1]! : "";
        const attribution = /^(?:—|--)\s+(.+)$/.exec(last);
        if (attribution) {
          body.pop();
          cite = attribution[1]!.trim();
          if (body.length && !body[body.length - 1]!.trim()) body.pop();
        }
      }
      const text = body.map((entry) => entry.replace(/^\s*(?:[-*+]\s+)/, "• ")).join("\n").trim();
      blocks.push(quote(inline(text), plainText(sanitizeHtml(parseInline(cite)))));
      continue;
    }

    const list = LIST.exec(line);
    if (list && list[3] !== undefined) {
      const parsed = parseList(lines, i);
      blocks.push(...parsed.blocks.map((entry) => listBlockOf(entry, inline)));
      i = parsed.end;
      continue;
    }

    const embed = EMBED.exec(line);
    if (embed) {
      const reference = embed[1]!.split("|")[0]!.trim();
      if (/\.canvas$/i.test(reference) && options.resolveCanvas) {
        const diagram = options.resolveCanvas(reference);
        if (diagram) {
          blocks.push(diagram);
          i += 1;
          continue;
        }
      }
      if (IMAGE_FILE.test(reference)) {
        const src = options.resolveAttachment?.(reference) ?? null;
        if (src) {
          blocks.push(image(src, reference.replace(/^.*\//, "").replace(/\.[^.]+$/, "")));
          i += 1;
          continue;
        }
      }
    }
    const picture = pictureOf(line);
    if (picture) {
      const { alt, url } = picture;
      const src = imageSource(url) || options.resolveAttachment?.(safeDecode(url)) || "";
      if (src) {
        blocks.push(image(src, alt));
        i += 1;
        continue;
      }
    }

    // A paragraph: every line up to a blank one or the start of a block.
    const body: string[] = [line.trim()];
    i += 1;
    let setext: 1 | 2 | 0 = 0;
    while (i < lines.length && lines[i]!.trim()) {
      const next = lines[i]!;
      if (/^ {0,3}=+\s*$/.test(next)) setext = 1;
      else if (/^ {0,3}-+\s*$/.test(next)) setext = 2;
      if (setext) {
        i += 1;
        break;
      }
      if (startsBlock(next, lines[i + 1]) || EMBED.test(next)) break;
      body.push(next.trim());
      i += 1;
    }
    // Hard-wrapped prose: line ends join with a space, except a hard break (two spaces or a backslash).
    const text = softWraps ? body.map((entry, index) => (index === body.length - 1 ? entry : entry.endsWith("\\") ? `${entry.slice(0, -1)}\n` : `${entry} `)).join("") : body.join("\n");
    blocks.push(setext ? heading(inline(text.replace(/\n/g, " ")), setext) : paragraph(inline(text)));
  }
  return blocks;
}

interface RawItem {
  depth: number;
  text: string;
  done: boolean;
  task: boolean;
  ordered: boolean;
}

/** Columns of leading whitespace, a tab counting to the next multiple of four. */
function columns(space: string): number {
  let col = 0;
  for (const c of space) col = c === "\t" ? col + 4 - (col % 4) : col + 1;
  return col;
}

/** Reads a run of list items; a change of marker kind at the top level starts a new list. */
function parseList(lines: string[], start: number): { blocks: RawItem[][]; end: number } {
  const groups: RawItem[][] = [[]];
  const stack: number[] = [];
  let i = start;
  let lastBlank = false;
  while (i < lines.length) {
    const line = lines[i]!;
    const match = LIST.exec(line);
    if (match && match[3] !== undefined) {
      const col = columns(match[1]!);
      while (stack.length && stack[stack.length - 1]! > col) stack.pop();
      if (!stack.length || stack[stack.length - 1]! < col) stack.push(col);
      const depth = stack.length - 1;
      const ordered = /\d/.test(match[2]!);
      let text = match[3] ?? "";
      const task = /^\[([ xX])\](?:\s+|$)/.exec(text);
      if (task) text = text.slice(task[0].length);
      const item: RawItem = { depth, text, done: !!task && task[1] !== " ", task: !!task, ordered };
      const group = groups[groups.length - 1]!;
      if (depth === 0 && group.length && group.find((entry) => entry.depth === 0)!.ordered !== ordered) groups.push([item]);
      else group.push(item);
      lastBlank = false;
      i += 1;
      continue;
    }
    if (!line.trim()) {
      // A blank line ends the list unless another item follows it.
      let next = i + 1;
      while (next < lines.length && !lines[next]!.trim()) next += 1;
      const following = lines[next];
      if (following !== undefined && LIST.test(following) && (LIST.exec(following)![3] !== undefined)) {
        i = next;
        lastBlank = true;
        continue;
      }
      if (following !== undefined && /^\s+\S/.test(following) && columns(/^\s*/.exec(following)![0]) >= 2) {
        i = next;
        lastBlank = true;
        continue;
      }
      break;
    }
    const indented = /^\s+\S/.test(line);
    if ((indented || !lastBlank) && !startsBlock(line, lines[i + 1])) {
      const group = groups[groups.length - 1]!;
      const last = group[group.length - 1];
      if (!last) break;
      last.text += `\n${line.trim()}`;
      i += 1;
      continue;
    }
    break;
  }
  return { blocks: groups.filter((group) => group.length), end: i };
}

function listBlockOf(items: RawItem[], inline: (text: string) => string): ListBlock {
  const style: ListStyle = items.some((item) => item.task) ? "todo" : items[0]?.ordered ? "ordered" : "bullet";
  return {
    kind: "list",
    id: newId("ul"),
    style,
    items: items.map((item) => {
      const entry = listItem(inline(item.text), Math.min(3, item.depth));
      entry.done = item.done;
      return entry;
    }),
  };
}

/* ------------------------------ resolving links ------------------------------ */

/** The page title a `[[target]]` means: no heading or block part, no folders, no `.md`. */
export function wikiTitle(target: string): string {
  return cutTail(target, /[#^]/)
    .replace(/^.*\//, "")
    .replace(/\.md$/i, "")
    .trim();
}

/**
 * Points every pending `[[link]]` in these pages at the page it names
 * (by title, exactly first, then ignoring case), or turns it back into
 * `[[target]]` text when no page has that title. Returns how many links
 * found no page.
 */
export function resolveWikiLinks(pages: DocPage[], others: DocPage[] = []): number {
  const exact = new Map<string, string>();
  const loose = new Map<string, string>();
  for (const page of [...pages, ...others]) {
    if (!exact.has(page.title)) exact.set(page.title, page.id);
    const key = page.title.toLowerCase();
    if (!loose.has(key)) loose.set(key, page.id);
  }
  let unresolved = 0;
  const fix = (html: string): string =>
    html.replace(/<a href="#wiki:([^"]*)">([\s\S]*?)<\/a>/g, (_whole, encoded: string, label: string) => {
      const target = safeDecodeComponent(decodeEntities(encoded));
      const title = wikiTitle(target);
      const id = exact.get(title) ?? loose.get(title.toLowerCase());
      if (id) return `<a href="#${escapeHtml(id)}">${label}</a>`;
      unresolved += 1;
      const shown = decodeEntities(label);
      return escapeHtml(shown && shown !== target ? `[[${target}|${shown}]]` : `[[${target}]]`);
    });
  const walk = (value: unknown): unknown => {
    if (typeof value === "string") return value.includes("#wiki:") ? fix(value) : value;
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i += 1) value[i] = walk(value[i]);
      return value;
    }
    if (value && typeof value === "object") {
      const record = value as Record<string, unknown>;
      for (const key of Object.keys(record)) record[key] = walk(record[key]);
    }
    return value;
  };
  for (const page of pages) walk(page.blocks);
  return unresolved;
}

function safeDecodeComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/* ------------------------------ moving pages ------------------------------ */

/**
 * Pages from another note, made safe to put into this one: every page
 * and block gets a fresh id, and links between the moved pages (and
 * contents entries pointing at them) follow their pages to the new ids.
 */
export function freshPages(pages: DocPage[]): DocPage[] {
  const ids = new Map(pages.map((page) => [page.id, newId("pg")]));
  let json = JSON.stringify(pages.map((page) => page.blocks));
  for (const [from, to] of ids) {
    json = json.split(`#${from}\\"`).join(`#${to}\\"`).split(`"target":"${from}"`).join(`"target":"${to}"`);
  }
  const blocks = JSON.parse(json) as Block[][];
  return pages.map((page, index) => ({
    ...page,
    id: ids.get(page.id)!,
    properties: page.properties.map((property) => ({ ...property })),
    blocks: copyBlocks(blocks[index]!),
  }));
}
