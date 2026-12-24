/**
 * Review comments in the editor: Word's comments margin.
 *
 * The model is shared/comments.ts (threads on a page, anchored by
 * `<span class="cmt" data-c="id">` in the text). This module is the
 * margin on the right of the sheet and everything around it:
 *
 *   - `prepareComments(page)` before the sheet is drawn (re-anchors lost
 *     threads, cleans stray spans), `withComments(sheet, page)` after:
 *     the sheet and the margin side by side, each card aligned with its
 *     words (`stackCards`), a thin connector to the words of the card
 *     under the pointer or in focus;
 *   - adding (`addComment`: the text menu, the format toolbar, Ctrl Alt
 *     M), replying, editing, deleting, resolving, reopening; one undo
 *     step each;
 *   - the anchors' soft highlight is a stylesheet keyed by thread id, so
 *     nothing presentational is ever written into the text: resolved
 *     threads' highlight hidden, the current one stronger;
 *   - keyboard: Ctrl Alt ↓/↑ step through the threads, F6 moves between
 *     the page and the margin; the live region says what happened;
 *   - a narrow document area turns the margin into a slide-over panel;
 *   - the palette group "Comments" and the View menu's entries.
 *
 * Opening a thread from elsewhere ("Go to a comment…") goes through
 * Reveal (docs/PLATFORM.md, service 4) with the thread's block ref and
 * text range.
 */
import {
  addThread,
  commentHtml,
  deleteComment,
  editComment,
  hasCommentSpans,
  initials,
  newComment,
  newThread,
  relativeTime,
  removeThread,
  reopenThread,
  replyTo,
  resolveThread,
  reviewMarkdown,
  stackCards,
  syncAnchors,
  threadCounts,
  threadRange,
  updateThread,
} from "../shared/comments";
import { newId } from "../shared/diagram";
import { refToString, type ItemRef } from "../shared/itemref";
import { markdownToDoc } from "../shared/markdown";
import type { CommentThread, DocPage } from "../shared/types";
import { registerCommand } from "./commands";
import { quickPick } from "./commandpalette";
import { announce, h, menuAt, toast, type MenuEntry } from "./dom";
import { keyLabel } from "./keymap";
import { activeNoteKey } from "./platform";
import { reveal } from "./reveal";
import { settings } from "./settings";
import { begin, commit, currentPage, paint, state, typed } from "./state";
import { exportMarkdownFile } from "./vaultops";

const modKey = navigator.platform.toLowerCase().includes("mac") ? "Cmd" : "Ctrl";

/** Below this width of the document area the margin is a slide-over panel. */
const NARROW = 920;
/** Space between stacked cards. */
const GAP = 8;

/* ------------------------------------------------------------------ *
 * State (the view's own; the threads live in the page)
 * ------------------------------------------------------------------ */

/** The margin hidden from View › Comments (highlights hidden with it). */
let hidden = false;
let showResolved = false;
/** The thread whose first comment is being written; empty until posted. */
let draftId: string | null = null;
/** The thread under the pointer or in focus: aligned exactly, its words stronger. */
let activeId: string | null = null;
/** A reply box open under this thread. */
let replyingId: string | null = null;
/** A comment being edited in place. */
let editing: { threadId: string; commentId: string } | null = null;
/** The slide-over open, in a narrow window. */
let slideOpen = false;
/** Where the caret was before F6 went to the margin. */
let lastField: HTMLElement | null = null;

/** What is drawn now. */
let view: { review: HTMLElement; sheet: HTMLElement; margin: HTMLElement; track: HTMLElement; wire: SVGSVGElement; pageId: string } | null = null;
let resizer: ResizeObserver | null = null;

const author = () => settings().authorName || "Me";
const now = () => new Date().toISOString();
const threadsOf = (page: DocPage) => (page.threads ?? []).filter((thread) => thread.comments.length || thread.id === draftId);
const findThread = (id: string) => currentPage().threads?.find((thread) => thread.id === id) ?? null;

/* ------------------------------------------------------------------ *
 * Drawing
 * ------------------------------------------------------------------ */

/** Before the sheet is drawn: lost anchors found again, strays cleaned (no undo step: a repair). */
export function prepareComments(page: DocPage): void {
  if (draftId && !page.threads?.some((thread) => thread.id === draftId)) draftId = null;
  if (page.threads?.length || hasCommentSpans(page)) syncAnchors(page, { rewrap: true, keep: draftId });
}

/** Whether the margin shows for this page. */
function marginWanted(page: DocPage): boolean {
  return !hidden && threadsOf(page).length > 0;
}

/**
 * The sheet with the comments margin beside it, or the sheet alone when
 * the page has no comments (or they are hidden).
 */
export function withComments(sheet: HTMLElement, page: DocPage): HTMLElement {
  installCss();
  resizer?.disconnect();
  view = null;
  restyle(page);
  if (!marginWanted(page)) return sheet;

  const track = h("div.cmts__track", {});
  const margin = h("aside.cmts", { role: "complementary", "aria-label": "Comments" });
  const wire = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  wire.classList.add("review__wire");
  wire.setAttribute("aria-hidden", "true");
  const review = h("div.review", {}, sheet, margin, wire);
  view = { review, sheet, margin, track, wire, pageId: page.id };
  renderMargin();

  // Heights change as the page is typed in, pictures load, the window
  // narrows: the cards follow.
  resizer = new ResizeObserver(() => requestAnimationFrame(layout));
  resizer.observe(sheet);
  const host = document.getElementById("doc");
  if (host) resizer.observe(host);
  requestAnimationFrame(layout);
  return review;
}

