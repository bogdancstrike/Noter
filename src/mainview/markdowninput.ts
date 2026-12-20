/**
 * Markdown as you type, in the page editor's rich-text fields.
 *
 * `attachMarkdown` is called by `editable()` (editor.ts) on every field,
 * right after the `@`/`[[` autocomplete, so that list still gets Enter
 * and Tab first. What it does, by trigger:
 *
 *   - Space after a marker at the very start of a field
 *       paragraph: `# `…`### ` (deeper is H3) heading, `- * + ` bullets,
 *       `1. 1) ` numbers, `[] [ ] - [ ] [x] ` to-dos, `> ` quote;
 *       heading: `# `…`### ` changes its level;
 *       list item: `- `, `1. `, `[ ] ` changes that item's list style.
 *     The words after the marker stay; the caret goes to their start.
 *   - Enter on a paragraph that is exactly ```` ```lang ````, `---` /
 *     `***` / `___`, or `| a | b |`: a code block (caret in it), a
 *     divider and a new paragraph, or a table with that header row and
 *     one empty row (caret in its first cell).
 *   - Backspace at the very start of a heading or quote: a paragraph;
 *     of a list item with words in it: outdented, or at the left edge
 *     taken out of the list as a paragraph.
 *   - The closing half of `**b**`, `__b__`, `*i*`, `_i_`, `` `c` ``,
 *     `~~s~~`, `==mark==` or `[text](https://…)`: formatted, within the
 *     text node the caret is in, never inside a code chip or a link.
 *   - Paste of plain text: with Markdown structure over several lines it
 *     comes in as blocks (in place of an empty paragraph, else after the
 *     block); one line with inline Markdown comes in formatted. Rich
 *     HTML and our own copied blocks keep their usual paste.
 *   - Ctrl/Cmd Shift V: paste as plain text, literally.
 *
 * Undo. Inline formatting goes through `execCommand("insertHTML")`, so
 * the field's own undo (Ctrl Z while typing) gives the literal markers
 * back. A block conversion is one app undo step, snapshotted with the
 * marker still typed; Ctrl Z straight after one, before anything else
 * is typed, takes that step back, so it too returns the literal text.
 *
 * The rules themselves are DOM-free, in `shared/mdinput.ts`.
 */
import { findBlock, listItem, newPage, paragraph } from "../shared/document";
import { markdownToPages, parseInline, resolveWikiLinks } from "../shared/markdown";
import {
  blockFromMarker,
  blockMarker,
  blocksForLine,
  hasInlineMarkdown,
  inlineMatch,
  lineShortcut,
  looksLikeMarkdown,
  restyleItem,
  splitList,
  type InlineMatch,
} from "../shared/mdinput";
import { escapeHtml, sanitizeHtml } from "../shared/richtext";
import type { Block, DocPage, ListBlock } from "../shared/types";
import { joinHtml, splitAtCaret } from "./caretsplit";
import { toast } from "./dom";
import { blocks, clipboard, edit, state, undo } from "./state";

export interface MarkdownHooks {
  /** The field's own write-back (its `onWrite`): the model before a conversion. */
  write: (html: string) => void;
  /** Puts the caret in a block, or an item or cell of it, after the sheet is rebuilt. */
  focus: (blockId: string, at?: "start" | "end", itemId?: string) => void;
  /** Puts the caret `offset` characters into a block's text (an item's, given `itemId`). */
  focusAt?: (blockId: string, offset: number, itemId?: string) => void;
  /** The field takes line breaks; a single-line field gets spaces instead. */
  multiline: boolean;
}

/** The block conversion Ctrl Z can still take back, and where the caret was. */
let armed: { blockId: string; itemId?: string; back: { blockId: string; itemId?: string } } | null = null;

/** Set while Ctrl Shift V is pasting: the next paste is literal text. */
let plainPaste = false;

const ZWSP = "​";

/** Each field's hooks, so a menu can do what its keys do (`pastePlainText`). */
const hooksOf = new WeakMap<HTMLElement, MarkdownHooks>();

/**
 * Paste as plain text, from a menu: what Ctrl Shift V does in the field.
 * Returns false when the field takes no Markdown (an input, a textarea).
 */
export function pastePlainText(field: HTMLElement): boolean {
  const hooks = hooksOf.get(field);
  if (!hooks) return false;
  field.focus();
  return plainPasteKey(field, hooks);
}

