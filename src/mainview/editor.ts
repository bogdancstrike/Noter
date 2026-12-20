import {
  BLOCK_LABEL,
  blockLabel,
  blockSummary,
  contentsEntry,
  coverField,
  findBlock,
  gatherContents,
  pageWordCount,
  heading,
  list,
  newBlock,
  paragraph,
} from "../shared/document";
import { splitList } from "../shared/mdinput";
import { FLOW_KINDS, spotFor, type SpotRow } from "./writespot";
import { openFindBar } from "./findbar";
import { openFindInNotes } from "./findinnotes";
import { addPropertyButton, breadcrumb, linksPanel, propertiesPanel } from "./pageheader";
import { pageBadgeText, setPageBadgeRefresh } from "./pagebadges";
import { blockPickerEntries } from "./blockpicker";
import { blockEditor, blockKey, fullPageBlock, onBlocksChanged, registerBlockEditor } from "./blockregistry";
import { contextContributions } from "./menuregistry";
import { missingBlockView } from "./plugins/blocks";
import { pageMenuEntries } from "./sidebar";
import { fitCanvas } from "../shared/diagram";
import { autoLayout, LAYOUTS, type LayoutKind } from "../shared/layout";
import { renderGantt } from "../plugins/planner/gantt";
import { formatDate, projectStats } from "../plugins/planner/project";
import { renderDiagram } from "../shared/render";
import { colourClass, isBlank, sanitizeHtml, TEXT_COLOURS } from "../shared/richtext";
import { iconSvg } from "../shared/icons";
import {
  GANTT_COLUMNS,
  GANTT_COLUMN_LABEL,
  GANTT_SCALES,
  TABLE_STYLES,
  TABLE_STYLE_LABEL,
  type Block,
  type BlockKind,
  type CodeBlock,
  type ContentsBlock,
  type CoverBlock,
  type DiagramBlock,
  type ImageBlock,
  type ListBlock,
  type ProjectBlock,
  type TableBlock,
  type TableStyle,
} from "../shared/types";
import { sequenceBlockView } from "./sequenceview";
import { exportPlanPicture } from "../plugins/planner/planner";
import { timelineBlockView } from "./timelineview";
import { baseBlockView } from "./baseview";
import { graphBlockView } from "./graphblock";
import { boardBlockView } from "./kanban";
import { canvasBlockView, mountCanvasPage } from "./canvaspage";
import { isCanvasPage } from "../shared/canvas";
import { copyBlockLink, embedBlockView, embedElsewhere, insertEmbed, repoint } from "./embedview";
import { goTo } from "./navigate";
import { attachAutocomplete } from "./autocomplete";
import { attachMarkdown, pastePlainText } from "./markdowninput";
import { mermaidView } from "./mermaidview";
import { addComment, commentsButton, installComments, prepareComments, withComments } from "./commentsview";
import { stripCommentSpans } from "../shared/comments";
import {
  clearColours,
  installRichTextCss,
  removeTag,
  setHighlight,
  setTag,
  setTextColour,
} from "./format";
import { clear, h, menu, menuAt, modal, select, toast, type MenuEntry } from "./dom";
import { formatShortcut, keyLabel, withKey } from "./keymap";
import { onScreen } from "./pagetone";
import { joinHtml, splitAtCaret } from "./caretsplit";
import {
  activeNote,
  begin,
  blockRange,
  itemRange,
  blocks as blockOps,
  clipboard,
  commit,
  currentPage,
  edit,
  paint,
  pages,
  pasteIntoList,
  pasteIntoTable,
  rpc,
  planner,
  state,
  studio,
  tableOps,
  tablePick,
  onNoteChange,
  typed,
  undo as undoNote,
  redo as redoNote,
} from "./state";
import { startDrag } from "./dnd";
import { mountCodeEditor, type CodeEditor } from "./codeeditor";
import { languageFor, languages } from "./codelangs";
import { clipLabel, spreadGrid } from "../shared/clip";

const modKey = navigator.platform.toLowerCase().includes("mac") ? "Cmd" : "Ctrl";

/**
 * The document surface.
 *
 * A page is a stack of blocks, and most of them are `contenteditable`:
 * the DOM is the editor while someone is typing, and the model is
 * written back on every keystroke. Structural changes — adding,
 * removing, converting, moving — rebuild the sheet and put the caret
 * back where the person was.
 */

let host: HTMLElement;

/** Where to leave the caret after the next rebuild. */
let pendingFocus: { blockId: string; itemId?: string; at?: "start" | "end"; offset?: number } | null = null;

/** One undo step per spell of typing, not one per keystroke. */
let typingIn: string | null = null;

export function mountEditor(element: HTMLElement): void {
  host = element;
  installRichTextCss();
  installComments(); // the comments margin's keys, clicks and palette group
  // Pointer presses also select non-editable blocks. Keyboard navigation
  // and programmatic focus after insertion use the same active marker.
  const activate = (block: HTMLElement | null) => {
    const id = block?.dataset.block;
    if (!block || !id) return;
    if (!block.classList.contains("blk--on")) {
      host.querySelector(".blk--on")?.classList.remove("blk--on");
      block.classList.add("blk--on");
    }
    if (state.blockId !== id) {
      state.blockId = id;
      paint("chrome");
    }
  };
  host.addEventListener("focusin", (event) => activate((event.target as Element).closest(".blk[data-block]")));
  host.addEventListener("mousedown", (event) => {
    const block = (event.target as Element).closest<HTMLElement>(".blk[data-block]");
    const id = block?.dataset.block;
    // A right-click on picked blocks is about the pick, not the words:
    // it must not put the caret in one of them and leave the pick behind.
    if (event.button === 2 && id && blockRange.has(id) && blockRange.ids().length > 1) {
      event.preventDefault();
      return;
    }
    if (event.button === 0 && id && event.shiftKey && pickFrom(id)) {
      event.preventDefault();
      extendRange(id);
      return;
    }
    if (event.button === 0) {
      if (blockRange.clear(false)) markPicked();
      if (itemRange.clear()) markItems();
      const item = (event.target as Element).closest<HTMLElement>("[data-item]")?.dataset.item ?? null;
      sweep = id && sweepable(event.target as Element) ? { from: id, ranging: false, item, items: false } : null;
    }
    if (event.button === 0 && !event.shiftKey && (!block || blankOfShell(event.target as Element)) && canWriteAt(event)) {
      event.preventDefault();
      sweep = null;
      lasso = { down: event, x: event.clientX, y: event.clientY, box: null };
      return;
    }
    activate(block);
  });
  window.addEventListener("mousemove", onSweep);
  window.addEventListener("mouseup", () => {
    if (lasso) {
      const was = lasso;
      lasso = null;
      if (was.box) {
        swallowClick();
        was.box.remove();
        host.classList.remove("sheet--sweeping");
        paint("doc", "chrome");
      } else writeAnywhere(was.down);
      return;
    }
    if (!sweep) return;
    const was = sweep;
    sweep = null;
    // Items picked: the release must not put a caret back in one of them
    // (the click that follows would), or Delete and copy go to its words.
    if (was.items) {
      host.classList.remove("sheet--sweeping");
      leaveFields();
      swallowClick();
      return;
    }
    host.classList.remove("sheet--sweeping");
    // Repainted now, so the picked blocks are the sheet's own again.
    if (was.ranging) paint("doc", "chrome");
  });
  host.addEventListener("contextmenu", onContextMenu);
  // Typing hides the blocks' handles; moving the mouse shows them again.
  host.addEventListener("keydown", (event) => {
    if (event.key.length === 1 || event.key === "Enter" || event.key === "Backspace" || event.key === "Delete") {
      if (!(event.target as Element).closest?.(".blk__gutter")) host.classList.add("typing");
    }
  });
  window.addEventListener("mousemove", () => host.classList.remove("typing"), { passive: true });
  document.addEventListener("selectionchange", () => positionToolbar());
  // Leaving the page (another page, the planner, Settings) takes it away.
  window.addEventListener("blur", () => hideToolbar());
  document.addEventListener("focusout", () => setTimeout(positionToolbar, 0));
  // Escape puts it away (A2); the next change of the selection brings it back.
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && toolbar) {
      hideToolbar();
      // This Esc was for the toolbar: the words stay picked, the block is not.
      escHidToolbar.add(event);
    }
  }, true);
}

/* ------------------------------------------------------------------ *
 * Picking across blocks
 *
 * A drag that starts in one block and moves into another stops being a
 * text selection — a browser keeps that inside one editable — and picks
 * whole blocks instead, from the one it started in to the one under the
 * pointer. Shift-click does the same from the block in hand.
 * ------------------------------------------------------------------ */

let sweep: { from: string; ranging: boolean; item: string | null; items: boolean } | null = null;

/**
 * A press on blank space: on release where it was pressed it writes
 * there (writeAnywhere); dragged, it draws a box that picks every block
 * it crosses, the lasso.
 */
let lasso: { down: MouseEvent; x: number; y: number; box: HTMLElement | null } | null = null;

/** The blank parts of a block's frame: its gutter around the buttons, its own padding. */
function blankOfShell(target: Element): boolean {
  return target.matches(".sheet__blocks > .blk, .sheet__blocks > .blk > .blk__gutter, .sheet__blocks > .blk > .blk__body");
}

/** Where a sweep may start: not on a control that has a drag of its own. */
function sweepable(target: Element): boolean {
  return !target.closest(
    "input, select, button, .blk__gutter, .gantt, .tbl__grip, .tbl__gripcell, .tbl__corner, .dgm__canvas, .pic",
  );
}

/** The block a shift-click extends from, when it is another block. */
function pickFrom(id: string): string | null {
  const from = blockRange.anchor() ?? state.blockId;
  return from && from !== id && currentPage().blocks.some((block) => block.id === from) ? from : null;
}

function extendRange(id: string): void {
  const from = pickFrom(id) ?? id;
  leaveFields();
  blockRange.set(from, id);
}

/** Takes the focus and any words picked out of the sheet's fields. */
function leaveFields(): void {
  const active = document.activeElement;
  if (active instanceof HTMLElement && host.contains(active)) active.blur();
  window.getSelection()?.removeAllRanges();
}

/** The top-level block under a point, or the nearest one above or below it. */
function blockAtY(x: number, y: number): string | null {
  const under = document.elementFromPoint(x, y)?.closest<HTMLElement>(".sheet__blocks > .blk");
  if (under?.dataset.block) return under.dataset.block;
  const shells = [...host.querySelectorAll<HTMLElement>(".sheet__blocks > .blk")];
  if (!shells.length) return null;
  const first = shells[0]!.getBoundingClientRect();
  const last = shells[shells.length - 1]!.getBoundingClientRect();
  if (y < first.top) return shells[0]!.dataset.block ?? null;
  if (y > last.bottom) return shells[shells.length - 1]!.dataset.block ?? null;
  for (const shell of shells) {
    const box = shell.getBoundingClientRect();
    if (y >= box.top - 2 && y <= box.bottom + 2) return shell.dataset.block ?? null;
  }
  return null;
}

/** Drops the click that follows the release of a drag, so it does not undo what the drag picked. */
function swallowClick(): void {
  const stop = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
  };
  window.addEventListener("click", stop, { capture: true, once: true });
  // A release with no click after it: nothing to drop.
  setTimeout(() => window.removeEventListener("click", stop, { capture: true }), 300);
}

/** The list item under a point in a list block, or the nearest one above or below. */
function itemAtY(blockId: string, y: number): string | null {
  const shell = host.querySelector<HTMLElement>(`.sheet__blocks > .blk[data-block="${blockId}"]`);
  const items = shell ? [...shell.querySelectorAll<HTMLElement>("[data-item]")] : [];
  let best: { id: string; distance: number } | null = null;
  for (const item of items) {
    const box = item.getBoundingClientRect();
    const distance = y < box.top ? box.top - y : y > box.bottom ? y - box.bottom : 0;
    if (!best || distance < best.distance) best = { id: item.dataset.item ?? "", distance };
  }
  return best?.id || null;
}

/** Marks the picked list items, without a rebuild. */
function markItems(): void {
  const ids = new Set(itemRange.ids());
  for (const field of host.querySelectorAll<HTMLElement>(".sheet__blocks [data-item]")) {
    (field.closest("li") ?? field.parentElement)?.classList.toggle("list__item--picked", ids.has(field.dataset.item ?? ""));
  }
}

/** The lasso: a box from where the press was, picking every block it crosses. */
function onLasso(event: MouseEvent): void {
  if (!lasso || !(event.buttons & 1)) return;
  const dx = event.clientX - lasso.x;
  const dy = event.clientY - lasso.y;
  if (!lasso.box) {
    if (Math.hypot(dx, dy) < 6) return;
    lasso.box = h("div.lasso", {});
    document.body.append(lasso.box);
    host.classList.add("sheet--sweeping");
    leaveFields();
  }
  event.preventDefault();
  const top = Math.min(lasso.y, event.clientY);
  const bottom = Math.max(lasso.y, event.clientY);
  const left = Math.min(lasso.x, event.clientX);
  Object.assign(lasso.box.style, { left: `${left}px`, top: `${top}px`, width: `${Math.abs(dx)}px`, height: `${Math.abs(dy)}px` });
  const crossed = [...host.querySelectorAll<HTMLElement>(".sheet__blocks > .blk")].filter((shell) => {
    const box = shell.getBoundingClientRect();
    return box.bottom >= top && box.top <= bottom;
  });
  if (crossed.length) blockRange.set(crossed[0]!.dataset.block!, crossed.at(-1)!.dataset.block!, false);
  else blockRange.clear(false);
  markPicked();
  autoScrollSheet(event.clientY);
}

function onSweep(event: MouseEvent): void {
  if (lasso) return onLasso(event);
  if (!sweep || !(event.buttons & 1)) return;
  const over = blockAtY(event.clientX, event.clientY);
  if (!over) return;
  // From one list item to another of the same list: the items between.
  if (!sweep.ranging && over === sweep.from && sweep.item) {
    const item = itemAtY(over, event.clientY);
    if (!item || (item === sweep.item && !sweep.items)) return;
    if (!sweep.items) {
      sweep.items = true;
      leaveFields();
      host.classList.add("sheet--sweeping");
    }
    event.preventDefault();
    window.getSelection()?.removeAllRanges();
    itemRange.set(over, sweep.item, item);
    markItems();
    return;
  }
  if (!sweep.ranging) {
    if (over === sweep.from) return;
    if (itemRange.clear()) markItems();
    sweep.ranging = true;
    leaveFields();
    host.classList.add("sheet--sweeping");
  }
  event.preventDefault();
  window.getSelection()?.removeAllRanges();
  if (blockRange.ids().at(-1) !== over || blockRange.anchor() !== sweep.from) {
    blockRange.set(sweep.from, over, false);
    markPicked();
  }
  autoScrollSheet(event.clientY);
}

function autoScrollSheet(y: number): void {
  const frame = host.getBoundingClientRect();
  const edge = 48;
  if (y < frame.top + edge) host.scrollTop -= 14;
  else if (y > frame.bottom - edge) host.scrollTop += 14;
}

/** Marks the picked blocks in the sheet as it stands, without a rebuild. */
function markPicked(): void {
  for (const shell of host.querySelectorAll<HTMLElement>(".sheet__blocks > .blk")) {
    shell.classList.toggle("blk--picked", blockRange.has(shell.dataset.block ?? ""));
  }
}

/* ------------------------------------------------------------------ *
 * Right-click
 * ------------------------------------------------------------------ */

function onContextMenu(event: MouseEvent): void {
  const target = event.target as HTMLElement;
  const shell = target.closest<HTMLElement>(".sheet__blocks > .blk");
  const site = shell?.dataset.block ? findBlock(state.doc, shell.dataset.block) : null;
  if (!site) {
    // The page's head (title, breadcrumb, properties): the page's own menu.
    if (target.closest(".sheet__head") && !target.closest(".props")) {
      event.preventDefault();
      const picked = !!window.getSelection()?.toString();
      menuAt(event.clientX, event.clientY, [
        { label: "Cut", shortcut: keyLabel("edit.cut"), disabled: !picked, run: () => document.execCommand("cut") },
        { label: "Copy", shortcut: keyLabel("edit.copy"), disabled: !picked, run: () => document.execCommand("copy") },
        ...pageMenuEntries(currentPage()),
      ]);
      return;
    }
    // Anywhere else on the sheet: what can go on it.
    if (!target.closest(".sheet")) return;
    event.preventDefault();
    const clip = clipboard.held();
    const last = currentPage().blocks.at(-1)?.id ?? null;
    menuAt(
      event.clientX,
      event.clientY,
      [
        ...(clip ? [{ label: `Paste ${clipLabel(clip)}`, icon: iconSvg("lucide:clipboard", 15), run: () => blockOps.paste(last, true) }] : []),
        { label: "Select every block", shortcut: keyLabel("edit.selectAll"), run: () => blockRange.all() },
        { label: "Find on this page", shortcut: keyLabel("find"), run: () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "f", ctrlKey: true, bubbles: true })) },
        ...blockPickerEntries({ afterId: last, opened: openPicked, embed: insertEmbed }),
      ],
      { filter: true, placeholder: "Add a block…" },
    );
    return;
  }
  event.preventDefault();
  const block = site.block;
  if (state.blockId !== block.id && !blockRange.has(block.id)) {
    state.blockId = block.id;
    paint("chrome");
  }
  if (blockRange.has(block.id) && blockRange.ids().length > 1) {
    leaveFields();
    menuAt(event.clientX, event.clientY, rangeMenuEntries());
    return;
  }
  const field = target.closest<HTMLElement>(".rt[contenteditable], input.blk__input, textarea");
  if (field && !(field instanceof HTMLInputElement && field.type === "color")) {
    menuAt(event.clientX, event.clientY, textMenuEntries(block, field));
    return;
  }
  menuAt(event.clientX, event.clientY, blockMenuEntries(block));
}

