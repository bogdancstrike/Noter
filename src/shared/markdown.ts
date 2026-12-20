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
 * DOM-free and dependency-free: the Bun process reads vaults with it,
 * the view reads a dropped file with it, and the tests run it.
 */
import { parseThreadsMarkdown, syncAnchors, THREADS_MARKDOWN, threadsMarkdown } from "./comments";
import { copyBlocks, gatherContents, BLOCK_LABEL, blockSummary, code as codeBlock, divider, heading, image, imageSource, listItem, newPage, paragraph, quote, tableRow } from "./document";
import { newId } from "./diagram";
import { renderDiagram } from "./render";
import { renderSequence } from "./sequence";
import { renderGantt } from "./gantt";
import { graphPages, graphSvg } from "./graphsvg";
import { analyticsPlaceholder, analyticsSnapshot } from "./analyticsblock";
import { cardDone, columnCards, walkSubtasks } from "./kanban";
import { coerce, inferType } from "./properties";
import { escapeHtml, plainText, sanitizeHtml } from "./richtext";
import { pageIdOfHref } from "./links";
import { DOC_VERSION, type Block, type DocPage, type ListBlock, type ListStyle, type NoterDoc, type PageProperty, type TableBlock } from "./types";
import { defaultPrint } from "./document";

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
    parts.push(`${"#".repeat(depth)} ${escapeLineStart(escapeMd(page.title || "Untitled page"))}`);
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
    else if (type === "date") lines.push(`${key}:${value ? ` ${value}` : ""}`);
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

function headingMarks(level: number, ctx: WriteContext): string {
  return "#".repeat(Math.max(1, Math.min(6, level + ctx.shift)));
}

function blockToMarkdown(block: Block, ctx: WriteContext): string {
  switch (block.kind) {
    case "heading":
      return `${headingMarks(block.level, ctx)} ${inlineMd(block.html, ctx, { br: " " })}`;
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
    // An analytics block: a table of the note's numbers as they were on
    // export (a vault-wide one, which one note cannot know, a callout).
    case "analytics": {
      const snapshot = analyticsSnapshot(block, ctx.doc);
      if (!snapshot) return `> [!info] ${escapeMd(analyticsPlaceholder(block))}`;
      const table = gfmTable([snapshot.title, "Value"], snapshot.rows.map(([label, value]) => [escapeCell(label), escapeCell(value)]));
      return [block.caption ? `**${escapeMd(block.caption)}**\n` : "", table, "", `*Snapshot of ${snapshot.day}.*`].filter((line, at) => at > 0 || line).join("\n");
    }
    case "project": {
      const project = block.project;
      const name = block.caption || project.name || "Project plan";
      const rows = project.tasks.map((task) => [
        `${"&nbsp;".repeat(task.level * 2)}${escapeCell(task.name)}`,
        task.start,
        task.finish,
        `${task.duration}d`,
        `${task.percent}%`,
      ]);
      const table = gfmTable(["Task", "Start", "Finish", "Duration", "Done"], rows);
      return `${drawing(renderGantt(project, { folding: false }).svg, name, ctx)}\n\n${table}`;
    }
    case "cover": {
      const lines = [`${headingMarks(1, ctx)} ${inlineMd(block.title, ctx, { br: " " }) || "Untitled"}`];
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
        lines.push("", `${headingMarks(3, ctx)} ${escapeMd(column.title)}`, "");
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
    default: {
      // A block kind Markdown has no form for: say what was here.
      const anyBlock = block as Block;
      const label = (BLOCK_LABEL as Record<string, string>)[anyBlock.kind] ?? anyBlock.kind;
      let summary = "";
      try {
        summary = blockSummary(anyBlock);
      } catch {
        /* a kind the summary does not know */
      }
      return `> [!info] ${escapeMd(label)}${summary ? `: ${escapeMd(summary)}` : ""}\n> This Noter block has no Markdown form.`;
    }
  }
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
    lines.push(`${"\t".repeat(depth)}${marker} ${inlineMd(item.html, ctx, { br: "<br>" })}`.trimEnd());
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

const EXTENSION: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/avif": "avif",
  "image/bmp": "bmp",
  "image/svg+xml": "svg",
};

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
        return wrap(inner(), "**");
      case "i":
        return wrap(inner(), "*");
      case "s":
        return wrap(inner(), "~~");
      case "mark":
        return wrap(inner(), "==");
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
        if (href.startsWith("#wiki:")) return wikiLink(decodeURIComponent(href.slice(6)), nodeText(node));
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
  if (options.br !== "\n") out = out.replace(/(<br>)+$/, "");
  return out.trim();
}

