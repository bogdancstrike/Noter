/**
 * Split view: the document area as panes (the layout model is
 * `shared/panes.ts`).
 *
 * One pane is active. It holds `#doc`, the one real editor, so the rest
 * of the app keeps working unchanged: `state.doc` and `state.pageId`
 * always describe the active pane, the sidebar and the outline follow
 * it, and choosing a page or a tab changes what it shows. The other
 * panes draw their page read-only, with the printed markup the saved
 * file uses (`blockMarkup`, as embeds do), and redraw a moment after
 * every change to their note, typing included, so the same page in two
 * panes stays in step. A click in one makes it active.
 *
 * Why not several live editors: the editor keeps module state for one
 * sheet (its host, the caret to restore, the sweep, the toolbar), its
 * block views wire fields that write back on blur, and the rest of the
 * app looks blocks up by `data-block` across the document; two editable
 * copies of a page would fight over all of it. A read-only drawing is a
 * pure string from the model, so it cannot write to the wrong place.
 *
 * Splitting:
 * - drag a page from the Pages tree, a tab, or a pane's header over the
 *   document area: an orange box previews the half of the pane (an edge
 *   zone of 30%) or the whole of it (the centre replaces its page);
 *   holding Shift over the sheet keeps the old drop (a page's blocks
 *   poured in between blocks, `dnd.ts`);
 * - while dragging, the tiling picker slides in at the top: drop on a
 *   zone of a preset to rebuild the layout as that preset;
 * - View › Split view… opens the same picker to click;
 * - Ctrl Alt \ splits the active page to the right, Ctrl Alt W closes
 *   the active pane, Ctrl Alt ← / → moves between panes.
 */
import { blockMarkup } from "../shared/blocks";
import { isCanvasPage } from "../shared/canvas";
import { pageWordCount } from "../shared/document";
import { pageTrail } from "../shared/embeds";
import { iconSvg } from "../shared/icons";
import {
  activePane,
  applyPreset,
  closePane,
  edgeAt,
  edgeRect,
  findPane,
  isSplit,
  leaves,
  movePane,
  presetZones,
  prunePanes,
  PRESETS,
  restoreLayout,
  saveLayout,
  setActive,
  setPaneContent,
  setRatio,
  singleLayout,
  splitPane,
  stepPane,
  swapPanes,
  toggleMaximise,
  type DropEdge,
  type PaneContent,
  type PaneLayout,
  type PaneLeaf,
  type PaneNode,
  type PresetId,
  type SavedPaneLayout,
} from "../shared/panes";
import type { DocPage } from "../shared/types";
import { dragging } from "./dnd";
import { contextContributions } from "./menuregistry";
import { clear, h, menu, menuAt, type MenuEntry } from "./dom";
import { keyLabel, withKey } from "./keymap";
import { followHref } from "./navigate";
import { pageBadgeText } from "./pagebadges";
import { onScreen } from "./pagetone";
import { modeOpen, noteLabel, onNoteChange, paint, state, studioOpen, tabs, type Session } from "./state";

/** What a drag that can split carries. */
type SplitPayload = { kind: "content"; content: PaneContent } | { kind: "pane"; paneId: string };

const TAB_MIME = "application/x-noter-tab";

let layout: PaneLayout | null = null;
let docEl: HTMLElement;
let bodyEl: HTMLElement;
let panesEl: HTMLElement | null = null;
/** The drawn tree's shape, so a repaint that changes nothing structural keeps the DOM (and the scroll). */
let builtKey = "";
/** The pane `#doc` was last drawn in, so its scroll can be remembered when it moves. */
let docPane = "";
/** Scroll positions of panes that are not showing the editor. */
const scrollOf = new Map<string, number>();
/** Where a click in a read-only pane landed, for the caret once that pane is the editing one. */
let pendingCaret: { x: number; y: number } | null = null;
/** Scroll to put the editor at after it lands in another pane. */
let pendingScroll: number | null = null;
/** What each preview last drew, so unchanged ones are not redrawn. */
const drawnAs = new Map<string, string>();

/* ------------------------------------------------------------------ *
 * The layout and the app's state
 * ------------------------------------------------------------------ */

function notes(): readonly Session[] {
  return tabs.list();
}

function noteById(id: string): Session | null {
  return notes().find((note) => note.id === id) ?? null;
}

/** What the editor shows now: the active pane's content. */
function current(): PaneContent {
  return { noteId: tabs.activeId(), pageId: state.pageId };
}

function pageOf(note: Session, pageId: string): DocPage {
  return note.doc.pages.find((page) => page.id === pageId) ?? note.doc.pages[0]!;
}