export function focusBlock(blockId: string, at: "start" | "end" = "end", itemId?: string): void {
  pendingFocus = { blockId, itemId, at };
  applyFocus();
}

/** The caret `offset` characters into a text block (where two were joined). */
function focusBlockAt(blockId: string, offset: number, itemId?: string): void {
  pendingFocus = { blockId, itemId, at: "start", offset };
  applyFocus();
}

/** Puts a collapsed `range` `offset` characters into `root`'s text. */
function placeAtOffset(range: Range, root: HTMLElement, offset: number): void {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let left = offset;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const length = node.textContent?.length ?? 0;
    if (left <= length) {
      range.setStart(node, left);
      range.collapse(true);
      return;
    }
    left -= length;
  }
  range.selectNodeContents(root);
  range.collapse(false);
}

/* ------------------------------------------------------------------ *
 * Editable plumbing
 * ------------------------------------------------------------------ */

interface EditableOptions {
  html: string;
  placeholder?: string;
  className?: string;
  tag?: string;
  multiline?: boolean;
  onWrite: (html: string) => void;
  onKey?: (event: KeyboardEvent, el: HTMLElement) => void;
  /**
   * A paste, before the ordinary text paste gets it. Returns true when
   * it took the paste — our own rows going back in as rows, say.
   */
  onPaste?: (event: ClipboardEvent, el: HTMLElement) => boolean;
  dataset?: Record<string, string>;
}

function editable(options: EditableOptions): HTMLElement {
  const el = h(options.tag ?? "div", {
    class: `rt ${options.className ?? ""}`.trim(),
    contenteditable: "true",
    spellcheck: "false",
    dataset: options.dataset,
  });
  el.innerHTML = options.html || "";
  if (options.placeholder) el.dataset.placeholder = options.placeholder;
  // `@` mentions and `[[` links; first, so its list gets Enter and the arrows.
  attachAutocomplete(el);
  // Markdown as you type, and Markdown paste (markdowninput.ts); before the
  // field's own handlers, so a conversion replaces their Enter or Backspace.
  attachMarkdown(el, { write: options.onWrite, focus: focusBlock, focusAt: focusBlockAt, multiline: !!options.multiline });

  el.addEventListener("beforeinput", () => {
    // The first edit after arriving in a field is the undo point.
    const key = `${state.blockId}:${options.dataset?.item ?? options.dataset?.cell ?? ""}`;
    if (typingIn !== key) {
      typingIn = key;
      begin();
    }
  });
  el.addEventListener("input", () => {
    options.onWrite(el.innerHTML);
    typed();
    if (options.placeholder) el.classList.toggle("rt--empty", el.textContent?.trim() === "");
  });
  el.addEventListener("blur", () => {
    // What is stored is the tidy version; the DOM keeps the caret.
    const clean = sanitizeHtml(el.innerHTML);
    options.onWrite(clean);
    typingIn = null;
  });
  el.addEventListener("focus", () => {
    typingIn = null;
  });
  el.addEventListener("paste", (event) => {
    const clipboard = (event as ClipboardEvent).clipboardData;
    if (!clipboard) return;
    event.preventDefault();
    if (options.onPaste?.(event as ClipboardEvent, el)) return;
    const html = clipboard.getData("text/html");
    const text = clipboard.getData("text/plain");
    // A web address pasted over picked words links them (Notion, Docs, GitHub).
    const selection = window.getSelection();
    const address = text.trim();
    if (
      /^https?:\/\/\S+$/i.test(address) &&
      !el.classList.contains("sheet__title") &&
      selection &&
      !selection.isCollapsed &&
      el.contains(selection.anchorNode) &&
      el.contains(selection.focusNode) &&
      selection.toString().trim() !== ""
    ) {
      document.execCommand("createLink", false, address);
      return;
    }
    // A pasted comment anchor would copy someone's thread: the words come without it.
    const fragment = html ? stripCommentSpans(sanitizeHtml(html)) : escapeText(text);
    document.execCommand("insertHTML", false, options.multiline ? fragment : fragment.replace(/<br>/g, " "));
  });
  el.addEventListener("keydown", (event) => {
    if (handleFormatKeys(event, el)) return;
    if (crossKeys(event, el)) return;
    options.onKey?.(event, el);
  });
  el.classList.toggle("rt--empty", (options.html ?? "").replace(/<[^>]*>/g, "").trim() === "");
  return el;
}

function escapeText(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\r?\n/g, "<br>");
}

function handleFormatKeys(event: KeyboardEvent, el?: HTMLElement): boolean {
  if (!(event.metaKey || event.ctrlKey)) return false;
  const key = event.key.toLowerCase();
  // Ctrl K on picked words: a link to a web address, as in most editors.
  if (key === "k" && !event.shiftKey && !event.altKey && el && !el.classList.contains("sheet__title")) {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !el.contains(selection.anchorNode)) return false;
    event.preventDefault();
    askForLink();
    return true;
  }
  const command = key === "b" ? "bold" : key === "i" ? "italic" : key === "u" ? "underline" : null;
  if (!command) return false;
  event.preventDefault();
  document.execCommand(command);
  return true;
}

/** True when the caret sits at the very start of its editable. */
function atStart(el: HTMLElement): boolean {
  const selection = window.getSelection();
  if (!selection || !selection.isCollapsed || !selection.anchorNode) return false;
  const range = selection.getRangeAt(0).cloneRange();
  range.selectNodeContents(el);
  range.setEnd(selection.anchorNode, selection.anchorOffset);
  return range.toString().length === 0;
}

function isEmpty(el: HTMLElement): boolean {
  return (el.textContent ?? "").trim() === "";
}

function applyFocus(): void {
  if (!pendingFocus) return;
  const { blockId, itemId, at, offset } = pendingFocus;
  pendingFocus = null;
  const code = codeEditors.get(blockId);
  if (code && code.view.dom.isConnected) {
    const end = code.view.state.doc.length;
    const anchor = offset !== undefined ? Math.min(offset, end) : at === "end" ? end : 0;
    code.view.dispatch({ selection: { anchor } });
    code.focus();
    return;
  }
  const selector = itemId ? `[data-item="${itemId}"], [data-cell="${itemId}"]` : `[data-block="${blockId}"] .rt`;
  const target = host.querySelector<HTMLElement>(selector);
  if (!target) return;
  target.focus();
  const range = document.createRange();
  range.selectNodeContents(target);
  range.collapse(at !== "end");
  if (offset !== undefined) placeAtOffset(range, target, offset);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

/* ------------------------------------------------------------------ *
 * The floating format toolbar
 * ------------------------------------------------------------------ */

let toolbar: HTMLElement | null = null;

/** Removes the floating format toolbar, if it is up. */
export function hideToolbar(): void {
  toolbar?.remove();
  toolbar = null;
}

function positionToolbar(): void {
  const selection = window.getSelection();
  const inEditor =
    selection?.anchorNode &&
    (selection.anchorNode.parentElement?.closest(".rt") ?? null) !== null &&
    host.contains(selection.anchorNode.parentElement) &&
    host.isConnected &&
    host.offsetParent !== null;
  if (!selection || selection.isCollapsed || !inEditor) {
    hideToolbar();
    return;
  }
  const rect = selection.getRangeAt(0).getBoundingClientRect();
  if (!rect.width && !rect.height) return;
  if (!toolbar) {
    toolbar = buildToolbar();
    document.body.appendChild(toolbar);
  }
  toolbar.style.left = `${Math.max(8, rect.left + rect.width / 2 - toolbar.offsetWidth / 2)}px`;
  toolbar.style.top = `${Math.max(8, rect.top - toolbar.offsetHeight - 8)}px`;
}

function buildToolbar(): HTMLElement {
  const command = (name: string, label: string, title: string, keyId?: string) =>
    h("button.fmt__btn", {
      html: label,
      title: keyId ? withKey(title, keyId) : title,
      onMouseDown: (event: MouseEvent) => {
        event.preventDefault();
        document.execCommand(name);
        typed();
      },
    });

  // The colour, highlight and tag buttons each open a tray of swatches
  // under the bar. Only one tray is open at a time, and clicking the
  // same button again shuts it.
  const tray = h("div.fmt__tray", {});
  let open: "text" | "highlight" | "tag" | null = null;
  const toggle = (which: "text" | "highlight" | "tag") => {
    open = open === which ? null : which;
    clear(tray);
    tray.classList.toggle("fmt__tray--on", open !== null);
    if (open) tray.append(...swatchesFor(open));
    requestAnimationFrame(positionToolbar);
  };

  const trayButton = (which: "text" | "highlight" | "tag", label: string, title: string) =>
    h("button.fmt__btn", {
      html: label,
      title,
      onMouseDown: (event: MouseEvent) => {
        event.preventDefault();
        toggle(which);
      },
    });

  return h(
    "div.fmt",
    {},
    h(
      "div.fmt__row",
      {},
      command("bold", "<b>B</b>", "Bold", "text.bold"),
      command("italic", "<i>I</i>", "Italic", "text.italic"),
      command("underline", "<u>U</u>", "Underline", "text.underline"),
      command("strikeThrough", "<s>S</s>", "Strike through"),
      h("button.fmt__btn", {
        html: "<code>&lt;&gt;</code>",
        title: "Code",
        onMouseDown: (event: MouseEvent) => {
          event.preventDefault();
          wrapSelection("code");
        },
      }),
      h("button.fmt__btn", {
        html: iconSvg("lucide:link", 13),
        title: "Link",
        onMouseDown: (event: MouseEvent) => {
          event.preventDefault();
          askForLink();
        },
      }),
      h("span.fmt__sep", {}),
      trayButton("text", `<span class="fmt__a">A</span>`, "Text colour"),
      trayButton("highlight", iconSvg("lucide:highlighter", 13), "Highlight"),
      trayButton("tag", `<span class="fmt__tag">tag</span>`, "Make a tag"),
      h("span.fmt__sep", {}),
      h("button.fmt__btn", {
        html: iconSvg("lucide:message-square", 13),
        title: withKey("Add comment", "comments.add"),
        onMouseDown: (event: MouseEvent) => {
          event.preventDefault();
          hideToolbar();
          addComment();
        },
      }),
      h("button.fmt__btn", {
        html: iconSvg("lucide:x", 13),
        title: "Clear formatting",
        onMouseDown: (event: MouseEvent) => {
          event.preventDefault();
          reformat(() => {
            clearColours();
            document.execCommand("removeFormat");
          });
        },
      }),
    ),
    tray,
  );
}

/** The swatches in one of the toolbar's trays. */
function swatchesFor(which: "text" | "highlight" | "tag"): HTMLElement[] {
  const swatch = (label: string, title: string, className: string, run: () => void) =>
    h("button.fmt__swatch", {
      class: className,
      html: label,
      title,
      onMouseDown: (event: MouseEvent) => {
        event.preventDefault();
        reformat(run);
      },
    });

  if (which === "text") {
    return [
      swatch("A", "The text's own colour", "fmt__swatch--plain", () => setTextColour(null)),
      ...TEXT_COLOURS.map((colour) =>
        swatch(`<span class="${colourClass.text(colour.id)}">A</span>`, colour.label, "", () =>
          setTextColour(colour.id),
        ),
      ),
    ];
  }
  if (which === "highlight") {
    return [
      swatch("\u00d7", "No highlight", "fmt__swatch--plain", () => setHighlight(null)),
      swatch("<mark>ab</mark>", "Yellow", "", () => setHighlight("yellow")),
      ...TEXT_COLOURS.map((colour) =>
        swatch(`<mark class="${colourClass.highlight(colour.id)}">ab</mark>`, colour.label, "", () =>
          setHighlight(colour.id),
        ),
      ),
    ];
  }
  return [
    ...TEXT_COLOURS.map((colour) =>
      swatch(
        `<span class="tag ${colourClass.tag(colour.id)}">${colour.label.toLowerCase()}</span>`,
        `${colour.label} tag`,
        "fmt__swatch--tag",
        () => setTag(colour.id),
      ),
    ),
    swatch("\u00d7", "Take the tag off", "fmt__swatch--plain", () => removeTag()),
  ];
}

/**
 * Runs a formatting change on the selection as one undo step, then
 * tells the model: the change was made to the DOM by hand, so no input
 * event came with it.
 */
function reformat(run: () => void): void {
  const selection = window.getSelection();
  const anchor = selection?.anchorNode;
  const start = anchor instanceof Element ? anchor : anchor?.parentElement;
  const host = start?.closest<HTMLElement>(".rt[contenteditable]");
  if (!host || !host.isConnected) return;
  begin();
  run();
  typingIn = null;
  host.dispatchEvent(new Event("input"));
}

function wrapSelection(tag: string): void {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed) return;
  const text = selection.toString();
  document.execCommand("insertHTML", false, `<${tag}>${escapeText(text)}</${tag}>`);
  typed();
}

function askForLink(): void {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed) return;
  const range = selection.getRangeAt(0).cloneRange();
  modal("Add a link", (close) => {
    const input = h("input", { placeholder: "https://" }) as HTMLInputElement;
    const apply = () => {
      const href = input.value.trim();
      close();
      const restored = window.getSelection();
      restored?.removeAllRanges();
      restored?.addRange(range);
      if (href) document.execCommand("createLink", false, href);
      else document.execCommand("unlink");
      typed();
    };
    input.addEventListener("keydown", (event) => {
      if ((event as KeyboardEvent).key !== "Enter") return;
      // The Enter is the dialog's: left to the engine, it would land in the
      // line once the words are picked again and replace them with a break.
      event.preventDefault();
      apply();
    });
    setTimeout(() => input.focus(), 20);
    return [
      h("div.modal__body", {}, h("div.field", {}, h("label", { text: "Address" }), input)),
      h(
        "div.modal__foot",
        {},
        h("button.btn.btn--quiet", { text: "Remove link", onClick: () => {
          close();
          document.execCommand("unlink");
        } }),
        h("button.btn.btn--primary", { text: "Apply", onClick: apply }),
      ),
    ];
  });
}

/* ------------------------------------------------------------------ *
 * Blocks
 * ------------------------------------------------------------------ */

const INSERTABLE: BlockKind[] = [
  "paragraph",
  "heading",
  "list",
  "table",
  "quote",
  "code",
  "divider",
  "diagram",
  "image",
  "sequence",
  "contents",
  "timeline",
  "project",
  "cover",
  "embed",
  "base",
  "canvas",
  "board",
];

const BLOCK_ICON: Record<BlockKind, string> = {
  paragraph: "lucide:text-cursor-input",
  heading: "lucide:list",
  list: "lucide:list-checks",
  table: "lucide:table",
  quote: "lucide:message-square",
  code: "lucide:file-code",
  divider: "lucide:menu",
  diagram: "lucide:workflow",
  image: "lucide:image",
  sequence: "lucide:git-compare",
  cover: "lucide:book-open",
  contents: "lucide:list-ordered",
  timeline: "lucide:calendar-range",
  project: "lucide:calendar-clock",
  embed: "lucide:corner-down-right",
  base: "lucide:database",
  canvas: "lucide:pen-line",
  graph: "lucide:share-2",
  board: "lucide:columns-3",
  plugin: "lucide:plug",
};

/** Once a picked block is down: drawings and plans open in their editor, the rest take the caret. */
function openPicked(block: Block): void {
  if (block.kind === "diagram") studio.open(block.id);
  else if (block.kind === "project") planner.open(block.id);
  else if (block.kind === "code") host.querySelector<HTMLElement>(`[data-block="${block.id}"] .cm-content`)?.focus();
  else {
    focusBlock(block.id);
    const shell = host.querySelector(`[data-block="${CSS.escape(block.id)}"]`);
    if (!shell || shell.contains(document.activeElement)) return;
    // A block with nowhere to type (a divider, a chart, a board…) must not
    // leave the keys nowhere: after a divider the writing goes on below it
    // (an empty line there, or a new one); anything else is picked.
    const page = currentPage();
    const at = page.blocks.findIndex((entry) => entry.id === block.id);
    const next = page.blocks[at + 1];
    if (block.kind === "divider") {
      if (next?.kind === "paragraph" && isBlank(next.html)) focusBlock(next.id, "start");
      else insertParagraphAt(at + 1);
      return;
    }
    pickBlock(block.id);
  }
}

/**
 * The block picker (blockpicker.ts) under `anchor`. `replaceId` names an
 * empty paragraph the new block takes the place of ("/" typed in it).
 */
