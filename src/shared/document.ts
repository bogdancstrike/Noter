import { emptyDiagram, newId } from "./diagram";
import { plainText } from "./richtext";
import { isPluginKind, kindBlockText, kindFormat, kindLabel, pluginBlockText, typeLabel } from "./pluginblocks";
import { canvasText, emptyScene } from "./canvas";
import { boardBlock, boardSummary, renameBoard } from "./kanban";
import type { CanvasBlock, CanvasScene } from "./types";
import { emptySequence, walkSteps } from "./sequence";
import { DOC_VERSION, type Block, type BaseBlock, type BlockKind, type CodeBlock, type EmbedBlock, type GraphBlock, type GraphMode, type ContentsBlock, type ContentsEntry, type CoverBlock, type CoverField, type Diagram, type DiagramBlock, type DividerBlock, type DocPage, type HeadingBlock, type ImageBlock, type ListBlock, type ListItem, type ListStyle, type NoterDoc, type PageRole, type ParagraphBlock, type PrintSetup, type Project, type ProjectBlock, type QuoteBlock, type SequenceBlock, type SequenceDiagram, type TableBlock, type TableRow, type TableStyle, type TimelineBar, type TimelineBlock, type TimelineRow } from "./types";
import { lookup } from "./lookup";

/* ------------------------------------------------------------------ *
 * Building documents
 * ------------------------------------------------------------------ */

export const BLOCK_LABEL: Record<BlockKind, string> = lookup({
  heading: "Heading",
  paragraph: "Text",
  list: "List",
  table: "Table",
  quote: "Quote",
  code: "Code",
  divider: "Divider",
  diagram: "Diagram",
  image: "Picture",
  sequence: "Sequence",
  cover: "Cover",
  contents: "Contents",
  timeline: "Timeline",
  project: "Project plan",
  embed: "Embed",
  base: "Base",
  canvas: "Canvas",
  graph: "Graph",
  board: "Kanban board",
  plugin: "Plugin block",
});

/** What a block is called: its kind's name, or for a plugin's block the name its plugin gives it. */
export function blockLabel(block: Block): string {
  return block.kind === "plugin" ? typeLabel(block.type) : Object.hasOwn(BLOCK_LABEL, block.kind) ? BLOCK_LABEL[block.kind] : kindLabel(block.kind);
}

export function heading(html = "", level: 1 | 2 | 3 = 2): HeadingBlock {
  return { kind: "heading", id: newId("h"), level, html };
}

export function paragraph(html = ""): ParagraphBlock {
  return { kind: "paragraph", id: newId("p"), html };
}

export function listItem(html = "", indent = 0): ListItem {
  return { id: newId("li"), html, indent, done: false };
}

export function list(style: ListStyle = "bullet", items: string[] = [""]): ListBlock {
  return {
    kind: "list",
    id: newId("ul"),
    style,
    items: items.map((html) => listItem(html)),
  };
}

export function tableRow(cells: string[]): TableRow {
  return { id: newId("tr"), cells: cells.map((html) => ({ id: newId("td"), html })) };
}

export function table(rows = 3, columns = 3, style: TableStyle = "grid"): TableBlock {
  return {
    kind: "table",
    id: newId("tb"),
    header: style !== "flat" && style !== "rows",
    style,
    rows: Array.from({ length: rows }, () => tableRow(Array.from({ length: columns }, () => ""))),
  };
}

export function quote(html = "", cite = ""): QuoteBlock {
  return { kind: "quote", id: newId("q"), html, cite };
}

export function code(text = "", language = ""): CodeBlock {
  return { kind: "code", id: newId("c"), text, language };
}

export function divider(): DividerBlock {
  return { kind: "divider", id: newId("hr") };
}

export function diagramBlock(diagram: Diagram = emptyDiagram(), caption = ""): DiagramBlock {
  return { kind: "diagram", id: newId("dg"), caption, diagram };
}

/**
 * What a picture may point at.
 *
 * A note is one file, so the only source it can truly carry is a data
 * URI; `http(s)` and `file` are here because an imported document
 * turns up with them. Everything else — `javascript:` above all — is
 * dropped, both on the way in from disk and on the way in from an
 * import.
 */