export function attachMarkdown(field: HTMLElement, hooks: MarkdownHooks): void {
  hooksOf.set(field, hooks);
  field.addEventListener("input", (event) => {
    const input = event as InputEvent;
    armed = null;
    if (input.isComposing || input.inputType !== "insertText" || !input.data) return;
    const last = input.data.slice(-1);
    if (last === " " || last === " ") {
      // The field is rebuilt as another block: its own input handler has nothing left to do.
      if (spaceShortcut(field, hooks)) event.stopImmediatePropagation();
      return;
    }
    if ("*_`~=)".includes(last)) inlineShortcut(field);
  });

  field.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    const mod = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    let handled = false;
    if (mod && !event.altKey && !event.shiftKey && key === "z") handled = undoConversion(field, hooks);
    else if (mod && event.shiftKey && !event.altKey && key === "v") handled = plainPasteKey(field, hooks);
    else if (!mod && !event.altKey && !event.shiftKey && event.key === "Enter") handled = enterShortcut(field, hooks);
    else if (!mod && !event.altKey && !event.shiftKey && event.key === "Backspace") handled = backspaceShortcut(field, hooks);
    if (handled) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  });

  field.addEventListener("paste", (event) => {
    if (onPaste(field, hooks, event)) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  });

  // Before the field's own blur handler stores it: no caret pads in the model.
  field.addEventListener("blur", () => {
    armed = null;
    stripPads(field);
  });
}

/* ------------------------------------------------------------------ *
 * Where the field is
 * ------------------------------------------------------------------ */

interface FieldSite {
  page: DocPage;
  block: Block;
  index: number;
  /** For a list item: its index in the list. */
  item?: number;
}

/** The block (and list item) a field edits, looked up live in the note. */
function siteOf(field: HTMLElement): FieldSite | null {
  const id = field.closest<HTMLElement>("[data-block]")?.dataset.block;
  const site = id ? findBlock(state.doc, id) : null;
  if (!site) return null;
  if (site.block.kind === "list") {
    const item = site.block.items.findIndex((entry) => entry.id === field.dataset.item);
    if (item === -1) return null;
    return { ...site, item };
  }
  return site;
}

/** Everything from the start of the field to the caret, as text; null without a caret. */
function textBeforeCaret(field: HTMLElement): string | null {
  const selection = window.getSelection();
  if (!selection || !selection.isCollapsed || !selection.anchorNode || !field.contains(selection.anchorNode)) return null;
  const range = document.createRange();
  range.selectNodeContents(field);
  range.setEnd(selection.anchorNode, selection.anchorOffset);
  return range.toString();
}

/** Takes everything before the caret out of the field; what is left is returned as HTML. */
function cutBeforeCaret(field: HTMLElement): string {
  const selection = window.getSelection()!;
  const range = document.createRange();
  range.selectNodeContents(field);
  range.setEnd(selection.anchorNode!, selection.anchorOffset);
  range.deleteContents();
  return sanitizeHtml(field.innerHTML.replace(new RegExp(ZWSP, "g"), ""));
}

/** One undo step putting `replacement` in the block's place. */
function replaceBlock(site: FieldSite, replacement: Block[]): void {
  edit(() => {
    site.page.blocks.splice(site.index, 1, ...replacement);
  }, "doc", "sidebar");
  state.blockId = replacement[0]?.id ?? null;
}

/** Lets Ctrl Z in the field now holding the caret take the conversion back to `back`. */
function arm(blockId: string, itemId: string | undefined, back: { blockId: string; itemId?: string }): void {
  armed = { blockId, itemId, back };
}

/* ------------------------------------------------------------------ *
 * Block shortcuts
 * ------------------------------------------------------------------ */

/** `# `, `- `, `1. `, `[ ] `, `> ` … at the start of a field. True when it converted. */
function spaceShortcut(field: HTMLElement, hooks: MarkdownHooks): boolean {
  const before = textBeforeCaret(field);
  if (before === null) return false;
  const marker = blockMarker(before);
  if (!marker) return false;
  const site = siteOf(field);
  if (!site) return false;
  const { block } = site;
  const allowed =
    block.kind === "paragraph" ||
    (block.kind === "heading" && marker.kind === "heading") ||
    (block.kind === "list" && marker.kind === "list");
  if (!allowed) return false;
  // A list item typed with its own list's marker: nothing to change, the marker stays.
  if (block.kind === "list" && marker.kind === "list" && block.style === marker.style) {
    const item = block.items[site.item!]!;
    if (marker.style !== "todo" || marker.done === item.done) return false;
  }

  // The model first takes the marker as typed: that is what undo returns to.
  hooks.write(field.innerHTML);
  const rest = cutBeforeCaret(field);

  if (block.kind === "list" && marker.kind === "list") {
    const item = block.items[site.item!]!;
    const replacement = restyleItem(block, site.item!, marker, rest)!;
    replaceBlock(site, replacement);
    const host = replacement.find((entry) => entry.kind === "list" && entry.items.some((it) => it.id === item.id));
    hooks.focus(host?.id ?? block.id, "start", item.id);
    arm(host?.id ?? block.id, item.id, { blockId: block.id, itemId: item.id });
    return true;
  }

  const fresh = blockFromMarker(marker, rest, block.id);
  replaceBlock(site, [fresh]);
  const itemId = fresh.kind === "list" ? fresh.items[0]!.id : undefined;
  hooks.focus(fresh.id, "start", itemId);
  arm(fresh.id, itemId, { blockId: block.id });
  return true;
}