/**
 * Brings the layout in line with the app: the active pane shows what
 * the editor shows (a page picked in the sidebar, a tab clicked), panes
 * of closed notes go, and a pane whose page was deleted shows its
 * note's first page.
 */
function sync(): PaneLayout {
  if (!layout) layout = singleLayout(current());
  layout = setPaneContent(layout, layout.active, current());
  layout =
    prunePanes(layout, (pane) => {
      const note = noteById(pane.noteId);
      return note ? { noteId: note.id, pageId: pageOf(note, pane.pageId).id } : null;
    }) ?? singleLayout(current());
  return layout;
}

/** Makes pane `id` the active one: its note in front, on its page. */
function activate(id: string): void {
  const now = sync();
  const target = findPane(now, id);
  if (!target || id === now.active) return;
  rememberScroll();
  layout = setActive(now, id);
  pendingScroll = scrollOf.get(id) ?? 0;
  show(target);
}

/** Puts the editor on `content`: selects its note and page, and repaints. */
function show(content: PaneContent): void {
  const note = noteById(content.noteId);
  if (!note) return;
  const page = pageOf(note, content.pageId);
  note.pageId = page.id;
  if (!page.blocks.some((block) => block.id === note.blockId)) note.blockId = null;
  if (note.id !== tabs.activeId()) tabs.select(note.id);
  else paint();
}

/** Replaces the layout and shows its active pane. */
function adopt(next: PaneLayout): void {
  rememberScroll();
  layout = next;
  const active = activePane(next);
  pendingScroll = scrollOf.get(active.id) ?? null;
  show(active);
}

function rememberScroll(): void {
  if (docPane) scrollOf.set(docPane, docEl.scrollTop);
  for (const preview of panesEl?.querySelectorAll<HTMLElement>(".pane__preview") ?? []) {
    const id = preview.closest<HTMLElement>(".pane")?.dataset.pane;
    if (id) scrollOf.set(id, preview.scrollTop);
  }
}

/* ------------------------------------------------------------------ *
 * Commands
 * ------------------------------------------------------------------ */

/** Whether the document area is split into more than one pane. */
export function splitActive(): boolean {
  return !!layout && isSplit(layout);
}

/** Puts `content` on `edge` of pane `targetId` (or the active pane). */
export function splitWith(content: PaneContent, edge: DropEdge, targetId?: string): void {
  const now = sync();
  adopt(splitPane(now, targetId ?? now.active, edge, content).layout);
}

/**
 * Shows `content` beside the active pane (Reveal's `pane: "side"`): in
 * the next pane when the area is split already, in a new right half
 * otherwise. The pane it lands in becomes active. False while splitting
 * is not available (Settings, the studio or the planner covers the
 * document).
 */
export function openBeside(content: PaneContent): boolean {
  if (!available()) return false;
  const now = sync();
  if (!isSplit(now)) {
    splitWith(content, "right");
    return true;
  }
  const other = stepPane(now, 1).active;
  adopt(setActive(setPaneContent(now, other, content), other));
  return true;
}

/** The active page again, beside itself (Ctrl Alt \). */
export function splitActivePage(edge: DropEdge = "right"): void {
  splitWith(current(), edge);
}

/** Closes pane `id` (the active one by default). Returns false when it is the only pane. */
export function closeActivePane(id?: string): boolean {
  const now = sync();
  if (!isSplit(now)) return false;
  const target = id ?? now.active;
  const next = closePane(now, target);
  scrollOf.delete(target);
  adopt(next);
  return true;
}

/** Moves the keyboard to the next or previous pane, in reading order. */
export function focusPane(delta: number): void {
  const now = sync();
  if (!isSplit(now)) return;
  const next = stepPane(now, delta);
  activate(next.active);
}

function maximise(id: string): void {
  const now = sync();
  rememberScroll();
  layout = toggleMaximise(now, id);
  pendingScroll = scrollOf.get(id) ?? null;
  show(activePane(layout));
}

function swapWith(id: string, other: string): void {
  const now = sync();
  rememberScroll();
  const a = scrollOf.get(id);
  const b = scrollOf.get(other);
  if (a !== undefined) scrollOf.set(other, a);
  if (b !== undefined) scrollOf.set(id, b);
  layout = swapPanes(now, id, other);
  pendingScroll = scrollOf.get(layout.active) ?? null;
  show(activePane(layout));
}

/** The View menu's entries (and so the palette's commands). */
export function splitViewEntries(): MenuEntry[] {
  const split = splitActive();
  return [
    { label: "Split view…", hint: "Pick a layout, then a zone for this page", run: () => openTilingPicker() },
    { label: "Split right", shortcut: keyLabel("split.right"), run: () => splitActivePage("right") },
    { label: "Split down", run: () => splitActivePage("bottom") },
    { label: "Close pane", shortcut: keyLabel("pane.close"), disabled: !split, run: () => void closeActivePane() },
    { label: "Next pane", shortcut: keyLabel("pane.next"), disabled: !split, run: () => focusPane(1) },
    { label: "Previous pane", shortcut: keyLabel("pane.previous"), disabled: !split, run: () => focusPane(-1) },
  ];
}