export function imageSource(value: string): string {
  const src = value.trim();
  if (/^data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=\s]*$/i.test(src)) return src;
  if (/^(https?|file):\/\//i.test(src)) return src;
  return "";
}

/**
 * A picture. It starts empty: the block is dropped in first and the
 * file chosen into it, the same way a diagram block starts blank.
 */
export function image(src = "", alt = ""): ImageBlock {
  return {
    kind: "image",
    id: newId("im"),
    src: imageSource(src),
    alt,
    caption: "",
    width: 100,
    align: "center",
    radius: 6,
    border: false,
  };
}

export function sequenceBlock(
  sequence: SequenceDiagram = emptySequence(),
  caption = "",
): SequenceBlock {
  return { kind: "sequence", id: newId("sq"), caption, sequence };
}

export function coverField(label = "", value = ""): CoverField {
  return { id: newId("cf"), label, value };
}

export function cover(title = "", subtitle = "", fields: CoverField[] = []): CoverBlock {
  return {
    kind: "cover",
    id: newId("cv"),
    title,
    subtitle,
    fields: fields.length ? fields : [coverField("Date", ""), coverField("Version", "")],
    stripe: "#222222",
  };
}

export function contentsEntry(
  text = "",
  level = 0,
  number = "",
  target = "",
  page = "",
): ContentsEntry {
  return { id: newId("ce"), number, text, level, page, target };
}

export function contents(title = "Contents", auto = true): ContentsBlock {
  return { kind: "contents", id: newId("toc"), title, auto, depth: 2, entries: [] };
}

export function timelineBar(label = "", from = 0, to = 1, color = "#54c6f9"): TimelineBar {
  return { id: newId("bar"), label, from, to, color };
}