/** Enter on a paragraph that is a fence, a rule or a table row. True when it converted. */
function enterShortcut(field: HTMLElement, hooks: MarkdownHooks): boolean {
  const site = siteOf(field);
  if (!site || site.block.kind !== "paragraph") return false;
  const line = (field.innerText ?? field.textContent ?? "").replace(new RegExp(ZWSP, "g"), "").replace(/\n+$/, "");
  if (line.includes("\n")) return false;
  const shortcut = lineShortcut(line);
  if (!shortcut) return false;

  hooks.write(field.innerHTML);
  const result = blocksForLine(shortcut, site.block.id);
  replaceBlock(site, result.blocks);
  if ("code" in result.focus) {
    focusCode(result.focus.code);
    return true;
  }
  hooks.focus(result.focus.blockId, "start", result.focus.itemId);
  arm(result.focus.blockId, result.focus.itemId, { blockId: site.block.id });
  return true;
}

/** The caret into a code block's editor, once it is on screen. */
function focusCode(blockId: string): void {
  const attempt = () => {
    const content = document.querySelector<HTMLElement>(`[data-block="${CSS.escape(blockId)}"] .cm-content`);
    content?.focus();
    return !!content;
  };
  if (!attempt()) requestAnimationFrame(() => void attempt());
}

/** True when the caret sits at the very start of the field. */
function atStart(field: HTMLElement): boolean {
  const before = textBeforeCaret(field);
  return before !== null && before.replace(new RegExp(ZWSP, "g"), "").length === 0;
}

/** Backspace at the start of a heading, quote or list item. True when it converted. */
function backspaceShortcut(field: HTMLElement, hooks: MarkdownHooks): boolean {
  if (!atStart(field)) return false;
  const site = siteOf(field);
  if (!site) return false;
  const { block } = site;

  if (block.kind === "heading" || block.kind === "quote") {
    hooks.write(field.innerHTML);
    const html = block.html;
    replaceBlock(site, [{ ...paragraph(html), id: block.id }]);
    hooks.focus(block.id, "start");
    arm(block.id, undefined, { blockId: block.id });
    return true;
  }

  if (block.kind === "list") {
    // An empty item keeps the editor's own handling (it goes, or ends the list).
    if (!(field.textContent ?? "").replace(new RegExp(ZWSP, "g"), "").trim()) return false;
    hooks.write(field.innerHTML);
    const item = block.items[site.item!]!;
    if (item.indent > 0) {
      edit(() => {
        item.indent -= 1;
      }, "doc");
      hooks.focus(block.id, "start", item.id);
      return true;
    }
    const fresh = paragraph(item.html);
    replaceBlock(site, splitList(block as ListBlock, site.item!, [fresh]));
    hooks.focus(fresh.id, "start");
    arm(fresh.id, undefined, { blockId: block.id, itemId: item.id });
    return true;
  }
  return false;
}

/** Ctrl Z straight after a conversion, in the field it left the caret in: take it back. */
function undoConversion(field: HTMLElement, hooks: MarkdownHooks): boolean {
  if (!armed) return false;
  const id = field.closest<HTMLElement>("[data-block]")?.dataset.block;
  const item = field.dataset.item ?? field.dataset.cell;
  if (id !== armed.blockId || (armed.itemId && item !== armed.itemId)) return false;
  const back = armed.back;
  armed = null;
  undo();
  hooks.focus(back.blockId, "end", back.itemId);
  return true;
}

/* ------------------------------------------------------------------ *
 * Inline shortcuts
 * ------------------------------------------------------------------ */

function inlineMarkup(match: InlineMatch): string {
  const text = escapeHtml(match.text);
  if (match.tag === "a") return `<a href="${escapeHtml(match.href ?? "")}">${text}</a>`;
  return `<${match.tag}>${text}</${match.tag}>`;
}