/** Redraws the margin's cards from the page (keeps the sheet). */
function renderMargin(): void {
  if (!view) return;
  const page = currentPage();
  const all = threadsOf(page);
  const open = all.filter((thread) => !thread.resolved);
  const resolved = all.filter((thread) => thread.resolved);
  const { margin, track } = view;
  track.replaceChildren(...open.map(card));

  const head = h(
    "header.cmts__head",
    {},
    h("span.cmts__title", { text: `Comments${open.length ? ` (${open.length})` : ""}` }),
    h("button.cmts__icon", {
      title: "Hide comments",
      "aria-label": "Hide comments",
      text: "×",
      // Narrow: closes the slide-over; otherwise hides the margin.
      onClick: () => (isNarrow() ? closeSlide() : setHidden(true)),
    }),
  );
  const foot = resolved.length
    ? h(
        "div.cmts__resolved",
        {},
        h("button.cmts__group", {
          "aria-expanded": String(showResolved),
          text: `${showResolved ? "▾" : "▸"} Resolved (${resolved.length})`,
          onClick: () => setShowResolved(!showResolved),
        }),
        ...(showResolved ? resolved.map(card) : []),
      )
    : null;
  margin.replaceChildren(head, track, ...(foot ? [foot] : []));
  // The page header's "Comments (n)" follows too.
  const meta = view.sheet.querySelector(".sheet__meta");
  const fresh = commentsButton(page);
  const old = meta?.querySelector(".sheet__comments");
  if (old && fresh) old.replaceWith(fresh);
  else if (old) old.remove();
  else if (fresh) meta?.append(fresh);
  view.review.classList.toggle("review--slide-open", slideOpen);
  requestAnimationFrame(layout);
}

/** One thread as a card. */
function card(thread: CommentThread): HTMLElement {
  const quote = thread.anchor.quote.replace(/\s+/g, " ").trim();
  const first = thread.comments[0];
  const el = h("article.cmt-card", {
    class: [thread.resolved ? "cmt-card--resolved" : "", thread.orphaned ? "cmt-card--orphan" : "", thread.id === activeId ? "cmt-card--on" : ""]
      .filter(Boolean)
      .join(" "),
    tabindex: "0",
    dataset: { thread: thread.id },
    "aria-label": first ? `Comment by ${first.author} on “${quote}”` : `New comment on “${quote}”`,
  });
  if (thread.orphaned) {
    el.append(h("div.cmt-card__orphan", { text: quote ? `The text this was on is gone: “${clip(quote, 60)}”` : "Not about any text on this page" }));
  } else if (thread.resolved) {
    el.append(h("div.cmt-card__quote", { text: `“${clip(quote, 80)}”` }));
  }

  if (!thread.comments.length) {
    // The draft: a box to write the first comment in.
    el.append(person(author()), composer(thread.id, "Comment", (text) => postFirst(thread.id, text), () => discardDraft()));
  }
  for (const comment of thread.comments) {
    const isEditing = editing?.threadId === thread.id && editing.commentId === comment.id;
    el.append(
      h(
        "div.cmt-c",
        {},
        h(
          "div.cmt-c__head",
          {},
          avatar(comment.author),
          h("span.cmt-c__name", { text: comment.author }),
          h("time.cmt-c__time", {
            datetime: comment.at,
            title: new Date(comment.at).toLocaleString() + (comment.edited ? ` (edited ${new Date(comment.edited).toLocaleString()})` : ""),
            text: relativeTime(comment.at) + (comment.edited ? " · edited" : ""),
          }),
          h("button.cmts__icon.cmt-c__more", {
            title: "More",
            "aria-label": "More actions for this comment",
            "aria-haspopup": "menu",
            text: "…",
            onClick: (event: MouseEvent) => {
              event.stopPropagation();
              const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
              menuAt(box.left, box.bottom + 2, commentMenu(thread, comment.id));
            },
          }),
        ),
        isEditing
          ? composer(thread.id, "Save", (text) => saveEdit(thread.id, comment.id, text), () => stopEditing(), comment.text)
          : h("div.cmt-c__text", { html: commentHtml(comment.text) }),
      ),
    );
  }

  if (thread.comments.length) {
    if (replyingId === thread.id) {
      el.append(composer(thread.id, "Reply", (text) => postReply(thread.id, text), () => stopReplying()));
    } else {
      el.append(
        h(
          "footer.cmt-card__foot",
          {},
          thread.resolved
            ? h("span.cmt-card__by", { text: thread.resolved.by ? `Resolved by ${thread.resolved.by}` : "Resolved" })
            : h("button.cmt-card__btn", { text: "Reply", onClick: () => startReplying(thread.id) }),
          thread.resolved
            ? h("button.cmt-card__btn", { text: "Reopen", onClick: () => reopen(thread.id) })
            : h("button.cmt-card__btn.cmt-card__resolve", {
                title: "Resolve: done with this thread",
                html: `<span aria-hidden="true">✓</span> Resolve`,
                onClick: () => resolve(thread.id),
              }),
        ),
      );
    }
  }

  el.addEventListener("mouseenter", () => setActive(thread.id, false));
  el.addEventListener("mouseleave", () => {
    if (!el.contains(document.activeElement)) setActive(null, false);
  });
  el.addEventListener("focusin", () => setActive(thread.id, false));
  el.addEventListener("click", (event) => {
    if ((event.target as HTMLElement).closest("button, textarea, a")) return;
    showText(thread.id);
  });
  el.addEventListener("keydown", (event) => {
    if (event.target !== el) return;
    if (event.key === "Enter") {
      event.preventDefault();
      showText(thread.id);
    }
  });
  return el;
}

function clip(text: string, length: number): string {
  return text.length > length ? `${text.slice(0, length - 1).trim()}…` : text;
}

