/**
 * The comments margin (commentsview.ts), driven through the booted app:
 * a page with threads anchored in its text, the margin's cards, their
 * buttons and menus, the keys (Ctrl Alt M / ↓ / ↑, F6, Escape), the
 * commands of the "Comments" group and the View menu's entries.
 *
 * happy-dom lays nothing out: #doc is 0 px wide, which is the narrow
 * (slide-over) layout. `wide()` gives #doc a desktop width for the
 * side-by-side margin.
 */
import { afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { $, $$, backend, boot, click, key, settle, type, until } from "../../test/app";
import { closeAllDialogs, openPageWith, toasts } from "../../test/helpers/blockviews";
import { newComment, newThread, replyTo, resolveThread, wrapRange } from "../shared/comments";
import { framesAfter } from "../../test/helpers/work";
import { paragraph } from "../shared/document";
import type { CommentThread, DocPage } from "../shared/types";
import { getCommand, runCommand } from "./commands";
import { addComment, canComment, commentsButton, commentsViewEntries, prepareComments, setHidden, showThreadsAt, stepComment } from "./commentsview";
import { closeMenu } from "./dom";
import { settings } from "./settings";
import { currentPage, paint, state, undo } from "./state";

const me = () => settings().authorName || "Me";

const TEXT = "The quick brown fox jumps over the lazy dog";

beforeAll(boot);
beforeEach(() => {
  narrow();
  setHidden(false);
});
afterEach(async () => {
  closeMenu();
  closeAllDialogs();
  for (const el of $$(".cmdp-backdrop")) el.remove();
  for (const el of $$("#toasts .toast")) el.remove();
  (document.activeElement as HTMLElement | null)?.blur?.();
  backend.reset();
  window.getSelection()?.removeAllRanges();
});

/* ------------------------------------------------------------------ *
 * Set-up
 * ------------------------------------------------------------------ */

function wide(): void {
  Object.defineProperty($("#doc"), "offsetWidth", { configurable: true, get: () => 1400 });
}

function narrow(): void {
  Object.defineProperty($("#doc"), "offsetWidth", { configurable: true, get: () => 600 });
}

async function frames(): Promise<void> {
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  await settle(2);
}

interface Spec {
  id: string;
  word: string;
  comments: [string, string][];
  resolved?: boolean;
}

const at = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

/** A new page with one paragraph and a thread per spec on its word; opened and painted. */
async function reviewPage(specs: Spec[], title = "Review"): Promise<DocPage> {
  let html = TEXT;
  for (const spec of specs) {
    const start = TEXT.indexOf(spec.word);
    html = wrapRange(html, start, start + spec.word.length, spec.id);
  }
  const block = paragraph(html);
  const threads: CommentThread[] = specs.map((spec, index) => {
    const start = TEXT.indexOf(spec.word);
    const [first, ...rest] = spec.comments;
    let thread = newThread(
      spec.id,
      { blockId: block.id, field: 0, start, end: start + spec.word.length, quote: spec.word },
      newComment(`${spec.id}-c0`, first![0], first![1], at(10 + index)),
    );
    rest.forEach(([who, text], n) => (thread = replyTo(thread, newComment(`${spec.id}-c${n + 1}`, who, text, at(5)))));
    if (spec.resolved) thread = resolveThread(thread, "Bo", at(1));
    return thread;
  });
  const page = await openPageWith([block], title, { threads });
  await frames();
  return page;
}

function cards(): HTMLElement[] {
  return $$(".cmts .cmt-card");
}

function cardOf(id: string): HTMLElement {
  return $(`.cmts .cmt-card[data-thread="${id}"]`);
}

function threadOf(id: string): CommentThread | undefined {
  return currentPage().threads?.find((thread) => thread.id === id);
}

function buttonIn(root: ParentNode, text: string): HTMLButtonElement {
  const found = $$("button", root).find((el) => el.textContent?.trim() === text || el.textContent?.trim().endsWith(text));
  if (!found) throw new Error(`no button ${text}; have ${$$("button", root).map((el) => el.textContent).join(" | ")}`);
  return found as HTMLButtonElement;
}

function menuEntry(label: string): HTMLButtonElement {
  const found = $$(".pop [role^=menuitem]").find((el) => el.querySelector(".pop__label")?.textContent === label);
  if (!found) throw new Error(`no menu entry ${label}`);
  return found as HTMLButtonElement;
}

function stubClipboard(fail = false): string[] {
  const written: string[] = [];
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: async (text: string) => (fail ? Promise.reject(new Error("no")) : void written.push(text)) },
  });
  return written;
}

