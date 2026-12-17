/**
 * Reveal: open anything and show exactly where (docs/PLATFORM.md,
 * service 4).
 *
 * `reveal(ref, { highlight, pane, caret })` is how every surface opens
 * a thing: the explorer's outline, Find in Notes results, backlinks and
 * unlinked mentions, embeds and links in read-only markup (through
 * navigate.ts, now a thin wrapper), and the graph's nodes.
 *
 * What it does, in order
 * ----------------------
 * 1. Opens the note: the tab it is in, or the file through `file.open`
 *    when it is only on disk.
 * 2. With `pane: "side"`, puts it in the pane beside the active one
 *    (split view's `openBeside`); otherwise in the active pane.
 * 3. Selects the page (a block that moved since the ref was made is
 *    looked up where it is now), waits for the sheet to be drawn,
 *    scrolls the block into the middle and flashes it.
 * 4. With `highlight`, marks text:
 *      - a string: every case-insensitive occurrence on the page, link
 *        and @mention text included (`findOccurrences`, shared/
 *        occurrences.ts); it goes to the first one (in the ref's block,
 *        when the ref names one), and with several shows a small chip,
 *        "1 of N ↑ ↓ ×", to step through them;
 *      - a TextRange: that span of the ref's block.
 *    The marks are a CSS Custom Highlight (`::highlight(noter-reveal)`
 *    for the current one, `noter-reveal-all` for the rest) where the
 *    engine has it; elsewhere a temporary `<mark class="reveal-mark">`
 *    around the current one, removed before any key or click reaches the
 *    editor, so it is never saved.
 * 5. The marks and the chip go at the next click outside the chip or Esc.
 *
 * With `caret`, the caret goes to the start of the block's text (the
 * outline uses this, so you can type at a heading at once).
 *
 * A block ref with an `item` (a board's card, a plan's task: shared/
 * blockitems.ts) goes one step further: a feature that registered an
 * item revealer for the block's kind (`registerItemReveal`: the planner
 * opens at the task) takes over once the page is shown; otherwise the
 * element inside the block marked `data-item="<id>"` (a card) is
 * scrolled to and flashed.
 *
 * Returns whether it got there. Folders and tags have nothing to open
 * yet and return false.
 */
import { findBlock } from "../shared/document";
import { hasNote, type ItemRef, type TextRange } from "../shared/itemref";
import { findOccurrences, needleOf, textAtRange, type Occurrence } from "../shared/occurrences";
import { DEFAULT_OPTIONS } from "../shared/search";
import { closeAnalytics } from "./analyticsview";
import { closeDocs } from "./docsview";
import { h, toast } from "./dom";
import { canHighlight, findMatches } from "./findbar";
import { sessionFor } from "./platform";
import { closeSettings } from "./settingsview";
import { openBeside } from "./splitview";
import { activeNote, allNotes, file, pages, paint, state, tabs, type Session } from "./state";

export interface RevealOptions {
  /** Text to mark: every occurrence of a string on the page, or a span of the ref's block. */
  highlight?: string | TextRange;
  /** Where to open it: the active pane (default) or the one beside it. */
  pane?: "active" | "side";
  /** Put the caret at the start of the block's text. */
  caret?: boolean;
}

/* ------------------------------------------------------------------ *
 * Items: features that know how to show one of their entries
 * ------------------------------------------------------------------ */

type ItemRevealer = (blockId: string, item: string) => boolean | Promise<boolean>;
const itemRevealers = new Map<string, ItemRevealer>();

/**
 * Shows an item of a `kind` block exactly (the planner opens a plan at
 * a task). Runs in the active pane, once the item's page is in front.
 * Returns a function that removes it.
 */
export function registerItemReveal(kind: string, revealer: ItemRevealer): () => void {
  itemRevealers.set(kind, revealer);
  return () => {
    if (itemRevealers.get(kind) === revealer) itemRevealers.delete(kind);
  };
}

/* ------------------------------------------------------------------ *
 * Opening the note
 * ------------------------------------------------------------------ */