/* ------------------------------------------------------------------ *
 * Sessions
 * ------------------------------------------------------------------ */

/** The layout as the session stores it; `tabOf` maps a note to its saved tab index. */
export function savedLayout(tabOf: (noteId: string) => number | null): SavedPaneLayout | null {
  return layout && isSplit(layout) ? saveLayout(layout, tabOf) : null;
}

/** Brings a saved layout back; `noteOfTab` gives the reopened note of a saved tab. */
export function restoreSavedLayout(saved: SavedPaneLayout, noteOfTab: (tab: number) => string | null): void {
  const restored = restoreLayout(saved, (tab, pageId) => {
    const note = noteById(noteOfTab(tab) ?? "");
    return note ? { noteId: note.id, pageId: pageOf(note, pageId ?? note.pageId).id } : null;
  });
  if (restored) adopt(restored);
}

/* ------------------------------------------------------------------ *
 * Drawing
 * ------------------------------------------------------------------ */

/** The tree to draw: the whole layout, or one pane when it is maximised. */
function drawnRoot(now: PaneLayout): PaneNode {
  return (now.maximised && findPane(now, now.maximised)) || now.root;
}

function shapeKey(node: PaneNode): string {
  return node.kind === "pane" ? node.id : `${node.id}:${node.direction}(${shapeKey(node.a)},${shapeKey(node.b)})`;
}

/**
 * Lays out the panes. Called by the "doc" painter before the editor
 * paints, so `#doc` is already in the active pane when it is drawn into.
 */
export function renderPanes(): void {
  if (!docEl) return;
  const now = sync();
  if (!isSplit(now)) {
    unsplit();
    return;
  }
  const root = drawnRoot(now);
  const key = `${shapeKey(root)}|${now.active}|${now.maximised ?? ""}`;
  if (key !== builtKey || !panesEl?.isConnected) build(now, root, key);
  else applyRatios(root);
  paintHeads(now);
  paintPreviews(now);
  if (pendingScroll !== null || pendingCaret) {
    const top = pendingScroll;
    pendingScroll = null;
    const caret = pendingCaret;
    pendingCaret = null;
    settleScroll(top, caret);
  }
}

/**
 * Puts the active pane back at `top` once the editor has drawn enough of
 * the page to scroll that far (one frame is often too early: the page is
 * still short, the scroll is clamped to 0 and the pane jumps to its top),
 * then the caret at the point that was clicked, if any.
 */
function settleScroll(top: number | null, caret: { x: number; y: number } | null, frames = 12): void {
  requestAnimationFrame(() => {
    if (top !== null) docEl.scrollTop = top;
    const reached = top === null || Math.abs(docEl.scrollTop - top) <= 1;
    if (!reached && frames > 1) {
      settleScroll(top, caret, frames - 1);
      return;
    }
    if (caret) caretAtPoint(caret.x, caret.y);
  });
}