function entry(label: string) {
  const found = commentsViewEntries().find((item) => item.label === label);
  if (!found) throw new Error(`no View entry ${label}`);
  return found;
}

const TWO: Spec[] = [
  { id: "t1", word: "quick", comments: [["Ana Lee", "Why **this** word?"]] },
  { id: "t2", word: "lazy", comments: [["Bo", "Too slow"], ["Ana Lee", "Agreed"]] },
];

/* ------------------------------------------------------------------ *
 * Drawing
 * ------------------------------------------------------------------ */

test("the margin shows a card per open thread beside the sheet, with authors, times and the page header's count", async () => {
  wide();
  await reviewPage([...TWO, { id: "t3", word: "fox", comments: [["Cy", "Old news"]], resolved: true }]);
  const margin = $(".review > aside.cmts");
  expect(margin.getAttribute("aria-label")).toBe("Comments");
  expect($(".cmts__title").textContent).toBe("Comments (2)");
  expect(cards().map((el) => el.dataset.thread)).toEqual(["t1", "t2"]);
  const first = cardOf("t1");
  expect(first.getAttribute("aria-label")).toBe("Comment by Ana Lee on “quick”");
  expect($(".cmt-av", first).textContent).toBe("AL");
  expect($(".cmt-c__text", first).innerHTML).toContain("<b>this</b>");
  expect($(".cmt-c__time", first).getAttribute("datetime")).toBeTruthy();
  expect($$(".cmt-c", cardOf("t2")).length).toBe(2);
  // Wide: cards are placed beside their words.
  await frames();
  expect(first.style.top).toMatch(/px$/);
  expect($(".review").classList.contains("review--narrow")).toBe(false);
  // The header button follows the open count.
  const header = $(".sheet__meta .sheet__comments");
  expect(header.textContent).toBe("Comments (2)");
  expect(header.getAttribute("aria-pressed")).toBe("true");
  // The resolved one waits in a closed group.
  const group = $(".cmts__group");
  expect(group.textContent).toContain("Resolved (1)");
  expect(group.getAttribute("aria-expanded")).toBe("false");
  click(group);
  await frames();
  const resolved = cardOf("t3");
  expect(resolved.classList.contains("cmt-card--resolved")).toBe(true);
  expect(resolved.textContent).toContain("Resolved by Bo");
  expect($(".cmt-card__quote", resolved).textContent).toBe("“fox”");
  // The highlight of a resolved thread is switched off by the stylesheet.
  expect($("#cmt-dyn").textContent).toContain('data-c="t3"');
  click($(".cmts__group"));
  await frames();
  expect(document.querySelector('.cmt-card[data-thread="t3"]')).toBeNull();
});

test("a page without comments is the sheet alone; the header button is absent", async () => {
  await openPageWith([paragraph("Plain words")], "Plain");
  expect(document.querySelector(".review")).toBeNull();
  expect(commentsButton(currentPage())).toBeNull();
  prepareComments(currentPage());
});