/** The round initials avatar, its colour from the name. */
function avatar(name: string): HTMLElement {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return h("span.cmt-av", { text: initials(name), style: { "--av-hue": String(hash % 360) }, "aria-hidden": "true" });
}

function person(name: string): HTMLElement {
  return h("div.cmt-c__head", {}, avatar(name), h("span.cmt-c__name", { text: name }));
}

/** A text box with its two buttons: Ctrl Enter sends, Esc cancels. */
function composer(threadId: string, verb: string, send: (text: string) => void, cancel: () => void, initial = ""): HTMLElement {
  const box = h("textarea.cmt-input", {
    rows: "2",
    placeholder: verb === "Reply" ? "Reply…" : "Add a comment…",
    "aria-label": verb === "Reply" ? "Reply" : verb === "Save" ? "Edit the comment" : "Comment",
  }) as HTMLTextAreaElement;
  box.value = initial;
  const fit = () => {
    box.style.height = "auto";
    box.style.height = `${Math.min(220, box.scrollHeight + 2)}px`;
    requestAnimationFrame(layout);
  };
  const go = () => {
    const text = box.value.trim();
    if (text) send(text);
  };
  box.addEventListener("input", fit);
  box.addEventListener("keydown", (event) => {
    event.stopPropagation();
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      go();
    } else if (event.key === "Escape") {
      event.preventDefault();
      cancel();
    }
  });
  const wrap = h(
    "div.cmt-compose",
    { dataset: { composer: threadId } },
    box,
    h(
      "div.cmt-compose__row",
      {},
      h("span.cmt-compose__hint", { text: `${modKey} Enter` }),
      h("button.cmt-card__btn", { text: "Cancel", onMouseDown: (event: MouseEvent) => event.preventDefault(), onClick: cancel }),
      h("button.cmt-card__btn.cmt-card__primary", { text: verb, onMouseDown: (event: MouseEvent) => event.preventDefault(), onClick: go }),
    ),
  );
  // An empty draft goes away when focus leaves its card (Word does the same).
  if (threadId === draftId) {
    wrap.addEventListener("focusout", () =>
      setTimeout(() => {
        const inside = wrap.closest(".cmt-card")?.contains(document.activeElement);
        if (!inside && draftId === threadId && !box.value.trim()) discardDraft();
      }, 120),
    );
  }
  requestAnimationFrame(fit);
  return wrap;
}

function commentMenu(thread: CommentThread, commentId: string): MenuEntry[] {
  const isFirst = thread.comments[0]?.id === commentId;
  return [
    { label: "Edit", run: () => startEditing(thread.id, commentId) },
    { label: "Copy link", run: () => void copyLink(thread) },
    { separator: true },
    {
      label: isFirst ? "Delete the thread" : "Delete",
      className: "danger",
      run: () => (isFirst ? deleteWholeThread(thread.id) : removeComment(thread.id, commentId)),
    },
  ];
}

/* ------------------------------------------------------------------ *
 * Layout: cards beside their words, a connector to the active one
 * ------------------------------------------------------------------ */

/** The (first piece of the) span of a thread on the sheet. */
function spanOf(id: string): HTMLElement | null {
  return view?.sheet.querySelector<HTMLElement>(`span.cmt[data-c="${CSS.escape(id)}"]`) ?? null;
}

/**
 * From the area's own width, not what its scrollbar leaves of it: the margin
 * makes the text taller, which can bring the scrollbar, and a width that
 * answered to that would fold and unfold the margin for ever.
 */
function isNarrow(): boolean {
  return (document.getElementById("doc")?.offsetWidth ?? 1200) < NARROW;
}

function layout(): void {
  if (!view || !view.review.isConnected) return;
  const { review, track, wire } = view;
  const narrow = isNarrow();
  review.classList.toggle("review--narrow", narrow);
  review.classList.toggle("review--slide-open", narrow && slideOpen);
  const cards = [...track.querySelectorAll<HTMLElement>(":scope > .cmt-card")];
  if (narrow) {
    for (const el of cards) el.style.top = "";
    track.style.height = "";
    wire.replaceChildren();
    wire.setAttribute("width", "0");
    wire.setAttribute("height", "0");
    return;
  }
  const base = track.getBoundingClientRect().top;
  const anchors = cards.map((el) => {
    const span = spanOf(el.dataset.thread!);
    return span ? Math.max(0, span.getBoundingClientRect().top - base - 6) : 0;
  });
  const heights = cards.map((el) => el.offsetHeight);
  const focus = cards.findIndex((el) => el.dataset.thread === activeId);
  const tops = stackCards(anchors, heights, GAP, focus === -1 ? null : focus);
  cards.forEach((el, index) => (el.style.top = `${tops[index]}px`));
  track.style.height = `${Math.max(0, ...tops.map((top, index) => top + heights[index]!))}px`;
  drawWire();
}

/** The thin line from the active thread's words to its card. */
function drawWire(): void {
  if (!view) return;
  const { review, sheet, wire, track } = view;
  wire.replaceChildren();
  if (!activeId || isNarrow()) return;
  const span = spanOf(activeId);
  const cardEl = track.querySelector<HTMLElement>(`.cmt-card[data-thread="${CSS.escape(activeId)}"]`);
  if (!span || !cardEl) return;
  const origin = review.getBoundingClientRect();
  const rects = span.getClientRects();
  const last = rects[rects.length - 1] ?? span.getBoundingClientRect();
  const page = sheet.getBoundingClientRect();
  const box = cardEl.getBoundingClientRect();
  const x1 = last.right - origin.left;
  const y1 = last.bottom - origin.top;
  const x2 = page.right - origin.left;
  const x3 = box.left - origin.left;
  const y3 = box.top - origin.top + 16;
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", `M${x1},${y1} H${x2} L${x3},${y3}`);
  wire.setAttribute("width", String(origin.width));
  wire.setAttribute("height", String(origin.height));
  wire.append(path);
}

