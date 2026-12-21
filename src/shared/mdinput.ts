/**
 * Markdown as you type: the rules, without the DOM.
 *
 * The page editor is Markdown first. What is typed is read as Markdown
 * the moment it is complete, the way Notion and Obsidian's live preview
 * do it:
 *
 *   - a marker and a space at the start of a paragraph (`# `, `- `,
 *     `1. `, `[ ] `, `> ` …) turn the paragraph into that block
 *     (`blockMarker`);
 *   - a whole line pressed with Enter (```` ``` ````, `---`, `| a | b |`)
 *     becomes a code block, a divider or a table (`lineShortcut`);
 *   - a closing inline marker (`**bold**`, `` `code` ``, `[text](url)` …)
 *     formats what it encloses (`inlineMatch`);
 *   - pasted plain text with Markdown structure comes in as blocks
 *     (`looksLikeMarkdown`; the parsing itself is `markdown.ts`).
 *
 * Everything here works on plain strings and blocks, so it is tested in
 * `mdinput.test.ts`; `mainview/markdowninput.ts` is the DOM glue that
 * reads the caret and applies the result.
 */
import { newId } from "./diagram";
import { code, divider, list, paragraph, quote, tableRow } from "./document";
import { parseInline } from "./markdown";
import { sanitizeHtml } from "./richtext";
import type { Block, ListBlock, ListStyle, TableBlock } from "./types";

/* ------------------------------------------------------------------ *
 * Block markers, typed at the start of a line
 * ------------------------------------------------------------------ */

/** What a marker at the start of a line turns the line into. */
export type BlockMarker =
  | { kind: "heading"; level: 1 | 2 | 3 }
  | { kind: "list"; style: Extract<ListStyle, "bullet" | "ordered" | "todo">; done: boolean }
  | { kind: "quote" };

/** Non-breaking spaces (what a contenteditable types at the end of a line) as spaces. */
export function plainSpaces(text: string): string {
  return text.replace(/ /g, " ");
}

/**
 * The block a line asks to become, given everything from the start of
 * the field to the caret — which must be exactly the marker and the
 * space just typed after it. `####` and deeper are third-level headings,
 * the deepest the editor has.
 */
export function blockMarker(before: string): BlockMarker | null {
  const text = plainSpaces(before);
  if (!text.endsWith(" ") || text.endsWith("  ")) return null;
  const marker = text.slice(0, -1);
  const hashes = /^(#{1,6})$/.exec(marker);
  if (hashes) return { kind: "heading", level: Math.min(3, hashes[1]!.length) as 1 | 2 | 3 };
  if (/^[-*+]$/.test(marker)) return { kind: "list", style: "bullet", done: false };
  if (/^\d{1,9}[.)]$/.test(marker)) return { kind: "list", style: "ordered", done: false };
  const task = /^(?:[-*+] )?\[([ xX]?)\]$/.exec(marker);
  if (task) return { kind: "list", style: "todo", done: task[1]!.toLowerCase() === "x" };
  if (marker === ">") return { kind: "quote" };
  return null;
}

/**
 * A text block (paragraph, heading or quote) remade as what the marker
 * asks for, keeping its id and the words after the marker.
 */
export function blockFromMarker(marker: BlockMarker, html: string, id: string): Block {
  switch (marker.kind) {
    case "heading":
      return { kind: "heading", id, level: marker.level, html };
    case "quote":
      return { ...quote(html), id };
    case "list": {
      const block = list(marker.style, [html]);
      block.id = id;
      block.items[0]!.done = marker.done;
      return block;
    }
  }
}

/**
 * A list with one of its items taken out and `middle` put in its place:
 * the items before stay in the list (keeping its id), the items after
 * go on in a list of their own. What comes back replaces the list.
 */
export function splitList(block: ListBlock, index: number, middle: Block[]): Block[] {
  const before = block.items.slice(0, index);
  const after = block.items.slice(index + 1);
  const out: Block[] = [];
  if (before.length) out.push({ ...block, items: before });
  out.push(...middle);
  if (after.length) out.push({ ...block, id: before.length ? newId("ul") : block.id, items: after });
  return out;
}

/**
 * One item of a list turned into a list of another style (`- `, `1. `
 * or `[ ] ` typed at its start), splitting the list around it. A list
 * of one item just changes style. Null when the style is already that.
 */
export function restyleItem(block: ListBlock, index: number, marker: Extract<BlockMarker, { kind: "list" }>, html: string): Block[] | null {
  const item = block.items[index];
  if (!item || (block.style === marker.style && !(marker.style === "todo" && marker.done !== item.done))) return null;
  const moved = { ...item, html, done: marker.style === "todo" ? marker.done : item.done };
  if (block.items.length === 1) return [{ ...block, style: marker.style, items: [moved] }];
  return splitList(block, index, [{ kind: "list", id: newId("ul"), style: marker.style, items: [moved] }]);
}