/** Wraps in a delimiter, keeping the spaces at the edges outside it. */
function wrap(text: string, delimiter: string): string {
  const match = /^(\s*)([\s\S]*?)(\s*)$/.exec(text)!;
  return match[2] ? `${match[1]}${delimiter}${match[2]}${delimiter}${match[3]}` : text;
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
  return line
    .replace(/^(#{1,6})(\s|$)/, "\\$1$2")
    .replace(/^([>+-])(\s|$)/, "\\$1$2")
    .replace(/^(\d{1,9})([.)])(\s|$)/, "$1\\$2$3")
    .replace(/^(-{3,}|_{3,}|={3,})\s*$/, "\\$1")
    .replace(/^(~~~|\|)/, "\\$1");
}

const ENTITY: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'" };

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (whole, code: string) => {
    const lower = code.toLowerCase();
    if (lower.startsWith("#x")) return String.fromCodePoint(parseInt(lower.slice(2), 16));
    if (lower.startsWith("#") && lower !== "#39") return String.fromCodePoint(Number(lower.slice(1)));
    return ENTITY[lower] ?? whole;
  });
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
    const pair = /^("(?:[^"\\]|\\.)*"|'[^']*'|[^:]+?)\s*:(?:\s+(.*))?$/.exec(line);
    if (!pair) continue;
    const key = unquote(pair[1]!.trim()).value as string;
    const raw = (pair[2] ?? "").trim();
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
    const scalar = unquote(raw.replace(/\s+#.*$/, ""));
    data.push({ key, value: scalar.value, quoted: scalar.quoted });
  }
  return { data, body: text.slice(match[0].length) };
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
  const review = THREADS_MARKDOWN.exec(text);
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

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)[^`]*$/;
const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const LIST = /^([ \t]*)([-*+]|\d{1,9}[.)])(?:[ \t]+(.*)|[ \t]*$)/;
const QUOTE = /^ {0,3}>/;
const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const EMBED = /^\s*!\[\[([^\]]+)\]\]\s*$/;
const IMAGE = /^\s*!\[([^\]]*)\]\(\s*<?([^)>]*?)>?(?:\s+"[^"]*")?\s*\)\s*$/;

function startsBlock(line: string, next: string | undefined): boolean {
  return (
    FENCE.test(line) ||
    HEADING.test(line) ||
    RULE.test(line) ||
    QUOTE.test(line) ||
    (LIST.test(line) && !!LIST.exec(line)![3]) ||
    /^\s*\$\$\s*$/.test(line) ||
    (line.includes("|") && next !== undefined && TABLE_RULE.test(next) && next.includes("-"))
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
    if (FENCE.test(line)) {
      fenced = !fenced;
      close();
      continue;
    }
    if (fenced) continue;
    const plain = line.trim() && !HEADING.test(line) && !LIST.test(line) && !QUOTE.test(line) && !line.includes("|") && !/^\s*</.test(line);
    if (plain) run.push(line);
    else close();
  }
  close();
  return paragraphs >= 3 && wrapped / paragraphs >= 0.6;
}

/** Block-level HTML a README starts a block with (`<p align="center">`, `<img>`, `<h1>`…). */
const HTML_BLOCK = /^ {0,3}<(p|div|h[1-6]|img|picture|a|center|details|summary|br|hr|table|figure)(\s|>|\/>|$)/i;

/** An attribute of one HTML tag. */
function tagAttr(tag: string, name: string): string {
  const match = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag);
  return decodeEntities(match?.[1] ?? match?.[2] ?? match?.[3] ?? "");
}

/**
 * A block of HTML in a Markdown file, as blocks: headings stay headings,
 * a picture on its own becomes a picture, a row of small pictures (the
 * badges under a README's title) becomes their names, links stay links
 * and the rest is text.
 */
function htmlToBlocks(html: string, options: MarkdownReadOptions, inline: (text: string) => string): Block[] {
  const blocks: Block[] = [];
  // Comments and wrappers that carry nothing.
  const source = html.replace(/<!--[\s\S]*?-->/g, "");
  const pieces = source.split(/(<h[1-6][^>]*>[\s\S]*?<\/h[1-6]>|<hr\s*\/?>)/i);
  for (const piece of pieces) {
    if (!piece.trim()) continue;
    const head = /^<h([1-6])[^>]*>([\s\S]*?)<\/h\1>$/i.exec(piece.trim());
    if (head) {
      blocks.push(heading(inline(htmlInline(head[2]!)), Math.min(3, Number(head[1])) as 1 | 2 | 3));
      continue;
    }
    if (/^<hr/i.test(piece.trim())) {
      blocks.push(divider());
      continue;
    }
    const images = [...piece.matchAll(/<img\b[^>]*>/gi)].map((match) => match[0]);
    const words = htmlInline(piece.replace(/<img\b[^>]*>/gi, "")).replace(/[·|•]/g, " ").trim();
    if (images.length === 1 && !words) {
      const tag = images[0]!;
      const url = tagAttr(tag, "src");
      const src = imageSource(url) || options.resolveAttachment?.(safeDecode(url)) || "";
      if (src) {
        const picture = image(src, tagAttr(tag, "alt"));
        const width = Number.parseInt(tagAttr(tag, "width"), 10);
        // A small picture (a logo) stays small, centred as the HTML had it.
        // As a share of a ~900 px text column, so a 112 px logo shows at about 112 px.
        if (width > 0 && width < 400) picture.width = Math.max(10, Math.round((width / 900) * 100));
        if (/align\s*=\s*"?center/i.test(piece)) picture.align = "center";
        blocks.push(picture);
        continue;
      }
    }
    if (images.length > 1 && !words) {
      // Badges: their names, in a line.
      const names = images.map((tag) => tagAttr(tag, "alt") || tagAttr(tag, "title")).filter(Boolean);
      if (names.length) blocks.push(paragraph(inline(names.join(" · "))));
      continue;
    }
    const text = htmlInline(piece.replace(/<img\b[^>]*>/gi, (tag) => tagAttr(tag, "alt"))).trim();
    if (text) blocks.push(paragraph(inline(text)));
  }
  return blocks;
}

/** Inline HTML as Markdown the inline reader takes: links, emphasis, breaks; other tags dropped. */
function htmlInline(html: string): string {
  return decodeEntities(
    html
      // Line ends in HTML are spaces; only <br> breaks a line.
      .replace(/\s*\n\s*/g, " ")
      .replace(/<a\b[^>]*>([\s\S]*?)<\/a>/gi, (tag, label: string) => {
        const href = tagAttr(tag, "href");
        return href ? `[${label.replace(/<[^>]+>/g, "").trim()}](${href})` : label;
      })
      .replace(/<(b|strong)>([\s\S]*?)<\/\1>/gi, "**$2**")
      .replace(/<(i|em)>([\s\S]*?)<\/\1>/gi, "*$2*")
      .replace(/<code>([\s\S]*?)<\/code>/gi, "`$1`")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/?[a-z][^>]*>/gi, "")
      .split("\n")
      .map((line) => line.trim())
      .join("\n")
      .replace(/\n{2,}/g, "\n"),
  ).replace(/^\n+|\n+$/g, "");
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

    const fence = FENCE.exec(line);
    if (fence) {
      const mark = fence[1]!;
      const body: string[] = [];
      i += 1;
      while (i < lines.length && !new RegExp(`^ {0,3}${mark[0] === "`" ? "`" : "~"}{${mark.length},}\\s*$`).test(lines[i]!)) {
        body.push(lines[i]!);
        i += 1;
      }
      i += 1;
      blocks.push(codeBlock(body.join("\n"), fence[2] ?? ""));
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
      blocks.push(...htmlToBlocks(body.join("\n"), options, inline));
      continue;
    }

    const head = HEADING.exec(line);
    if (head && !/^ {0,3}#{1,6}[^\s#]/.test(line)) {
      const level = Math.min(3, head[1]!.length) as 1 | 2 | 3;
      blocks.push(heading(inline(head[2] ?? ""), level));
      i += 1;
      continue;
    }

    if (RULE.test(line)) {
      blocks.push(divider());
      i += 1;
      continue;
    }

    if (line.includes("|") && i + 1 < lines.length && TABLE_RULE.test(lines[i + 1]!) && lines[i + 1]!.includes("-")) {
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
    const picture = IMAGE.exec(line);
    if (picture) {
      const url = picture[2]!.trim();
      const src = imageSource(url) || options.resolveAttachment?.(safeDecode(url)) || "";
      if (src) {
        blocks.push(image(src, picture[1]!));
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
    const text = softWraps
      ? body.reduce((all, line, index) => (index === 0 ? line : /\\$/.test(all) ? `${all.slice(0, -1)}\n${line}` : `${all} ${line}`), "")
      : body.join("\n");
    blocks.push(setext ? heading(inline(text.replace(/\n/g, " ")), setext) : paragraph(inline(text)));
  }
  return blocks;
}

const IMAGE_FILE = /\.(png|jpe?g|gif|webp|avif|bmp|svg)$/i;

function safeDecode(value: string): string {
  try {
    return decodeURI(value);
  } catch {
    return value;
  }
}

function splitRow(line: string): string[] {
  let text = line.trim();
  if (text.startsWith("|")) text = text.slice(1);
  if (text.endsWith("|") && !text.endsWith("\\|")) text = text.slice(0, -1);
  const cells: string[] = [];
  let current = "";
  let inCode = false;
  let inWiki = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i]!;
    if (c === "\\" && text[i + 1] === "|") {
      // Inside a wiki link `\|` is Obsidian's alias separator in a table.
      current += inWiki ? "|" : "\\|";
      i += 1;
      continue;
    }
    if (c === "`") inCode = !inCode;
    if (text.startsWith("[[", i)) inWiki += 1;
    if (text.startsWith("]]", i) && inWiki) inWiki -= 1;
    if (c === "|" && !inCode && !inWiki) {
      cells.push(current.trim());
      current = "";
      continue;
    }
    current += c;
  }
  cells.push(current.trim());
  return cells;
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