test("hovering, focusing and clicking a card makes it the current one, its words stronger and a wire drawn", async () => {
  wide();
  await reviewPage(TWO);
  const card = cardOf("t2");
  card.dispatchEvent(new MouseEvent("mouseenter"));
  await frames();
  expect(card.classList.contains("cmt-card--on")).toBe(true);
  expect($("#cmt-dyn").textContent).toContain('data-c="t2"');
  expect($(".review__wire path")).toBeTruthy();
  card.dispatchEvent(new MouseEvent("mouseleave"));
  expect(card.classList.contains("cmt-card--on")).toBe(false);

  card.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
  expect(card.classList.contains("cmt-card--on")).toBe(true);
  // A click on the card (not its buttons) scrolls to the words and flashes them.
  click($(".cmt-c__text", card));
  expect($("#cmt-dyn").textContent).toContain("cmt-flash");
  // Enter on the card does the same; Enter inside it (a button) does not.
  card.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  $(".cmt-card__btn", card).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  card.dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true, cancelable: true }));
});

test("clicking highlighted words brings their card forward; in a narrow window the slide-over opens", async () => {
  wide();
  await reviewPage(TWO);
  const span = $('#doc span.cmt[data-c="t1"]');
  click(span);
  expect(cardOf("t1").classList.contains("cmt-card--on")).toBe(true);
  // Words of no thread: nothing.
  click($("#doc .sheet"));

  narrow();
  click($('#doc span.cmt[data-c="t2"]'));
  await frames();
  expect($(".review").classList.contains("review--narrow")).toBe(true);
  expect($(".review").classList.contains("review--slide-open")).toBe(true);
  // Escape in the slide-over (not in a text box) closes it.
  cardOf("t2").focus();
  key("Escape", {}, cardOf("t2"));
  expect($(".review").classList.contains("review--slide-open")).toBe(false);

  // A hidden margin ignores clicks on words.
  setHidden(true);
  await frames();
  click($('#doc span.cmt[data-c="t2"]'));
  expect(document.querySelector(".review")).toBeNull();
});

/* ------------------------------------------------------------------ *
 * Replying, editing, deleting, resolving
 * ------------------------------------------------------------------ */

test("Reply opens a box under the thread; Ctrl Enter posts, Escape and Cancel close it", async () => {
  await reviewPage(TWO);
  click(buttonIn(cardOf("t1"), "Reply"));
  await frames();
  const box = $('.cmt-card[data-thread="t1"] textarea[aria-label=Reply]') as HTMLTextAreaElement;
  expect(document.activeElement === box).toBe(true);
  type(box, "   ");
  // Blank: nothing posted.
  key("Enter", { ctrl: true }, box);
  expect(threadOf("t1")!.comments.length).toBe(1);
  type(box, "Because it is fast");
  key("Enter", { ctrl: true }, box);
  await frames();
  expect(threadOf("t1")!.comments.map((comment) => comment.text)).toEqual(["Why **this** word?", "Because it is fast"]);
  expect(threadOf("t1")!.comments[1]!.author).toBe(me());
  expect(document.querySelector('.cmt-card[data-thread="t1"] textarea')).toBeNull();
  await until(() => $("#pl-live").textContent === "Reply added.", 2000, "Reply added.");
  // One undo step.
  undo();
  expect(threadOf("t1")!.comments.length).toBe(1);

  click(buttonIn(cardOf("t1"), "Reply"));
  await frames();
  key("Escape", {}, $('.cmt-card[data-thread="t1"] textarea'));
  await frames();
  expect(document.querySelector('.cmt-card[data-thread="t1"] textarea')).toBeNull();

  click(buttonIn(cardOf("t1"), "Reply"));
  await frames();
  const cancel = buttonIn(cardOf("t1"), "Cancel");
  cancel.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
  click(cancel);
  await frames();
  expect(document.querySelector('.cmt-card[data-thread="t1"] textarea')).toBeNull();

  // The primary button posts too.
  click(buttonIn(cardOf("t1"), "Reply"));
  await frames();
  type($('.cmt-card[data-thread="t1"] textarea') as HTMLTextAreaElement, "Clicked");
  click($('.cmt-card[data-thread="t1"] .cmt-card__primary'));
  expect(threadOf("t1")!.comments.at(-1)!.text).toBe("Clicked");
});