export function timelineRow(label = "", bars: TimelineBar[] = []): TimelineRow {
  return { id: newId("gr"), label, bars };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function timeline(columns: string[] = MONTHS): TimelineBlock {
  return {
    kind: "timeline",
    id: newId("tl"),
    columns: columns.length ? columns : MONTHS,
    marker: null,
    rows: [timelineRow("Phase 1", [timelineBar("Work", 0, 2)])],
    labelWidth: 150,
  };
}

/**
 * An embed of a page (`blockId` null) or of one block of it. A new one
 * starts unset and is pointed at its target by a picker.
 */
export function embedBlock(pageId: string | null = null, blockId: string | null = null): EmbedBlock {
  return { kind: "embed", id: newId("em"), pageId, blockId };
}

/**
 * A base: a live table of pages (see `shared/bases.ts`). A new one looks
 * at the pages under the page it is put on, which is what an index page
 * wants; the toolbar widens it to the whole note.
 */
export function baseBlock(patch: Partial<Omit<BaseBlock, "kind" | "id">> = {}): BaseBlock {
  return {
    kind: "base",
    id: newId("bs"),
    title: "",
    source: { scope: "subtree", pageId: null },
    filters: [],
    match: "all",
    sort: [],
    groupBy: null,
    columns: [],
    view: "table",
    search: "",
    boardColumns: [],
    ...patch,
  };
}

/** A whiteboard (Excalidraw; shared/canvas.ts). `svg` is filled in the first time it is drawn. */
export function canvasBlock(scene: CanvasScene = emptyScene(), caption = "", svg = ""): CanvasBlock {
  return { kind: "canvas", id: newId("cvs"), caption, scene, svg };
}

export { isCanvasPage } from "./canvas";

/**
 * A canvas page: one canvas and nothing else, which the editor shows
 * edge to edge as an infinite whiteboard instead of a sheet of paper.
 * Landscape, since a drawing is usually wider than it is tall, and the
 * title is left to the page list.
 */
export function newCanvasPage(title = "Canvas", level = 0): DocPage {
  const page = newPage(title, [canvasBlock()], "content", level);
  page.orientation = "landscape";
  page.showTitle = false;
  return page;
}

/**
 * A graph of some pages (`null`: every page of the note) and the links
 * between them, drawn by `shared/graphsvg.ts`. Repeated ids are dropped.
 */
export function graphBlock(pageIds: string[] | null, mode: GraphMode = "links"): GraphBlock {
  return { kind: "graph", id: newId("gph"), pageIds: pageIds ? [...new Set(pageIds)] : null, mode, caption: "" };
}

/**
 * A graph page: one graph block on a landscape sheet, since a graph is
 * wider than it is tall. What "Create graph" from the page list makes,
 * of the pages picked there (or of the whole note, given `null`).
 */
export function newGraphPage(title: string, pageIds: string[] | null, level = 0): DocPage {
  const page = newPage(title || "Graph", [graphBlock(pageIds)], "content", level);
  page.orientation = "landscape";
  return page;
}

export function newBlock(kind: BlockKind): Block {
  switch (kind) {
    case "heading":
      return heading("", 2);
    case "list":
      return list("bullet");
    case "table":
      return table();
    case "quote":
      return quote();
    case "code":
      return code();
    case "divider":
      return divider();
    case "diagram":
      return diagramBlock();
    case "image":
      return image();
    case "sequence":
      return sequenceBlock();
    case "cover":
      return cover();
    case "contents":
      return contents();
    case "timeline":
      return timeline();
    case "embed":
      return embedBlock();
    case "base":
      return baseBlock();
    case "canvas":
      return canvasBlock();
    case "graph":
      return graphBlock(null);
    case "board":
      return boardBlock();
    default:
      return paragraph();
  }
}

export function newPage(
  title = "Untitled page",
  blocks?: Block[],
  role: PageRole = "content",
  level = 0,
): DocPage {
  return {
    id: newId("pg"),
    title,
    showTitle: role === "content",
    role,
    orientation: "portrait",
    level,
    folderKind: "",
    properties: [],
    blocks: blocks ?? [paragraph()],
  };
}

/**
 * A directory in the page tree: a page that groups others, named by
 * kind ("Project", "Module", …). It starts with an empty overview.
 */
export function newFolder(title: string, kind: string, level = 0): DocPage {
  return { ...newPage(title, [paragraph()], "content", level), folderKind: kind.trim() || "Folder" };
}

/** A4, sensible margins, and the system's own sans — a printable default. */
export function defaultPrint(): PrintSetup {
  return {
    size: "A4",
    margin: { top: 22, right: 20, bottom: 28, left: 20 },
    headerLeft: "",
    headerRight: "",
    pageNumbers: true,
    fontFamily: "'Open Sans', 'Segoe UI', system-ui, -apple-system, Roboto, Arial, sans-serif",
    fontSize: 11,
    accent: "#2563eb",
    ink: "#111111",
  };
}

export function emptyDoc(title = "Untitled note"): NoterDoc {
  return { version: DOC_VERSION, title, print: defaultPrint(), pages: [newPage("Page 1")] };
}

/* ------------------------------------------------------------------ *
 * Copying blocks
 * ------------------------------------------------------------------ */

/**
 * A deep copy of some blocks, with fresh ids all the way down.
 *
 * Ids kept from the original would collide the moment the copy sat in
 * the same note, and anything that names a part of a block by id — a
 * link's endpoint, a field a link ties to, the lifelines a message
 * runs between — has to be pointed at the copy rather than at what it
 * came from. Duplicating a block, duplicating a page and the clipboard
 * all need exactly that, so it lives with the model.
 */
export function copyBlocks(blocks: Block[]): Block[] {
  const copies = JSON.parse(JSON.stringify(blocks)) as Block[];
  for (const block of copies) {
    block.id = newId("b");
    if (block.kind === "list") for (const item of block.items) item.id = newId("li");
    if (block.kind === "table") {
      for (const row of block.rows) {
        row.id = newId("tr");
        for (const cell of row.cells) cell.id = newId("td");
      }
    }
    if (block.kind === "diagram") renameDiagram(block.diagram);
    if (block.kind === "sequence") renameSequence(block.sequence);
    // A plugin's own kind (a plan) gives its copy's parts new ids itself.
    if (isPluginKind(block)) kindFormat(block.kind)?.renew?.(block);
    if (block.kind === "board") renameBoard(block);
    // An embed, a base and a graph point at other pages and blocks, not
    // at parts of themselves, so their references are kept as they are.
  }
  return copies;
}

/** Elements, entity fields, and the links that name either of them. */
function renameDiagram(diagram: Diagram): void {
  const map = new Map<string, string>();
  for (const element of diagram.elements) {
    const next = newId("e");
    map.set(element.id, next);
    element.id = next;
    // An entity's field ids are addressed by links, so they are
    // renamed alongside the elements themselves.
    if (element.kind === "entity") {
      for (const field of element.fields) {
        const renamed = newId("f");
        map.set(field.id, renamed);
        field.id = renamed;
      }
    }
    if (element.kind === "rack") {
      for (const item of element.items) item.id = newId("ru");
    }
  }
  for (const element of diagram.elements) {
    if (element.kind !== "link") continue;
    for (const end of [element.from, element.to]) {
      if (end.nodeId) end.nodeId = map.get(end.nodeId) ?? null;
      if (end.field) end.field = map.get(end.field) ?? null;
    }
  }
}

/**
 * Lifelines first, then the steps, which name them by id — a message
 * its two ends, a note the lifelines it covers.
 */
function renameSequence(sequence: SequenceDiagram): void {
  const map = new Map<string, string>();
  for (const actor of sequence.actors) {
    const next = newId("ac");
    map.set(actor.id, next);
    actor.id = next;
  }
  for (const step of walkSteps(sequence.steps)) {
    step.id = newId("sq");
    if (step.kind === "message") {
      step.from = map.get(step.from) ?? step.from;
      step.to = map.get(step.to) ?? step.to;
    } else if (step.kind === "note") {
      step.over = step.over.map((id) => map.get(id) ?? id);
    } else if (step.kind === "fragment") {
      for (const section of step.sections) section.id = newId("sc");
    }
  }
}

/* ------------------------------------------------------------------ *
 * Looking things up
 * ------------------------------------------------------------------ */

export function pageById(doc: NoterDoc, id: string | null): DocPage | undefined {
  return doc.pages.find((page) => page.id === id);
}

export interface BlockSite {
  page: DocPage;
  block: Block;
  index: number;
}

export function findBlock(doc: NoterDoc, blockId: string | null): BlockSite | null {
  if (!blockId) return null;
  for (const page of doc.pages) {
    const index = page.blocks.findIndex((block) => block.id === blockId);
    if (index !== -1) return { page, block: page.blocks[index]!, index };
  }
  return null;
}

export function findDiagram(doc: NoterDoc, blockId: string | null): Diagram | null {
  const site = findBlock(doc, blockId);
  return site && site.block.kind === "diagram" ? site.block.diagram : null;
}

export function allDiagrams(doc: NoterDoc): DiagramBlock[] {
  return doc.pages.flatMap((page) => page.blocks.filter((block) => block.kind === "diagram"));
}

/** Every block that can hold typed text, in reading order. */
export function textBlocks(page: DocPage): Block[] {
  return page.blocks.filter(
    (block) =>
      block.kind !== "divider" &&
      block.kind !== "diagram" &&
      block.kind !== "image" &&
      block.kind !== "sequence" &&
      block.kind !== "project" &&
      block.kind !== "embed" &&
      block.kind !== "base" &&
      block.kind !== "canvas" &&
      block.kind !== "graph" &&
      block.kind !== "board",
  );
}

/**
 * A one-line summary of a block, for the outline in a saved file and
 * for the page list in the app.
 */
export function blockSummary(block: Block): string {
  switch (block.kind) {
    case "heading":
    case "paragraph":
    case "quote":
      return plainText(block.html);
    case "list":
      return block.items.map((item) => plainText(item.html)).filter(Boolean).join(", ");
    case "table":
      return block.rows
        .flatMap((row) => row.cells.map((cell) => plainText(cell.html)))
        .filter(Boolean)
        .slice(0, 6)
        .join(" · ");
    case "code":
      return block.text.split("\n")[0] ?? "";
    case "diagram": {
      const labels = block.diagram.elements
        .map((element) =>
          element.kind === "node" || element.kind === "zone"
            ? element.label
            : element.kind === "entity"
              ? element.name
              : element.kind === "rack"
                ? element.title || `${element.units}U rack`
                : "",
        )
        .filter(Boolean);
      return block.caption || labels.slice(0, 6).join(", ");
    }
    case "image":
      return block.caption || block.alt;
    case "sequence": {
      const names = block.sequence.actors.map((actor) => actor.name).filter(Boolean);
      return block.caption || names.slice(0, 6).join(" → ");
    }
    case "cover":
      return [plainText(block.title), block.subtitle].filter(Boolean).join(" — ");
    case "contents":
      return block.title;
    case "timeline":
      return block.rows.map((row) => row.label).filter(Boolean).slice(0, 6).join(", ");
    case "base":
      return block.title;
    case "canvas":
      return block.caption || canvasText(block).slice(0, 12).join(", ");
    case "graph":
      return block.caption;
    case "board":
      return boardSummary(block);
    case "plugin":
      return pluginBlockText(block).replace(/\s+/g, " ").trim();
    // An embed's words belong to the page it shows; counting them here
    // would count them twice.
    case "embed":
      return "";
    default:
      return kindBlockText(block).replace(/\s+/g, " ").trim();
  }
}

/**
 * The entries a contents block gathers for itself: every content page,
 * and the headings inside it down to `depth`.
 *
 * Numbers are left alone — a page called "3 Sistem" already carries its
 * own — and pages are the only thing at level 0, so a note that never
 * uses headings still gets a usable list.
 */
export function gatherContents(doc: NoterDoc, depth = 2): ContentsEntry[] {
  const entries: ContentsEntry[] = [];
  for (const page of doc.pages) {
    if (page.role !== "content") continue;
    entries.push(contentsEntry(page.title, 0, "", page.id));
    if (depth < 2) continue;
    for (const block of page.blocks) {
      if (block.kind !== "heading") continue;
      if (block.level > depth - 1) continue;
      const text = plainText(block.html);
      if (text) entries.push(contentsEntry(text, block.level, "", block.id));
    }
  }
  return entries;
}

/** The words of each piece of text (a paragraph, a cell, an item), with the text they were counted in: counted again only when it changes. */
const counted = new WeakMap<object, { text: string; words: number }>();

function wordsIn(holder: object, text: string, plain: (text: string) => string = plainText): number {
  const before = counted.get(holder);
  if (before?.text === text) return before.words;
  const words = plain(text).split(/\s+/).filter(Boolean).length;
  counted.set(holder, { text, words });
  return words;
}

const asIs = (text: string) => text;

/** All the words of a block: its whole text, not the summary's first line or cells. */
function blockWords(block: Block): number {
  switch (block.kind) {
    case "heading":
    case "paragraph":
    case "quote":
      return wordsIn(block, block.html);
    case "code":
      return wordsIn(block, block.text, asIs);
    case "list":
      return block.items.reduce((sum, item) => sum + wordsIn(item, item.html), 0);
    case "table":
      return block.rows.reduce((sum, row) => row.cells.reduce((all, cell) => all + wordsIn(cell, cell.html), sum), 0);
    default:
      return wordsIn(block, blockSummary(block), asIs);
  }
}

/** The words on one page: what the page header shows. */
export function pageWordCount(page: DocPage): number {
  return page.blocks.reduce((sum, block) => sum + blockWords(block), 0);
}

/** The words in the whole note (the status bar): the sum of its pages'. */
export function docWordCount(doc: NoterDoc): number {
  return doc.pages.reduce((total, page) => total + pageWordCount(page), 0);
}

export function countBlocks(doc: NoterDoc, kind: BlockKind): number {
  return doc.pages.reduce(
    (total, page) => total + page.blocks.filter((block) => block.kind === kind).length,
    0,
  );
}