/** The tab a ref's note is in, opening the file when it is only on disk. */
async function ensureOpen(note: { path: string | null; noteId: string }): Promise<Session | null> {
  const open = sessionFor(note);
  if (open) return open;
  if (!note.path) return null;
  const before = activeNote();
  const beforeDoc = before.doc;
  await file.open(note.path);
  const found = sessionFor({ path: note.path, noteId: "" });
  if (found) return found;
  // A Markdown file or a canvas comes in as an untitled note (no path): it is the one now in front.
  const now = activeNote();
  return now !== before || now.doc !== beforeDoc ? now : null;
}

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

/** Waits (a few frames at most) for the sheet to draw what `find` looks for. */
async function waitFor(find: () => HTMLElement | null): Promise<HTMLElement | null> {
  await nextFrame();
  for (let tries = 0; tries < 20; tries += 1) {
    await nextFrame();
    const found = find();
    if (found) return found;
  }
  return null;
}

function docHost(): HTMLElement | null {
  return document.getElementById("doc");
}

function blockEl(blockId: string): HTMLElement | null {
  return docHost()?.querySelector<HTMLElement>(`[data-block="${CSS.escape(blockId)}"]`) ?? null;
}

/** Restarts the short glow on a block (or the page's head). */
function flash(el: HTMLElement): void {
  const cls = el.matches(".blk") ? "is-flash" : "find-flash";
  el.classList.remove(cls);
  void el.offsetWidth; // restart the animation
  el.classList.add(cls);
  window.setTimeout(() => el.classList.remove(cls), 1400);
}

/** A card (or any item) glows briefly and takes the focus, so the keyboard carries on from it. */
function flashItem(el: HTMLElement): void {
  el.classList.remove("is-flash-item");
  void el.offsetWidth;
  el.classList.add("is-flash-item");
  window.setTimeout(() => el.classList.remove("is-flash-item"), 1400);
  if (el.tabIndex >= 0) el.focus({ preventScroll: true });
}

function caretAtStart(el: HTMLElement): void {
  const field = el.querySelector<HTMLElement>('[contenteditable="true"]');
  if (!field) return;
  field.focus({ preventScroll: true });
  const range = document.createRange();
  range.selectNodeContents(field);
  range.collapse(true);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

/** Opens what `ref` points at and shows it (see the module comment). */
export async function reveal(ref: ItemRef, options: RevealOptions = {}): Promise<boolean> {
  clearReveal();
  if (!hasNote(ref)) return false;
  const before = { noteId: tabs.activeId(), pageId: state.pageId };
  const session = await ensureOpen(ref.note);
  if (!session) {
    toast("That note is not open any more.", "error");
    return false;
  }
  let pageId = ref.kind === "note" ? session.pageId : ref.pageId;
  let blockId = ref.kind === "block" || ref.kind === "heading" ? ref.blockId : null;
  let blockKind: string | null = null;
  if (blockId) {
    // A block may have moved since the ref was made; its page now is the one to open.
    const site = findBlock(session.doc, blockId);
    if (site) {
      pageId = site.page.id;
      blockKind = site.block.kind;
    } else blockId = null;
  }
  const item = ref.kind === "block" && blockId ? (ref.item ?? null) : null;
  if (!session.doc.pages.some((page) => page.id === pageId)) {
    toast("That page is no longer there.", "error");
    return false;
  }
  closeSettings();
  closeDocs();
  closeAnalytics();

  let placed = false;
  if (options.pane === "side") {
    // The active pane keeps what it showed; the note goes beside it.
    if (session.id !== before.noteId && allNotes().some((note) => note.id === before.noteId)) tabs.select(before.noteId);
    placed = openBeside({ noteId: session.id, pageId });
  }
  if (!placed) {
    if (session.id !== tabs.activeId()) {
      session.pageId = pageId;
      tabs.select(session.id);
    }
    pages.select(pageId);
  }
  if (blockId) {
    state.blockId = blockId;
    paint("doc");
  }
  const revealer = item && blockKind && !placed ? itemRevealers.get(blockKind) : undefined;
  if (revealer && blockId && item) {
    try {
      if (await revealer(blockId, item)) return true;
    } catch (error) {
      console.error("an item revealer failed", error);
    }
  }

  const target = await waitFor(() => (blockId ? blockEl(blockId) : (docHost()?.querySelector<HTMLElement>(".sheet__head") ?? null)));
  if (!target) return true;
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const itemEl = item ? target.querySelector<HTMLElement>(`[data-item="${CSS.escape(item)}"]`) : null;
  if (itemEl) {
    itemEl.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "center", inline: "center" });
    flashItem(itemEl);
    return true;
  }
  target.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "center" });
  flash(target);
  if (options.caret && blockId) caretAtStart(target);
  if (options.highlight !== undefined) markText(session, pageId, blockId, options.highlight);
  return true;
}