/** The closing half of an inline marker was just typed: format what it encloses. */
function inlineShortcut(field: HTMLElement): void {
  const selection = window.getSelection();
  if (!selection || !selection.isCollapsed) return;
  const node = selection.anchorNode;
  if (!(node instanceof Text) || !field.contains(node)) return;
  // Inside a code chip or a link, what is typed is literal.
  const inside = node.parentElement?.closest("a, code");
  if (inside && field.contains(inside)) return;
  const offset = selection.anchorOffset;
  const match = inlineMatch(node.data.slice(0, offset).replace(new RegExp(ZWSP, "g"), " "));
  if (!match) return;
  const range = document.createRange();
  range.setStart(node, match.start);
  range.setEnd(node, offset);
  selection.removeAllRanges();
  selection.addRange(range);
  // Through the editing engine, so the field's own undo gives the markers
  // back. The zero-width pad after it keeps the caret, and what is typed
  // next, outside the new formatting; it is taken out when the field is left.
  document.execCommand("insertHTML", false, inlineMarkup(match) + ZWSP);
}

/** Takes the caret pads out of a field. */
function stripPads(field: HTMLElement): void {
  if (!field.textContent?.includes(ZWSP)) return;
  const walker = document.createTreeWalker(field, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node as Text;
    if (text.data.includes(ZWSP)) text.data = text.data.replace(new RegExp(ZWSP, "g"), "");
  }
}

/* ------------------------------------------------------------------ *
 * Paste
 * ------------------------------------------------------------------ */

/** Plain text as HTML for a field: escaped, lines as breaks (or spaces). */
function literalHtml(text: string, multiline: boolean): string {
  const html = escapeHtml(text.replace(/\r\n?/g, "\n")).replace(/\n/g, "<br>");
  return multiline ? html : html.replace(/<br>/g, " ");
}

/** One line of inline Markdown as rich text, `[[links]]` pointed at this note's pages. */
function inlineHtml(line: string): string {
  const page = newPage("", [paragraph(sanitizeHtml(parseInline(line)))]);
  resolveWikiLinks([page], state.doc.pages);
  const block = page.blocks[0]!;
  return block.kind === "paragraph" ? block.html : escapeHtml(line);
}

/** The paste handler. True when it took the paste. */
function onPaste(field: HTMLElement, hooks: MarkdownHooks, event: ClipboardEvent): boolean {
  const data = event.clipboardData;
  if (!data) return false;

  if (plainPaste) {
    plainPaste = false;
    // Our own blocks still land as blocks, as Shift-paste always did.
    const own = clipboard.recognise(data);
    const id = field.closest<HTMLElement>("[data-block]")?.dataset.block;
    if (own) blocks.paste(id ?? undefined);
    else if (!(takesLines(field, hooks) && pasteLines(field, hooks, data.getData("text/plain")))) {
      document.execCommand("insertHTML", false, literalHtml(data.getData("text/plain"), hooks.multiline));
    }
    return true;
  }

  // Our own copies, and rich HTML, keep the field's ordinary paste.
  if (clipboard.recognise(data) || data.getData("text/html")) return false;
  const text = data.getData("text/plain");
  if (!text) return false;

  if (looksLikeMarkdown(text)) return pasteBlocks(field, hooks, text);
  // Plain lines, with or without blank lines between them: a line
  // (paragraph block, or list item) each, as Notion does, not breaks
  // inside one line.
  if (takesLines(field, hooks) && pasteLines(field, hooks, text)) return true;
  const one = textLines(text);
  if (one.length === 1 && /[\r\n]/.test(text)) {
    // One line and a line ending (copied from a terminal, say): just the line, inline.
    document.execCommand("insertHTML", false, hasInlineMarkdown(one[0]!) ? inlineHtml(one[0]!.trim()) : escapeHtml(one[0]!));
    return true;
  }
  if (!/[\r\n]/.test(text.trim()) && hasInlineMarkdown(text)) {
    document.execCommand("insertHTML", false, inlineHtml(text.trim()));
    return true;
  }
  return false;
}

/** A field that pasted lines become lines of: a multi-line text field, or a list item (an item each). */
function takesLines(field: HTMLElement, hooks: MarkdownHooks): boolean {
  return hooks.multiline || !!field.dataset.item;
}

/** The lines of pasted text with any words on them (blank lines between paragraphs dropped). */
function textLines(text: string): string[] {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .filter((line) => line.trim());
}

/**
 * Two or more lines of plain text pasted at the caret: the first goes on
 * the caret's line, each other one becomes a line of its own (a list
 * item in a list), and the words that were after the caret follow the
 * last one, where the caret ends up. One undo step. Code blocks and
 * table cells are not text lines: they keep the newlines.
 */