/* ------------------------------------------------------------------ *
 * Highlights: a stylesheet keyed by thread id, never the text itself
 * ------------------------------------------------------------------ */

function restyle(page: DocPage = currentPage()): void {
  let style = document.getElementById("cmt-dyn") as HTMLStyleElement | null;
  if (!style) {
    style = h("style", { id: "cmt-dyn" }) as HTMLStyleElement;
    document.head.append(style);
  }
  const rules: string[] = [];
  const off = (id: string) => `#doc span.cmt[data-c="${CSS.escape(id)}"]`;
  if (hidden) rules.push(`#doc span.cmt { background: none; border-bottom-color: transparent; }`);
  for (const thread of page.threads ?? []) {
    if (thread.resolved) rules.push(`${off(thread.id)} { background: none; border-bottom-color: transparent; }`);
  }
  if (activeId && !hidden) rules.push(`${off(activeId)} { background: var(--cmt-hl-on); border-bottom-color: var(--cmt-line-on); }`);
  style.textContent = rules.join("\n");
}

function setActive(id: string | null, scroll: boolean): void {
  if (activeId === id && !scroll) return;
  activeId = id;
  restyle();
  for (const el of view?.margin.querySelectorAll<HTMLElement>(".cmt-card") ?? []) {
    el.classList.toggle("cmt-card--on", el.dataset.thread === id);
  }
  layout();
}

/** Scrolls to a thread's words and flashes them. */
function showText(id: string): void {
  setActive(id, true);
  const span = spanOf(id);
  if (!span) return;
  span.scrollIntoView({ block: "center", behavior: "smooth" });
  const style = document.getElementById("cmt-dyn");
  if (!style) return;
  const flash = `\n#doc span.cmt[data-c="${CSS.escape(id)}"] { animation: cmt-flash 0.9s ease-out 2; }`;
  style.textContent += flash;
  setTimeout(() => restyle(), 1900);
}

/** Brings a card into view (and focus), opening the slide-over in a narrow window. */
function focusCard(id: string, focusInput = false): void {
  if (isNarrow()) {
    slideOpen = true;
    view?.review.classList.add("review--slide-open");
  }
  requestAnimationFrame(() => {
    const el = view?.margin.querySelector<HTMLElement>(`.cmt-card[data-thread="${CSS.escape(id)}"]`);
    if (!el) return;
    const input = focusInput ? el.querySelector<HTMLTextAreaElement>("textarea") : null;
    (input ?? el).focus({ preventScroll: true });
    el.scrollIntoView({ block: "nearest" });
  });
}

/* ------------------------------------------------------------------ *
 * Adding
 * ------------------------------------------------------------------ */

/** The editable field and block a selection is in, when it can take a comment. */
function selectionSite(): { field: HTMLElement; blockId: string; range: Range } | null {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
  const range = selection.getRangeAt(0);
  const node = range.commonAncestorContainer;
  const start = node instanceof Element ? node : node.parentElement;
  const field = start?.closest<HTMLElement>(".rt[contenteditable]");
  const block = field?.closest<HTMLElement>(".sheet__blocks [data-block]");
  if (!field || !block?.dataset.block || !range.toString().trim()) return null;
  return { field, blockId: block.dataset.block, range };
}

/** Whether "Add comment" can run on the current selection. */
export function canComment(): boolean {
  return !!selectionSite();
}

/**
 * Wraps the selected words in a comment span, in the DOM; the field's
 * own input handler writes it to the model. Each text node gets its own
 * piece, so the markup stays well nested.
 */
function wrapSelection(field: HTMLElement, range: Range, id: string): void {
  const walker = document.createTreeWalker(field, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (range.intersectsNode(node)) nodes.push(node as Text);
  }
  for (const node of nodes) {
    const from = node === range.startContainer ? range.startOffset : 0;
    const to = node === range.endContainer ? range.endOffset : node.length;
    if (to <= from) continue;
    let piece = node;
    if (from > 0) piece = piece.splitText(from);
    if (to - from < piece.length) piece.splitText(to - from);
    const span = document.createElement("span");
    span.className = "cmt";
    span.dataset.c = id;
    piece.replaceWith(span);
    span.append(piece);
  }
}

/** Starts a comment on the selected words: Ctrl Alt M, the text menu, the toolbar. */
export function addComment(): void {
  const site = selectionSite();
  if (!site) {
    toast("Select some words in a block to comment on them.", "info");
    return;
  }
  if (draftId) discardDraft(false);
  const id = newId("cm");
  wrapSelection(site.field, site.range, id);
  window.getSelection()?.removeAllRanges();
  // The field's input handler writes the span to the model (no undo step
  // yet: the step is the posted comment).
  site.field.dispatchEvent(new Event("input"));
  const page = currentPage();
  page.threads = addThread(page.threads ?? [], newThread(id, { blockId: site.blockId, field: 0, start: 0, end: 0, quote: "" }));
  draftId = id;
  activeId = id;
  hidden = false;
  syncAnchors(page, { keep: id });
  typed();
  paint("doc");
  focusCard(id, true);
}

function postFirst(id: string, text: string): void {
  begin();
  updateThread(currentPage(), id, (thread) => replyTo(thread, newComment(newId("c"), author(), text, now())));
  draftId = null;
  commit("chrome");
  renderMargin();
  focusCard(id);
  announce("Comment added.");
}