/** The caret at a point on the screen, when that point is text the editor can write in. */
function caretAtPoint(x: number, y: number): void {
  const range = document.caretRangeFromPoint?.(x, y);
  const node = range?.startContainer;
  const element = node ? (node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement) : null;
  const field = element?.closest<HTMLElement>("[contenteditable='true'], [contenteditable='']");
  if (!range || !field || !docEl.contains(field)) return;
  field.focus({ preventScroll: true });
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

/** Back to one pane: `#doc` where it always was, and no chrome. */
function unsplit(): void {
  if (!panesEl) return;
  bodyEl.insertBefore(docEl, panesEl);
  panesEl.remove();
  panesEl = null;
  builtKey = "";
  docPane = "";
  docEl.removeAttribute("aria-labelledby");
  drawnAs.clear();
  document.body.classList.remove("split-on");
}

function build(now: PaneLayout, root: PaneNode, key: string): void {
  rememberScroll();
  if (!panesEl) {
    panesEl = h("div#panes", { role: "group", "aria-label": "Split view" });
    bodyEl.insertBefore(panesEl, docEl);
  }
  drawnAs.clear();
  clear(panesEl);
  panesEl.appendChild(nodeView(root, now));
  builtKey = key;
  docPane = now.active;
  document.body.classList.add("split-on");
  // Previews keep their place across a rebuild.
  for (const preview of panesEl.querySelectorAll<HTMLElement>(".pane__preview")) {
    const id = preview.closest<HTMLElement>(".pane")!.dataset.pane!;
    const top = scrollOf.get(id);
    if (top !== undefined) requestAnimationFrame(() => (preview.scrollTop = top));
  }
}

function nodeView(node: PaneNode, now: PaneLayout): HTMLElement {
  if (node.kind === "pane") return paneView(node, now);
  const first = h("div.split__part", { dataset: { part: "a" } }, nodeView(node.a, now));
  const second = h("div.split__part", { dataset: { part: "b" } }, nodeView(node.b, now));
  const el = h(
    `div.split.split--${node.direction}`,
    { dataset: { split: node.id } },
    first,
    splitterView(node.id, node.direction),
    second,
  );
  setParts(el, node.ratio);
  return el;
}

function setParts(el: HTMLElement, ratio: number): void {
  const [a, , b] = [...el.children] as HTMLElement[];
  a!.style.flex = `${ratio} 1 0`;
  b!.style.flex = `${1 - ratio} 1 0`;
  const bar = el.children[1] as HTMLElement;
  bar.setAttribute("aria-valuenow", String(Math.round(ratio * 100)));
}

/** Puts the current ratios on the drawn splits (a resize redraws nothing else). */
function applyRatios(node: PaneNode): void {
  if (node.kind === "pane" || !panesEl) return;
  const el = panesEl.querySelector<HTMLElement>(`[data-split="${node.id}"]`);
  if (el) setParts(el, node.ratio);
  applyRatios(node.a);
  applyRatios(node.b);
}

function paneView(pane: PaneLeaf, now: PaneLayout): HTMLElement {
  const on = pane.id === now.active;
  const titleId = `pane-title-${pane.id}`;
  const head = h(
    "div.pane__head",
    { draggable: "true", title: "Drag to move this pane; double-click to maximise" },
    h("span.pane__title", { id: titleId }),
    h("button.pane__btn.pane__menu", {
      html: iconSvg("lucide:ellipsis", 14),
      title: "Pane menu",
      "aria-label": "Pane menu",
      "aria-haspopup": "menu",
      onClick: (event: MouseEvent) => {
        event.stopPropagation();
        menu(event.currentTarget as HTMLElement, paneMenu(pane.id));
      },
    }),
    h("button.pane__btn.pane__close", {
      html: iconSvg("lucide:x", 14),
      title: withKey("Close this pane", "pane.close"),
      "aria-label": "Close this pane",
      onClick: (event: MouseEvent) => {
        event.stopPropagation();
        closeActivePane(pane.id);
      },
    }),
  );
  head.addEventListener("dragstart", (event) => {
    if ((event.target as HTMLElement).closest("button")) return;
    beginDrag(event, { kind: "pane", paneId: pane.id });
  });
  head.addEventListener("dblclick", (event) => {
    if (!(event.target as HTMLElement).closest("button")) maximise(pane.id);
  });
  head.addEventListener("mousedown", (event) => {
    if (!(event.target as HTMLElement).closest("button")) activate(pane.id);
  });
  // Right-click on the header: the pane's own menu (Close pane among it),
  // never the web view's Back / Forward / Reload / Inspect element.
  head.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    event.stopPropagation();
    activate(pane.id);
    menuAt(event.clientX, event.clientY, paneMenu(pane.id));
  });

  const body = h("div.pane__body");
  if (on) {
    body.appendChild(docEl);
  } else {
    const preview = h("div.pane__preview", { tabindex: "-1" });
    preview.addEventListener("mousedown", (event) => {
      if (event.button !== 0) return;
      const anchor = (event.target as HTMLElement).closest("a");
      // The pane is rebuilt under the pointer: the press's own default
      // (focus, a selection start) would land on a removed drawing and
      // send the page to its top. The editor takes the place instead,
      // keeping the scroll, with the caret where the click was.
      event.preventDefault();
      if (!anchor) pendingCaret = { x: event.clientX, y: event.clientY };
      activate(pane.id);
      if (anchor) followHref(anchor.getAttribute("href"));
    });
    preview.addEventListener("click", (event) => {
      if ((event.target as HTMLElement).closest("a")) event.preventDefault();
    });
    body.appendChild(preview);
  }
  return h(
    "section.pane",
    {
      class: on ? "pane--on" : "",
      role: "region",
      "aria-labelledby": titleId,
      dataset: { pane: pane.id },
    },
    head,
    body,
  );
}

function paneTitle(pane: PaneLeaf): string {
  const note = noteById(pane.noteId);
  if (!note) return "";
  const page = pageOf(note, pane.pageId).title || "Untitled page";
  return notes().length > 1 ? `${page} — ${noteLabel(note)}` : page;
}