/* --------------------------------- inline --------------------------------- */

const PUNCTUATION = /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/;
const INLINE_HTML = /^<(\/?)(b|i|u|s|em|strong|code|mark|sub|sup|br|kbd|del|ins|strike)\s*\/?>/i;
const ALNUM = /[\p{L}\p{N}]/u;

/**
 * Markdown inline text as rich-text HTML (before sanitising). Handles
 * escapes, code spans, `[[wiki]]` links (left pending as `#wiki:`
 * anchors), links and autolinks, `**`/`__`, `*`/`_`, `~~`, `==`,
 * `#tags`, Obsidian comments and a handful of inline HTML tags; every
 * other `<` is text.
 */
export function parseInline(source: string): string {
  let out = "";
  let i = 0;
  const src = source;
  while (i < src.length) {
    const c = src[i]!;

    if (c === "\\" && i + 1 < src.length) {
      const next = src[i + 1]!;
      if (next === "\n") {
        out += "<br>";
        i += 2;
        continue;
      }
      if (PUNCTUATION.test(next)) {
        out += escapeHtml(next);
        i += 2;
        continue;
      }
    }

    if (c === "\n") {
      out = out.replace(/ +$/, "") + "<br>";
      i += 1;
      continue;
    }

    if (c === "`") {
      let n = 0;
      while (src[i + n] === "`") n += 1;
      const fence = "`".repeat(n);
      let close = src.indexOf(fence, i + n);
      while (close !== -1 && src[close + n] === "`") {
        let skip = close;
        while (src[skip] === "`") skip += 1;
        close = src.indexOf(fence, skip);
      }
      if (close !== -1) {
        let body = src.slice(i + n, close).replace(/\n/g, " ");
        if (body.startsWith(" ") && body.endsWith(" ") && body.trim()) body = body.slice(1, -1);
        out += `<code>${escapeHtml(body)}</code>`;
        i = close + n;
        continue;
      }
      out += fence;
      i += n;
      continue;
    }

    if (src.startsWith("%%", i)) {
      const close = src.indexOf("%%", i + 2);
      if (close !== -1) {
        i = close + 2;
        continue;
      }
    }

    if (src.startsWith("![[", i) || src.startsWith("[[", i)) {
      const open = src.startsWith("!", i) ? 3 : 2;
      const close = src.indexOf("]]", i + open);
      if (close !== -1 && !src.slice(i + open, close).includes("\n")) {
        const inner = src.slice(i + open, close).replace(/\\\|/g, "|");
        const bar = inner.indexOf("|");
        const target = (bar === -1 ? inner : inner.slice(0, bar)).trim();
        const alias = bar === -1 ? "" : inner.slice(bar + 1).trim();
        if (target) {
          out += `<a href="#wiki:${encodeURIComponent(target)}">${escapeHtml(alias || target)}</a>`;
          i = close + 2;
          continue;
        }
      }
    }

    if (c === "[" || (c === "!" && src[i + 1] === "[")) {
      const link = readLink(src, c === "!" ? i + 1 : i);
      if (link) {
        const url = link.url.trim();
        // A linked picture (`[![alt](x.png)](x.png)`): its alt text is the label.
        const pictured = c !== "!" && /^\s*!\[([^\]]*)\]\([^)]*\)\s*$/.exec(link.text);
        const label = c === "!" ? escapeHtml(link.text) : pictured ? escapeHtml(pictured[1]!) : parseInline(link.text);
        // A picture or a file in the repository (not a note): only its words.
        if (!/^(https?:|mailto:|data:|#)/i.test(url) && url && (c === "!" || IMAGE_FILE.test(url.replace(/[?#].*$/, "")) || !/\.md(#.*)?$/i.test(url.replace(/[?].*$/, "")) && /\.[a-z0-9]{1,5}$/i.test(url))) {
          out += label;
          i = link.end;
          continue;
        }
        if (/^(https?:|mailto:|data:)/i.test(url)) {
          out += /^data:/i.test(url) ? label : `<a href="${escapeHtml(url)}">${label || escapeHtml(url)}</a>`;
        } else if (/^#/.test(url) || !url) {
          out += label;
        } else {
          // A relative link to another note in the vault.
          const target = safeDecode(url).replace(/#.*$/, "").replace(/^.*\//, "").replace(/\.md$/i, "");
          out += target ? `<a href="#wiki:${encodeURIComponent(target)}">${label || escapeHtml(target)}</a>` : label;
        }
        i = link.end;
        continue;
      }
    }

    if (c === "<") {
      const auto = /^<((?:https?|mailto):[^\s<>]+)>/i.exec(src.slice(i));
      if (auto) {
        out += `<a href="${escapeHtml(auto[1]!)}">${escapeHtml(auto[1]!)}</a>`;
        i += auto[0].length;
        continue;
      }
      const tag = INLINE_HTML.exec(src.slice(i));
      if (tag) {
        out += tag[0].toLowerCase().replace(/\s+/g, "");
        i += tag[0].length;
        continue;
      }
      const span = /^<span class="([\w -]+)">|^<\/span>/i.exec(src.slice(i));
      if (span) {
        out += span[0];
        i += span[0].length;
        continue;
      }
    }

    let matched = false;
    for (const [delimiter, tag] of DELIMITERS) {
      if (!src.startsWith(delimiter, i)) continue;
      const wrapped = tryDelimited(src, i, delimiter);
      if (wrapped === null) continue;
      out += `<${tag}>${parseInline(src.slice(i + delimiter.length, wrapped))}</${tag}>`;
      i = wrapped + delimiter.length;
      matched = true;
      break;
    }
    if (matched) continue;

    if (c === "#" && (i === 0 || /\s/.test(src[i - 1]!))) {
      const tag = /^#([\p{L}\p{N}_/-]+)/u.exec(src.slice(i));
      if (tag && /[^\d]/.test(tag[1]!)) {
        out += `<span class="tag">#${escapeHtml(tag[1]!)}</span>`;
        i += tag[0].length;
        continue;
      }
    }

    if (c === "&") {
      const entity = /^&(#\d{1,7}|#x[0-9a-f]{1,6}|[a-z][a-z0-9]{1,8});/i.exec(src.slice(i));
      if (entity) {
        out += entity[0];
        i += entity[0].length;
        continue;
      }
    }

    // A run of characters none of the branches above react to is plain
    // text: escaped as one piece, not a character at a time.
    let end = i + 1;
    while (end < src.length && !INLINE_SPECIAL.has(src[end]!)) end += 1;
    out += escapeHtml(src.slice(i, end));
    i = end;
  }
  return out;
}

/** Every character `parseInline` may treat as more than text. */
const INLINE_SPECIAL = new Set(["\\", "\n", "`", "%", "[", "!", "<", "*", "_", "~", "=", "#", "&"]);

const DELIMITERS: [string, string][] = [
  ["**", "b"],
  ["__", "b"],
  ["~~", "s"],
  ["==", "mark"],
  ["*", "i"],
  ["_", "i"],
];

/** Where the closing delimiter is, or null when this one does not open anything. */
function tryDelimited(src: string, at: number, delimiter: string): number | null {
  const from = at + delimiter.length;
  if (from >= src.length || /\s/.test(src[from]!)) return null;
  if (delimiter[0] === "_" && at > 0 && ALNUM.test(src[at - 1]!)) return null;
  let j = from;
  while (j < src.length) {
    const c = src[j]!;
    if (c === "\\") {
      j += 2;
      continue;
    }
    if (c === "`") {
      let n = 0;
      while (src[j + n] === "`") n += 1;
      const close = src.indexOf("`".repeat(n), j + n);
      j = close === -1 ? j + n : close + n;
      continue;
    }
    if (src.startsWith("[[", j)) {
      const close = src.indexOf("]]", j);
      if (close !== -1) {
        j = close + 2;
        continue;
      }
    }
    if (src.startsWith(delimiter, j) && j > from && !/\s/.test(src[j - 1]!)) {
      if (delimiter.length === 1 && src[j + 1] === delimiter) {
        // `**` inside a `*` run: step over the pair as a whole.
        const inner = tryDelimited(src, j, delimiter + delimiter);
        if (inner !== null) {
          j = inner + 2;
          continue;
        }
        j += 2;
        continue;
      }
      if (delimiter[0] === "_" && j + delimiter.length < src.length && ALNUM.test(src[j + delimiter.length]!)) {
        j += 1;
        continue;
      }
      return j;
    }
    j += 1;
  }
  return null;
}

/** `[text](url)` starting at `at` (the `[`), with nested brackets in the text. */
function readLink(src: string, at: number): { text: string; url: string; end: number } | null {
  let depth = 0;
  let j = at;
  for (; j < src.length; j += 1) {
    const c = src[j]!;
    if (c === "\\") {
      j += 1;
      continue;
    }
    if (c === "[") depth += 1;
    else if (c === "]") {
      depth -= 1;
      if (depth === 0) break;
    }
  }
  if (depth !== 0 || src[j + 1] !== "(") return null;
  const text = src.slice(at + 1, j);
  let k = j + 2;
  let url = "";
  if (src[k] === "<") {
    const close = src.indexOf(">", k);
    if (close === -1) return null;
    url = src.slice(k + 1, close);
    k = close + 1;
    const paren = src.indexOf(")", k);
    if (paren === -1) return null;
    return { text, url, end: paren + 1 };
  }
  let parens = 0;
  for (; k < src.length; k += 1) {
    const c = src[k]!;
    if (c === "(") parens += 1;
    else if (c === ")") {
      if (parens === 0) break;
      parens -= 1;
    } else if (c === " " && parens === 0) {
      // A title follows: `(url "title")`.
      const close = src.indexOf(")", k);
      if (close === -1) return null;
      return { text, url, end: close + 1 };
    }
    url += c;
  }
  if (k >= src.length) return null;
  return { text, url, end: k + 1 };
}

/* ------------------------------ resolving links ------------------------------ */

/** The page title a `[[target]]` means: no heading or block part, no folders, no `.md`. */
export function wikiTitle(target: string): string {
  return target
    .replace(/[#^].*$/, "")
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