test("a comment's … menu: Edit in place, Copy link, Delete a reply, Delete the thread", async () => {
  await reviewPage(TWO);
  const more = () => $$(".cmt-c__more", cardOf("t2"));
  click(more()[0]!);
  expect($$(".pop .pop__label").map((el) => el.textContent)).toEqual(["Edit", "Copy link", "Delete the thread"]);
  click(menuEntry("Edit"));
  await frames();
  const box = $('.cmt-card[data-thread="t2"] textarea[aria-label="Edit the comment"]') as HTMLTextAreaElement;
  expect(box.value).toBe("Too slow");
  type(box, "Far too slow");
  click(buttonIn(cardOf("t2"), "Save"));
  await frames();
  expect(threadOf("t2")!.comments[0]!.text).toBe("Far too slow");
  expect(threadOf("t2")!.comments[0]!.edited).toBeTruthy();
  expect($(".cmt-c__time", cardOf("t2")).textContent).toContain("edited");

  // Edit, then Escape: unchanged.
  click(more()[0]!);
  click(menuEntry("Edit"));
  await frames();
  key("Escape", {}, $('.cmt-card[data-thread="t2"] textarea'));
  await frames();
  expect(document.querySelector('.cmt-card[data-thread="t2"] textarea')).toBeNull();

  const written = stubClipboard();
  click(more()[1]!);
  expect($$(".pop .pop__label").map((el) => el.textContent)).toContain("Delete");
  click(menuEntry("Copy link"));
  await until(() => written.length);
  expect(written[0]).toContain(currentPage().id);
  await until(() => toasts().some((text) => text.includes("Link to the comment copied")));
  stubClipboard(true);
  click(more()[0]!);
  click(menuEntry("Copy link"));
  await until(() => toasts().some((text) => text.includes("The clipboard is not available")));

  click(more()[1]!);
  click(menuEntry("Delete"));
  await frames();
  expect(threadOf("t2")!.comments.length).toBe(1);
  await until(() => $("#pl-live").textContent === "Comment deleted.", 2000, "Comment deleted.");

  click(more()[0]!);
  click(menuEntry("Delete the thread"));
  await frames();
  expect(threadOf("t2")).toBeUndefined();
  expect(document.querySelector('#doc span.cmt[data-c="t2"]')).toBeNull();
  await until(() => $("#pl-live").textContent === "Comment thread deleted.", 2000, "Comment thread deleted.");
});

test("Resolve moves a thread to the resolved group; Reopen brings it back; Resolve all does the page", async () => {
  await reviewPage(TWO);
  click(buttonIn(cardOf("t1"), "Resolve"));
  await frames();
  expect(threadOf("t1")!.resolved?.by).toBe(me());
  expect(cards().map((el) => el.dataset.thread)).toEqual(["t2"]);
  await until(() => $("#pl-live").textContent === "Comment resolved.", 2000, "Comment resolved.");
  // View › Show resolved comments.
  entry("Show resolved comments").run!();
  await frames();
  click(buttonIn(cardOf("t1"), "Reopen"));
  await frames();
  expect(threadOf("t1")!.resolved).toBeUndefined();
  await until(() => $("#pl-live").textContent === "Comment reopened.", 2000, "Comment reopened.");
  entry("Show resolved comments").run!();

  runCommand("comments.resolve-all");
  await frames();
  expect(threadOf("t1")!.resolved).toBeTruthy();
  expect(threadOf("t2")!.resolved).toBeTruthy();
  await until(() => $("#pl-live").textContent === "2 comments resolved.", 2000, "2 comments resolved.");
  // Not offered now; run anyway (a stale palette), it explains.
  expect(await runCommand("comments.resolve-all")).toBe(false);
  getCommand("comments.resolve-all")!.run();
  expect(toasts().join(" ")).toContain("No open comments on this page.");
});

/* ------------------------------------------------------------------ *
 * Adding
 * ------------------------------------------------------------------ */