/* ------------------------------------------------------------------ *
 * Whole lines, on Enter
 * ------------------------------------------------------------------ */

export type LineShortcut =
  | { kind: "code"; language: string }
  | { kind: "divider" }
  | { kind: "table"; cells: string[] };

/**
 * What a whole paragraph line asks to become when Enter is pressed on
 * it: a fence (```` ``` ```` or ```` ```lang ````, `~~~` too), a rule
 * (`---`, `***`, `___`) or a table's header row (`| a | b |`).
 */
export function lineShortcut(line: string): LineShortcut | null {
  const text = plainSpaces(line).trim();
  const fence = /^(?:`{3,}|~{3,})\s*([^\s`~]*)$/.exec(text);
  if (fence) return { kind: "code", language: fence[1]! };
  if (/^([-*_])(?:\s*\1){2,}$/.test(text)) return { kind: "divider" };
  const cells = tableCells(text);
  if (cells) return { kind: "table", cells };
  return null;
}

/** The cells of a `| a | b |` line, or null when it is not one. `\|` is a pipe in a cell. */
export function tableCells(line: string): string[] | null {
  const text = line.trim();
  if (text.length < 3 || !text.startsWith("|") || !text.endsWith("|") || text.endsWith("\\|")) return null;
  const cells = text
    .slice(1, -1)
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim().replace(/\\\|/g, "|"));
  if (!cells.some((cell) => cell !== "")) return null;
  return cells;
}

/** Where the caret goes after a line shortcut: a text field, or the code editor. */
export interface LineResult {
  blocks: Block[];
  focus: { blockId: string; itemId?: string } | { code: string };
}

/**
 * The blocks a line shortcut puts in place of the paragraph `id`. The
 * first one keeps that id, so the page's links to it still land.
 */
export function blocksForLine(shortcut: LineShortcut, id: string): LineResult {
  switch (shortcut.kind) {
    case "code": {
      const block = { ...code("", shortcut.language), id };
      return { blocks: [block], focus: { code: id } };
    }
    case "divider": {
      const after = paragraph();
      return { blocks: [{ ...divider(), id }, after], focus: { blockId: after.id } };
    }
    case "table": {
      const head = tableRow(shortcut.cells.map((cell) => sanitizeHtml(parseInline(cell))));
      const body = tableRow(shortcut.cells.map(() => ""));
      const block: TableBlock = { kind: "table", id, header: true, style: "grid", rows: [head, body] };
      return { blocks: [block], focus: { blockId: id, itemId: body.cells[0]!.id } };
    }
  }
}

/* ------------------------------------------------------------------ *
 * Inline markers, completed by their closing half
 * ------------------------------------------------------------------ */

/** The rich-text tag each inline marker makes (the editor's own vocabulary). */
export type InlineTag = "b" | "i" | "s" | "mark" | "code" | "a";

export interface InlineMatch {
  /** Where the opening marker starts in the text given. The match runs to its end. */
  start: number;
  tag: InlineTag;
  /** The words inside the markers (the link text for a link). */
  text: string;
  href?: string;
}

const PAIRS: [string, InlineTag][] = [
  ["**", "b"],
  ["__", "b"],
  ["~~", "s"],
  ["==", "mark"],
];

const ALNUM = /[\p{L}\p{N}]/u;

/** Content a marker may wrap: something, with no space just inside either marker. */
function wrappable(content: string): boolean {
  return content.length > 0 && !/^\s|\s$/.test(content) && !content.includes("\n");
}

/**
 * The inline Markdown that the text before the caret has just completed,
 * if any — the caret being right after the closing marker. Recognised:
 * `**bold**`, `__bold__`, `*italic*`, `_italic_`, `` `code` ``,
 * `~~strike~~`, `==highlight==` and `[text](https://…)`. An underscore
 * opens nothing inside a word, so `snake_case_name` stays as typed.
 */