/** Drops the empty draft and its span. */
function discardDraft(repaint = true): void {
  if (!draftId) return;
  const id = draftId;
  draftId = null;
  if (activeId === id) activeId = null;
  // Unwrapped in the live text first: a field's own blur handler writes
  // its DOM back, and must not bring the span with it.
  const fields = new Set<HTMLElement>();
  for (const span of document.querySelectorAll<HTMLElement>(`#doc span.cmt[data-c="${CSS.escape(id)}"]`)) {
    const field = span.closest<HTMLElement>(".rt");
    if (field) fields.add(field);
    span.replaceWith(...span.childNodes);
  }
  for (const field of fields) {
    field.normalize();
    field.dispatchEvent(new Event("input"));
  }
  removeThread(currentPage(), id);
  typed();
  if (!repaint) return;
  if (view && marginWanted(currentPage())) {
    restyle();
    renderMargin();
  } else paint("doc");
}

/* ------------------------------------------------------------------ *
 * Replying, editing, deleting, resolving
 * ------------------------------------------------------------------ */

function startReplying(id: string): void {
  replyingId = id;
  editing = null;
  renderMargin();
  focusCard(id, true);
}

function stopReplying(): void {
  const id = replyingId;
  replyingId = null;
  renderMargin();
  if (id) focusCard(id);
}

function postReply(id: string, text: string): void {
  begin();
  updateThread(currentPage(), id, (thread) => replyTo(thread, newComment(newId("c"), author(), text, now())));
  replyingId = null;
  commit("chrome");
  renderMargin();
  focusCard(id);
  announce("Reply added.");
}

function startEditing(threadId: string, commentId: string): void {
  editing = { threadId, commentId };
  replyingId = null;
  renderMargin();
  focusCard(threadId, true);
}

function stopEditing(): void {
  const id = editing?.threadId;
  editing = null;
  renderMargin();
  if (id) focusCard(id);
}

function saveEdit(threadId: string, commentId: string, text: string): void {
  begin();
  updateThread(currentPage(), threadId, (thread) => editComment(thread, commentId, text, now()));
  editing = null;
  commit("chrome");
  renderMargin();
  focusCard(threadId);
}

function removeComment(threadId: string, commentId: string): void {
  begin();
  updateThread(currentPage(), threadId, (thread) => deleteComment(thread, commentId));
  commit("doc");
  announce("Comment deleted.");
}

function deleteWholeThread(id: string): void {
  begin();
  removeThread(currentPage(), id);
  if (activeId === id) activeId = null;
  commit("doc");
  announce("Comment thread deleted.");
}

function resolve(id: string): void {
  begin();
  updateThread(currentPage(), id, (thread) => resolveThread(thread, author(), now()));
  if (activeId === id) activeId = null;
  replyingId = null;
  commit("chrome");
  restyle();
  renderMargin();
  announce("Comment resolved.");
}

function reopen(id: string): void {
  begin();
  updateThread(currentPage(), id, reopenThread);
  commit("chrome");
  restyle();
  renderMargin();
  focusCard(id);
  announce("Comment reopened.");
}

function resolveAll(): void {
  const open = (currentPage().threads ?? []).filter((thread) => !thread.resolved && thread.comments.length);
  if (!open.length) {
    toast("No open comments on this page.", "info");
    return;
  }
  begin();
  const page = currentPage();
  for (const thread of open) updateThread(page, thread.id, (entry) => resolveThread(entry, author(), now()));
  activeId = null;
  commit("doc");
  announce(`${open.length} comment${open.length === 1 ? "" : "s"} resolved.`);
}

/* ------------------------------------------------------------------ *
 * Moving around
 * ------------------------------------------------------------------ */

/** Ctrl Alt ↓ / ↑: the next or previous open thread on the page. */
export function stepComment(delta: 1 | -1): void {
  const open = (currentPage().threads ?? []).filter((thread) => !thread.resolved && thread.comments.length);
  if (!open.length) {
    toast("No comments on this page.", "info");
    return;
  }
  if (hidden) setHidden(false);
  const at = open.findIndex((thread) => thread.id === activeId);
  const next = open[(at === -1 ? (delta === 1 ? 0 : open.length - 1) : at + delta + open.length) % open.length]!;
  showText(next.id);
  focusCard(next.id);
}

/** F6: between the page and the margin. */
function toggleFocus(): boolean {
  if (!view) return false;
  const inMargin = view.margin.contains(document.activeElement);
  if (inMargin) {
    const back = lastField?.isConnected ? lastField : (activeId ? spanOf(activeId)?.closest<HTMLElement>(".rt") : null);
    (back ?? view.sheet.querySelector<HTMLElement>(".rt"))?.focus();
    return true;
  }
  const field = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>(".rt");
  if (field) lastField = field;
  const target = activeId ?? view.track.querySelector<HTMLElement>(".cmt-card")?.dataset.thread ?? null;
  if (target) focusCard(target);
  else view.margin.querySelector<HTMLElement>("button")?.focus();
  return true;
}

/** Closes the narrow window's slide-over, focus back on the page. */
function closeSlide(): void {
  slideOpen = false;
  layout();
  (lastField?.isConnected ? lastField : view?.sheet.querySelector<HTMLElement>(".rt"))?.focus();
}

export function setHidden(on: boolean): void {
  hidden = on;
  if (on) slideOpen = false;
  paint("doc");
}

function setShowResolved(on: boolean): void {
  showResolved = on;
  if (on) hidden = false;
  if (view) renderMargin();
  else paint("doc");
}