function paintHeads(now: PaneLayout): void {
  const order = leaves(now.root);
  for (const pane of order) {
    const title = panesEl?.querySelector<HTMLElement>(`#pane-title-${pane.id}`);
    if (!title) continue;
    const text = paneTitle(pane);
    const name = `Pane ${order.indexOf(pane) + 1} of ${order.length}: ${text}${pane.id === now.active ? " (active)" : ""}`;
    title.textContent = text;
    title.setAttribute("aria-label", name);
    title.closest(".pane")?.querySelector(".pane__head")?.setAttribute("title", `${text} — drag to move, double-click to maximise`);
  }
}

/** Redraws the read-only panes whose note or page changed since they were drawn. */
function paintPreviews(now: PaneLayout): void {
  for (const pane of leaves(now.root)) {
    if (pane.id === now.active) continue;
    const preview = panesEl?.querySelector<HTMLElement>(`[data-pane="${pane.id}"] .pane__preview`);
    const note = noteById(pane.noteId);
    if (!preview || !note) continue;
    const page = pageOf(note, pane.pageId);
    const stamp = `${note.id}|${page.id}|${note.revision}|${note.past.length}|${note.future.length}|${document.documentElement.dataset.page}|${document.documentElement.dataset.paper}`;
    if (drawnAs.get(pane.id) === stamp && preview.childElementCount) continue;
    drawnAs.set(pane.id, stamp);
    const top = preview.scrollTop;
    clear(preview).appendChild(previewSheet(note, page));
    preview.scrollTop = top;
  }
}

/**
 * A page as it prints, on a sheet laid out like the editor's: the same
 * header (title and the "Page 2 of 5 · 120 words" line), margins, column
 * and type scale (U19). It stays a drawing, not a second editor (see the
 * top of this file); a click makes the pane the editing one.
 */