/** Selects `word` in the first text field of the open page. */
function selectWord(word: string): HTMLElement {
  const field = $("#doc .sheet__blocks [data-block] .rt[contenteditable]");
  const walker = document.createTreeWalker(field, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const index = node.textContent!.indexOf(word);
    if (index === -1) continue;
    const range = document.createRange();
    range.setStart(node, index);
    range.setEnd(node, index + word.length);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    return field;
  }
  throw new Error(`no ${word} on the page`);
}

test("Ctrl Alt M on selected words starts a draft card; posting it makes the thread", async () => {
  await openPageWith([paragraph(TEXT)], "Fresh");
  expect(canComment()).toBe(false);
  // Nothing selected: the command explains.
  addComment();
  expect(toasts().join(" ")).toContain("Select some words in a block");
  // Ctrl Alt M with no selection is left alone.
  expect(key("m", { ctrl: true, alt: true }, document.body)).toBe(true);

  selectWord("brown");
  expect(canComment()).toBe(true);
  expect(key("m", { ctrl: true, alt: true }, document.body)).toBe(false);
  await frames();
  const draft = $(".cmts .cmt-card");
  expect(draft.getAttribute("aria-label")).toBe("New comment on “brown”");
  const id = draft.dataset.thread!;
  expect($(`#doc span.cmt[data-c="${id}"]`).textContent).toBe("brown");
  const box = $("textarea[aria-label=Comment]", draft) as HTMLTextAreaElement;
  type(box, "Which brown?");
  key("Enter", { ctrl: true }, box);
  await frames();
  expect(threadOf(id)!.comments[0]!.text).toBe("Which brown?");
  await until(() => $("#pl-live").textContent === "Comment added.", 2000, "Comment added.");
  expect(cardOf(id).getAttribute("aria-label")).toBe(`Comment by ${me()} on “brown”`);
});

test("a draft is dropped by Escape, by Cancel, by a new draft, and when focus leaves it empty", async () => {
  await openPageWith([paragraph(TEXT)], "Drafts");
  selectWord("quick");
  runCommand("comments.add");
  await frames();
  key("Escape", {}, $(".cmts textarea"));
  await frames();
  expect(document.querySelector("#doc span.cmt")).toBeNull();
  expect(currentPage().threads ?? []).toEqual([]);
  expect(document.querySelector(".cmts")).toBeNull();

  // A draft, then another: the first goes.
  selectWord("quick");
  addComment();
  await frames();
  const first = $(".cmts .cmt-card").dataset.thread!;
  selectWord("lazy");
  addComment();
  await frames();
  expect(threadOf(first)).toBeUndefined();
  expect($$(".cmts .cmt-card").length).toBe(1);
  click(buttonIn($(".cmts .cmt-card"), "Cancel"));
  await frames();
  expect(currentPage().threads ?? []).toEqual([]);

  // Focus leaves an empty draft: it goes after a moment.
  selectWord("fox");
  addComment();
  await frames();
  const box = $(".cmts textarea") as HTMLTextAreaElement;
  box.focus();
  box.blur();
  $(".cmt-compose").dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  await until(() => !document.querySelector(".cmts"), 2000, "the draft to go");
  expect(currentPage().threads ?? []).toEqual([]);

  // A draft next to a posted thread: discarding it keeps the margin.
  selectWord("quick");
  addComment();
  await frames();
  type($(".cmts textarea") as HTMLTextAreaElement, "Kept");
  key("Enter", { ctrl: true }, $(".cmts textarea"));
  await frames();
  selectWord("dog");
  addComment();
  await frames();
  expect(cards().length).toBe(2);
  key("Escape", {}, $(".cmts textarea"));
  await frames();
  expect(cards().length).toBe(1);
  // A draft whose thread went away (undo) is forgotten on the next paint.
  selectWord("over");
  addComment();
  await frames();
  const page = currentPage();
  page.threads = page.threads!.filter((thread) => thread.comments.length);
  paint("doc");
  await frames();
  expect(cards().length).toBe(1);
});