/**
 * The block picker's entries aimed at where the caret is: under the
 * focused block (in place of it, when it is an empty paragraph), or at
 * the end of the page. The command palette offers these as "Insert".
 */
export function insertHereEntries(): MenuEntry[] {
  const page = currentPage();
  const focused = state.blockId ? page.blocks.find((block) => block.id === state.blockId) : undefined;
  const empty = focused?.kind === "paragraph" && isBlank(focused.html);
  const afterId = focused?.id ?? page.blocks.at(-1)?.id ?? null;
  return blockPickerEntries({ afterId, replaceId: empty ? focused!.id : null, opened: openPicked, embed: insertEmbed });
}

/** Every block the picker offers, for a menu (the menubar's Insert): put after the block in hand. */
export function blockPickerMenuEntries(): MenuEntry[] {
  const id = state.blockId && currentPage().blocks.some((entry) => entry.id === state.blockId) ? state.blockId : null;
  // On an empty line (the caret on it), the block takes that line's place,
  // as "/" typed there does; `blocks.place` replaces only a blank paragraph.
  return blockPickerEntries({ afterId: id ?? currentPage().blocks.at(-1)?.id ?? null, replaceId: id, opened: openPicked, embed: insertEmbed }).map(
    ({ preview, ...entry }) => (void preview, entry),
  );
}

/**
 * The searchable block picker from anywhere (Edit and Insert menus, the
 * palette): under the block in hand, or at the page's "Add a block".
 */
export function openBlockPicker(): void {
  const id = state.blockId && currentPage().blocks.some((entry) => entry.id === state.blockId) ? state.blockId : null;
  const anchor =
    (id && host.querySelector<HTMLElement>(`[data-block="${CSS.escape(id)}"] .blk__add`)) ||
    host.querySelector<HTMLElement>(".sheet__add");
  if (!anchor) return;
  insertMenu(anchor, id ?? currentPage().blocks.at(-1)?.id ?? null, id);
}

function insertMenu(anchor: HTMLElement, afterId: string | null, replaceId: string | null = null): void {
  menu(anchor, blockPickerEntries({ afterId, replaceId, opened: openPicked, embed: insertEmbed }), {
    filter: true,
    placeholder: "Find a block — heading, table, diagram, code…",
  });
}

function blockMenu(anchor: HTMLElement, block: Block): void {
  menu(anchor, blockMenuEntries(block));
}

/** What a block offers, from its handle or a right-click on it. */
function blockMenuEntries(block: Block): MenuEntry[] {
  if (blockRange.has(block.id) && blockRange.ids().length > 1) return rangeMenuEntries();
  return [
    ...(block.kind === "heading"
      ? ([1, 2, 3] as const).map((level) => ({
          label: `Heading ${level}`,
          className: block.level === level ? "on" : "",
          run: () =>
            edit(() => {
              if (block.kind === "heading") block.level = level;
            }, "doc"),
        }))
      : []),
    ...(block.kind === "list"
      ? (["bullet", "ordered", "todo", "plain"] as const).map((style) => ({
          label: `${style[0]!.toUpperCase()}${style.slice(1)} list`,
          className: block.style === style ? "on" : "",
          run: () =>
            edit(() => {
              if (block.kind === "list") block.style = style;
            }, "doc"),
        }))
      : []),
    { separator: true },
    // The same "Turn into ›" as the right-click text menu: one wording, same entries, same order.
    ...turnIntoEntry(block, false),
    ...(block.kind === "diagram" ? [{ label: "Open in the studio", run: () => studio.open(block.id) }] : []),
    ...(block.kind === "embed"
      ? [
          { label: "Go to the original", disabled: !block.pageId, run: () => goTo(block.pageId, block.blockId) },
          { label: "Pick another\u2026", run: () => repoint(block) },
        ]
      : []),
    { separator: true },
    { label: "Copy link to block", run: () => copyBlockLink(block.id) },
    { label: "Embed this block on another page\u2026", run: () => embedElsewhere(block.id) },
    { separator: true },
    { label: "Move up", run: () => blockOps.move(block.id, -1) },
    { label: "Move down", run: () => blockOps.move(block.id, 1) },
    { label: "Duplicate", shortcut: keyLabel("edit.duplicate"), run: () => blockOps.duplicate(block.id) },
    { separator: true },
    { label: "Copy", run: () => blockOps.copy(block.id) },
    { label: "Cut", run: () => blockOps.cut(block.id) },
    ...pasteEntries(block),
    { separator: true },
    { label: "Insert a block below\u2026", run: () => insertMenuAt(block.id) },
    { label: "Select every block", shortcut: keyLabel("edit.selectAll"), run: () => blockRange.all() },
    { separator: true },
    { label: "Delete", className: "danger", run: () => blockOps.remove(block.id) },
    // The block's own (a plugin block's menu), then what plugins add to every block's.
    ...ownMenu(block),
    ...contextContributions("block", menuContext(block, "")),
  ];
}

/** What a block's editor adds to its menu (a plugin's block, through `menu`), after a line. */
function ownMenu(block: Block): MenuEntry[] {
  const own = blockEditor(blockKey(block))?.menu?.(block) ?? [];
  return own.length ? [{ separator: true }, ...own] : [];
}

/** Where a right-click happened, as menu contributions are told it (menuregistry.ts). */
function menuContext(block: Block | null, selection: string) {
  return { path: state.path, noteId: activeNote().id, pageId: currentPage().id, blockId: block?.id ?? null, block, selection };
}

/** What a run of picked blocks offers. */
function rangeMenuEntries(): MenuEntry[] {
  const count = blockRange.ids().length;
  const clip = clipboard.held();
  return [
    { label: `Copy ${count} blocks`, shortcut: keyLabel("edit.copy"), run: () => blockRange.copy() },
    { label: `Cut ${count} blocks`, shortcut: keyLabel("edit.cut"), run: () => blockRange.cut() },
    {
      label: clip ? `Paste ${clipLabel(clip)} over them` : "Paste over them",
      shortcut: keyLabel("edit.paste"),
      disabled: !clip,
      run: () => blockRange.paste(),
    },
    { label: "Duplicate them", shortcut: keyLabel("edit.duplicate"), run: () => blockRange.duplicate() },
    { separator: true },
    { label: "Move up", run: () => blockRange.move(-1) },
    { label: "Move down", run: () => blockRange.move(1) },
    { separator: true },
    { label: "Select every block", shortcut: keyLabel("edit.selectAll"), run: () => blockRange.all() },
    { label: "Clear the selection", shortcut: "Esc", run: () => blockRange.clear() },
    { separator: true },
    { label: `Delete ${count} blocks`, className: "danger", run: () => blockRange.remove() },
  ];
}

/**
 * What a right-click inside a text field offers: the words first, then
 * the block the field belongs to.
 */
/**
 * The web address the right-click is on: the link the caret or the
 * selection is in, or selected words that are an address themselves
 * ("example.com", "https://…"). Null otherwise; page links are not
 * web addresses.
 */
export function webLinkAt(field: HTMLElement, selection: Selection | null, text: string): string | null {
  const node = selection?.anchorNode ?? null;
  const el = node instanceof Element ? node : node?.parentElement ?? null;
  const anchor = el?.closest<HTMLAnchorElement>("a[href]");
  if (anchor && field.contains(anchor)) {
    const href = anchor.getAttribute("href") ?? "";
    if (/^(https?:|mailto:)/i.test(href)) return href;
    if (/^www\./i.test(href)) return `https://${href}`;
  }
  const words = text.trim();
  if (/^https?:\/\/\S+$/i.test(words)) return words;
  if (/^www\.\S+\.\S+$/i.test(words) || /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}(\/\S*)?$/i.test(words)) return `https://${words}`;
  if (/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(words)) return `mailto:${words}`;
  return null;
}

async function openInBrowser(url: string): Promise<void> {
  const result = await rpc.openUrl({ url }).catch(() => ({ ok: false }));
  if (!result.ok) toast(`Could not open ${url}`, "error");
}

/**
 * The right-click menu in a text field. Short on purpose: with words
 * selected, what is done to them comes first (highlight, bold, italic,
 * link), then cut, copy, paste and delete; everything rarer is one level
 * down (Format ›, Search ›, Turn into ›, Table ›, Block ›).
 */
function textMenuEntries(block: Block, field: HTMLElement): MenuEntry[] {
  const selection = window.getSelection();
  const text = selection?.toString() ?? "";
  const picked = !!text.trim();
  const rich = field.classList.contains("rt");
  const clip = clipboard.held();
  const range = picked && selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
  const web = webLinkAt(field, selection, text);
  const quoted = text.length > 24 ? `${text.slice(0, 24).trim()}\u2026` : text;
  const ic = (name: string) => iconSvg(name, 14);
  const entries: MenuEntry[] = [];

  if (web) {
    entries.push(
      { label: "Open in browser", icon: ic("lucide:external-link"), hint: web.length > 48 ? `${web.slice(0, 48)}\u2026` : web, run: () => void openInBrowser(web) },
      { label: "Copy the address", icon: ic("lucide:copy"), run: () => void navigator.clipboard?.writeText(web).then(() => toast("Address copied", "ok")) },
      { separator: true },
    );
  }

  if (picked && rich) {
    entries.push(
      { label: "Highlight", icon: ic("lucide:highlighter"), run: () => wrapSelection("mark") },
      { label: "Bold", icon: ic("lucide:bold"), shortcut: keyLabel("text.bold"), run: () => runFormat("bold") },
      { label: "Italic", icon: ic("lucide:italic"), shortcut: keyLabel("text.italic"), run: () => runFormat("italic") },
      { label: "Link to a page\u2026", icon: ic("lucide:link-2"), run: () => linkToPage(field, range) },
      {
        label: "Format",
        icon: ic("lucide:type"),
        submenu: () => [
          { label: "Underline", shortcut: keyLabel("text.underline"), run: () => runFormat("underline") },
          { label: "Strikethrough", run: () => runFormat("strikeThrough") },
          { label: "Inline code", icon: ic("lucide:code"), run: () => wrapSelection("code") },
          { label: "Link to a web address\u2026", icon: ic("lucide:link"), run: () => askForLink() },
          { separator: true },
          { label: "Clear formatting", icon: ic("lucide:eraser"), run: () => runFormat("removeFormat") },
        ],
      },
      { separator: true },
      {
        label: "Add comment",
        icon: ic("lucide:message-square"),
        shortcut: keyLabel("comments.add"),
        run: () => {
          // The menu may have taken the selection: put it back first.
          if (range) {
            const selection = window.getSelection();
            selection?.removeAllRanges();
            selection?.addRange(range);
          }
          addComment();
        },
      },
      { separator: true },
    );
  }

  entries.push(
    ...(picked
      ? [
          { label: "Cut", icon: ic("lucide:scissors"), shortcut: keyLabel("edit.cut"), run: () => document.execCommand("cut") },
          { label: "Copy", icon: ic("lucide:copy"), shortcut: keyLabel("edit.copy"), run: () => document.execCommand("copy") },
        ]
      : []),
    { label: "Paste", icon: ic("lucide:clipboard"), shortcut: keyLabel("edit.paste"), run: () => void pasteText(field) },
    ...(rich ? [{ label: "Paste as plain text", shortcut: formatShortcut("Mod+Shift+V"), run: () => void pasteText(field, true) }] : []),
    ...(picked
      ? [{ label: "Delete", icon: ic("lucide:x"), shortcut: "Del", run: () => runFormat("delete") }]
      : [{ label: "Select all", shortcut: keyLabel("edit.selectAll"), run: () => selectAllIn(field) }]),
    { separator: true },
    {
      label: picked ? `Search for \u201c${quoted}\u201d` : "Search",
      icon: ic("lucide:search"),
      submenu: () => [
        { label: "On this page", shortcut: keyLabel("find"), run: () => openFindBar() },
        { label: "In every note\u2026", shortcut: keyLabel("find.notes"), run: () => openFindInNotes(picked ? text : undefined) },
      ],
    },
  );

  entries.push(...turnIntoEntry(block));
  if (block.kind === "table") {
    const cells = cellMenuEntries(block, field).filter((entry) => !entry.group);
    if (cells.length) entries.push({ label: "Table", icon: ic("lucide:table"), submenu: () => cells });
  }
  entries.push({
    label: "Block",
    icon: ic("lucide:square"),
    submenu: () => [
      { label: "Insert a block below\u2026", run: () => insertMenuAt(block.id) },
      ...(clip ? [{ label: `Paste ${clipLabel(clip)} below`, run: () => blockOps.paste(block.id, true) }] : []),
      { label: "Copy the block", run: () => blockOps.copy(block.id) },
      { label: "Duplicate the block", run: () => blockOps.duplicate(block.id) },
      { label: "More options\u2026", run: () => blockMenuAtHandle(block.id) },
      { separator: true },
      { label: "Delete the block", className: "danger", run: () => blockOps.remove(block.id) },
    ],
  });
  entries.push(...contextContributions("editor", menuContext(block, text)));
  return entries;
}

/** "Turn into ›", in the block's handle menu and the text menu alike; none for a block that turns into nothing. */
function turnIntoEntry(block: Block, icon = true): MenuEntry[] {
  const turnInto = convertEntries(block);
  if (!turnInto.length) return [];
  // The icon only where the menu's other entries have theirs (the text menu does, the handle's does not).
  return [{ label: "Turn into", ...(icon ? { icon: iconSvg("lucide:repeat", 14) } : {}), submenu: () => turnInto }];
}

/** "Turn into …" for the text kinds, minus what the block already is. */
function convertEntries(block: Block): MenuEntry[] {
  const convertible: BlockKind[] = ["paragraph", "heading", "list", "quote", "code"];
  if (!convertible.includes(block.kind)) return [];
  return convertible
    .filter((kind) => kind !== block.kind)
    .map((kind) => ({ label: BLOCK_LABEL[kind], icon: BLOCK_ICON[kind], run: () => blockOps.convert(block.id, kind) }));
}

/** Links the selected words to a page of this note, picked from a filtered list. */
function linkToPage(field: HTMLElement, range: Range | null): void {
  if (!range) return;
  const box = range.getBoundingClientRect();
  menuAt(
    box.left,
    box.bottom + 4,
    state.doc.pages
      .filter((page) => page.id !== currentPage().id)
      .map((page) => ({
        label: page.title || "Untitled page",
        icon: iconSvg(page.folderKind ? "lucide:folder" : "lucide:file-text", 14),
        hint: page.folderKind || undefined,
        run: () => {
          field.focus();
          const selection = window.getSelection();
          selection?.removeAllRanges();
          selection?.addRange(range);
          document.execCommand("createLink", false, `#${page.id}`);
          typed();
        },
      })),
    { filter: true, placeholder: "Link to which page?" },
  );
}

function runFormat(command: string): void {
  document.execCommand(command);
  typed();
}

function selectAllIn(field: HTMLElement): void {
  field.focus();
  if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
    field.select();
    return;
  }
  const range = document.createRange();
  range.selectNodeContents(field);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

/**
 * The clipboard's text for a menu's Paste, read by the Bun process
 * (bun/clipboard.ts). Never the engine's own clipboard calls: WebKitGTK
 * answers them with a permission prompt that holds the page. Capped, so
 * a clipboard owner that never answers cannot hold the page either.
 */
async function readClipboard(): Promise<string | null> {
  try {
    const answer = await Promise.race([
      rpc.clipboardText({}),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 2000)),
    ]);
    return answer && typeof answer.text === "string" ? answer.text : null;
  } catch {
    return null;
  }
}

/**
 * Paste from a menu, where there is no paste event to read: the text is
 * read on the Bun side and goes in as a paste event would bring it (so
 * lines become lines, a web address over words links them…); failing
 * that the person is told the keys that always work.
 */
async function pasteText(field: HTMLElement, plain = false): Promise<void> {
  const selection = window.getSelection();
  const range = selection?.rangeCount && field.contains(selection.anchorNode) ? selection.getRangeAt(0).cloneRange() : null;
  const text = await readClipboard();
  if (text === null) {
    toast(`Press ${modKey}+V to paste here`, "info");
    return;
  }
  if (!text || !field.isConnected) return;
  field.focus();
  if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
    field.setRangeText(text, field.selectionStart ?? 0, field.selectionEnd ?? 0, "end");
    field.dispatchEvent(new Event("input", { bubbles: true }));
    return;
  }
  if (range) {
    selection?.removeAllRanges();
    selection?.addRange(range);
  }
  // Paste as plain text: the next paste is literal, as after Ctrl Shift V.
  if (plain) pastePlainText(field);
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", {
    value: { getData: (type: string) => (type === "text/plain" ? text : ""), types: ["text/plain"] },
  });
  if (field.dispatchEvent(event)) document.execCommand("insertHTML", false, escapeText(text));
}

/** The block's own menu, hung off its handle as a click would open it. */
function blockMenuAtHandle(blockId: string): void {
  const handle = host.querySelector<HTMLElement>(`[data-block="${blockId}"] .blk__handle`);
  const site = findBlock(state.doc, blockId);
  if (!handle || !site) return;
  const box = handle.getBoundingClientRect();
  menuAt(box.left, box.bottom + 4, blockMenuEntries(site.block));
}

