import {
  code,
  contents,
  contentsEntry,
  cover,
  coverField,
  defaultPrint,
  divider,
  heading,
  image,
  list,
  listItem,
  newPage,
  paragraph,
  quote,
  table,
  tableRow,
  timeline,
  timelineBar,
  timelineRow,
} from "./document";
import { newId } from "./diagram";
import { plainText, sanitizeHtml } from "./richtext";
import {
  DOC_VERSION,
  type Block,
  type DocPage,
  type ListBlock,
  type NoterDoc,
  type TableBlock,
  type TableStyle,
} from "./types";

/**
 * Reading a document in from ordinary HTML.
 *
 * Notes are written elsewhere too — a hand-built HTML document, a page
 * saved out of something else — and the interesting parts of such a
 * file are the same ones a note is made of: sections, headings, lists,
 * tables, a cover, a contents list, a chart. This turns those into
 * blocks, and leaves behind the parts that only mattered on the way to
 * a printer.
 *
 * It is string work, like the sanitiser: DOM-free, so it runs the same
 * in the view, in the shims over what the back end read, and in tests.
 */

/* ------------------------------------------------------------------ *
 * A very small HTML parser
 * ------------------------------------------------------------------ */

export interface Element {
  tag: string;
  attrs: Record<string, string>;
  children: Node[];
}

export type Node = Element | { text: string };

const VOID = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

/** Tags whose content is of no interest to a document. */
const SKIP = new Set(["script", "style", "head", "meta", "link", "title", "noscript"]);

/**
 * What an unclosed tag gives way to. A source written by hand leaves
 * paragraphs and headings hanging open all the time, and the next block
 * is what closes them.
 */
const BLOCK_OPENERS = [
  "p",
  "div",
  "section",
  "article",
  "ul",
  "ol",
  "table",
  "pre",
  "blockquote",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "hr",
  "figure",
  "nav",
];

const CLOSES: Record<string, Set<string>> = {
  li: new Set(["li"]),
  td: new Set(["td", "th", "tr"]),
  th: new Set(["td", "th", "tr"]),
  tr: new Set(["tr"]),
  p: new Set(BLOCK_OPENERS),
  h1: new Set(BLOCK_OPENERS),
  h2: new Set(BLOCK_OPENERS),
  h3: new Set(BLOCK_OPENERS),
  h4: new Set(BLOCK_OPENERS),
  h5: new Set(BLOCK_OPENERS),
  h6: new Set(BLOCK_OPENERS),
};