export function inlineMatch(before: string): InlineMatch | null {
  const text = plainSpaces(before);
  const n = text.length;
  if (n < 3) return null;
  const last = text[n - 1]!;

  if (last === "`") {
    if (text[n - 2] === "`") return null;
    const open = text.lastIndexOf("`", n - 2);
    if (open === -1 || text[open - 1] === "`") return null;
    const content = text.slice(open + 1, n - 1);
    if (!content.trim() || content.includes("\n")) return null;
    return { start: open, tag: "code", text: content };
  }

  if (last === ")") {
    const link = /\[([^[\]\n]+)\]\(((?:https?:\/\/|mailto:)[^()\s]+)\)$/i.exec(text);
    if (!link || text[link.index - 1] === "!" || !link[1]!.trim()) return null;
    return { start: link.index, tag: "a", text: link[1]!, href: link[2]! };
  }

  for (const [pair, tag] of PAIRS) {
    if (!text.endsWith(pair)) continue;
    const close = n - 2;
    if (text[close - 1] === pair[0]) return null;
    const open = text.lastIndexOf(pair, close - 3);
    if (open === -1 || text[open - 1] === pair[0]) continue;
    if (pair === "__" && open > 0 && ALNUM.test(text[open - 1]!)) continue;
    const content = text.slice(open + 2, close);
    if (!wrappable(content) || content.startsWith(pair[0]!)) continue;
    return { start: open, tag, text: content };
  }

  if (last === "*" || last === "_") {
    if (text[n - 2] === last) return null;
    const open = text.lastIndexOf(last, n - 3);
    if (open === -1 || text[open - 1] === last || text[open + 1] === last) return null;
    if (last === "_" && open > 0 && ALNUM.test(text[open - 1]!)) return null;
    const content = text.slice(open + 1, n - 1);
    if (!wrappable(content)) return null;
    return { start: open, tag: "i", text: content };
  }
  return null;
}

/** True when some stretch of the line is inline Markdown `inlineMatch` would format. */
export function hasInlineMarkdown(line: string): boolean {
  const text = line.slice(0, 2000);
  if (!/[*_`~=)]/.test(text)) return false;
  for (let end = 3; end <= text.length; end += 1) {
    if ("*_`~=)".includes(text[end - 1]!) && inlineMatch(text.slice(0, end))) return true;
  }
  return false;
}

/* ------------------------------------------------------------------ *
 * Pasted text
 * ------------------------------------------------------------------ */

const STRUCTURE = [
  /^ {0,3}#{1,6}\s+\S/, // heading
  /^\s*(?:[-*+]|\d{1,9}[.)])\s+\S/, // list item, task
  /^ {0,3}>\s?/, // quote
  /^ {0,3}(?:`{3,}|~{3,})/, // fence
  /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/, // rule
];

const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

/**
 * True when pasted plain text reads as a Markdown document rather than
 * words: more than one line, and at least one of them a heading, list
 * item, quote, fence, rule, or the head of a pipe table.
 */
export function looksLikeMarkdown(text: string): boolean {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  if (lines.filter((line) => line.trim()).length < 2) return false;
  return lines.some(
    (line, i) =>
      STRUCTURE.some((rule) => rule.test(line)) ||
      (line.includes("|") && i + 1 < lines.length && lines[i + 1]!.includes("-") && TABLE_RULE.test(lines[i + 1]!)),
  );
}

/* ------------------------------------------------------------------ *
 * Mermaid, PlantUML and C4
 * ------------------------------------------------------------------ */

/** A code block whose language is Mermaid: drawn live, and as a picture in the saved file. */
export function isMermaid(language: string): boolean {
  return language.trim().toLowerCase() === "mermaid";
}

/** The code-block languages drawn as diagrams, and what draws each. */
export type DiagramLanguage = "mermaid" | "plantuml" | "structurizr";

const DIAGRAM_LANGUAGES: Record<string, DiagramLanguage> = {
  mermaid: "mermaid",
  plantuml: "plantuml",
  puml: "plantuml",
  uml: "plantuml",
  structurizr: "structurizr",
  c4: "structurizr",
};

/** The friendly name of each diagram language, for labels and messages. */
export const DIAGRAM_LANGUAGE_LABEL: Record<DiagramLanguage, string> = {
  mermaid: "Mermaid",
  plantuml: "PlantUML",
  structurizr: "C4 (Structurizr)",
};

/**
 * Which diagram a code block's language means, or null for ordinary
 * code. Mermaid draws in the view, PlantUML in the back end
 * (native/src/rpc/wp3tools.rs), and Structurizr DSL is turned into Mermaid's C4
 * diagrams (`shared/structurizr.ts`). All three show their picture under
 * the source and cache it on the block for the saved file.
 */
export function diagramLanguage(language: string): DiagramLanguage | null {
  return DIAGRAM_LANGUAGES[language.trim().toLowerCase()] ?? null;
}

/** A code block drawn as a picture: Mermaid, PlantUML or Structurizr. */
export function isDiagramCode(language: string): boolean {
  return diagramLanguage(language) !== null;
}