/* ------------------------------------------------------------------ *
 * Moving around
 * ------------------------------------------------------------------ */

test("Ctrl Alt ↓ / ↑ step through the open threads, wrapping, and show a hidden margin", async () => {
  await reviewPage(TWO);
  expect(key("ArrowDown", { ctrl: true, alt: true }, document.body)).toBe(false);
  await frames();
  expect(cardOf("t1").classList.contains("cmt-card--on")).toBe(true);
  key("ArrowDown", { ctrl: true, alt: true }, document.body);
  await frames();
  expect(cardOf("t2").classList.contains("cmt-card--on")).toBe(true);
  key("ArrowDown", { ctrl: true, alt: true }, document.body);
  await frames();
  expect(cardOf("t1").classList.contains("cmt-card--on")).toBe(true);
  key("ArrowUp", { ctrl: true, alt: true }, document.body);
  await frames();
  expect(cardOf("t2").classList.contains("cmt-card--on")).toBe(true);

  setHidden(true);
  await frames();
  expect(document.querySelector(".cmts")).toBeNull();
  stepComment(-1);
  await frames();
  expect(document.querySelector(".cmts")).not.toBeNull();

  // Shift held: not ours.
  expect(key("ArrowDown", { ctrl: true, alt: true, shift: true }, document.body)).toBe(true);
  entry("Next comment").run!();
  entry("Previous comment").run!();

  await openPageWith([paragraph("No remarks")], "Quiet");
  stepComment(1);
  expect(toasts().join(" ")).toContain("No comments on this page.");
});

test("F6 moves between the page and the margin", async () => {
  wide();
  await reviewPage(TWO);
  const field = $("#doc .sheet__blocks .rt[contenteditable]");
  field.focus();
  expect(key("F6", {}, field)).toBe(false);
  await frames();
  expect($(".cmts").contains(document.activeElement)).toBe(true);
  expect(key("F6", {}, document.activeElement!)).toBe(false);
  expect(document.activeElement === field).toBe(true);
  // From the page with a current thread: its card.
  click($('#doc span.cmt[data-c="t2"]'));
  field.focus();
  key("F6", {}, field);
  await frames();
  expect(document.activeElement === cardOf("t2")).toBe(true);
  // Back with the last field gone: the current thread's field.
  key("F6", {}, document.activeElement!);
  // F6 outside the document is not ours.
  (document.activeElement as HTMLElement).blur();
  expect(key("F6", {}, document.body)).toBe(true);

  // Only resolved threads: the margin has no open card, F6 lands on its first button.
  await reviewPage([{ id: "r1", word: "dog", comments: [["Cy", "Done"]] }]);
  runCommand("comments.resolve-all");
  await frames();
  const only = $("#doc .sheet__blocks .rt[contenteditable]");
  only.focus();
  key("F6", {}, only);
  expect(document.activeElement === $(".cmts button")).toBe(true);
});

test("the hide button and the header's Comments button show and hide the margin; narrow, they work the slide-over", async () => {
  wide();
  await reviewPage(TWO);
  click($(".cmts__head .cmts__icon"));
  await frames();
  expect(document.querySelector(".cmts")).toBeNull();
  const header = $(".sheet__meta .sheet__comments");
  expect(header.getAttribute("aria-pressed")).toBe("false");
  click(header);
  await frames();
  expect(document.querySelector(".cmts")).not.toBeNull();

  narrow();
  paint("doc");
  await frames();
  click($(".sheet__meta .sheet__comments"));
  await frames();
  expect($(".review").classList.contains("review--slide-open")).toBe(true);
  expect(document.activeElement === cards()[0]).toBe(true);
  click($(".sheet__meta .sheet__comments"));
  await frames();
  expect($(".review").classList.contains("review--slide-open")).toBe(false);
  click($(".sheet__meta .sheet__comments"));
  // The × of the slide-over closes it, focus back on the page.
  click($(".cmts__head .cmts__icon"));
  await frames();
  expect($(".review").classList.contains("review--slide-open")).toBe(false);
  expect(document.activeElement?.classList.contains("rt")).toBe(true);
});