const TOKEN =
  /<!--[\s\S]*?-->|<![^>]*>|<\/?([a-zA-Z][a-zA-Z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*)\/?>/g;

function parseAttrs(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const pattern = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  for (const match of raw.matchAll(pattern)) {
    const name = match[1]!.toLowerCase();
    attrs[name] = match[3] ?? match[4] ?? match[5] ?? "";
  }
  return attrs;
}

export function parseHtml(source: string): Element {
  const root: Element = { tag: "#root", attrs: {}, children: [] };
  const stack: Element[] = [root];
  let cursor = 0;
  let skipping = "";

  const push = (node: Node) => {
    stack[stack.length - 1]!.children.push(node);
  };

  for (const match of source.matchAll(TOKEN)) {
    const before = source.slice(cursor, match.index);
    cursor = match.index + match[0].length;
    if (before && !skipping) push({ text: before });

    const name = match[1];
    if (!name) continue; // comment or doctype
    const tag = name.toLowerCase();
    const closing = match[0].startsWith("</");

    if (skipping) {
      if (closing && tag === skipping) skipping = "";
      continue;
    }
    if (SKIP.has(tag)) {
      if (!closing && !match[0].endsWith("/>")) skipping = tag;
      continue;
    }

    if (closing) {
      const at = stack.map((element) => element.tag).lastIndexOf(tag);
      if (at > 0) stack.length = at;
      continue;
    }

    // An unclosed <li> or <td> is closed by the next one of its kind.
    const closes = CLOSES[stack[stack.length - 1]!.tag];
    if (closes?.has(tag)) stack.pop();

    const element: Element = { tag, attrs: parseAttrs(match[2] ?? ""), children: [] };
    push(element);
    if (!VOID.has(tag) && !match[0].endsWith("/>")) stack.push(element);
  }

  const tail = source.slice(cursor);
  if (tail && !skipping) push({ text: tail });
  return root;
}

/* ------------------------------------------------------------------ *
 * Walking the tree
 * ------------------------------------------------------------------ */

function isElement(node: Node): node is Element {
  return "tag" in node;
}

function classesOf(element: Element): string[] {
  return (element.attrs.class ?? "").split(/\s+/).filter(Boolean);
}

function hasClass(element: Element, name: string): boolean {
  return classesOf(element).includes(name);
}

function find(element: Element, match: (candidate: Element) => boolean): Element | null {
  for (const child of element.children) {
    if (!isElement(child)) continue;
    if (match(child)) return child;
    const deeper = find(child, match);
    if (deeper) return deeper;
  }
  return null;
}

function findAll(element: Element, match: (candidate: Element) => boolean): Element[] {
  const found: Element[] = [];
  for (const child of element.children) {
    if (!isElement(child)) continue;
    if (match(child)) found.push(child);
    found.push(...findAll(child, match));
  }
  return found;
}

function byTag(element: Element, tag: string): Element | null {
  return find(element, (candidate) => candidate.tag === tag);
}

function textOf(node: Node): string {
  if (!isElement(node)) return node.text;
  return node.children.map(textOf).join("");
}

/** Collapses the runs of whitespace an indented source file is full of. */
function tidy(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

const INLINE_KEEP = new Set(["b", "strong", "i", "em", "u", "s", "code", "a", "br", "mark", "sub", "sup", "span"]);

/**
 * Tags that end a line. Inside a table cell, which holds inline text
 * only, a paragraph or a list item still has to keep its own line —
 * otherwise the cell reads as one long run-on.
 */
const BLOCKISH = new Set(["p", "div", "tr", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "pre"]);

/** Inline markup, as the sanitiser will keep it. */
function inlineOf(element: Element): string {
  const out: string[] = [];
  for (const child of element.children) {
    if (!isElement(child)) {
      out.push(child.text);
      continue;
    }
    if (child.tag === "li") {
      // A cell holds inline text, so a list inside one keeps its shape
      // as indented lines rather than becoming a run-on sentence.
      const inner = inlineOf(child);
      if (inner) out.push(`<span class="indent">${inner}</span>`);
      continue;
    }
    if (BLOCKISH.has(child.tag)) {
      const inner = inlineOf(child);
      if (inner) out.push(`<span class="para">${inner}</span>`);
      continue;
    }
    if (INLINE_KEEP.has(child.tag)) {
      const attrs =
        child.tag === "a" && child.attrs.href
          ? ` href="${child.attrs.href}"`
          : child.attrs.class
            ? ` class="${child.attrs.class}"`
            : "";
      out.push(
        VOID.has(child.tag)
          ? `<${child.tag}>`
          : `<${child.tag}${attrs}>${inlineOf(child)}</${child.tag}>`,
      );
    } else {
      out.push(inlineOf(child));
    }
  }
  return sanitizeHtml(tidy(out.join("")));
}

/* ------------------------------------------------------------------ *
 * Blocks
 * ------------------------------------------------------------------ */

function tableStyle(element: Element): TableStyle {
  const classes = classesOf(element);
  if (classes.includes("records") || classes.includes("noter-table--records")) return "records";
  if (classes.includes("flat") || classes.includes("noter-table--flat")) return "flat";
  if (
    classes.includes("userflow") ||
    classes.includes("rows") ||
    classes.includes("noter-table--rows")
  ) {
    return "rows";
  }
  return "grid";
}

function tableFrom(element: Element): TableBlock | null {
  const rows = findAll(element, (candidate) => candidate.tag === "tr");
  if (!rows.length) return null;
  const head = !!byTag(element, "thead");
  const built = table(0, 0, tableStyle(element));
  built.header = head;
  built.rows = rows.map((row) =>
    tableRow(
      row.children
        .filter(isElement)
        .filter((cell) => cell.tag === "td" || cell.tag === "th")
        .map(inlineOf),
    ),
  );
  const columns = Math.max(...built.rows.map((row) => row.cells.length), 1);
  for (const row of built.rows) {
    while (row.cells.length < columns) row.cells.push({ id: newId("td"), html: "" });
  }
  return built.rows.length ? built : null;
}

function listFrom(element: Element, depth = 0, into?: ListBlock): ListBlock {
  const block = into ?? list(element.tag === "ol" ? "ordered" : "bullet", []);
  if (!into) block.items = [];
  for (const child of element.children) {
    if (!isElement(child) || child.tag !== "li") continue;
    // A nested list is a deeper indent on the same block, which is how
    // the editor moves items about.
    const nested = child.children.filter(isElement).filter((node) => node.tag === "ul" || node.tag === "ol");
    const own: Element = {
      tag: "li",
      attrs: {},
      children: child.children.filter((node) => !isElement(node) || (node.tag !== "ul" && node.tag !== "ol")),
    };
    const html = inlineOf(own);
    if (html) block.items.push(listItem(html, Math.min(3, depth)));
    for (const sub of nested) listFrom(sub, depth + 1, block);
  }
  return block;
}

function coverFrom(element: Element): Block {
  const titleEl = byTag(element, "h1");
  const subtitle = find(element, (candidate) => hasClass(candidate, "cover-subtitle"));
  const meta = find(
    element,
    (candidate) => hasClass(candidate, "cover-meta") || hasClass(candidate, "noter-cover__meta"),
  );
  const stripe = find(
    element,
    (candidate) => hasClass(candidate, "cover-stripe") || hasClass(candidate, "noter-cover__stripe"),
  );
  const fields = meta
    ? meta.children.filter(isElement).map((field) => {
        const label = byTag(field, "strong") ?? byTag(field, "b");
        const labelText = label ? tidy(textOf(label)) : "";
        const whole = tidy(textOf(field));
        return coverField(labelText, tidy(whole.slice(labelText.length)));
      })
    : [];
  const block = cover(titleEl ? inlineOf(titleEl) : "", subtitle ? tidy(textOf(subtitle)) : "", fields);
  const styled = /background\s*:\s*([^;"]+)/i.exec(stripe?.attrs.style ?? "");
  if (styled) block.stripe = styled[1]!.trim();
  else if (!stripe) block.stripe = "";
  return block;
}

function contentsFrom(element: Element, title: string): Block {
  const block = contents(title, false);
  const walk = (list: Element, level: number) => {
    for (const item of list.children.filter(isElement)) {
      if (item.tag !== "li") continue;
      const entry = item.children
        .filter(isElement)
        .find((child) => hasClass(child, "toc-entry") || hasClass(child, "noter-toc__entry"));
      if (entry) {
        const cell = (name: string) =>
          find(entry, (candidate) => hasClass(candidate, name) || hasClass(candidate, `noter-toc__${name.replace("toc-", "")}`));
        const number = cell("toc-num");
        const text = cell("toc-title");
        const page = cell("toc-page");
        block.entries.push(
          contentsEntry(
            text ? tidy(textOf(text)) : tidy(textOf(entry)),
            level,
            number ? tidy(textOf(number)) : "",
            (entry.attrs.href ?? "").replace(/^#/, ""),
            page ? tidy(textOf(page)) : "",
          ),
        );
      }
      for (const sub of item.children.filter(isElement)) {
        if (sub.tag === "ol" || sub.tag === "ul") walk(sub, level + 1);
      }
    }
  };
  const root = byTag(element, "ol") ?? byTag(element, "ul");
  if (root) walk(root, 0);
  return block;
}

/**
 * A Gantt chart written as a CSS grid: the rows carry a label and a
 * list of bars, and each bar says which columns it spans.
 */
function timelineFrom(element: Element): Block {
  const rows = element.children
    .filter(isElement)
    .filter((row) => hasClass(row, "gantt__row") || hasClass(row, "noter-gantt__row"));
  const head = rows.find(
    (row) => hasClass(row, "gantt__row--months") || hasClass(row, "noter-gantt__row--head"),
  );
  const columns = head
    ? head.children
        .filter(isElement)
        .filter((cell) => cell.tag === "span")
        .map((cell) => tidy(textOf(cell)))
    : [];
  const block = timeline(columns);
  const lines = rows.find(
    (row) => hasClass(row, "gantt__row--lines") || hasClass(row, "noter-gantt__row--lines"),
  );
  if (lines) {
    // The row of grid lines starts with a cell standing in for the
    // label column, so the columns proper begin at the second span.
    const marks = lines.children.filter(isElement).filter((cell) => cell.tag === "span").slice(1);
    const at = marks.findIndex((cell) => hasClass(cell, "marker"));
    block.marker = at >= 0 ? at : null;
  }
  block.rows = [];
  for (const row of rows) {
    if (row === head || row === lines) continue;
    const label = row.children
      .filter(isElement)
      .find((cell) => hasClass(cell, "gantt__row-first") || hasClass(cell, "noter-gantt__label"));
    const bars = findAll(row, (candidate) => candidate.tag === "li").map((bar) => {
      const span = /grid-column\s*:\s*(\d+)\s*\/\s*(\d+)/i.exec(bar.attrs.style ?? "");
      const color = /background(?:-color)?\s*:\s*([^;"]+)/i.exec(bar.attrs.style ?? "");
      const from = span ? Number(span[1]) - 1 : 0;
      const to = span ? Number(span[2]) - 2 : from;
      return timelineBar(tidy(textOf(bar)), from, Math.max(from, to), color ? color[1]!.trim() : "#54c6f9");
    });
    block.rows.push(timelineRow(label ? tidy(textOf(label)) : "", bars));
  }
  if (!block.rows.length) block.rows = [timelineRow("", [])];
  return block;
}

/* ------------------------------------------------------------------ *
 * The document
 * ------------------------------------------------------------------ */

interface Sink {
  blocks: Block[];
  /** Set from the first heading, when the page has no title yet. */
  title: string;
  titleFromHeading: boolean;
}

const HEADINGS: Record<string, 1 | 2 | 3> = { h3: 1, h4: 2, h5: 3, h6: 3 };

/**
 * The blocks that are recognised by what they are called rather than by
 * their tag: a cover, a contents list, a chart. They can turn up as a
 * whole page of the source or as one piece inside it, so the check has
 * to work on an element itself, not only on its children.
 */
function namedBlock(element: Element): Block | null {
  if (hasClass(element, "cover") || hasClass(element, "noter-cover")) return coverFrom(element);
  if (hasClass(element, "toc") || hasClass(element, "noter-toc") || element.tag === "nav") {
    const title =
      find(element, (candidate) => hasClass(candidate, "noter-toc__heading")) ??
      byTag(element, "h1") ??
      byTag(element, "h2");
    return contentsFrom(element, title ? tidy(textOf(title)) : "Contents");
  }
  if (hasClass(element, "gantt") || hasClass(element, "noter-gantt")) return timelineFrom(element);
  return null;
}

function collect(node: Element, sink: Sink): void {
  for (const child of node.children) {
    if (!isElement(child)) continue;
    const tag = child.tag;

    const named = namedBlock(child);
    if (named) {
      sink.blocks.push(named);
      continue;
    }

    switch (tag) {
      case "h1":
      case "h2": {
        const text = inlineOf(child);
        if (!sink.title && text) {
          sink.title = plainText(text);
          sink.titleFromHeading = true;
        } else if (text) {
          sink.blocks.push(heading(text, 1));
        }
        break;
      }
      case "h3":
      case "h4":
      case "h5":
      case "h6": {
        const text = inlineOf(child);
        if (text) sink.blocks.push(heading(text, HEADINGS[tag] ?? 2));
        break;
      }
      case "p": {
        const html = inlineOf(child);
        if (html) sink.blocks.push(paragraph(html));
        break;
      }
      case "ul":
      case "ol": {
        const built = listFrom(child);
        if (built.items.length) sink.blocks.push(built);
        break;
      }
      case "table": {
        const built = tableFrom(child);
        if (built) sink.blocks.push(built);
        break;
      }
      case "pre": {
        const text = textOf(child).replace(/^\n/, "").replace(/\s+$/, "");
        // Noter writes `data-lang`; elsewhere it is `class="language-x"` on the `code`.
        const inner = byTag(child, "code");
        const fenced = /(?:^|\s)(?:language|lang)-(\S+)/.exec(`${child.attrs.class ?? ""} ${inner?.attrs.class ?? ""}`);
        if (text) sink.blocks.push(code(text, child.attrs["data-lang"] ?? fenced?.[1] ?? ""));
        break;
      }
      case "blockquote": {
        const cite = byTag(child, "cite");
        const body = inlineOf(child);
        if (body) sink.blocks.push(quote(body, cite ? tidy(textOf(cite)) : ""));
        break;
      }
      case "hr":
        sink.blocks.push(divider());
        break;
      case "figure":
      case "img": {
        // A picture the document carries itself comes across; one that
        // points somewhere on the web is kept as a link, because the
        // note cannot promise it will still be there. Everything else
        // in the figure — its caption above all — is read either way.
        const picture = tag === "img" ? child : byTag(child, "img");
        const src = picture?.attrs.src ?? "";
        if (src) {
          const block = image(src, tidy(picture?.attrs.alt ?? ""));
          const caption = tag === "figure" ? byTag(child, "figcaption") : null;
          if (caption) block.caption = tidy(textOf(caption));
          // `image()` vets the scheme; an empty source here means it
          // was one a note cannot carry.
          if (block.src) sink.blocks.push(block);
        }
        if (tag === "figure") {
          const rest: Sink = { blocks: [], title: "", titleFromHeading: false };
          collect(child, rest);
          sink.blocks.push(...rest.blocks.filter((entry) => entry.kind !== "image"));
        }
        break;
      }
      default:
        collect(child, sink);
        break;
    }
  }
}

function pageFrom(element: Element, fallback: string): DocPage {
  const sink: Sink = { blocks: [], title: "", titleFromHeading: false };
  const named = namedBlock(element);
  if (named) sink.blocks.push(named);
  else collect(element, sink);
  const front = sink.blocks.some((block) => block.kind === "cover" || block.kind === "contents");
  const isCover = sink.blocks.some((block) => block.kind === "cover");
  const page = newPage(
    sink.title || fallback,
    sink.blocks.length ? sink.blocks : [paragraph()],
    isCover ? "cover" : front ? "front" : "content",
  );
  page.showTitle = sink.titleFromHeading && !isCover;
  if (hasClass(element, "landscape") || hasClass(element, "noter-sheet--landscape")) {
    page.orientation = "landscape";
  }
  return page;
}

/** Blocks of the source that stand as pages of their own. */
function pageParts(body: Element): Element[] {
  const parts = body.children.filter(isElement).filter((child) => {
    if (child.tag === "section" || child.tag === "article") return true;
    return (
      hasClass(child, "cover") ||
      hasClass(child, "toc") ||
      hasClass(child, "versions") ||
      hasClass(child, "page") ||
      hasClass(child, "noter-sheet")
    );
  });
  return parts;
}

export interface ImportOptions {
  /** Falls back to the file's <title>. */
  title?: string;
}

/**
 * A whole HTML file as a note.
 *
 * Sections become pages, because that is what they are on paper: a
 * document that breaks its sections onto fresh sheets is already
 * telling you where its pages are. A file with no sections at all
 * arrives as one long page.
 */
export function docFromHtml(source: string, options: ImportOptions = {}): NoterDoc {
  const root = parseHtml(source);
  const titleTag = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(source);
  const title = options.title || (titleTag ? tidy(titleTag[1]!) : "") || "Imported note";
  const body = byTag(root, "body") ?? root;

  const parts = pageParts(body);
  const pages = parts.length
    ? parts.map((part, index) => pageFrom(part, `Page ${index + 1}`))
    : [pageFrom(body, title)];

  // Everything up to and including the contents list is front matter:
  // headed, but not numbered, and the body starts again at page one.
  const lastFront = pages.reduce(
    (found, page, index) =>
      page.blocks.some((block) => block.kind === "contents") ? index : found,
    -1,
  );
  for (let index = 0; index <= lastFront; index += 1) {
    const page = pages[index]!;
    if (page.role === "cover") continue;
    page.role = "front";
  }

  const print = defaultPrint();
  const doc: NoterDoc = {
    version: DOC_VERSION,
    title,
    print,
    pages: pages.length ? pages : [newPage("Page 1")],
  };

  // A contents list points at anchors; the pages it names carry those
  // ids in the source, so entries are matched up by their text.
  linkContents(doc);
  return doc;
}

/** Points contents entries at the pages whose titles they name. */
function linkContents(doc: NoterDoc): void {
  const byTitle = new Map<string, string>();
  for (const page of doc.pages) {
    if (page.role !== "content") continue;
    byTitle.set(normalizeTitle(page.title), page.id);
    for (const block of page.blocks) {
      if (block.kind === "heading") byTitle.set(normalizeTitle(plainText(block.html)), block.id);
    }
  }
  for (const page of doc.pages) {
    for (const block of page.blocks) {
      if (block.kind !== "contents") continue;
      for (const entry of block.entries) {
        if (entry.target) continue;
        const key = normalizeTitle(`${entry.number} ${entry.text}`);
        const target = byTitle.get(key) ?? byTitle.get(normalizeTitle(entry.text));
        if (target) entry.target = target;
      }
    }
  }
}

function normalizeTitle(value: string): string {
  return value.toLowerCase().replace(/\s+/g, " ").trim();
}