function insertMenuAt(afterId: string): void {
  const add = host.querySelector<HTMLElement>(`[data-block="${afterId}"] .blk__add`);
  if (add) insertMenu(add, afterId);
}

/**
 * What pasting by a block offers. Rows, columns and items can go into a
 * table or a list as well as below it, so those get both.
 */
function pasteEntries(block: Block): MenuEntry[] {
  const clip = clipboard.held();
  if (!clip) return [{ label: "Paste below", disabled: true, run: () => {} }];
  const what = clipLabel(clip);
  const merges = clip.kind !== "blocks" && clip.kind !== "page";
  if (merges && block.kind === "table") {
    return [
      { label: `Paste ${what} into the table`, run: () => blockOps.paste(block.id) },
      { label: `Paste ${what} below as a new table`, run: () => blockOps.paste(block.id, true) },
    ];
  }
  if (merges && block.kind === "list") {
    return [
      { label: `Paste ${what} into the list`, run: () => blockOps.paste(block.id) },
      { label: `Paste ${what} below`, run: () => blockOps.paste(block.id, true) },
    ];
  }
  return [{ label: `Paste ${what} below`, run: () => blockOps.paste(block.id) }];
}

function blockShell(block: Block, body: HTMLElement): HTMLElement {
  const handle = h("button.blk__handle", {
    title: "Block options — drag to move, Ctrl-drag to copy",
    "aria-label": `Options for ${blockLabel(block)}`,
    "aria-haspopup": "menu",
    html: iconSvg("lucide:grip-vertical", 16),
    draggable: "true",
  });
  handle.addEventListener("click", (event) => {
    // Shift-clicking a handle picks every block from the one in hand.
    if (event.shiftKey) {
      extendRange(block.id);
      return;
    }
    blockMenu(handle, block);
  });
  handle.addEventListener("dragstart", (event) => {
    // A picked run travels together when one of it is picked up.
    const run = blockRange.has(block.id) ? blockRange.ids() : [];
    startDrag(
      event as DragEvent,
      { type: "block", blockId: block.id, ...(run.length > 1 ? { blockIds: run } : {}) },
      handle.closest(".blk"),
    );
  });
  const add = h("button.blk__add", {
    title: "Insert below",
    "aria-label": "Insert a block below",
    "aria-haspopup": "menu",
    html: iconSvg("lucide:plus", 15),
  });
  add.addEventListener("click", () => insertMenu(add, block.id));

  return h(
    "div.blk",
    {
      class:
        `blk--${block.kind}${state.blockId === block.id ? " blk--on" : ""}` +
        (blockRange.has(block.id) ? " blk--picked" : ""),
      dataset: { block: block.id },
    },
    h("div.blk__gutter", {}, handle, add),
    h("div.blk__body", {}, body),
  );
}

/* ---------------------------- text blocks ---------------------------- */

function textBlock(block: Block): HTMLElement {
  if (block.kind !== "heading" && block.kind !== "paragraph" && block.kind !== "quote") {
    return h("div");
  }
  const tag = block.kind === "heading" ? `h${block.level}` : block.kind === "quote" ? "blockquote" : "p";
  const el = editable({
    tag,
    className: block.kind === "heading" ? `head head--${block.level}` : `para`,
    html: block.html,
    placeholder:
      block.kind === "heading"
        ? "Heading"
        : block.kind === "quote"
          ? "Quote"
          : "Write, or press / for a block",
    multiline: true,
    onWrite: (html) => {
      block.html = html;
    },
    onPaste: (event, node) => {
      // Our own blocks, rows or items pasted into an empty paragraph
      // take its place, as themselves rather than as their words.
      if (block.kind !== "paragraph" || !isEmpty(node)) return false;
      const clip = clipboard.recognise(event.clipboardData);
      if (!clip) return false;
      settleField();
      blockOps.paste(block.id);
      return true;
    },
    onKey: (event, node) => {
      if (event.defaultPrevented) return;
      const plain = !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey;
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        splitText(block, node);
        return;
      }
      if (arrowAcross(event, node, block.id)) return;
      if (shiftAcross(event, node, block.id)) return;
      if (event.key === "Backspace" && plain && !isEmpty(node) && atStart(node) && joinBackward(block, node)) {
        // Handled: not on to the window's keys, which would delete a block just picked.
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (event.key === "Delete" && plain && atEnd(node) && joinForward(block, node)) {
        event.preventDefault();
        return;
      }
      if (event.key === "Backspace" && isEmpty(node) && atStart(node)) {
        event.preventDefault();
        const page = currentPage();
        const at = page.blocks.findIndex((entry) => entry.id === block.id);
        const previous = page.blocks[at - 1];
        const next = page.blocks[at + 1];
        // The only line of the page: an empty heading or quote turns back
        // into a plain line; a plain one stays, with the caret.
        if (!previous && !next) {
          if (block.kind !== "paragraph") {
            blockOps.convert(block.id, "paragraph");
            focusBlock(block.id);
          }
          return;
        }
        blockOps.remove(block.id);
        // The first line: the caret goes on to the start of the one below.
        if (previous) focusBlock(previous.id, "end");
        else if (!enterBlock(next!, "start")) pickBlock(next!.id);
        return;
      }
      if (event.key === "/" && isEmpty(node)) {
        event.preventDefault();
        insertMenu(node, block.id, block.kind === "paragraph" ? block.id : null);
      }
    },
  });
  if (block.kind === "quote" && block.cite) {
    return h("div", {}, el, h("cite.quote__cite", { text: block.cite }));
  }
  return el;
}

/* ------------------------------------------------------------------ *
 * Writing across blocks
 *
 * Each block is its own field, so what a text editor does for free —
 * the arrows running on into the next line, Enter splitting a line,
 * Backspace joining two — is done here, between blocks. And a click on
 * the page's blank space writes there (writespot.ts).
 * ------------------------------------------------------------------ */

/** The live code editors, by block: the caret goes into them from the arrows. */
const codeEditors = new Map<string, CodeEditor>();

const TEXT_KINDS = new Set(["paragraph", "heading", "quote"]);

/**
 * Puts the caret in `block` at its start or end — or, given `x`, on its
 * first (`start`) or last line straight under or over that column, so
 * ↑ ↓ keep their place across blocks. False for a block with nowhere to type.
 */
function enterBlock(block: Block, at: "start" | "end", x?: number): boolean {
  if (TEXT_KINDS.has(block.kind) || block.kind === "code") {
    focusBlock(block.id, at);
    if (x !== undefined) caretToColumn(block.id, undefined, at, x);
    return true;
  }
  if (block.kind === "list" && block.items.length) {
    const item = (at === "end" ? block.items.at(-1) : block.items[0])!.id;
    focusBlock(block.id, at, item);
    if (x !== undefined) caretToColumn(block.id, item, at, x);
    return true;
  }
  if (block.kind === "table" && block.rows.length) {
    const row = at === "end" ? block.rows.at(-1)! : block.rows[0]!;
    const cell = at === "end" ? row.cells.at(-1) : row.cells[0];
    if (!cell) return false;
    focusBlock(block.id, at, cell.id);
    return true;
  }
  return false;
}


/** Esc presses that put the format toolbar away, and so did nothing else. */
const escHidToolbar = new WeakSet<Event>();

/** The caret's left edge on screen, when there is layout to measure. */
function caretX(): number | undefined {
  const selection = window.getSelection();
  if (!selection || !selection.rangeCount) return undefined;
  const rect = selection.getRangeAt(0).getClientRects()[0];
  return rect && (rect.left || rect.top) ? rect.left : undefined;
}

/** The caret from a point on screen, where the engine can tell (Chromium, WebKit). */
function rangeFromPoint(x: number, y: number): Range | null {
  const doc = document as Document & {
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
  };
  if (doc.caretRangeFromPoint) return doc.caretRangeFromPoint(x, y);
  const position = doc.caretPositionFromPoint?.(x, y);
  if (!position) return null;
  const range = document.createRange();
  range.setStart(position.offsetNode, position.offset);
  range.collapse(true);
  return range;
}

/** The field of a block (or of an item of it) on the sheet. */
function fieldOf(blockId: string, itemId?: string): HTMLElement | null {
  return host.querySelector<HTMLElement>(itemId ? `[data-item="${itemId}"], [data-cell="${itemId}"]` : `[data-block="${blockId}"] .rt`);
}

/** Moves a caret just put in a field to column `x` of its first or last line. */
function caretToColumn(blockId: string, itemId: string | undefined, at: "start" | "end", x: number): void {
  const code = itemId ? undefined : codeEditors.get(blockId);
  if (code && code.view.dom.isConnected) {
    const box = code.view.contentDOM.getBoundingClientRect();
    if (!box.height) return;
    const pos = code.view.posAtCoords({ x, y: at === "end" ? box.bottom - 4 : box.top + 4 });
    if (pos !== null) code.view.dispatch({ selection: { anchor: pos } });
    return;
  }
  const field = fieldOf(blockId, itemId);
  if (!field) return;
  const box = field.getBoundingClientRect();
  if (!box.height) return;
  const clampedX = Math.min(Math.max(x, box.left + 1), box.right - 1);
  const range = rangeFromPoint(clampedX, at === "end" ? box.bottom - 4 : box.top + 4);
  if (!range || !field.contains(range.startContainer)) return;
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

/** How many characters of `field` come before the caret. */
function caretOffset(field: HTMLElement): number {
  const selection = window.getSelection();
  if (!selection || !selection.rangeCount || !field.contains(selection.anchorNode)) return 0;
  const range = document.createRange();
  range.selectNodeContents(field);
  range.setEnd(selection.anchorNode!, selection.anchorOffset);
  return range.toString().length;
}

/**
 * Ctrl Z / Ctrl ⇧ Z (Ctrl Y) with the caret in a line of the page: the
 * note's own history, as from the Edit menu. The field's native undo
 * knew nothing of Enter splitting a line, Backspace joining two, a block
 * moved or deleted (the sheet is rebuilt for those), so Ctrl Z there did
 * nothing at all. The note keeps one step per spell of typing, so typing
 * is undone too. The caret goes back to the line it was in (or, when that
 * line was made by the step undone, to the line before it). False when
 * the caret is not in a text field of the page (a code block has its own
 * history; inputs keep theirs).
 */
export function historyKey(redo: boolean): boolean {
  const active = document.activeElement as HTMLElement | null;
  if (!host || !active?.isContentEditable || !host.contains(active) || active.closest(".cm-editor")) return false;
  const field = active.closest<HTMLElement>(".rt");
  if (!field) return false;
  const shell = field.closest<HTMLElement>("[data-block]");
  const blockId = shell?.dataset.block;
  const itemId = field.dataset.item ?? field.dataset.cell;
  const offset = caretOffset(field);
  const index = blockId ? currentPage().blocks.findIndex((entry) => entry.id === blockId) : -1;
  if (redo) redoNote();
  else undoNote();
  typingIn = null;
  const page = currentPage();
  const same = blockId ? page.blocks.find((entry) => entry.id === blockId) : undefined;
  if (same) {
    const item = itemId && host.querySelector(`[data-item="${CSS.escape(itemId)}"], [data-cell="${CSS.escape(itemId)}"]`) ? itemId : undefined;
    state.blockId = same.id;
    focusBlockAt(same.id, offset, item);
  } else {
    const near = page.blocks[Math.max(0, Math.min(index - 1, page.blocks.length - 1))];
    if (near && !enterBlock(near, "end")) pickBlock(near.id);
  }
  return true;
}

/** Picks one whole block: the caret leaves it, and Delete, Alt ⇧ ↑ ↓ or Enter act on it. */
function pickBlock(blockId: string): void {
  settleField();
  blockRange.set(blockId, blockId);
  host.querySelector<HTMLElement>(`[data-block="${CSS.escape(blockId)}"]`)?.scrollIntoView?.({ block: "nearest" });
}

/** The first or last block one can type in, or a new line at that end when a component is there. */
function enterPageEdge(dir: -1 | 1): void {
  const page = currentPage();
  const edge = dir < 0 ? page.blocks[0] : page.blocks.at(-1);
  if (!edge) return;
  if (!FLOW_KINDS.has(edge.kind) && edge.kind !== "code") {
    insertParagraphAt(dir < 0 ? 0 : page.blocks.length);
    return;
  }
  enterBlock(edge, dir < 0 ? "start" : "end");
}

/**
 * Keys every field on the sheet shares: ← at a field's start and → at its
 * end run on into the block (or item) before or after; Ctrl Home and
 * Ctrl End go to the top and the bottom of the page; Esc picks the block.
 */
function crossKeys(event: KeyboardEvent, el: HTMLElement): boolean {
  if (event.defaultPrevented || event.isComposing) return false;
  const shell = el.closest<HTMLElement>(".sheet__blocks > .blk");
  const blockId = shell?.dataset.block;
  if (!blockId || !host.contains(el)) return false;
  const model = currentPage().blocks.find((entry) => entry.id === blockId);
  if (!model || (!TEXT_KINDS.has(model.kind) && model.kind !== "list")) return false;
  const mod = event.ctrlKey || event.metaKey;
  const plain = !mod && !event.altKey && !event.shiftKey;
  const take = () => {
    event.preventDefault();
    event.stopPropagation();
    return true;
  };

  if (event.key === "Escape" && plain) {
    // The first Esc after picking words puts the toolbar away and keeps them.
    if (escHidToolbar.has(event)) return take();
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed) {
      selection.collapseToEnd();
      return take();
    }
    pickBlock(blockId);
    return take();
  }
  if ((event.key === "Home" || event.key === "End") && mod && !event.altKey && !event.shiftKey) {
    enterPageEdge(event.key === "Home" ? -1 : 1);
    return take();
  }
  if ((event.key === "ArrowLeft" || event.key === "ArrowRight") && plain) {
    const back = event.key === "ArrowLeft";
    if (!(back ? atStart(el) : atEnd(el))) return false;
    if (model.kind === "list") {
      const index = model.items.findIndex((item) => item.id === el.dataset.item);
      const neighbour = model.items[index + (back ? -1 : 1)];
      if (neighbour) {
        focusBlock(model.id, back ? "end" : "start", neighbour.id);
        return take();
      }
    }
    const page = currentPage();
    const at = page.blocks.findIndex((entry) => entry.id === blockId);
    for (let index = at + (back ? -1 : 1); index >= 0 && index < page.blocks.length; index += back ? -1 : 1) {
      if (enterBlock(page.blocks[index]!, back ? "end" : "start")) return take();
    }
    return false;
  }
  return false;
}

/** Alt ⇧ ↑ ↓: the picked blocks, or the block in hand, one place up or down; the caret stays put. */
export function moveBlockByKey(delta: -1 | 1): boolean {
  if (blockRange.active()) {
    blockRange.move(delta);
    return true;
  }
  const id = state.blockId;
  if (!id || !currentPage().blocks.some((entry) => entry.id === id)) return false;
  const code = codeEditors.get(id);
  const active = document.activeElement as HTMLElement | null;
  const field = active?.isContentEditable ? active.closest<HTMLElement>(".rt") : null;
  const inCode = !!code && code.view.hasFocus;
  const offset = inCode ? code!.view.state.selection.main.head : field ? caretOffset(field) : undefined;
  const itemId = field?.dataset.item ?? field?.dataset.cell;
  blockOps.move(id, delta);
  state.blockId = id;
  if (offset !== undefined) focusBlockAt(id, offset, itemId);
  host.querySelector<HTMLElement>(`[data-block="${CSS.escape(id)}"]`)?.scrollIntoView?.({ block: "nearest" });
  return true;
}

/** Ctrl ⇧ Backspace: the picked blocks, or the block in hand, deleted; the caret goes to the block before. */
export function deleteBlockByKey(): boolean {
  if (blockRange.active()) return blockRange.remove();
  const id = state.blockId;
  const page = currentPage();
  const at = page.blocks.findIndex((entry) => entry.id === id);
  if (at === -1) return false;
  settleField();
  blockOps.remove(id!);
  const after = currentPage().blocks;
  const target = after[Math.max(0, at - 1)];
  if (target && !enterBlock(target, at > 0 ? "end" : "start")) pickBlock(target.id);
  return true;
}

/** Enter, ↑ or ↓ with one block picked: back to writing in it, or the pick moves on. */
export function pickedKey(key: string): boolean {
  const ids = blockRange.ids();
  if (ids.length !== 1) return false;
  const page = currentPage();
  const at = page.blocks.findIndex((entry) => entry.id === ids[0]);
  if (key === "Enter") {
    const block = page.blocks[at]!;
    if (TEXT_KINDS.has(block.kind) || block.kind === "list" || block.kind === "code") {
      blockRange.clear();
      enterBlock(block, "end");
      return true;
    }
    return false;
  }
  const next = page.blocks[at + (key === "ArrowUp" ? -1 : 1)];
  if (!next) return true;
  blockRange.set(next.id, next.id);
  host.querySelector<HTMLElement>(`[data-block="${CSS.escape(next.id)}"]`)?.scrollIntoView?.({ block: "nearest" });
  return true;
}