test("View › Comments entries follow the page; toggling them hides the margin and shows resolved threads", async () => {
  await openPageWith([paragraph("Nothing")], "Empty");
  expect(entry("Show comments").disabled).toBe(true);
  expect(entry("Show resolved comments").disabled).toBe(true);
  expect(entry("Next comment").disabled).toBe(true);

  await reviewPage([...TWO, { id: "t3", word: "fox", comments: [["Cy", "Done"]], resolved: true }]);
  expect(entry("Show comments").className).toBe("on");
  expect(entry("Show resolved comments").disabled).toBe(false);
  entry("Show comments").run!();
  await frames();
  expect(document.querySelector(".cmts")).toBeNull();
  // Show resolved while hidden: shows the margin too.
  entry("Show resolved comments").run!();
  await frames();
  expect(document.querySelector('.cmt-card[data-thread="t3"]')).not.toBeNull();
  expect(entry("Show resolved comments").className).toBe("on");
  runCommand("comments.show-resolved");
  await frames();
  expect(document.querySelector('.cmt-card[data-thread="t3"]')).toBeNull();
  runCommand("comments.toggle");
  await frames();
  expect(document.querySelector(".cmts")).toBeNull();
  // Show resolved with no margin drawn: the page is repainted with it.
  runCommand("comments.show-resolved");
  await frames();
  expect(document.querySelector('.cmt-card[data-thread="t3"]')).not.toBeNull();
  runCommand("comments.show-resolved");
  await frames();
});

test("typing a thread's words away turns its card orphaned", async () => {
  await reviewPage(TWO);
  const span = $('#doc span.cmt[data-c="t1"]');
  const field = span.closest(".rt") as HTMLElement;
  span.remove();
  field.dispatchEvent(new Event("input", { bubbles: true }));
  await until(() => document.querySelector(".cmt-card--orphan"), 2000, "an orphaned card");
  expect($(".cmt-card--orphan .cmt-card__orphan").textContent).toContain("The text this was on is gone");
  // Input outside the sheet is ignored; typing that changes nothing only lays out.
  document.body.dispatchEvent(new Event("input", { bubbles: true }));
  field.dispatchEvent(new Event("input", { bubbles: true }));
  await new Promise((resolve) => setTimeout(resolve, 260));
});

/* ------------------------------------------------------------------ *
 * Going to a comment, exporting
 * ------------------------------------------------------------------ */

test("Go to a comment… lists the note's threads and opens the picked one", async () => {
  // A note with no threads at all says so.
  const saved = state.doc.pages.map((page) => page.threads);
  for (const page of state.doc.pages) page.threads = [];
  runCommand("comments.go-to");
  expect(toasts().join(" ")).toContain("This note has no comments.");
  state.doc.pages.forEach((page, i) => (page.threads = saved[i]));

  const page = await reviewPage([{ id: "g1", word: "quick", comments: [["Ana", "One"]] }, { id: "g3", word: "fox", comments: [["Cy", "Done   and\ndusted"]], resolved: true }], "Go to");
  await openPageWith([paragraph("Elsewhere")], "Elsewhere");
  runCommand("comments.go-to");
  const input = (await until(() => document.querySelector<HTMLInputElement>(".cmdp__input"))) as HTMLInputElement;
  type(input, "Done and dusted");
  await settle(1);
  const rows = $$(".cmdp__row").map((el) => el.textContent ?? "");
  expect(rows[0]).toContain("Cy: Done and dusted");
  expect(rows[0]).toContain("Go to · “fox” · resolved");
  key("Enter", {}, input);
  await until(() => state.pageId === page.id, 2000, "the page to open");
  await frames();
  expect(cardOf("g3").classList.contains("cmt-card--on")).toBe(true);

  // Dismissed: nothing happens.
  runCommand("comments.go-to");
  const again = (await until(() => document.querySelector<HTMLInputElement>(".cmdp__input"))) as HTMLInputElement;
  key("Escape", {}, again);
  await settle(2);
  for (const el of $$(".cmdp-backdrop")) el.remove();
  entry("Show resolved comments").run!();
});