/** The page header's "Comments (n)" button: shows or hides the margin (the slide-over, when narrow). */
export function commentsButton(page: DocPage): HTMLElement | null {
  const { open, resolved } = threadCounts(page);
  if (!open && !resolved) return null;
  return h("button.sheet__comments", {
    title: "Show or hide the comments",
    "aria-pressed": String(!hidden),
    text: `Comments (${open})`,
    onClick: () => {
      if (isNarrow() && view) {
        slideOpen = !slideOpen;
        layout();
        if (slideOpen) (view.margin.querySelector<HTMLElement>(".cmt-card") ?? view.margin.querySelector<HTMLElement>("button"))?.focus();
        return;
      }
      setHidden(!hidden);
    },
  });
}

/* ------------------------------------------------------------------ *
 * Links and export
 * ------------------------------------------------------------------ */

/** A thread's ItemRef: its block, with the range of its words. */
function threadRef(page: DocPage, thread: CommentThread): ItemRef {
  const where = threadRange(page, thread);
  return {
    kind: "block",
    note: activeNoteKey(),
    pageId: page.id,
    blockId: where?.blockId ?? thread.anchor.blockId,
    ...(where ? { range: where.range } : {}),
  };
}

async function copyLink(thread: CommentThread): Promise<void> {
  try {
    await navigator.clipboard.writeText(refToString(threadRef(currentPage(), thread)));
    toast("Link to the comment copied", "ok");
  } catch {
    toast("The clipboard is not available", "error");
  }
}

/** Every thread of the note, to pick one and go there through Reveal. */
async function goToComment(): Promise<void> {
  const items = state.doc.pages.flatMap((page) =>
    (page.threads ?? [])
      .filter((thread) => thread.comments.length)
      .map((thread) => ({
        label: `${thread.comments[0]!.author}: ${clip(thread.comments[0]!.text.replace(/\s+/g, " "), 70)}`,
        hint: `${page.title || "Untitled page"} · “${clip(thread.anchor.quote.replace(/\s+/g, " "), 40)}”${thread.resolved ? " · resolved" : ""}`,
        value: thread.id,
        found: { page, thread },
      })),
  );
  if (!items.length) {
    toast("This note has no comments.", "info");
    return;
  }
  const id = await quickPick("Go to a comment", items.map(({ found: _found, ...item }) => item));
  const picked = items.find((item) => item.value === id)?.found;
  if (!picked) return;
  const where = threadRange(picked.page, picked.thread);
  if (picked.thread.resolved) showResolved = true;
  hidden = false;
  const ok = await reveal(threadRef(picked.page, picked.thread), where ? { highlight: where.range } : {});
  if (ok) {
    activeId = picked.thread.id;
    paint("doc");
    focusCard(picked.thread.id);
  }
}

/**
 * Brings the comments margin forward at a page's threads (anchored to
 * `blockId`, else the page's first): what Find in notes does
 * after Reveal has opened the page, so a hit in a comment shows the
 * comment, not only the words it is on. `matching` picks the thread
 * whose remarks hold that text, when given.
 */
export function showThreadsAt(pageId: string, blockId: string | null, matching?: string): boolean {
  const page = state.doc.pages.find((entry) => entry.id === pageId);
  const threads = (page?.threads ?? []).filter((thread) => thread.comments.length);
  if (!threads.length) return false;
  const needle = matching?.toLowerCase();
  const holds = (thread: CommentThread) => !needle || thread.comments.some((comment) => comment.text.toLowerCase().includes(needle));
  const thread =
    threads.find((entry) => (!blockId || entry.anchor.blockId === blockId) && holds(entry)) ??
    threads.find((entry) => !blockId || entry.anchor.blockId === blockId) ??
    threads[0]!;
  if (thread.resolved) showResolved = true;
  hidden = false;
  activeId = thread.id;
  paint("doc");
  focusCard(thread.id);
  return true;
}

function copyMarkdown(): void {
  const markdown = reviewMarkdown(state.doc);
  void navigator.clipboard
    .writeText(markdown)
    .then(() => toast("Comments copied as Markdown", "ok"))
    .catch(() => toast("The clipboard is not available", "error"));
}

function exportMarkdown(): void {
  if (!state.doc.pages.some((page) => page.threads?.some((thread) => thread.comments.length))) {
    toast("This note has no comments.", "info");
    return;
  }
  const title = `${state.doc.title || "Note"} - comments`;
  void exportMarkdownFile(markdownToDoc(reviewMarkdown(state.doc), title));
}

/* ------------------------------------------------------------------ *
 * Menus, palette, keys
 * ------------------------------------------------------------------ */

const hasThreads = () => threadsOf(currentPage()).length > 0;

/** View › Comments. */
export function commentsViewEntries(): MenuEntry[] {
  return [
    { group: "Comments" },
    { label: "Show comments", className: !hidden ? "on" : "", disabled: !hasThreads(), run: () => setHidden(!hidden) },
    { label: "Show resolved comments", className: showResolved ? "on" : "", disabled: !threadCounts(currentPage()).resolved, run: () => setShowResolved(!showResolved) },
    { separator: true },
    { label: "Next comment", shortcut: keyLabel("comments.next"), disabled: !hasThreads(), run: () => stepComment(1) },
    { label: "Previous comment", shortcut: keyLabel("comments.previous"), disabled: !hasThreads(), run: () => stepComment(-1) },
  ];
}

function onKey(event: KeyboardEvent): void {
  const mod = event.ctrlKey || event.metaKey;
  if (event.key === "F6" && !mod && !event.altKey && view && document.getElementById("doc")?.contains(document.activeElement ?? null)) {
    if (toggleFocus()) event.preventDefault();
    return;
  }
  if (event.key === "Escape" && slideOpen && isNarrow() && view?.margin.contains(document.activeElement) && !(document.activeElement instanceof HTMLTextAreaElement)) {
    event.preventDefault();
    closeSlide();
    return;
  }
  if (!mod || !event.altKey || event.shiftKey) return;
  if (event.key.toLowerCase() === "m" || event.code === "KeyM") {
    if (!selectionSite()) return;
    event.preventDefault();
    event.stopPropagation();
    addComment();
  } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && hasThreads() && !document.querySelector("#studio:not([hidden]), #planner:not([hidden])")) {
    event.preventDefault();
    event.stopPropagation();
    stepComment(event.key === "ArrowDown" ? 1 : -1);
  }
}