function previewSheet(note: Session, page: DocPage): HTMLElement {
  if (isCanvasPage(page)) {
    return h(
      "div.pane__canvas",
      {},
      h("span", { html: iconSvg("lucide:pen-line", 22), "aria-hidden": "true" }),
      h("p", { text: `${page.title || "Drawing"}: click to draw here` }),
    );
  }
  const context = { doc: note.doc, host: page, trail: pageTrail(page) };
  const markup = page.blocks
    .map((block) => blockMarkup(block, page.orientation, context))
    .join("\n")
    // The editor's own elements carry these ids; the copy must not.
    .replace(/\sid="/g, ' data-id="');
  // Drawings in the dark page's colours, as the editing pane shows them (U20).
  const shown = onScreen(markup);
  const index = note.doc.pages.findIndex((each) => each.id === page.id);
  const words = pageWordCount(page);
  return h(
    "article.sheet.pane__sheet",
    { class: page.orientation === "landscape" ? "sheet--landscape" : "" },
    h(
      "header.sheet__head",
      {},
      h("h1.sheet__title", { text: page.title || "Untitled page" }),
      h(
        "div.sheet__meta",
        {},
        h("span", {}, `Page ${index + 1} of ${note.doc.pages.length} · ${words} word${words === 1 ? "" : "s"}`, h("span.sheet__badges", { text: pageBadgeText(page, note.doc) })),
      ),
    ),
    h("div.embed__body.rt.pane__markup", { html: shown }),
  );
}

let previewTimer = 0;

/** After a change to a note (typing too), the other panes showing it catch up. */
function schedulePreviews(note: Session): void {
  if (!layout || !isSplit(layout)) return;
  if (!leaves(layout.root).some((pane) => pane.noteId === note.id && pane.id !== layout!.active)) return;
  clearTimeout(previewTimer);
  previewTimer = window.setTimeout(() => {
    if (layout && panesEl) {
      paintHeads(layout);
      paintPreviews(layout);
    }
  }, 180);
}

/* ------------------------------------------------------------------ *
 * Pane menu
 * ------------------------------------------------------------------ */

function paneMenu(id: string): MenuEntry[] {
  const now = sync();
  const others = leaves(now.root).filter((pane) => pane.id !== id);
  const maximised = now.maximised === id;
  return [
    { label: maximised ? "Restore" : "Maximise", icon: iconSvg(maximised ? "lucide:minimize" : "lucide:maximize-2", 14), run: () => maximise(id) },
    {
      label: "Swap with",
      icon: iconSvg("lucide:arrow-left-right", 14),
      disabled: !others.length,
      submenu: () => others.map((pane) => ({ label: paneTitle(pane), run: () => swapWith(id, pane.id) })),
    },
    { separator: true },
    { label: "Split right", run: () => splitWith(findPane(sync(), id)!, "right", id) },
    { label: "Split down", run: () => splitWith(findPane(sync(), id)!, "bottom", id) },
    { label: "Layouts…", run: () => openTilingPicker() },
    { separator: true },
    { label: "Close pane", icon: iconSvg("lucide:x", 14), shortcut: keyLabel("pane.close"), run: () => void closeActivePane(id) },
    // What plugins add to a pane's menu.
    ...paneContributions(id),
  ];
}

function paneContributions(id: string): MenuEntry[] {
  const pane = findPane(sync(), id);
  const note = pane ? noteById(pane.noteId) : null;
  return contextContributions("pane", { path: note?.path ?? null, noteId: pane?.noteId ?? "", pageId: pane?.pageId ?? null, blockId: null, block: null, selection: "" });
}

/* ------------------------------------------------------------------ *
 * Splitters
 * ------------------------------------------------------------------ */

const KEY_STEP = 0.02;

function splitterView(splitId: string, direction: "row" | "column"): HTMLElement {
  const bar = h("div.splitter", {
    class: `splitter--${direction}`,
    role: "separator",
    tabindex: "0",
    "aria-orientation": direction === "row" ? "vertical" : "horizontal",
    "aria-valuemin": "10",
    "aria-valuemax": "90",
    "aria-label": direction === "row" ? "Resize the panes left and right" : "Resize the panes above and below",
    title: "Drag to resize; double-click for half and half",
  });
  const setTo = (ratio: number) => {
    if (!layout) return;
    layout = setRatio(layout, splitId, ratio);
    applyRatios(drawnRoot(layout));
  };
  const ratioNow = () => {
    const node = layout && findSplit(layout.root, splitId);
    return node ? node.ratio : 0.5;
  };
  bar.addEventListener("mousedown", (down) => {
    if (down.button !== 0) return;
    down.preventDefault();
    const box = bar.parentElement!.getBoundingClientRect();
    document.body.classList.add("split-resizing", `split-resizing--${direction}`);
    const move = (event: MouseEvent) => {
      const ratio = direction === "row" ? (event.clientX - box.left) / box.width : (event.clientY - box.top) / box.height;
      setTo(ratio);
    };
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      document.body.classList.remove("split-resizing", `split-resizing--${direction}`);
      paint("chrome"); // the session hears of it after a paint
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  });
  bar.addEventListener("dblclick", () => {
    setTo(0.5);
    paint("chrome");
  });
  bar.addEventListener("keydown", (event) => {
    const back = direction === "row" ? "ArrowLeft" : "ArrowUp";
    const forth = direction === "row" ? "ArrowRight" : "ArrowDown";
    const step = event.shiftKey ? 0.1 : KEY_STEP;
    let ratio: number | null = null;
    if (event.key === back) ratio = ratioNow() - step;
    else if (event.key === forth) ratio = ratioNow() + step;
    else if (event.key === "Home") ratio = 0;
    else if (event.key === "End") ratio = 1;
    else if (event.key === "Enter") ratio = 0.5;
    if (ratio === null) return;
    event.preventDefault();
    event.stopPropagation();
    setTo(ratio);
  });
  bar.addEventListener("keyup", () => paint("chrome"));
  return bar;
}

function findSplit(node: PaneNode, id: string): Extract<PaneNode, { kind: "split" }> | null {
  if (node.kind === "pane") return null;
  if (node.id === id) return node;
  return findSplit(node.a, id) ?? findSplit(node.b, id);
}

/* ------------------------------------------------------------------ *
 * Dragging to split
 * ------------------------------------------------------------------ */

let ownPayload: SplitPayload | null = null;
let dropTarget: { paneId: string; edge: DropEdge } | { preset: PresetId; zone: number } | null = null;
let previewBox: HTMLElement | null = null;
let picker: HTMLElement | null = null;

/** A tab of the tab bar picked up: it can be dropped on a pane. Call from its dragstart. */
export function startTabDrag(event: DragEvent, noteId: string): void {
  const note = noteById(noteId);
  if (!note) return;
  beginDrag(event, { kind: "content", content: { noteId, pageId: note.pageId } });
}

function beginDrag(event: DragEvent, payload: SplitPayload): void {
  if (!event.dataTransfer) return;
  ownPayload = payload;
  event.dataTransfer.effectAllowed = "move";
  event.dataTransfer.setData(TAB_MIME, payload.kind);
}

/** What is being dragged, if it can split: ours, or a page from the tree (`dnd.ts`). */
function payloadNow(): SplitPayload | null {
  if (ownPayload) return ownPayload;
  const theirs = dragging();
  if (theirs?.type === "page") return { kind: "content", content: { noteId: tabs.activeId(), pageId: theirs.pageId } };
  return null;
}

/** Splitting is about the document: not while Settings, the studio or a mode (the planner) covers it. */
function available(): boolean {
  return !document.body.classList.contains("settings-open") && !document.body.classList.contains("docs-open") && !document.body.classList.contains("view-open") && !studioOpen() && !modeOpen();
}

/** The document area's box: all the panes, or `#doc` alone. */
function areaRect(): DOMRect {
  return (panesEl ?? docEl).getBoundingClientRect();
}

function inside(rect: DOMRect, x: number, y: number): boolean {
  return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
}

/** The pane under the pointer and its box. */
function paneAt(x: number, y: number): { id: string; rect: DOMRect } | null {
  const now = sync();
  if (!panesEl) return { id: now.active, rect: docEl.getBoundingClientRect() };
  for (const el of panesEl.querySelectorAll<HTMLElement>(".pane")) {
    const rect = el.getBoundingClientRect();
    if (inside(rect, x, y)) return { id: el.dataset.pane!, rect };
  }
  return null;
}

const EDGE_LABEL: Record<DropEdge, string> = {
  left: "Open on the left",
  right: "Open on the right",
  top: "Open above",
  bottom: "Open below",
  center: "Show here instead",
};

function showBox(rect: { left: number; top: number; width: number; height: number } | null, label = ""): void {
  if (!rect) {
    previewBox?.remove();
    previewBox = null;
    return;
  }
  if (!previewBox) {
    previewBox = h("div.split-drop", { "aria-hidden": "true" }, h("span.split-drop__label"));
    document.body.appendChild(previewBox);
  }
  Object.assign(previewBox.style, {
    left: `${rect.left}px`,
    top: `${rect.top}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
  });
  (previewBox.firstChild as HTMLElement).textContent = label;
}

function onDragOver(event: DragEvent): void {
  const payload = payloadNow();
  if (!payload || !available()) return;
  const { clientX: x, clientY: y } = event;

  // The picker first: it lies over the top of the area.
  const zone = (event.target as Element | null)?.closest?.<HTMLElement>(".tiling__zone");
  if (picker && zone && picker.contains(zone)) {
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    markZone(zone);
    dropTarget = { preset: zone.dataset.preset as PresetId, zone: Number(zone.dataset.zone) };
    showBox(null);
    return;
  }
  markZone(null);

  const area = areaRect();
  if (!inside(area, x, y)) {
    dropTarget = null;
    showBox(null);
    document.body.classList.remove("split-dragging");
    return;
  }
  showPicker("drag");
  // Shift over the sheet: the old drop of a page's blocks between blocks (dnd.ts).
  if (event.shiftKey && !ownPayload) {
    dropTarget = null;
    showBox(null);
    document.body.classList.remove("split-dragging");
    return;
  }
  const pane = paneAt(x, y);
  if (!pane) return;
  event.preventDefault();
  event.stopPropagation();
  if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
  document.body.classList.add("split-dragging");
  const fx = (x - pane.rect.left) / pane.rect.width;
  const fy = (y - pane.rect.top) / pane.rect.height;
  let edge = edgeAt(fx, fy);
  // A pane dropped on itself can only go to its own edge if there is another to show.
  if (payload.kind === "pane" && payload.paneId === pane.id) edge = "center";
  dropTarget = { paneId: pane.id, edge };
  const part = edgeRect(edge);
  showBox(
    {
      left: pane.rect.left + part.x * pane.rect.width,
      top: pane.rect.top + part.y * pane.rect.height,
      width: part.w * pane.rect.width,
      height: part.h * pane.rect.height,
    },
    payload.kind === "pane" && payload.paneId === pane.id ? "Leave it here" : EDGE_LABEL[edge],
  );
}

function onDrop(event: DragEvent): void {
  const payload = payloadNow();
  const target = dropTarget;
  if (!payload || !target) return;
  event.preventDefault();
  event.stopPropagation();
  endDrag();
  const now = sync();
  if ("preset" in target) {
    const moving = payload.kind === "pane" ? findPane(now, payload.paneId) : null;
    const content = moving ?? (payload.kind === "content" ? payload.content : null);
    if (content) adopt(applyPreset(now, target.preset, target.zone, content, moving?.id ?? null));
    return;
  }
  if (payload.kind === "pane") {
    if (payload.paneId !== target.paneId) adopt(movePane(now, payload.paneId, target.paneId, target.edge));
    return;
  }
  splitWith(payload.content, target.edge, target.paneId);
}

function endDrag(): void {
  ownPayload = null;
  dropTarget = null;
  showBox(null);
  if (picker?.dataset.mode === "drag") hidePicker();
  document.body.classList.remove("split-dragging");
}

/* ------------------------------------------------------------------ *
 * The tiling picker
 * ------------------------------------------------------------------ */

function markZone(zone: HTMLElement | null): void {
  for (const other of picker?.querySelectorAll(".tiling__zone--on") ?? []) if (other !== zone) other.classList.remove("tiling__zone--on");
  zone?.classList.add("tiling__zone--on");
}

/** View › Split view…: the picker, to click a zone for the active page. */
export function openTilingPicker(): void {
  if (!available()) return;
  showPicker("click");
  picker?.querySelector<HTMLElement>(".tiling__zone")?.focus();
}

function showPicker(mode: "drag" | "click"): void {
  if (picker) {
    if (picker.dataset.mode === mode || mode === "drag") return;
    hidePicker();
  }
  const area = areaRect();
  const presets = PRESETS.map((preset) =>
    h(
      "div.tiling__preset",
      { role: "group", "aria-label": preset.label, title: preset.label },
      ...presetZones(preset.id).map((rect, zone) =>
        h(mode === "click" ? "button.tiling__zone" : "div.tiling__zone", {
          dataset: { preset: preset.id, zone: String(zone) },
          "aria-label": `${preset.label}: zone ${zone + 1} of ${preset.zones}`,
          style: {
            left: `${rect.x * 100}%`,
            top: `${rect.y * 100}%`,
            width: `${rect.w * 100}%`,
            height: `${rect.h * 100}%`,
          },
          onClick:
            mode === "click"
              ? () => {
                  hidePicker();
                  const now = sync();
                  adopt(applyPreset(now, preset.id, zone, activePane(now), now.active));
                }
              : undefined,
          onMouseenter: (event: MouseEvent) => markZone(event.currentTarget as HTMLElement),
          onFocus: (event: FocusEvent) => markZone(event.currentTarget as HTMLElement),
        }),
      ),
    ),
  );
  picker = h(
    "div.tiling",
    {
      role: mode === "click" ? "dialog" : "presentation",
      "aria-label": "Split view layouts",
      dataset: { mode },
      style: { left: `${area.left + area.width / 2}px`, top: `${area.top + 10}px` },
    },
    h("div.tiling__hint", { text: mode === "drag" ? "Drop on a zone to tile" : "Pick where this page goes" }),
    h("div.tiling__presets", {}, ...presets),
  );
  if (mode === "click") {
    picker.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        hidePicker();
        return;
      }
      if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
      const zones = [...picker!.querySelectorAll<HTMLElement>(".tiling__zone")];
      const at = zones.indexOf(document.activeElement as HTMLElement);
      const next = zones[(at + (event.key === "ArrowRight" ? 1 : -1) + zones.length) % zones.length];
      event.preventDefault();
      next?.focus();
    });
    setTimeout(() => document.addEventListener("mousedown", outside, true), 0);
  }
  document.body.appendChild(picker);
  requestAnimationFrame(() => picker?.classList.add("tiling--in"));
}

function outside(event: MouseEvent): void {
  if (picker && !picker.contains(event.target as Node)) hidePicker();
}

function hidePicker(): void {
  document.removeEventListener("mousedown", outside, true);
  picker?.remove();
  picker = null;
}

/* ------------------------------------------------------------------ *
 * Keys and mounting
 * ------------------------------------------------------------------ */

function onKey(event: KeyboardEvent): void {
  if (!(event.ctrlKey || event.metaKey) || !event.altKey || event.shiftKey) return;
  if (!available() || document.querySelector("#modal-root .backdrop")) return;
  const key = event.key.toLowerCase();
  const code = event.code;
  let handled = true;
  if (key === "\\" || code === "Backslash") splitActivePage("right");
  else if (key === "w" || code === "KeyW") handled = closeActivePane();
  else if (event.key === "ArrowRight") focusPane(1);
  else if (event.key === "ArrowLeft") focusPane(-1);
  else handled = false;
  if (!handled) return;
  // Before the window's own handler, which reads Ctrl W as closing the note.
  event.preventDefault();
  event.stopImmediatePropagation();
}

/** Call once at boot, with the editor's host (`#doc`). */
export function mountSplitView(doc: HTMLElement): void {
  docEl = doc;
  bodyEl = doc.parentElement!;
  window.addEventListener("dragover", onDragOver, true);
  window.addEventListener("drop", onDrop, true);
  window.addEventListener("dragend", endDrag, true);
  window.addEventListener("keydown", onKey, true);
  // A tab dragged from the tab bar carries no dnd.ts payload; it is ours.
  window.addEventListener("dragstart", (event) => {
    if (!(event.target as Element | null)?.closest?.(".pane__head, .tab")) ownPayload = null;
  }, true);
  onNoteChange(schedulePreviews);
  window.addEventListener("resize", () => {
    if (picker?.dataset.mode === "click") hidePicker();
  });
}