test("showThreadsAt brings forward the thread on a block holding the text", async () => {
  const page = await reviewPage([...TWO, { id: "t3", word: "fox", comments: [["Cy", "archived"]], resolved: true }]);
  const blockId = page.blocks[0]!.id;
  expect(showThreadsAt(page.id, blockId, "AGREED")).toBe(true);
  await frames();
  expect(cardOf("t2").classList.contains("cmt-card--on")).toBe(true);
  expect(showThreadsAt(page.id, blockId, "archived")).toBe(true);
  await frames();
  expect(cardOf("t3").classList.contains("cmt-card--on")).toBe(true);
  expect(showThreadsAt(page.id, "other-block", "nowhere")).toBe(true);
  expect(showThreadsAt(page.id, null)).toBe(true);
  expect(showThreadsAt("no-such-page", null)).toBe(false);
  entry("Show resolved comments").run!();
});

test("comments export as Markdown to a file and to the clipboard", async () => {
  backend.on("exportMarkdown", () => ({ ok: true, message: "Saved comments" }));
  await reviewPage(TWO, "Exported");
  runCommand("comments.export");
  await until(() => backend.callsTo("exportMarkdown").length);
  const sent = backend.callsTo("exportMarkdown")[0];
  expect(sent.mode).toBe("file");
  expect(JSON.stringify(sent.doc)).toContain("Too slow");
  expect(sent.doc.title).toContain("- comments");

  const written = stubClipboard();
  runCommand("comments.copy");
  await until(() => written.length);
  expect(written[0]).toContain("Too slow");
  await until(() => toasts().some((text) => text.includes("Comments copied as Markdown")));
  stubClipboard(true);
  runCommand("comments.copy");
  await until(() => toasts().some((text) => text.includes("The clipboard is not available")));

  const saved = state.doc.pages.map((page) => page.threads);
  for (const page of state.doc.pages) page.threads = [];
  runCommand("comments.export");
  expect(toasts().join(" ")).toContain("This note has no comments.");
  state.doc.pages.forEach((page, i) => (page.threads = saved[i]));
});

/* ------------------------------------------------------------------ *
 * At rest
 * ------------------------------------------------------------------ */

test("the margin comes to rest where its own width brings the scrollbar", async () => {
  // Beside the margin the text is taller and #doc gets a scrollbar 10 px wide; without it there is none.
  const doc = $("#doc");
  const folded = () => $(".review").classList.contains("review--narrow");
  Object.defineProperty(doc, "offsetWidth", { configurable: true, get: () => 925 });
  Object.defineProperty(doc, "clientWidth", { configurable: true, get: () => (folded() ? 925 : 915) });
  // An observer that tells of the sheet's new size when the margin folds or unfolds, as the engine does.
  const real = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class {
    private readonly watch: MutationObserver;
    constructor(told: () => void) {
      let was = false;
      this.watch = new MutationObserver(() => {
        if (folded() === was) return;
        was = !was;
        told();
      });
    }
    observe(el: Element) {
      if (el.matches(".sheet")) queueMicrotask(() => this.watch.observe(el.parentElement!, { attributeFilter: ["class"] }));
    }
    unobserve() {}
    disconnect() {
      this.watch.disconnect();
    }
  } as unknown as typeof ResizeObserver;
  try {
    const frames = await framesAfter(async () => {
      await reviewPage([{ id: "rest", word: "fox", comments: [["Ann", "Which one?"]] }], "Resting");
      window.dispatchEvent(new Event("resize"));
    });
console.log("FR", frames, folded(), doc.clientWidth);
    expect(frames).toBeLessThan(10);
    expect(folded()).toBe(false);
  } finally {
    globalThis.ResizeObserver = real;
    delete (doc as { clientWidth?: number }).clientWidth;
  }
});