/** A new empty paragraph at `index` of the page, with the caret in it. One undo step. */
function insertParagraphAt(index: number): string {
  const fresh = paragraph();
  edit(() => {
    currentPage().blocks.splice(index, 0, fresh);
  }, "doc", "sidebar");
  state.blockId = fresh.id;
  focusBlock(fresh.id, "start");
  return fresh.id;
}

/**
 * The arrows past the first or last line of a block: on into the next
 * block one can type in, skipping a divider or a picture. Past the end
 * of the page with a code block, table or picture there, a paragraph is
 * made beyond it, so there is always somewhere to write.
 */
function moveAcross(fromId: string, dir: -1 | 1, x?: number): boolean {
  const page = currentPage();
  const at = page.blocks.findIndex((entry) => entry.id === fromId);
  if (at === -1) return false;
  for (let index = at + dir; index >= 0 && index < page.blocks.length; index += dir) {
    if (enterBlock(page.blocks[index]!, dir < 0 ? "end" : "start", x)) return true;
  }
  // ↑ from the first line (a code block, table or picture at the top makes
  // a line above itself instead, below): up into the page's title.
  const title = dir < 0 && FLOW_KINDS.has(page.blocks[0]!.kind) ? host.querySelector<HTMLElement>(".sheet__title[contenteditable=true]") : null;
  if (title) {
    title.focus();
    const range = document.createRange();
    range.selectNodeContents(title);
    range.collapse(false);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    return true;
  }
  const edge = dir < 0 ? page.blocks[0]! : page.blocks.at(-1)!;
  if (FLOW_KINDS.has(edge.kind)) return false;
  insertParagraphAt(dir < 0 ? 0 : page.blocks.length);
  return true;
}

/** True when the caret is on the first (`up`) or last line of `el`. */
function onEdgeLine(el: HTMLElement, up: boolean): boolean {
  const selection = window.getSelection();
  if (!selection || !selection.rangeCount || !selection.isCollapsed) return false;
  return edgeLineAt(el, selection.getRangeAt(0), up);
}

/** True when the moving end of the selection (where Shift ↑ ↓ carry it from) is on the first or last line of `el`. */
function focusOnEdgeLine(el: HTMLElement, up: boolean): boolean {
  const selection = window.getSelection();
  if (!selection || !selection.focusNode || !el.contains(selection.focusNode)) return false;
  const range = document.createRange();
  range.setStart(selection.focusNode, selection.focusOffset);
  range.collapse(true);
  return edgeLineAt(el, range, up);
}

function edgeLineAt(el: HTMLElement, range: Range, up: boolean): boolean {
  const caret = range.getClientRects()[0];
  const box = el.getBoundingClientRect();
  if (!caret || box.height === 0) {
    // No layout to measure (an empty line, a caret beside a <br>): the
    // words on the far side of the caret decide.
    const rest = range.cloneRange();
    rest.selectNodeContents(el);
    if (up) rest.setEnd(range.startContainer, range.startOffset);
    else rest.setStart(range.endContainer, range.endOffset);
    const fragment = rest.cloneContents();
    const holder = document.createElement("div");
    holder.appendChild(fragment);
    const words = holder.textContent ?? "";
    return words === "" || (!holder.querySelector("br") && !words.includes("\n"));
  }
  const line = parseFloat(getComputedStyle(el).lineHeight) || caret.height || 20;
  return up ? caret.top - box.top < line * 0.75 : box.bottom - caret.bottom < line * 0.75;
}

/** True when the caret sits at the very end of `el`. */
function atEnd(el: HTMLElement): boolean {
  const selection = window.getSelection();
  if (!selection || !selection.isCollapsed || !selection.anchorNode || !el.contains(selection.anchorNode)) return false;
  const range = document.createRange();
  range.selectNodeContents(el);
  range.setStart(selection.anchorNode, selection.anchorOffset);
  return range.toString().replace(/​/g, "").length === 0;
}

/** The words of `html`, counted as the caret counts them. */
function textLength(html: string): number {
  const holder = document.createElement("div");
  holder.innerHTML = html;
  return (holder.textContent ?? "").length;
}

/** The ↑ ↓ keys at a field's first or last line. True when they moved on. */
function arrowAcross(event: KeyboardEvent, node: HTMLElement, blockId: string): boolean {
  if (event.defaultPrevented || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return false;
  if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return false;
  const up = event.key === "ArrowUp";
  if (!onEdgeLine(node, up)) return false;
  if (!moveAcross(blockId, up ? -1 : 1, caretX())) return false;
  event.preventDefault();
  return true;
}

/**
 * Shift ↑ ↓ past the first or last line of a block: the selection grows
 * into whole blocks, this one and the one above or below picked (as a
 * mouse drag across blocks picks them, and as in Notion). Shift ↑ ↓
 * again grow or shrink the run (index.ts); Esc or a plain arrow leaves it.
 * True when it picked.
 */
function shiftAcross(event: KeyboardEvent, node: HTMLElement, blockId: string): boolean {
  if (!isShiftArrow(event)) return false;
  const up = event.key === "ArrowUp";
  if (!focusOnEdgeLine(node, up)) return false;
  if (!pickAcross(blockId, up ? -1 : 1)) return false;
  event.preventDefault();
  event.stopPropagation();
  return true;
}

function isShiftArrow(event: KeyboardEvent): boolean {
  return (
    !event.defaultPrevented &&
    !event.isComposing &&
    event.shiftKey &&
    !event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    (event.key === "ArrowUp" || event.key === "ArrowDown")
  );
}

/** Picks `blockId` and its neighbour above (-1) or below (1). False at the page's edge, where the field keeps the key. */
function pickAcross(blockId: string, dir: -1 | 1): boolean {
  const page = currentPage();
  const at = page.blocks.findIndex((entry) => entry.id === blockId);
  const neighbour = at === -1 ? undefined : page.blocks[at + dir];
  if (!neighbour) return false;
  settleField();
  window.getSelection()?.removeAllRanges();
  if (itemRange.clear()) markItems();
  blockRange.set(blockId, neighbour.id);
  host.querySelector<HTMLElement>(`[data-block="${CSS.escape(neighbour.id)}"]`)?.scrollIntoView?.({ block: "nearest" });
  return true;
}

/**
 * Shift ↑ ↓ with list items picked: the run grows or shrinks by an item;
 * past the list's first or last item it becomes whole blocks, the list
 * and the block beyond it. True when the key was used.
 */
export function growItemPick(dir: -1 | 1): boolean {
  const listId = itemRange.blockId();
  const anchor = itemRange.anchor();
  const head = itemRange.head();
  const model = currentPage().blocks.find((entry) => entry.id === listId);
  if (!listId || !anchor || !head || !model || model.kind !== "list") return false;
  const at = model.items.findIndex((item) => item.id === head);
  const next = model.items[at + dir];
  if (next) {
    itemRange.set(listId, anchor, next.id);
    markItems();
    host.querySelector<HTMLElement>(`[data-item="${CSS.escape(next.id)}"]`)?.scrollIntoView?.({ block: "nearest" });
    return true;
  }
  pickAcross(listId, dir);
  return true;
}

/**
 * Enter in a paragraph, heading or quote: the words after the caret go
 * on into a new paragraph below. At the very start of a line with words
 * in it, an empty line opens above and the caret stays with the words.
 */
function splitText(block: Block & { html: string }, node: HTMLElement): void {
  const page = currentPage();
  const at = page.blocks.findIndex((entry) => entry.id === block.id);
  if (!isEmpty(node) && atStart(node)) {
    const fresh = paragraph();
    edit(() => {
      page.blocks.splice(at, 0, fresh);
    }, "doc", "sidebar");
    state.blockId = block.id;
    focusBlock(block.id, "start");
    return;
  }
  // The space at the split stays, on whichever side it falls (caretsplit.ts).
  const { kept, rest } = splitAtCaret(node);
  const fresh = paragraph(rest);
  edit(() => {
    block.html = kept;
    page.blocks.splice(at + 1, 0, fresh);
  }, "doc", "sidebar");
  state.blockId = fresh.id;
  focusBlock(fresh.id, "start");
}

/** Backspace at the start of a line with words: they join the text line above. */
function joinBackward(block: Block & { html: string }, node: HTMLElement): boolean {
  const page = currentPage();
  const at = page.blocks.findIndex((entry) => entry.id === block.id);
  const previous = page.blocks[at - 1];
  if (!previous) return false;
  if (!TEXT_KINDS.has(previous.kind)) {
    // A code block, table or picture above: Backspace picks it, and a
    // second Backspace (or Delete) takes it away.
    settleField();
    blockRange.set(previous.id, previous.id);
    state.blockId = previous.id;
    return true;
  }
  const target = previous as Block & { html: string };
  const offset = textLength(target.html);
  const words = sanitizeHtml(node.innerHTML);
  edit(() => {
    target.html = joinHtml(target.html, words);
    page.blocks.splice(at, 1);
  }, "doc", "sidebar");
  state.blockId = target.id;
  focusBlockAt(target.id, offset);
  return true;
}

/** Delete at the end of a line: the text line below joins it. */
function joinForward(block: Block & { html: string }, node: HTMLElement): boolean {
  const page = currentPage();
  const at = page.blocks.findIndex((entry) => entry.id === block.id);
  const next = page.blocks[at + 1];
  if (!next || !TEXT_KINDS.has(next.kind)) return false;
  const words = (next as Block & { html: string }).html;
  const here = isBlank(node.innerHTML) ? "" : sanitizeHtml(node.innerHTML);
  const offset = textLength(here);
  edit(() => {
    block.html = joinHtml(here, words);
    page.blocks.splice(at + 1, 1);
  }, "doc", "sidebar");
  focusBlockAt(block.id, offset);
  return true;
}

/**
 * A click level with a block but beside it: the caret on that line,
 * at the near end of it; a block with nowhere to type is picked.
 */
function besideBlock(blockId: string, x: number, y: number): boolean {
  const model = currentPage().blocks.find((entry) => entry.id === blockId);
  if (!model) return false;
  const code = codeEditors.get(blockId);
  if (model.kind === "code" && code) {
    const box = code.view.contentDOM.getBoundingClientRect();
    const pos = box.height ? code.view.posAtCoords({ x: Math.min(Math.max(x, box.left + 1), box.right - 1), y }) : null;
    focusBlock(blockId, x < box.left + box.width / 2 ? "start" : "end");
    if (pos !== null) code.view.dispatch({ selection: { anchor: pos } });
    return true;
  }
  const fields = [...host.querySelectorAll<HTMLElement>(`[data-block="${CSS.escape(blockId)}"] .rt`)];
  if (!fields.length || (!TEXT_KINDS.has(model.kind) && model.kind !== "list")) {
    pickBlock(blockId);
    return true;
  }
  // The field on that line (a list has one per item), else the nearest.
  const field =
    fields.find((el) => {
      const box = el.getBoundingClientRect();
      return y >= box.top && y <= box.bottom;
    }) ?? fields.reduce((best, el) => {
      const distance = (el: HTMLElement) => {
        const box = el.getBoundingClientRect();
        return Math.min(Math.abs(y - box.top), Math.abs(y - box.bottom));
      };
      return distance(el) < distance(best) ? el : best;
    });
  const box = field.getBoundingClientRect();
  const itemId = field.dataset.item;
  focusBlock(blockId, x < box.left + box.width / 2 ? "start" : "end", itemId);
  if (box.height) {
    const range = rangeFromPoint(Math.min(Math.max(x, box.left + 1), box.right - 1), Math.min(Math.max(y, box.top + 1), box.bottom - 1));
    if (range && field.contains(range.startContainer)) {
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    }
  }
  return true;
}

/**
 * A click on the page's blank space: above the first block, between
 * two, below the last. True when it put the caret somewhere.
 */
/** True when a press here is on the sheet's blank space, where writeAnywhere writes. */
function canWriteAt(event: MouseEvent): boolean {
  const target = event.target as Element;
  const sheet = sheetAt(event);
  if (!sheet) return false;
  // Only blank space: not the title area, the links, or a control (the
  // footer's buttons are controls; the space around and below them is the
  // page's end, where a click goes to the last line, as in Sublime).
  if (target.closest(".sheet__head, .links, button, input, select, textarea, a, [contenteditable]")) return false;
  const head = sheet.querySelector(".sheet__head")?.getBoundingClientRect();
  if (head && head.height > 0 && event.clientY < head.bottom) return false;
  return true;
}

/**
 * The page a press is on: the sheet under it, or, beside the page (the
 * grey around the paper in paper mode), the sheet level with it, so a
 * click there writes on that line as a click in the page's margin does.
 */
function sheetAt(event: MouseEvent): HTMLElement | null {
  const target = event.target as Element;
  const inside = target.closest<HTMLElement>(".sheet");
  if (inside) return host.contains(inside) ? inside : null;
  if (!host.contains(target) || !(target instanceof HTMLElement)) return null;
  // Not the scroll bar: a press there is the scroll bar's.
  const frame = target.getBoundingClientRect();
  if (target.clientWidth && event.clientX - frame.left - target.clientLeft >= target.clientWidth) return null;
  let best: HTMLElement | null = null;
  let bestDistance = Infinity;
  for (const sheet of target.querySelectorAll<HTMLElement>(".sheet")) {
    if (sheet.parentElement?.closest(".sheet")) continue;
    const box = sheet.getBoundingClientRect();
    if (!box.height || event.clientY < box.top || event.clientY > box.bottom) continue;
    const distance = event.clientX < box.left ? box.left - event.clientX : event.clientX > box.right ? event.clientX - box.right : 0;
    if (distance < bestDistance) {
      best = sheet;
      bestDistance = distance;
    }
  }
  return best;
}

function writeAnywhere(event: MouseEvent): boolean {
  if (!canWriteAt(event)) return false;
  const sheet = sheetAt(event)!;
  const page = currentPage();
  const rows: SpotRow[] = [...sheet.querySelectorAll<HTMLElement>(".sheet__blocks > .blk")].map((shell) => {
    const model = page.blocks.find((entry) => entry.id === shell.dataset.block);
    const box = shell.getBoundingClientRect();
    return {
      id: shell.dataset.block ?? "",
      kind: model?.kind ?? "",
      empty: model?.kind === "paragraph" && isBlank(model.html),
      top: box.top,
      bottom: box.bottom,
    };
  });
  // Beside a block (in the margins, its gutter): on that line of it.
  const beside = rows.find((row) => event.clientY >= row.top && event.clientY <= row.bottom);
  if (beside) return besideBlock(beside.id, event.clientX, event.clientY);
  const spot = spotFor(rows, event.clientY);
  if ("insertAt" in spot) {
    insertParagraphAt(spot.insertAt);
    return true;
  }
  const model = page.blocks.find((entry) => entry.id === spot.focus);
  return !!model && enterBlock(model, spot.at);
}

/* ------------------------------- lists ------------------------------- */

function listBlock(block: ListBlock): HTMLElement {
  const tag = block.style === "ordered" ? "ol" : "ul";
  const listEl = h(`${tag}.list.list--${block.style}`, {});

  block.items.forEach((item, index) => {
    const line = editable({
      tag: "div",
      className: "list__text",
      html: item.html,
      placeholder: "List item",
      dataset: { item: item.id },
      onWrite: (html) => {
        item.html = html;
      },
      onPaste: (event) => {
        // Our own rows, columns or items go in as items after this one.
        const clip = clipboard.recognise(event.clipboardData);
        if (!clip) return false;
        if (clip.kind === "blocks" && !clip.blocks.some((entry) => entry.kind === "table" || entry.kind === "list")) {
          return false;
        }
        settleField();
        const last = pasteIntoList(block.id, index + 1, clip);
        if (last) focusBlock(block.id, "end", last);
        return last !== null;
      },
      onKey: (event, node) => {
        if (event.defaultPrevented) return;
        if ((event.key === "ArrowUp" || event.key === "ArrowDown") && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) {
          const up = event.key === "ArrowUp";
          const neighbour = block.items[index + (up ? -1 : 1)];
          if (onEdgeLine(node, up)) {
            if (neighbour) {
              event.preventDefault();
              const x = caretX();
              focusBlock(block.id, up ? "end" : "start", neighbour.id);
              if (x !== undefined) caretToColumn(block.id, neighbour.id, up ? "end" : "start", x);
              return;
            }
            if (moveAcross(block.id, up ? -1 : 1, caretX())) {
              event.preventDefault();
              return;
            }
          }
        }
        if (isShiftArrow(event) && focusOnEdgeLine(node, event.key === "ArrowUp")) {
          // Shift ↑ ↓ past an item's edge: the items picked, this one and the next; past the list's edge, whole blocks.
          const dir = event.key === "ArrowUp" ? -1 : 1;
          const neighbour = block.items[index + dir];
          if (neighbour) {
            event.preventDefault();
            event.stopPropagation();
            settleField();
            window.getSelection()?.removeAllRanges();
            if (blockRange.clear(false)) markPicked();
            itemRange.set(block.id, item.id, neighbour.id);
            markItems();
            return;
          }
          if (pickAcross(block.id, dir)) {
            event.preventDefault();
            event.stopPropagation();
            return;
          }
        }
        if (event.key === "Enter" && !event.shiftKey) {
          event.preventDefault();
          if (isEmpty(node)) {
            // An empty indented item steps out a level first (as in Notion and Docs).
            if (item.indent > 0) {
              edit(() => {
                item.indent -= 1;
              }, "doc");
              focusBlock(block.id, "start", item.id);
              return;
            }
            // An empty item ends the list there: it becomes a line, and the
            // items after it (if any) go on in a list of their own below.
            const page = currentPage();
            const at = page.blocks.findIndex((entry) => entry.id === block.id);
            const line = paragraph();
            edit(() => {
              page.blocks.splice(at, 1, ...splitList(block, index, [line]));
            }, "doc", "sidebar");
            state.blockId = line.id;
            focusBlock(line.id, "start");
            return;
          }
          // The words after the caret go on into the new item (a selection is replaced), the space at the split kept.
          const { kept, rest } = splitAtCaret(node);
          const fresh = { id: `li${Math.random().toString(36).slice(2, 8)}`, html: rest, indent: item.indent, done: false };
          edit(() => {
            item.html = kept;
            block.items.splice(index + 1, 0, fresh);
          }, "doc");
          focusBlock(block.id, "start", fresh.id);
          return;
        }
        if (event.key === "Tab") {
          event.preventDefault();
          edit(() => {
            item.indent = Math.max(0, Math.min(3, item.indent + (event.shiftKey ? -1 : 1)));
          }, "doc");
          focusBlock(block.id, "end", item.id);
          return;
        }
        if (event.key === "Backspace" && isEmpty(node) && atStart(node)) {
          event.preventDefault();
          if (block.items.length === 1) {
            blockOps.convert(block.id, "paragraph");
            focusBlock(block.id);
            return;
          }
          const previous = block.items[index - 1];
          if (!previous) {
            // The empty first item: it becomes a line above the rest of the list.
            const page = currentPage();
            const at = page.blocks.findIndex((entry) => entry.id === block.id);
            const line = paragraph();
            edit(() => {
              page.blocks.splice(at, 1, ...splitList(block, index, [line]));
            }, "doc", "sidebar");
            state.blockId = line.id;
            focusBlock(line.id, "start");
            return;
          }
          edit(() => {
            block.items.splice(index, 1);
          }, "doc");
          focusBlock(block.id, "end", previous.id);
        }
      },
    });

    const tick =
      block.style === "todo"
        ? h("button.list__tick", {
            class: item.done ? "list__tick--on" : "",
            title: item.done ? "Mark incomplete" : "Mark complete",
            "aria-pressed": String(item.done),
            html: item.done ? iconSvg("lucide:check", 12) : "",
            onClick: () =>
              edit(() => {
                item.done = !item.done;
              }, "doc"),
          })
        : null;

    listEl.appendChild(
      h(
        "li.list__item",
        {
          class: [item.done ? "list__item--done" : "", itemRange.blockId() === block.id && itemRange.ids().includes(item.id) ? "list__item--picked" : ""].filter(Boolean).join(" "),
          style: { marginLeft: `${item.indent * 22}px` },
        },
        tick,
        line,
      ),
    );
  });

  // A strip under the list for one more item (Enter at the end of an item does the same).
  const addItem = h(
    "button.tbl__add.list__add",
    {
      title: "New item (Enter at the end of an item)",
      "aria-label": "Add an item",
      onClick: () => {
        settleField();
        const last = block.items.at(-1);
        const fresh = { id: `li${Math.random().toString(36).slice(2, 8)}`, html: "", indent: last?.indent ?? 0, done: false };
        edit(() => {
          block.items.push(fresh);
        }, "doc");
        focusBlock(block.id, "start", fresh.id);
      },
    },
    h("span", { html: iconSvg("lucide:plus", 13), "aria-hidden": "true" }),
    block.style === "todo" ? "New task" : "New item",
  );
  return h("div.list__wrap", {}, listEl, addItem);
}

/* ------------------------------- tables ------------------------------ */

/**
 * A table, with a grip at the head of every column and the start of
 * every row. Clicking a grip picks that row or column — Shift extends
 * the pick — and a pick is what copy, cut, paste, delete and drag then
 * act on. Dragging a grip carries the pick with it: within the table
 * that reorders, and anywhere else it moves the rows (see `dnd.ts`).
 */
function tableBlock(block: TableBlock): HTMLElement {
  const columns = block.rows[0]?.cells.length ?? 0;
  const tableEl = h("table.tbl", {});
  const pick = tablePick.current();
  const mine = pick && pick.blockId === block.id ? pick : null;

  const grip = (axis: "row" | "column", index: number) => {
    const picked = tablePick.has(block.id, axis, index);
    const button = h("button.tbl__grip", {
      class: `tbl__grip--${axis}${picked ? " tbl__grip--on" : ""}`,
      title:
        axis === "row"
          ? "Pick the row — Shift extends, drag to move, Ctrl-drag to copy"
          : "Pick the column — Shift extends, drag to move, Ctrl-drag to copy",
      draggable: "true",
      dataset: axis === "column" ? { colgrip: String(index) } : {},
    });
    button.addEventListener("mousedown", () => {
      // Out of the cell, so the keys that follow are about the pick.
      const active = document.activeElement as HTMLElement | null;
      if (active?.isContentEditable) active.blur();
    });
    button.addEventListener("click", (event) => {
      const current = tablePick.current();
      const extend =
        event.shiftKey && current && current.blockId === block.id && current.axis === axis;
      state.blockId = block.id;
      tablePick.set({
        blockId: block.id,
        axis,
        from: extend ? current!.from : index,
        to: index,
      });
      paint("chrome");
      host.querySelector<HTMLElement>(
        `[data-block="${block.id}"] .tbl__grip--${axis}[data-index="${index}"]`,
      )?.focus();
    });
    button.addEventListener("dragstart", (event) => {
      // Dragging a grip outside the pick picks it first. The sheet must
      // not be rebuilt mid-drag, so the marks are put on by hand.
      if (!tablePick.has(block.id, axis, index)) {
        tablePick.set({ blockId: block.id, axis, from: index, to: index }, false);
        markPick(tableEl, axis, index, index);
      }
      const span = tablePick.span()!;
      startDrag(
        event as DragEvent,
        { type: axis === "row" ? "rows" : "columns", blockId: block.id, from: span[0], to: span[1] },
        axis === "row" ? button.closest("tr") : button,
      );
    });
    button.dataset.index = String(index);
    return button;
  };

  // The row of column grips, over a corner the row grips line up under.
  tableEl.appendChild(
    h(
      "tr.tbl__grips",
      {},
      h("td.tbl__corner", {}),
      ...Array.from({ length: columns }, (_, index) => h("td.tbl__gripcell", {}, grip("column", index))),
    ),
  );

  block.rows.forEach((row, rowIndex) => {
    const tr = h("tr", {
      class: tablePick.has(block.id, "row", rowIndex) ? "tbl__row--picked" : "",
      dataset: { row: String(rowIndex) },
    });
    tr.appendChild(h("td.tbl__gripcell.tbl__gripcell--row", {}, grip("row", rowIndex)));
    row.cells.forEach((cell, columnIndex) => {
      const header = block.header && rowIndex === 0;
      const cellEl = editable({
        tag: "div",
        className: "tbl__text",
        html: cell.html,
        placeholder: header ? "Column" : "",
        dataset: { cell: cell.id },
        onWrite: (html) => {
          cell.html = html;
        },
        onPaste: (event) => pasteInCell(block, rowIndex, columnIndex, event),
        onKey: (event) => {
          // Esc leaves the cell with the table picked, as Esc in any line
          // picks its block (picked words are let go first).
          if (event.key === "Escape" && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && !escHidToolbar.has(event)) {
            event.preventDefault();
            event.stopPropagation();
            const selection = window.getSelection();
            if (selection && !selection.isCollapsed) selection.collapseToEnd();
            else pickBlock(block.id);
            return;
          }
          // Ctrl Enter: a new row under this one (Ctrl Shift Enter: above).
          if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            insertRow(block, event.shiftKey ? rowIndex : rowIndex + 1, columnIndex);
            return;
          }
          if (event.key === "Tab") {
            event.preventDefault();
            const flat = block.rows.flatMap((entry) => entry.cells);
            const at = flat.findIndex((entry) => entry.id === cell.id);
            const next = flat[at + (event.shiftKey ? -1 : 1)];
            if (next) focusBlock(block.id, "end", next.id);
            // Tab out of the last cell makes a new row, as in any word processor.
            else if (!event.shiftKey) addRow(block);
            return;
          }
          // Backspace in an empty row's first cell removes the row.
          if (
            event.key === "Backspace" &&
            columnIndex === 0 &&
            block.rows.length > 1 &&
            !(block.header && rowIndex === 0) &&
            row.cells.every((entry) => isBlank(entry.html)) &&
            !(event.currentTarget as HTMLElement | null)?.textContent
          ) {
            event.preventDefault();
            removeRow(block, rowIndex);
            return;
          }
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            const below = block.rows[rowIndex + 1];
            if (below) {
              focusBlock(block.id, "end", below.cells[columnIndex]!.id);
            } else {
              addRow(block);
            }
          }
        },
      });
      // Typing in a cell is not about the pick any more.
      cellEl.addEventListener("focus", () => unpick());
      tr.appendChild(
        h(header ? "th" : "td", {
          class: tablePick.has(block.id, "column", columnIndex) ? "tbl__cell--picked" : "",
        }, cellEl),
      );
    });
    tableEl.appendChild(tr);
  });

  const span = mine ? [Math.min(mine.from, mine.to), Math.max(mine.from, mine.to)] : null;
  const picked = mine && span
    ? h(
        "div.tbl__picked",
        {},
        h("span.tbl__picked-label", {
          text:
            span[0] === span[1]
              ? `${mine.axis === "row" ? "Row" : "Column"} ${span[0]! + 1}`
              : `${mine.axis === "row" ? "Rows" : "Columns"} ${span[0]! + 1}\u2013${span[1]! + 1}`,
        }),
        h("button.btn.btn--tiny", { text: "Copy", title: withKey("Copy", "edit.copy"), onClick: () => tableOps.copy() }),
        h("button.btn.btn--tiny", { text: "Cut", title: withKey("Cut", "edit.cut"), onClick: () => tableOps.cut() }),
        h("button.btn.btn--tiny", {
          text: clipboard.has() ? `Paste ${clipboard.label()}` : "Paste",
          title: withKey("Paste after the pick", "edit.paste"),
          disabled: !clipboard.has(),
          onClick: () => tableOps.paste(),
        }),
        h("button.btn.btn--tiny", { text: "Duplicate", title: withKey("Duplicate", "edit.duplicate"), onClick: () => tableOps.duplicate() }),
        h("button.btn.btn--tiny", { text: "Delete", title: "Delete (Del)", onClick: () => tableOps.remove() }),
        h("button.btn.btn--tiny", { text: "\u00d7", title: "Drop the pick (Esc)", onClick: () => tablePick.set(null) }),
      )
    : null;

  const bar = h(
    "div.tbl__bar",
    {},
    h("button.btn.btn--tiny", {
      text: "+ New row",
      title: `New row (Tab in the last cell, or ${modKey} Enter in any row)`,
      "aria-label": "Add a row",
      onClick: () => addRow(block),
    }),
    h("button.btn.btn--tiny", { text: "+ Column", onClick: () => addColumn(block) }),
    h("button.btn.btn--tiny", {
      text: "\u2212 Row",
      onClick: () =>
        edit(() => {
          if (block.rows.length > 1) block.rows.pop();
        }, "doc"),
    }),
    h("button.btn.btn--tiny", {
      text: "\u2212 Column",
      onClick: () =>
        edit(() => {
          if (columns > 1) for (const row of block.rows) row.cells.pop();
        }, "doc"),
    }),
    h("button.btn.btn--tiny", {
      class: block.header ? "btn--on" : "",
      text: "Header row",
      onClick: () =>
        edit(() => {
          block.header = !block.header;
        }, "doc"),
    }),
    select(
      TABLE_STYLES.map((style) => ({ value: style, label: TABLE_STYLE_LABEL[style] })),
      block.style,
      (value) =>
        edit(() => {
          block.style = value as TableStyle;
        }, "doc"),
    ),
  );

  const addColumnStrip = h("button.tbl__add.tbl__add--col", {
    title: "New column",
    "aria-label": "Add a column",
    html: iconSvg("lucide:plus", 13),
    onClick: () => addColumn(block),
  });

  return h(
    "div.tbl__wrap",
    { class: mine ? "tbl__wrap--picking" : "" },
    h("div.tbl__grid", {}, h("div.tbl__scroll", {}, tableEl), addColumnStrip),
    picked ?? bar,
  );
}