/* ------------------------------------------------------------------ *
 * Highlighting
 * ------------------------------------------------------------------ */

interface Marking {
  noteId: string;
  pageId: string;
  needle: string;
  /** Where each occurrence is: its block and its place among the block's matches. */
  spots: Occurrence[] | { blockId: string; nth: number }[];
  index: number;
}

let marking: Marking | null = null;
let chip: HTMLElement | null = null;
let fallbackMarks: HTMLElement[] = [];

interface HighlightRegistryLike {
  set(name: string, highlight: unknown): void;
  delete(name: string): void;
}
const HighlightCtor = (globalThis as unknown as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight;
const registry = (globalThis as unknown as { CSS?: { highlights?: HighlightRegistryLike } }).CSS?.highlights;

function markText(session: Session, pageId: string, blockId: string | null, highlight: string | TextRange): void {
  const page = session.doc.pages.find((entry) => entry.id === pageId);
  if (!page) return;
  if (typeof highlight === "string") {
    const needle = needleOf(highlight);
    let spots: Marking["spots"] = findOccurrences(page.blocks, highlight);
    // Text the model does not hold (a contents block is generated): look in the drawn block itself.
    if (!spots.length && blockId) {
      const el = blockEl(blockId);
      const drawn = el ? findMatches(el, needle, DEFAULT_OPTIONS) : [];
      spots = Array.isArray(drawn) ? drawn.map((_, nth) => ({ blockId, nth })) : [];
    }
    if (!needle || !spots.length) return;
    const first = blockId ? Math.max(0, spots.findIndex((spot: { blockId: string }) => spot.blockId === blockId)) : 0;
    marking = { noteId: session.id, pageId, needle, spots, index: first };
  } else {
    const block = blockId ? page.blocks.find((entry) => entry.id === blockId) : null;
    const found = block ? textAtRange(block, highlight) : null;
    if (!block || !found) return;
    marking = { noteId: session.id, pageId, needle: found.text, spots: [{ blockId: block.id, nth: found.nth }], index: 0 };
  }
  listen();
  show(false);
}

/** The drawn range of one occurrence, or null (a code area, a block drawn otherwise). */
function rangeOf(spot: { blockId: string; nth: number }, needle: string): Range | null {
  const el = blockEl(spot.blockId);
  if (!el) return null;
  const found = findMatches(el, needle, DEFAULT_OPTIONS);
  if (!Array.isArray(found) || !found.length) return null;
  return found[Math.min(spot.nth, found.length - 1)]!.range;
}

/** Paints the current occurrence (and the rest, more quietly), brings it into view, updates the chip. */
function show(scroll: boolean): void {
  if (!marking) return;
  // The page moved on under the marks: they no longer mean anything.
  if (marking.noteId !== tabs.activeId() || marking.pageId !== state.pageId) {
    clearReveal();
    return;
  }
  removeFallbackMarks();
  const spot = marking.spots[marking.index]!;
  const current = rangeOf(spot, marking.needle);
  if (canHighlight && HighlightCtor && registry) {
    const others = marking.spots
      .slice(0, 300)
      .filter((_, at) => at !== marking!.index)
      .map((entry) => rangeOf(entry, marking!.needle))
      .filter((range): range is Range => !!range);
    registry.set("noter-reveal-all", new HighlightCtor(...others));
    if (current) registry.set("noter-reveal", new HighlightCtor(current));
    else registry.delete("noter-reveal");
  } else if (current) {
    wrapInMark(current);
  }
  const el = blockEl(spot.blockId);
  if (el) {
    if (scroll) flash(el);
    // Into the middle when the occurrence is out of view (the first one may be far from the block revealed).
    const frame = docHost()?.getBoundingClientRect();
    const box = (current ?? el).getBoundingClientRect();
    if (frame && (box.top < frame.top + 12 || box.bottom > frame.bottom - 12)) el.scrollIntoView({ block: "center" });
  }
  paintChip();
}

/** The fallback where the Custom Highlight API is missing: a `<mark>` that never reaches the file. */
function wrapInMark(range: Range): void {
  try {
    const mark = document.createElement("mark");
    mark.className = "reveal-mark";
    mark.setAttribute("data-reveal", "");
    mark.appendChild(range.extractContents());
    range.insertNode(mark);
    fallbackMarks.push(mark);
  } catch {
    /* a range across elements that cannot be split: the flash shows where */
  }
}

function removeFallbackMarks(): void {
  for (const mark of fallbackMarks) {
    const parent = mark.parentNode;
    if (!parent) continue;
    while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
    parent.removeChild(mark);
    parent.normalize();
  }
  fallbackMarks = [];
}

function step(delta: number): void {
  if (!marking) return;
  const count = marking.spots.length;
  marking.index = (marking.index + delta + count) % count;
  show(true);
}

function paintChip(): void {
  if (!marking || marking.spots.length < 2) {
    chip?.remove();
    chip = null;
    return;
  }
  const label = `${marking.index + 1} of ${marking.spots.length}`;
  if (!chip) {
    const button = (text: string, title: string, run: () => void) =>
      h("button.reveal-chip__btn", { text, title, "aria-label": title, type: "button", onClick: run });
    chip = h(
      "div.reveal-chip",
      { role: "toolbar", "aria-label": "Where it appears" },
      h("span.reveal-chip__count", { "aria-live": "polite" }),
      button("↑", "Previous (Shift Enter)", () => step(-1)),
      button("↓", "Next (Enter)", () => step(1)),
      button("×", "Clear the highlight (Esc)", () => clearReveal()),
    );
    chip.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        step(event.shiftKey ? -1 : 1);
      }
    });
    document.body.appendChild(chip);
  }
  chip.querySelector(".reveal-chip__count")!.textContent = label;
  const frame = docHost()?.getBoundingClientRect();
  if (frame) {
    chip.style.top = `${Math.round(frame.top + 10)}px`;
    chip.style.right = `${Math.round(window.innerWidth - frame.right + 18)}px`;
  }
}

/** Takes every reveal mark and the chip away. */
export function clearReveal(): void {
  marking = null;
  removeFallbackMarks();
  registry?.delete("noter-reveal");
  registry?.delete("noter-reveal-all");
  chip?.remove();
  chip = null;
}

/** Whether marks from a reveal are showing. */
export function revealActive(): boolean {
  return marking !== null;
}

let listening = false;

/**
 * Once: a click outside the chip or Esc clears the marks; any key or
 * input first takes a fallback `<mark>` out of the text, so the editor
 * never reads it (capture phase, ahead of the editor's own handlers).
 */
function listen(): void {
  if (listening) return;
  listening = true;
  document.addEventListener(
    "pointerdown",
    (event) => {
      if (!marking) return;
      if (chip && chip.contains(event.target as Node)) return;
      clearReveal();
    },
    true,
  );
  document.addEventListener(
    "keydown",
    (event) => {
      if (!marking) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        clearReveal();
        return;
      }
      if (chip && chip.contains(event.target as Node)) return;
      removeFallbackMarks();
    },
    true,
  );
  document.addEventListener("beforeinput", () => removeFallbackMarks(), true);
}