/** Clicking highlighted words brings their card forward (the caret stays in the text). */
function onClick(event: MouseEvent): void {
  const span = (event.target as HTMLElement).closest?.<HTMLElement>("#doc span.cmt[data-c]");
  const id = span?.dataset.c;
  if (!id) return;
  const thread = findThread(id);
  if (!thread || thread.resolved || hidden) return;
  setActive(id, false);
  if (isNarrow()) {
    slideOpen = true;
    layout();
  }
}

let typingTimer = 0;

/** While typing: anchors follow their spans, a span typed away turns its card orphaned. */
function onInput(event: Event): void {
  if (!view || !(event.target as HTMLElement).closest?.(".sheet")) return;
  clearTimeout(typingTimer);
  typingTimer = window.setTimeout(() => {
    const page = currentPage();
    if (page.id !== view?.pageId) return;
    const before = JSON.stringify(page.threads ?? []);
    syncAnchors(page, { keep: draftId });
    const busy = view.margin.contains(document.activeElement);
    if (JSON.stringify(page.threads ?? []) !== before && !busy) renderMargin();
    else layout();
  }, 200);
}

let installed = false;

/** Keys, clicks and the palette group: once, at start-up. */
export function installComments(): void {
  if (installed) return;
  installed = true;
  installCss();
  window.addEventListener("keydown", onKey, true);
  document.addEventListener("click", onClick);
  document.addEventListener("input", onInput, true);
  window.addEventListener("resize", () => requestAnimationFrame(layout));

  const category = "Comments";
  const commands = [
    { id: "comments.add", title: "Add comment", shortcut: `${modKey} Alt M`, when: canComment, run: addComment, keywords: "review note remark annotate" },
    { id: "comments.next", title: "Next comment", shortcut: `${modKey} Alt ↓`, when: hasThreads, run: () => stepComment(1) },
    { id: "comments.previous", title: "Previous comment", shortcut: `${modKey} Alt ↑`, when: hasThreads, run: () => stepComment(-1) },
    {
      id: "comments.show-resolved",
      title: "Show resolved comments",
      when: () => threadCounts(currentPage()).resolved > 0,
      run: () => setShowResolved(!showResolved),
    },
    { id: "comments.toggle", title: "Show or hide comments", when: hasThreads, run: () => setHidden(!hidden) },
    { id: "comments.resolve-all", title: "Resolve all on this page", when: () => threadCounts(currentPage()).open > 0, run: resolveAll },
    { id: "comments.go-to", title: "Go to a comment…", run: () => void goToComment(), keywords: "find review thread" },
    { id: "comments.export", title: "Export comments as Markdown…", run: exportMarkdown, keywords: "review save md" },
    { id: "comments.copy", title: "Copy comments as Markdown", run: copyMarkdown, keywords: "review clipboard md" },
  ];
  for (const command of commands) registerCommand({ category, ...command });
}

/* ------------------------------------------------------------------ *
 * Styles (the view's; the saved file draws an anchor as a plain span)
 * ------------------------------------------------------------------ */

function installCss(): void {
  if (document.getElementById("cmt-css")) return;
  document.head.append(h("style", { id: "cmt-css", text: CSS_TEXT }));
}