/** Marks picked rows or columns in a table without rebuilding it. */
function markPick(tableEl: HTMLElement, axis: "row" | "column", from: number, to: number): void {
  tableEl.querySelectorAll(".tbl__row--picked, .tbl__cell--picked, .tbl__grip--on").forEach((el) => {
    el.classList.remove("tbl__row--picked", "tbl__cell--picked", "tbl__grip--on");
  });
  for (let index = from; index <= to; index += 1) {
    if (axis === "row") {
      tableEl.querySelector(`tr[data-row="${index}"]`)?.classList.add("tbl__row--picked");
    } else {
      tableEl.querySelectorAll("tr[data-row]").forEach((tr) => {
        tr.children[index + 1]?.classList.add("tbl__cell--picked");
      });
    }
    tableEl.querySelector(`.tbl__grip--${axis}[data-index="${index}"]`)?.classList.add("tbl__grip--on");
  }
}

/**
 * Lets go of the field the caret is in before a change that rebuilds
 * the sheet. Leaving a field writes what it shows back to the model,
 * and doing that after the change — as the rebuild would, by taking
 * the field away — would put the old words back over the new ones.
 */
function settleField(): void {
  const active = document.activeElement as HTMLElement | null;
  if (active?.isContentEditable) active.blur();
}

/** Drops the pick without rebuilding the sheet, so a caret just placed stays put. */
function unpick(): void {
  if (!tablePick.current()) return;
  tablePick.set(null, false);
  host.querySelectorAll(".tbl__row--picked, .tbl__cell--picked, .tbl__grip--on").forEach((el) => {
    el.classList.remove("tbl__row--picked", "tbl__cell--picked", "tbl__grip--on");
  });
  host.querySelectorAll(".tbl__wrap--picking").forEach((el) => el.classList.remove("tbl__wrap--picking"));
}

/**
 * A paste into a table cell. Our own rows, columns, items or tables go
 * back in as rows below this one (columns to its right); tab-separated
 * text from a spreadsheet fills the cells from this one on, growing the
 * table as it needs to. Anything else is an ordinary text paste.
 */
function pasteInCell(block: TableBlock, row: number, column: number, event: ClipboardEvent): boolean {
  const clip = clipboard.recognise(event.clipboardData);
  const text = event.clipboardData?.getData("text/plain") ?? "";
  if (clip || text.includes("\t")) settleField();
  if (clip) {
    const structured =
      clip.kind !== "blocks" || clip.blocks.some((entry) => entry.kind === "table" || entry.kind === "list");
    if (structured) {
      return pasteIntoTable(block.id, clip.kind === "columns" ? { column: column + 1 } : { row: row + 1 }, clip);
    }
    return false;
  }
  if (!text.includes("\t")) return false;
  edit(() => {
    spreadGrid(block, row, column, text);
  }, "doc");
  toast("Pasted the cells", "ok");
  return true;
}

function addRow(block: TableBlock): void {
  const columns = block.rows[0]?.cells.length ?? 1;
  const row = {
    id: `tr${Math.random().toString(36).slice(2, 8)}`,
    cells: Array.from({ length: columns }, () => ({
      id: `td${Math.random().toString(36).slice(2, 8)}`,
      html: "",
    })),
  };
  settleField();
  edit(() => {
    block.rows.push(row);
  }, "doc");
  focusBlock(block.id, "end", row.cells[0]!.id);
}

/** A new empty row at `index`, the caret in its `column`. One undo step. */
function insertRow(block: TableBlock, index: number, column = 0): void {
  settleField();
  const columns = block.rows[0]?.cells.length ?? 1;
  const row = {
    id: `tr${Math.random().toString(36).slice(2, 8)}`,
    cells: Array.from({ length: columns }, () => ({ id: `td${Math.random().toString(36).slice(2, 8)}`, html: "" })),
  };
  // Never above the header row.
  const at = Math.max(block.header ? 1 : 0, Math.min(index, block.rows.length));
  edit(() => {
    block.rows.splice(at, 0, row);
  }, "doc");
  focusBlock(block.id, "end", row.cells[Math.min(column, columns - 1)]!.id);
}

function removeRow(block: TableBlock, index: number): void {
  if (block.rows.length < 2) return;
  settleField();
  edit(() => {
    block.rows.splice(index, 1);
  }, "doc");
  const above = block.rows[Math.max(0, index - 1)];
  if (above) focusBlock(block.id, "end", above.cells.at(-1)!.id);
}