function pasteLines(field: HTMLElement, hooks: MarkdownHooks, text: string): boolean {
  const lines = textLines(text);
  if (lines.length < 2) return false;
  const site = siteOf(field);
  if (!site) return false;
  const kind = site.block.kind;
  if (kind !== "paragraph" && kind !== "heading" && kind !== "quote" && kind !== "list") return false;

  // No caret in the field (a menu's paste): the lines go at its end.
  const selection = window.getSelection();
  if (!selection || !selection.rangeCount || !field.contains(selection.anchorNode)) {
    const range = document.createRange();
    range.selectNodeContents(field);
    range.collapse(false);
    selection?.removeAllRanges();
    selection?.addRange(range);
  }
  hooks.write(field.innerHTML);
  const halves = splitAtCaret(field);
  // The caret pads of inline formatting are not words.
  const kept = halves.kept.replace(new RegExp(ZWSP, "g"), "");
  const rest = halves.rest.replace(new RegExp(ZWSP, "g"), "");
  const html = lines.map((line) => escapeHtml(line));
  const first = joinHtml(kept, html[0]!);
  const last = joinHtml(html[html.length - 1]!, rest);
  const offset = lines[lines.length - 1]!.length;
  const middle = html.slice(1, -1);

  if (site.block.kind === "list") {
    const list = site.block;
    const item = list.items[site.item!]!;
    const fresh = [...middle, last].map((entry) => listItem(entry, item.indent));
    edit(() => {
      item.html = first;
      list.items.splice(site.item! + 1, 0, ...fresh);
    }, "doc");
    state.blockId = list.id;
    const end = fresh[fresh.length - 1]!;
    if (hooks.focusAt) hooks.focusAt(list.id, offset, end.id);
    else hooks.focus(list.id, "end", end.id);
    return true;
  }

  const block = site.block;
  const fresh = [...middle, last].map((entry) => paragraph(entry));
  edit(() => {
    block.html = first;
    site.page.blocks.splice(site.index + 1, 0, ...fresh);
  }, "doc", "sidebar");
  const end = fresh[fresh.length - 1]!;
  state.blockId = end.id;
  if (hooks.focusAt) hooks.focusAt(end.id, offset);
  else hooks.focus(end.id, "end");
  return true;
}

/** Markdown text as blocks, in place of an empty paragraph or after the field's block. */
function pasteBlocks(field: HTMLElement, hooks: MarkdownHooks, text: string): boolean {
  // A blank line first, so a leading `---` is a rule rather than front matter.
  const [page] = markdownToPages(`\n${text}`, "");
  resolveWikiLinks([page!], state.doc.pages);
  return putBlocks(field, hooks, page!.blocks, "Markdown");
}

/** Blocks in place of an empty paragraph or after the field's block; the caret at the end of the last. */
function putBlocks(field: HTMLElement, hooks: MarkdownHooks, fresh: Block[], from: string): boolean {
  const site = siteOf(field);
  if (!site || !["paragraph", "heading", "quote", "list"].includes(site.block.kind)) return false;
  if (!fresh.length) return false;

  hooks.write(field.innerHTML);
  const blank = site.block.kind === "paragraph" && !(field.textContent ?? "").replace(new RegExp(ZWSP, "g"), "").trim();
  edit(() => {
    site.page.blocks.splice(blank ? site.index : site.index + 1, blank ? 1 : 0, ...fresh);
  }, "doc", "sidebar");
  const last = fresh[fresh.length - 1]!;
  state.blockId = last.id;
  if (last.kind === "paragraph" || last.kind === "heading" || last.kind === "quote") hooks.focus(last.id, "end");
  else if (last.kind === "list") hooks.focus(last.id, "end", last.items[last.items.length - 1]?.id);
  toast(`Pasted ${fresh.length} block${fresh.length === 1 ? "" : "s"} from ${from}`, "ok");
  return true;
}

/**
 * Ctrl Shift V: the next paste is literal text. The key is left to the
 * engine, which pastes on it (WebKitGTK and Chromium both do), so the
 * paste event above sees the clipboard and puts it in as text; our own
 * copied blocks still go in as blocks. A scripted paste
 * (`execCommand("paste")`) is never asked for: WebKitGTK answers it with
 * a "This page is requesting additional permissions" prompt that holds
 * the whole page until it is answered.
 */
function plainPasteKey(_field: HTMLElement, _hooks: MarkdownHooks): boolean {
  plainPaste = true;
  // The engine's paste comes straight after this key; nothing later is plain.
  setTimeout(() => {
    plainPaste = false;
  }, 0);
  return false;
}