const CSS_TEXT = `
:root {
  --cmt-hl: rgba(250, 204, 21, 0.28);
  --cmt-line: rgba(217, 119, 6, 0.55);
  --cmt-hl-on: rgba(250, 176, 5, 0.5);
  --cmt-line-on: rgba(217, 119, 6, 0.95);
  --cmt-w: 300px;
}
#doc span.cmt {
  background: var(--cmt-hl);
  border-bottom: 2px solid var(--cmt-line);
  border-radius: 2px;
  box-decoration-break: clone;
  -webkit-box-decoration-break: clone;
  cursor: pointer;
  transition: background var(--speed, 120ms) ease;
}
@keyframes cmt-flash {
  0%, 100% { background: var(--cmt-hl-on); }
  50% { background: rgba(250, 140, 0, 0.85); }
}

.review {
  position: relative;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  gap: 18px;
  min-height: 100%;
}
.review > .sheet { flex: 1 1 auto; min-width: 0; margin: 0; }
body.page-paper .review > .sheet { max-width: 880px; }
body.page-paper .review > .sheet.sheet--landscape { max-width: 1244px; }
.review__wire {
  position: absolute;
  inset: 0;
  pointer-events: none;
  overflow: visible;
  z-index: 2;
}
.review__wire path {
  fill: none;
  stroke: var(--cmt-line-on);
  stroke-width: 1;
  stroke-dasharray: 3 3;
}

.cmts {
  flex: 0 0 var(--cmt-w);
  width: var(--cmt-w);
  align-self: stretch;
  position: relative;
  padding: 12px 12px 40px 0;
  font-family: var(--sans);
  font-size: 13px;
  line-height: 1.45;
  color: var(--text);
}
body:not(.page-paper) .cmts { background: var(--paper); border-left: 1px solid var(--ink-line); padding-left: 12px; }
body:not(.page-paper) .review { gap: 0; }
.cmts__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 26px;
  margin-bottom: 8px;
  color: var(--muted);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.02em;
  text-transform: uppercase;
}
body:not(.page-paper) .cmts__head { color: var(--ink-dim); }
.cmts__icon {
  border: 0;
  background: none;
  color: inherit;
  width: 24px;
  height: 24px;
  border-radius: var(--radius);
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
}
.cmts__icon:hover { background: var(--hover); color: var(--text); }
.cmts__track { position: relative; min-height: 1px; }
.cmts__track > .cmt-card { position: absolute; left: 0; right: 0; }

.cmt-card {
  background: var(--raised);
  border: 1px solid var(--line);
  border-radius: var(--radius-lg, 10px);
  box-shadow: var(--shadow-sm);
  padding: 10px 12px;
  transition: top 160ms ease, box-shadow 120ms ease, border-color 120ms ease;
  outline: none;
}
body:not(.page-paper) .cmt-card { background: var(--paper); color: var(--ink); border-color: var(--ink-line); }
.cmt-card:hover { border-color: var(--cmt-line); }
.cmt-card--on, .cmt-card:focus-within, .cmt-card:focus-visible {
  border-color: var(--cmt-line-on);
  box-shadow: 0 0 0 1px var(--cmt-line-on), var(--shadow-sm);
  z-index: 3;
}
.cmt-card--orphan { border-style: dashed; }
.cmt-card--resolved { opacity: 0.78; margin-top: 8px; }
.cmt-card__orphan, .cmt-card__quote {
  font-size: 12px;
  color: var(--muted);
  font-style: italic;
  margin-bottom: 6px;
}
.cmt-c + .cmt-c { margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--line-soft); }
body:not(.page-paper) .cmt-c + .cmt-c { border-top-color: var(--ink-line); }
.cmt-c__head { display: flex; align-items: center; gap: 7px; min-width: 0; }
.cmt-av {
  flex: none;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  display: inline-grid;
  place-items: center;
  font-size: 11px;
  font-weight: 700;
  color: #fff;
  background: hsl(var(--av-hue, 220) 55% 46%);
}
.cmt-c__name { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cmt-c__time { color: var(--muted); font-size: 11.5px; white-space: nowrap; }
body:not(.page-paper) .cmt-c__time { color: var(--ink-dim); }
.cmt-c__more { margin-left: auto; opacity: 0; }
.cmt-card:hover .cmt-c__more, .cmt-card:focus-within .cmt-c__more, .cmt-c__more:focus-visible { opacity: 1; }
.cmt-c__text { margin: 5px 0 0 31px; overflow-wrap: anywhere; }
.cmt-c__text code { font-family: var(--mono); font-size: 0.92em; background: var(--hover); padding: 0 3px; border-radius: 3px; }
.cmt-card__foot { display: flex; justify-content: space-between; align-items: center; margin: 8px 0 0 31px; gap: 6px; }
.cmt-card__by { color: var(--muted); font-size: 12px; }
.cmt-card__btn {
  border: 1px solid transparent;
  background: none;
  color: var(--accent);
  font: inherit;
  font-size: 12.5px;
  padding: 2px 8px;
  border-radius: var(--radius);
  cursor: pointer;
}
.cmt-card__btn:hover { background: var(--accent-soft); }
.cmt-card__resolve { color: var(--ok); }
.cmt-card__primary { background: var(--accent); color: var(--accent-ink); }
.cmt-card__primary:hover { background: var(--accent); filter: brightness(1.08); }
.cmt-compose { margin: 8px 0 0; }
.cmt-input {
  width: 100%;
  box-sizing: border-box;
  resize: none;
  min-height: 52px;
  font: inherit;
  color: inherit;
  background: var(--bg);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  padding: 6px 8px;
}
body:not(.page-paper) .cmt-input { background: var(--paper); border-color: var(--ink-line); }
.cmt-input:focus { outline: none; border-color: var(--accent); box-shadow: var(--focus-ring); }
.cmt-compose__row { display: flex; justify-content: flex-end; align-items: center; gap: 4px; margin-top: 6px; }
.cmt-compose__hint { margin-right: auto; color: var(--muted); font-size: 11px; }
.cmts__resolved { margin-top: 14px; }
.cmts__group {
  border: 0;
  background: none;
  color: var(--muted);
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  padding: 4px 0;
  cursor: pointer;
}
.cmts__group:hover { color: var(--text); }

.sheet__comments {
  margin-left: 10px;
  border: 1px solid var(--cmt-line);
  background: var(--cmt-hl);
  color: var(--ink);
  border-radius: 999px;
  font: inherit;
  font-size: 12px;
  padding: 0 9px;
  cursor: pointer;
}
.sheet__comments[aria-pressed="false"] { background: none; }

/* A narrow document area: the margin slides over the page from the right. */
.review--narrow { display: block; }
body .review--narrow > .cmts {
  position: fixed;
  top: calc(var(--titlebar-h) + var(--tabbar-h) + 8px);
  bottom: calc(var(--status-h) + 8px);
  right: 8px;
  width: min(var(--cmt-w), calc(100vw - 32px));
  overflow-y: auto;
  padding: 10px 12px;
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: var(--radius-lg, 10px);
  box-shadow: var(--shadow-lg);
  transform: translateX(calc(100% + 16px));
  visibility: hidden;
  transition: transform 180ms ease, visibility 0s linear 180ms;
  z-index: 40;
}
body .review--narrow.review--slide-open > .cmts { transform: none; visibility: visible; transition: transform 180ms ease; }
.review--narrow .cmts__track > .cmt-card { position: static; margin-bottom: 8px; }
body .review--narrow .cmt-card { background: var(--raised); color: var(--text); border-color: var(--line); }
body .review--narrow .cmt-input { background: var(--bg); border-color: var(--line); }
body .review--narrow .cmt-c + .cmt-c { border-top-color: var(--line-soft); }
`;