/** A new empty column at `index`. */
function insertColumn(block: TableBlock, index: number): void {
  settleField();
  edit(() => {
    for (const row of block.rows) row.cells.splice(index, 0, { id: `td${Math.random().toString(36).slice(2, 8)}`, html: "" });
  }, "doc");
  const first = block.rows[0]?.cells[index];
  if (first) focusBlock(block.id, "end", first.id);
}

function removeColumn(block: TableBlock, index: number): void {
  if ((block.rows[0]?.cells.length ?? 0) < 2) return;
  settleField();
  edit(() => {
    for (const row of block.rows) row.cells.splice(index, 1);
  }, "doc");
}

/** The right-click entries for a table cell: rows and columns around it. */
function cellMenuEntries(block: TableBlock, field: HTMLElement): MenuEntry[] {
  const cellId = field.dataset.cell;
  const rowIndex = block.rows.findIndex((row) => row.cells.some((cell) => cell.id === cellId));
  if (rowIndex === -1) return [];
  const columnIndex = block.rows[rowIndex]!.cells.findIndex((cell) => cell.id === cellId);
  const columns = block.rows[0]?.cells.length ?? 0;
  const headerRow = block.header && rowIndex === 0;
  return [
    { group: "Table" },
    { label: "Insert a row below", shortcut: `${modKey}+Enter`, run: () => insertRow(block, rowIndex + 1, columnIndex) },
    { label: "Insert a row above", shortcut: `${modKey}+\u21e7+Enter`, disabled: headerRow, run: () => insertRow(block, rowIndex, columnIndex) },
    { label: "Insert a column to the right", run: () => insertColumn(block, columnIndex + 1) },
    { label: "Insert a column to the left", run: () => insertColumn(block, columnIndex) },
    { label: "Delete this row", className: "danger", disabled: block.rows.length < 2 || headerRow, run: () => removeRow(block, rowIndex) },
    { label: "Delete this column", className: "danger", disabled: columns < 2, run: () => removeColumn(block, columnIndex) },
  ];
}

function addColumn(block: TableBlock): void {
  edit(() => {
    for (const row of block.rows) {
      row.cells.push({ id: `td${Math.random().toString(36).slice(2, 8)}`, html: "" });
    }
  }, "doc");
}

/* -------------------------------- code ------------------------------- */

function codeBlock(block: CodeBlock): HTMLElement {
  // CodeMirror (codeeditor.ts): its own history while focused; one app
  // undo step per visit, taken just before the first change.
  const body = h("div.code__body");
  // A Mermaid block also draws its diagram (mermaidview.ts).
  const mermaid = mermaidView(block, body);
  const editor: CodeEditor = mountCodeEditor(body, {
    text: block.text,
    language: block.language,
    // The arrows run on out of the first and last lines, like any text;
    // Backspace in an empty block takes the block away.
    onKey: (event) => {
      if (isShiftArrow(event)) {
        // Shift ↑ ↓ from the first or last line: the block and its neighbour picked, as from a line.
        const view = editor.view;
        const head = view.state.doc.lineAt(view.state.selection.main.head).number;
        const up = event.key === "ArrowUp";
        if ((up ? head === 1 : head === view.state.doc.lines) && pickAcross(block.id, up ? -1 : 1)) {
          event.preventDefault();
          return true;
        }
        return false;
      }
      if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return false;
      const view = editor.view;
      const range = view.state.selection.main;
      if (!range.empty || view.state.selection.ranges.length > 1) return false;
      const line = view.state.doc.lineAt(range.head);
      const across = (dir: -1 | 1, x?: number) => {
        if (!moveAcross(block.id, dir, x)) return false;
        event.preventDefault();
        return true;
      };
      const column = () => view.coordsAtPos(range.head)?.left;
      if (event.key === "ArrowUp" && line.number === 1) return across(-1, column());
      if (event.key === "ArrowDown" && line.number === view.state.doc.lines) return across(1, column());
      if (event.key === "ArrowLeft" && range.head === 0) return across(-1);
      if (event.key === "ArrowRight" && range.head === view.state.doc.length) return across(1);
      if (event.key === "Escape") {
        event.preventDefault();
        pickBlock(block.id);
        return true;
      }
      if (event.key === "Backspace" && view.state.doc.length === 0) {
        const page = currentPage();
        const at = page.blocks.findIndex((entry) => entry.id === block.id);
        const previous = page.blocks[at - 1];
        event.preventDefault();
        blockOps.remove(block.id);
        if (!previous || !enterBlock(previous, "end")) {
          const next = currentPage().blocks[at];
          if (next) enterBlock(next, "start");
        }
        return true;
      }
      return false;
    },
    onChange: (text, first) => {
      if (first) begin();
      block.text = text;
      typed();
      mermaid.update();
    },
  });
  codeEditors.set(block.id, editor);

  const language = h("input.code__lang", {
    value: block.language,
    placeholder: "language",
    list: codeLanguageList(),
    title: "Language: python, sh, java, Dockerfile …",
  }) as HTMLInputElement;
  const known = () => language.classList.toggle("code__lang--unknown", !!language.value.trim() && !languageFor(language.value));
  known();
  language.addEventListener("input", known);
  language.addEventListener("keydown", (event) => {
    if (event.key === "Enter") editor.focus();
  });
  language.addEventListener("change", () => {
    begin();
    block.language = language.value.trim();
    commit("chrome");
    void editor.setLanguage(block.language);
    mermaid.update();
  });

  // The Sublime keys (Ctrl D, Alt F3, Ctrl ⇧ L…) as a menu, for the mouse.
  const tools = h("button.code__tools", {
    type: "button",
    title: "Selection and lines: more carets, move, comment, indent",
    "aria-label": "Selection and lines",
    "aria-haspopup": "menu",
    html: iconSvg("lucide:text-cursor-input", 13),
    onClick: (event: MouseEvent) => menu(event.currentTarget as HTMLElement, editor.commandEntries()),
  });

  return h("div.code", {}, h("div.code__head", {}, language, tools, mermaid.toggle), body, mermaid.view);
}

/** One shared <datalist> of the registered languages, for every picker. */
function codeLanguageList(): string {
  let list = document.getElementById("code-languages");
  if (!list) {
    list = h("datalist", { id: "code-languages" });
    document.body.appendChild(list);
  }
  const all = languages().filter((lang) => lang.id !== "text");
  // Plugins may add languages at any time; refill only when they have.
  if (list.childElementCount !== all.length) {
    clear(list);
    for (const lang of all) list.appendChild(h("option", { value: lang.id, label: lang.label }));
  }
  return "code-languages";
}

/* ------------------------------ diagrams ----------------------------- */

function diagramBlockView(block: DiagramBlock): HTMLElement {
  const preview = h("div.dgm__canvas", { html: onScreen(renderDiagram(block.diagram)) });
  preview.addEventListener("dblclick", () => studio.open(block.id));

  const layoutButton = (kind: LayoutKind, label: string, hint: string) =>
    h("button.btn.btn--tiny", {
      text: label,
      title: hint,
      onClick: () =>
        edit(() => {
          if (!autoLayout(block.diagram, kind)) {
            toast("Add a couple of nodes first", "error");
            return;
          }
          if (block.diagram.canvas.autoFit) fitCanvas(block.diagram);
        }, "doc"),
    });

  const caption = h("input.dgm__caption", {
    value: block.caption,
    placeholder: "Caption (optional)",
  }) as HTMLInputElement;
  caption.addEventListener("change", () =>
    edit(() => {
      block.caption = caption.value;
    }, "doc"),
  );

  const empty = block.diagram.elements.length === 0;

  return h(
    "figure.dgm",
    {},
    preview,
    empty
      ? h("p.dgm__empty", { text: "Empty diagram. Open it to draw nodes, links and zones." })
      : null,
    h(
      "div.dgm__bar",
      {},
      h("button.btn.btn--primary.btn--tiny", {
        html: `${iconSvg("lucide:workflow", 12)}<span>Edit diagram</span>`,
        onClick: () => studio.open(block.id),
      }),
      h("span.dgm__sep", {}),
      ...LAYOUTS.slice(0, 5).map((entry) => layoutButton(entry.id, entry.label, entry.hint)),
      h("button.btn.btn--tiny", {
        text: "Fit",
        title: "Shrink the canvas to the drawing",
        onClick: () =>
          edit(() => {
            fitCanvas(block.diagram);
          }, "doc"),
      }),
      h("button.btn.btn--tiny", {
        class: block.diagram.canvas.autoFit ? "btn--on" : "",
        text: "Auto height",
        title: "Keep the canvas sized to the drawing",
        onClick: () =>
          edit(() => {
            block.diagram.canvas.autoFit = !block.diagram.canvas.autoFit;
            if (block.diagram.canvas.autoFit) fitCanvas(block.diagram);
          }, "doc"),
      }),
      caption,
    ),
  );
}

/* ----------------------------- project ------------------------------- */

/**
 * A plan on the page: the chart as it prints, the facts above it, and a
 * bar for how it is shown. Editing the plan itself happens in the
 * planner, the way a diagram is drawn in the studio.
 */
function projectBlockView(block: ProjectBlock): HTMLElement {
  const project = block.project;
  const view = project.view;
  const stats = projectStats(project);
  const chart = h("div.dgm__canvas.plan__chart", {
    html: renderGantt(project).svg,
    role: "img",
    "aria-label": `Gantt chart of ${project.name}: double-click to open it in the planner`,
  });
  chart.addEventListener("dblclick", () => planner.open(block.id));
  // A caret on a summary folds it right here on the page as well.
  chart.addEventListener("click", (event) => {
    const caret = (event.target as Element).closest("[data-toggle]");
    if (!caret) return;
    const id = caret.getAttribute("data-toggle")!;
    edit(() => {
      view.collapsed = view.collapsed.includes(id) ? view.collapsed.filter((entry) => entry !== id) : [...view.collapsed, id];
    }, "doc");
  });

  const toggle = (label: string, on: boolean, hint: string, flip: () => void) =>
    h("button.btn.btn--tiny", { text: label, title: hint, class: on ? "btn--on" : "", "aria-pressed": String(on), onClick: () => edit(flip, "doc") });

  const caption = h("input.dgm__caption", { value: block.caption, placeholder: "Caption (optional)" }) as HTMLInputElement;
  caption.addEventListener("change", () =>
    edit(() => {
      block.caption = caption.value;
    }, "doc"),
  );

  const columnsButton = h("button.btn.btn--tiny", { text: "Columns", title: "Which columns the table shows" });
  columnsButton.addEventListener("click", () =>
    menu(
      columnsButton,
      GANTT_COLUMNS.map((column) => ({
        label: GANTT_COLUMN_LABEL[column],
        className: view.columns.includes(column) ? "on" : "",
        run: () =>
          edit(() => {
            view.columns = view.columns.includes(column)
              ? view.columns.filter((entry) => entry !== column)
              : GANTT_COLUMNS.filter((entry) => entry === column || view.columns.includes(entry));
          }, "doc"),
      })),
    ),
  );

  const summaries = project.tasks.filter((_, i) => project.tasks[i + 1] && project.tasks[i + 1]!.level > project.tasks[i]!.level);

  return h(
    "figure.dgm.plan",
    {},
    h("p.plan__facts", {
      text:
        `${project.name} \u00b7 ${stats.tasks} task${stats.tasks === 1 ? "" : "s"} \u00b7 ${formatDate(stats.start)} \u2192 ${formatDate(stats.finish)} \u00b7 ` +
        `${stats.workdays} working days \u00b7 ${stats.percent}% done \u00b7 ${stats.critical} critical`,
    }),
    chart,
    h(
      "div.dgm__bar",
      {},
      h("button.btn.btn--primary.btn--tiny", {
        html: `${iconSvg("lucide:calendar-clock", 12)}<span>Open planner</span>`,
        title: "Edit tasks, links, resources and the calendar (or double-click the chart)",
        onClick: () => planner.open(block.id),
      }),
      h("span.dgm__sep", {}),
      ...GANTT_SCALES.map((scale) =>
        toggle(scale[0]!.toUpperCase() + scale.slice(1), view.scale === scale, `Zoom to ${scale}s`, () => {
          view.scale = scale;
        }),
      ),
      h("span.dgm__sep", {}),
      toggle("Critical path", view.critical, "Show the tasks that decide the finish date in red", () => {
        view.critical = !view.critical;
      }),
      toggle("Links", view.links, "Draw the arrows between linked tasks", () => {
        view.links = !view.links;
      }),
      project.tasks.some((task) => task.baseline)
        ? toggle("Baseline", view.baseline, "Show the saved baseline under each bar", () => {
            view.baseline = !view.baseline;
          })
        : null,
      columnsButton,
      h("button.btn.btn--tiny", {
        text: "Picture",
        title: "Export the Gantt chart, timeline, network, calendar or usage as PNG or SVG",
        onClick: () => exportPlanPicture(block.id),
      }),
      summaries.length
        ? h("button.btn.btn--tiny", {
            text: view.collapsed.length ? "Expand all" : "Phases only",
            title: view.collapsed.length ? "Show every task" : "Fold every phase to its summary",
            onClick: () =>
              edit(() => {
                view.collapsed = view.collapsed.length
                  ? []
                  : project.tasks.filter((task) => task.level === 1 && summaries.includes(task)).map((task) => task.id);
              }, "doc"),
          })
        : null,
      caption,
    ),
  );
}

/* ------------------------------ cover -------------------------------- */

/** A small labelled text input that writes straight into the document. */
function input(
  value: string,
  placeholder: string,
  onCommit: (value: string) => void,
  className = "",
): HTMLInputElement {
  // The base class carries the look; anything else only adds to it.
  const el = h(`input.blk__input${className ? `.${className}` : ""}`, {
    value,
    placeholder,
  }) as HTMLInputElement;
  el.addEventListener("change", () => edit(() => onCommit(el.value), "doc"));
  return el;
}

/**
 * A one-line text field that wraps instead of clipping: a textarea that
 * grows to its content's height (Enter settles it rather than adding a
 * line). Used where a value can be longer than its box, as a cover's
 * fields are.
 */
function growingInput(
  value: string,
  placeholder: string,
  label: string,
  onCommit: (value: string) => void,
  className: string,
): HTMLTextAreaElement {
  const el = h(`textarea.blk__input.blk__grow.${className}`, {
    rows: "1",
    placeholder,
    "aria-label": label,
    spellcheck: "false",
  }) as HTMLTextAreaElement;
  el.value = value;
  const fit = () => {
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + 2}px`;
  };
  el.addEventListener("input", fit);
  el.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      el.blur();
    }
  });
  el.addEventListener("change", () => edit(() => onCommit(el.value.replace(/\s*\n\s*/g, " ")), "doc"));
  // Measured once it is on the page (the height of content is known only then).
  requestAnimationFrame(fit);
  return el;
}

function coverBlockView(block: CoverBlock): HTMLElement {
  const title = editable({
    tag: "h1",
    className: "cover__title",
    html: block.title,
    placeholder: "Document title",
    multiline: true,
    onWrite: (html) => {
      block.title = html;
    },
  });

  // Labels in one column as wide as the longest (within reason), values
  // in the rest of the row; both wrap rather than cut a long entry off.
  const longest = Math.max(6, ...block.fields.map((entry) => entry.label.length));
  const fields = h(
    "div.cover__fields",
    { style: { "--cover-label": `${Math.min(longest + 2, 22)}ch` } },
    ...block.fields.map((entry, index) => {
      const name = entry.label || `field ${index + 1}`;
      return h(
        "div.cover__field",
        {},
        growingInput(entry.label, "Label", `Label of field ${index + 1}`, (value) => {
          entry.label = value;
        }, "cover__label"),
        growingInput(entry.value, "Value", `Value of ${name}`, (value) => {
          entry.value = value;
        }, "cover__value"),
        h("button.btn.btn--tiny", {
          text: "\u00d7",
          title: "Remove this field",
          "aria-label": `Remove ${name}`,
          onClick: () =>
            edit(() => {
              block.fields.splice(index, 1);
            }, "doc"),
        }),
      );
    }),
  );

  const stripe = h("input", { type: "color", value: block.stripe || "#222222", "aria-label": "Stripe colour", title: "Stripe colour" }) as HTMLInputElement;
  stripe.addEventListener("change", () =>
    edit(() => {
      block.stripe = stripe.value;
    }, "doc"),
  );

  const subtitle = input(block.subtitle, "Subtitle", (value) => {
    block.subtitle = value;
  }, "cover__subtitle");
  subtitle.setAttribute("aria-label", "Subtitle");

  return h(
    "div.cover",
    {},
    h("div.cover__stripe", { style: { background: block.stripe || "transparent" } }),
    title,
    subtitle,
    fields,
    h(
      "div.blk__bar",
      {},
      h("button.btn.btn--tiny", {
        text: "+ Field",
        onClick: () =>
          edit(() => {
            block.fields.push(coverField("", ""));
          }, "doc"),
      }),
      h("span.blk__hint", { text: "Stripe", "aria-hidden": "true" }),
      stripe,
      h("button.btn.btn--tiny", {
        text: "No stripe",
        class: block.stripe ? "" : "btn--on",
        "aria-pressed": block.stripe ? "false" : "true",
        onClick: () =>
          edit(() => {
            block.stripe = block.stripe ? "" : "#222222";
          }, "doc"),
      }),
    ),
  );
}

/* ----------------------------- contents ------------------------------ */

/**
 * The Contents block, edited as a small table: a header names the
 * columns (No., Entry, Page), every field has an accessible name, and
 * the fields read as plain text until pointed at or focused. A blank
 * page number is "auto": the printer fills it in; the hint says so.
 */
function contentsBlockView(block: ContentsBlock): HTMLElement {
  const named = (el: HTMLInputElement, label: string) => {
    el.setAttribute("aria-label", label);
    return el;
  };
  const rows = h(
    "div.toc",
    { role: "group", "aria-label": "Contents entries" },
    h(
      "div.toc__row.toc__row--head",
      { "aria-hidden": "true" },
      h("span.toc__col.toc__num", { text: "No." }),
      h("span.toc__col.toc__text", { text: "Entry" }),
      h("span.toc__col.toc__page", { text: "Page" }),
      h("span.toc__col.toc__tools"),
    ),
    ...block.entries.map((entry, index) => {
      const which = entry.text || `entry ${index + 1}`;
      return h(
        "div.toc__row",
        { style: { "--toc-indent": `${entry.level * 22}px` } },
        named(input(entry.number, "", (value) => {
          entry.number = value;
        }, "toc__num"), `Number of ${which}`),
        named(input(entry.text, "Title", (value) => {
          entry.text = value;
        }, "toc__text"), `Title of entry ${index + 1}, level ${entry.level + 1}`),
        named(input(entry.page, "auto", (value) => {
          entry.page = value;
        }, "toc__page"), `Page number of ${which} (blank: auto)`),
        h(
          "span.toc__tools",
          {},
          h("button.btn.btn--tiny", {
            text: "\u2192",
            title: "Indent",
            "aria-label": `Indent ${which}`,
            disabled: entry.level >= 3,
            onClick: () =>
              edit(() => {
                entry.level = Math.min(3, entry.level + 1);
              }, "doc"),
          }),
          h("button.btn.btn--tiny", {
            text: "\u2190",
            title: "Outdent",
            "aria-label": `Outdent ${which}`,
            disabled: entry.level <= 0,
            onClick: () =>
              edit(() => {
                entry.level = Math.max(0, entry.level - 1);
              }, "doc"),
          }),
          h("button.btn.btn--tiny", {
            text: "\u00d7",
            title: "Remove",
            "aria-label": `Remove ${which}`,
            onClick: () =>
              edit(() => {
                block.entries.splice(index, 1);
              }, "doc"),
          }),
        ),
      );
    }),
  );

  const heading = named(input(block.title, "Contents", (value) => {
    block.title = value;
  }, "toc__heading"), "Contents heading");

  return h(
    "div.toc__wrap",
    {},
    heading,
    block.entries.length
      ? rows
      : h("p.blk__empty", { text: "No entries yet. Gather them from the note's own pages." }),
    block.entries.length
      ? h("p.toc__note", { text: "Page \u201cauto\u201d: leave it blank and the page number is filled in when the note is printed." })
      : null,
    h(
      "div.blk__bar",
      {},
      h("button.btn.btn--tiny.btn--primary", {
        text: "Gather from the note",
        title: "Rebuild from the pages and headings",
        onClick: () =>
          edit(() => {
            block.entries = gatherContents(state.doc, block.depth);
          }, "doc"),
      }),
      h("button.btn.btn--tiny", {
        text: "+ Entry",
        onClick: () =>
          edit(() => {
            block.entries.push(contentsEntry(""));
          }, "doc"),
      }),
      (() => {
        const depth = select(
          [
            { value: "1", label: "Pages only" },
            { value: "2", label: "With headings" },
            { value: "3", label: "Two levels deep" },
          ],
          String(block.depth),
          (value) =>
            edit(() => {
              block.depth = Number(value);
            }, "doc"),
        );
        depth.setAttribute("aria-label", "What Gather includes");
        return depth;
      })(),
    ),
  );
}

/* ----------------------------- timeline ------------------------------ */

/* ---------------------------- pictures ---------------------------- */

/**
 * A picture block.
 *
 * The bytes live in the document, so there are three ways to get them
 * in and all of them end at the same place: the file panel, a file
 * dropped on the block, and a picture pasted from the clipboard.
 */
const PICTURE_LIMIT = 12 * 1024 * 1024;

export function readPicture(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith("image/")) {
      reject(new Error(`${file.name || "That file"} is not a picture.`));
      return;
    }
    if (file.size > PICTURE_LIMIT) {
      reject(
        new Error(
          `${file.name || "That picture"} is ${(file.size / 1024 / 1024).toFixed(1)} MB. ` +
            `A note carries its pictures, so ${PICTURE_LIMIT / 1024 / 1024} MB is the limit.`,
        ),
      );
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("That picture could not be read."));
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.readAsDataURL(file);
  });
}

function setPicture(block: ImageBlock, src: string, alt = ""): void {
  edit(() => {
    block.src = src;
    if (alt && !block.alt) block.alt = alt;
  }, "doc", "sidebar");
}

async function choosePicture(block: ImageBlock): Promise<void> {
  const result = await rpc.pickImage({});
  if (result.cancelled) {
    if (result.message) toast(result.message, "error");
    return;
  }
  setPicture(block, result.src, result.name.replace(/\.[^.]+$/, ""));
}

async function takeFiles(block: ImageBlock, files: FileList | null): Promise<boolean> {
  const file = files && files.length ? files[0]! : null;
  if (!file) return false;
  try {
    setPicture(block, await readPicture(file), file.name.replace(/\.[^.]+$/, ""));
    return true;
  } catch (error) {
    toast(error instanceof Error ? error.message : String(error), "error");
    return false;
  }
}

function imageBlockView(block: ImageBlock): HTMLElement {
  // `tabindex` so the block can take a paste: a plain div never sees one.
  const figure = h("figure.pic", { class: block.src ? "" : "pic--empty", tabindex: "0" });

  // Dropping and pasting a picture both land on the block itself, so
  // the target is the thing you were already pointing at.
  figure.addEventListener("dragover", (event) => {
    event.preventDefault();
    figure.classList.add("pic--over");
  });
  figure.addEventListener("dragleave", () => figure.classList.remove("pic--over"));
  figure.addEventListener("drop", (event) => {
    event.preventDefault();
    event.stopPropagation();
    figure.classList.remove("pic--over");
    void takeFiles(block, event.dataTransfer?.files ?? null);
  });
  figure.addEventListener("paste", (event) => {
    const files = (event as ClipboardEvent).clipboardData?.files;
    if (files?.length) {
      event.preventDefault();
      void takeFiles(block, files);
    }
  });

  if (block.src) {
    const picture = h("img.pic__img", {
      src: block.src,
      alt: block.alt,
      style: `width:${block.width}%;border-radius:${block.radius}px`,
    });
    figure.appendChild(
      h("div.pic__frame", { class: `pic__frame--${block.align}${block.border ? " pic__frame--framed" : ""}` }, picture),
    );
  } else {
    figure.appendChild(
      h(
        "div.pic__drop",
        {},
        h("span.pic__mark", { html: iconSvg("lucide:image", 22) }),
        h("p", { text: "Drop a picture here, paste one, or choose a file." }),
        h("button.btn.btn--primary.btn--tiny", {
          text: "Choose a picture",
          onClick: () => void choosePicture(block),
        }),
      ),
    );
  }

  const caption = h("input.dgm__caption", {
    value: block.caption,
    placeholder: "Caption (optional)",
  }) as HTMLInputElement;
  caption.addEventListener("change", () =>
    edit(() => {
      block.caption = caption.value;
    }, "doc"),
  );

  const width = h("input.pic__range", {
    type: "range",
    min: "10",
    max: "100",
    step: "5",
    value: String(block.width),
  }) as HTMLInputElement;
  width.addEventListener("input", () => {
    block.width = Number(width.value);
    state.dirty = true;
    const shown = figure.querySelector(".pic__img") as HTMLElement | null;
    if (shown) shown.style.width = `${block.width}%`;
  });
  width.addEventListener("change", () => commit("doc"));

  const alt = h("input.pic__alt", {
    value: block.alt,
    placeholder: "Describe the picture",
  }) as HTMLInputElement;
  alt.addEventListener("change", () =>
    edit(() => {
      block.alt = alt.value;
    }, "doc"),
  );

  return h(
    "div.pic__block",
    {},
    figure,
    h(
      "div.dgm__bar",
      {},
      h("button.btn.btn--tiny", {
        text: block.src ? "Replace" : "Choose",
        onClick: () => void choosePicture(block),
      }),
      block.src
        ? h("button.btn.btn--tiny", {
            text: "Clear",
            onClick: () =>
              edit(() => {
                block.src = "";
              }, "doc"),
          })
        : null,
      h("span.dgm__sep", {}),
      h("span.blk__hint", { text: "Width" }),
      width,
      select(
        [
          { value: "left", label: "Left" },
          { value: "center", label: "Centre" },
          { value: "right", label: "Right" },
        ],
        block.align,
        (value) =>
          edit(() => {
            block.align = value as ImageBlock["align"];
          }, "doc"),
      ),
      h("button.btn.btn--tiny", {
        text: block.border ? "Framed" : "No frame",
        title: "A hairline round the picture",
        class: block.border ? "btn--on" : "",
        onClick: () =>
          edit(() => {
            block.border = !block.border;
          }, "doc"),
      }),
      h("span.dgm__sep", {}),
      h("span.blk__hint", { text: "Alt" }),
      alt,
    ),
    caption,
  );
}

/* ------------------------------------------------------------------ *
 * The sheet
 * ------------------------------------------------------------------ */

/**
 * Noter's own kinds of block, each registered with the block registry
 * (blockregistry.ts) the way a plugin's block is: the editor draws
 * every block by asking the registry.
 */
function core<K extends Block["kind"]>(kind: K, view: (block: Extract<Block, { kind: K }>) => HTMLElement): void {
  registerBlockEditor({ key: kind, view: (block) => view(block as Extract<Block, { kind: K }>) });
}

core("heading", textBlock);
core("paragraph", textBlock);
core("quote", textBlock);
core("list", listBlock);
core("table", tableBlock);
core("code", codeBlock);
core("divider", () => h("hr.rule"));
core("diagram", diagramBlockView);
core("image", imageBlockView);
core("sequence", sequenceBlockView);
core("cover", coverBlockView);
core("contents", contentsBlockView);
core("timeline", timelineBlockView);
core("project", projectBlockView);
core("embed", embedBlockView);
core("base", baseBlockView);
core("canvas", canvasBlockView);
core("graph", graphBlockView);
core("board", boardBlockView);

// A block kind coming or going (a plugin turned on or off): the page is drawn again with it.
onBlocksChanged(() => {
  if (host?.isConnected) paint("doc");
});

function blockView(block: Block): HTMLElement {
  const editor = blockEditor(blockKey(block));
  let body: HTMLElement;
  try {
    body = editor ? editor.view(block) : missingBlockView(block);
  } catch (error) {
    console.error(`drawing a ${blockKey(block)} block failed`, error);
    body = h("div.pblock__broken", { role: "alert", text: `This ${blockLabel(block).toLowerCase()} could not be drawn: ${error instanceof Error ? error.message : String(error)}` });
  }
  return blockShell(block, body);
}

/** Append in one click, using the same placement and undo path as the picker. */
function pageFooter(): HTMLElement {
  const quick = (label: string, kind: BlockKind, make: () => Block = () => newBlock(kind)) =>
    h("button.sheet__quick", {
      title: `Add ${label.toLowerCase()} at the end of the page`,
      onClick: () => {
        const last = currentPage().blocks.at(-1);
        const block = make();
        blockOps.place(block, null, last?.id);
        openPicked(block);
      },
    }, h("span", { html: iconSvg(BLOCK_ICON[kind], 15), "aria-hidden": "true" }), label);
  return h(
    "div.sheet__append",
    { role: "group", "aria-label": "Add to this page" },
    h("button.sheet__add", {
      title: "Pick any block (or type / on an empty line)",
      "aria-haspopup": "menu",
      onClick: (event: MouseEvent) => insertMenu(event.currentTarget as HTMLElement, null, currentPage().blocks.at(-1)?.id),
    }, h("span", { html: iconSvg("lucide:plus", 16), "aria-hidden": "true" }), "Add a block"),
    quick("Text", "paragraph"),
    quick("Heading", "heading", () => heading()),
    quick("To-do", "list", () => list("todo")),
    quick("Table", "table"),
    quick("Code", "code"),
    quick("Diagram", "diagram"),
  );
}

export function paintDoc(): void {
  const page = currentPage();
  // A canvas page is the whiteboard edge to edge, not a sheet (mainview/canvaspage.ts).
  if (isCanvasPage(page)) {
    mountCanvasPage(host, page);
    return;
  }
  // A view kept as a page (a plugin's): the view, edge to edge, in place of the sheet.
  const whole = fullPageBlock(page.blocks);
  if (whole) {
    clear(host);
    host.appendChild(whole.editor.view(whole.block));
    return;
  }
  const index = state.doc.pages.findIndex((entry) => entry.id === page.id);
  // Review comments: lost anchors found again before the blocks are drawn (commentsview.ts).
  prepareComments(page);
  clear(host);

  const title = editable({
    tag: "h1",
    className: "sheet__title",
    // The title is plain text: "R&D <draft>" is words, not markup.
    html: escapeText(page.title),
    placeholder: "Page title",
    onWrite: (html) => {
      const holder = document.createElement("div");
      holder.innerHTML = html.replace(/<br\s*\/?>/gi, " ");
      const next = (holder.textContent ?? "").replace(/\u00a0/g, " ").replace(/\u200b/g, "").trim();
      // Leaving the title (blur) writes it again: unchanged, the explorer is
      // left alone, or the button pressed to leave it is repainted away
      // between its mousedown and mouseup and the click is lost.
      if (next === page.title) return;
      page.title = next;
      paint("sidebar");
    },
    onKey: (event, node) => {
      if (event.key === "Enter") {
        event.preventDefault();
        const firstBlock = page.blocks[0];
        if (firstBlock) focusBlock(firstBlock.id, "start");
      }
      // ↓ on the title's last line: on into the first line one can type in.
      if (event.key === "ArrowDown" && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey && onEdgeLine(node, false)) {
        const x = caretX();
        if (page.blocks.some((entry) => enterBlock(entry, "start", x))) event.preventDefault();
      }
    },
  });


  const sheet = h(
    "article.sheet",
    { class: page.orientation === "landscape" ? "sheet--landscape" : "" },
    h(
      "header.sheet__head",
      {},
      breadcrumb(page),
      title,
      h(
        "div.sheet__meta",
        {},
        // The word count is its own span, kept current as you type (refreshPageWords).
        h(
          "span",
          {},
          `Page ${index + 1} of ${state.doc.pages.length} · `,
          h("span.sheet__words", { text: wordsLabel(pageWordCount(page)) }),
          // Plugins' labels ("4 min read"), refreshed with the word count.
          h("span.sheet__badges", { text: pageBadgeText(page, state.doc) }),
        ),
        addPropertyButton(page),
        commentsButton(page),
      ),
      propertiesPanel(page),
    ),
    h("div.sheet__blocks", {}, ...page.blocks.map(blockView)),
    pageFooter(),
  );

  // Who links here, and who mentions this page without a link.
  const links = linksPanel(page);
  if (links) sheet.appendChild(links);
  // The comments margin beside the sheet, when the page has any.
  host.appendChild(withComments(sheet, page));
  applyFocus();
}

/* ----------------------- the page's word count ----------------------- */

function wordsLabel(count: number): string {
  return `${count} word${count === 1 ? "" : "s"}`;
}

/**
 * The header's word count follows typing. Typing repaints nothing (the
 * DOM already shows it), so the count is put right in place a moment
 * after the last keystroke — well within half a second, and from the
 * same count the status bar sums (`pageWordCount`).
 */
let wordsTimer: ReturnType<typeof setTimeout> | null = null;

function refreshPageWords(): void {
  wordsTimer = null;
  const shown = host?.querySelector<HTMLElement>(".sheet__words");
  if (!shown) return;
  const label = wordsLabel(pageWordCount(currentPage()));
  if (shown.textContent !== label) shown.textContent = label;
  refreshPageBadges();
}

function refreshPageBadges(): void {
  const shown = host?.querySelector<HTMLElement>(".sheet__badges");
  if (!shown) return;
  const label = pageBadgeText(currentPage(), state.doc);
  if (shown.textContent !== label) shown.textContent = label;
}

setPageBadgeRefresh(refreshPageBadges);

onNoteChange(() => {
  if (wordsTimer) clearTimeout(wordsTimer);
  wordsTimer = setTimeout(refreshPageWords, 150);
});

/** Used by the shell when a block edit happened somewhere else. */
export function refreshBlock(blockId: string): void {
  const site = findBlock(state.doc, blockId);
  if (!site) return;
  commit("doc");
}
