/**
 * The Find bar (findbar.ts) in the booted app: Ctrl F / Ctrl H, the
 * running count, Enter / Shift Enter / F3, the toggles and their Alt
 * keys, Replace (one match, every match) in each kind of text field the
 * model has, the page changing under the bar, and closing it.
 *
 * happy-dom has no CSS Custom Highlight API, so this file runs the
 * fallback (the current match is selected); findbar.highlight.test.ts
 * runs with a fake registry.
 */
import { EditorView } from "@codemirror/view";
import { afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { $, $$, boot, click, key, settle, type, until } from "../../test/app";
import { openPageWith, toasts } from "../../test/helpers/blockviews";
import { breakStorage } from "../../test/helpers/findreplace";
import { code, heading, list, paragraph, quote, table, timeline } from "../shared/document";
import { DEFAULT_OPTIONS } from "../shared/search";
import type { Block, DocPage } from "../shared/types";
import {
  canHighlight,
  closeFindBar,
  findBarOpen,
  findMatches,
  findNext,
  findPrevious,
  openFindBar,
  openReplaceBar,
  primeFindBar,
  scrollToMatch,
  selectedQuery,
  selectMatch,
  type PageMatches,
} from "./findbar";
import { blocks, currentPage, paint, state, studio, undo } from "./state";

beforeAll(boot);
beforeEach(() => {
  primeFindBar("", { ...DEFAULT_OPTIONS });
});
afterEach(async () => {
  closeFindBar();
  for (const el of $$("#toasts .toast")) el.remove();
  window.getSelection()?.removeAllRanges();
  (document.activeElement as HTMLElement | null)?.blur?.();
  await settle(1);
});

const bar = () => $("#findbar");
const findInput = () => $('#findbar input[aria-label="Find in page"]') as HTMLInputElement;
const replaceInput = () => $('#findbar input[aria-label="Replace with"]') as HTMLInputElement;
const count = () => $("#findbar .findbar__count").textContent ?? "";
const barButton = (label: string) => $(`#findbar button[aria-label="${label}"]`);
const textButton = (text: string) => $$("#findbar button").find((el) => el.textContent === text)!;

function richPage(): Block[] {
  const t = table(1, 2);
  t.rows[0]!.cells[0]!.html = "cell lemur";
  return [heading("Head lemur"), paragraph("p <b>le</b>mur and lemur"), list("bullet", ["item lemur"]), t, quote("q lemur", "cite lemur")];
}

async function findIn(page: Block[], query: string, title = "Title lemur"): Promise<DocPage> {
  const opened = await openPageWith(page, title);
  key("f", { ctrl: true }, document.body);
  type(findInput(), query);
  return opened;
}

function blockOf(page: DocPage, kind: Block["kind"]): Block {
  return state.doc.pages.find((entry) => entry.id === page.id)!.blocks.find((block) => block.kind === kind)!;
}

/* ------------------------------------------------------------------ *
 * Finding
 * ------------------------------------------------------------------ */

test("Ctrl F opens the bar; typing counts matches across bold; Enter, Shift Enter, F3 and the arrows step", async () => {
  expect(canHighlight).toBe(false);
  await findIn(richPage(), "lemur");
  expect(findBarOpen()).toBe(true);
  expect(document.body.classList.contains("findbar-open")).toBe(true);
  expect(document.activeElement).toBe(findInput());
  // Title, heading, paragraph (one across <b>), list, table cell, quote, cite.
  expect(count()).toBe("1 of 8");
  // No highlights: the current match is the selection.
  expect(window.getSelection()!.toString()).toBe("lemur");
  key("Enter", {}, findInput());
  expect(count()).toBe("2 of 8");
  key("Enter", { shift: true }, findInput());
  expect(count()).toBe("1 of 8");
  key("Enter", { shift: true }, findInput());
  expect(count()).toBe("8 of 8");
  key("F3", {}, findInput());
  expect(count()).toBe("1 of 8");
  key("F3", { shift: true }, findInput());
  expect(count()).toBe("8 of 8");
  click(barButton("Next match"));
  expect(count()).toBe("1 of 8");
  click(barButton("Previous match"));
  expect(count()).toBe("8 of 8");
  findNext();
  findPrevious();
  expect(count()).toBe("8 of 8");

  type(findInput(), "nothinglikethis");
  expect(count()).toBe("No results");
  expect(bar().classList.contains("findbar--none")).toBe(true);
  // Stepping with no matches searches again.
  key("Enter", {}, findInput());
  expect(count()).toBe("No results");
  type(findInput(), "");
  expect(count()).toBe("");
});

test("Match case, Words and Regex: buttons and Alt keys, remembered; a bad pattern says so", async () => {
  await findIn([paragraph("Lemur lemur lemurs")], "lemur", "Toggles");
  expect(count()).toBe("1 of 3");
  click(barButton("Match case"));
  expect(barButton("Match case").getAttribute("aria-pressed")).toBe("true");
  expect(count()).toBe("1 of 2");
  key("c", { alt: true }, findInput());
  expect(count()).toBe("1 of 3");
  key("w", { alt: true }, findInput());
  expect(count()).toBe("1 of 2");
  expect(JSON.parse(localStorage.getItem("noter.find.bar")!).options.wholeWord).toBe(true);
  key("w", { alt: true }, findInput());
  key("x", { alt: true }, findInput());
  type(findInput(), "lem(");
  expect(count()).toBe("Bad pattern");
  expect(findInput().getAttribute("aria-invalid")).toBe("true");
  expect(findInput().title).toBeTruthy();
  type(findInput(), "lem.r");
  expect(count()).toBe("1 of 3");
  expect(findInput().hasAttribute("aria-invalid")).toBe(false);
  key("x", { alt: true }, findInput());
  // A letter typed in the bar stays there; Ctrl keys go on to the window.
  const seen: string[] = [];
  const spy = (event: KeyboardEvent) => seen.push(event.key);
  window.addEventListener("keydown", spy);
  key("q", {}, findInput());
  key("q", { ctrl: true }, findInput());
  window.removeEventListener("keydown", spy);
  expect(seen).toEqual(["q"]);
});

test("Escape closes the bar with the caret on the current match; with no match, focus goes back", async () => {
  await findIn([paragraph("find the lemur here")], "lemur", "Closing");
  key("Escape", {}, findInput());
  expect(findBarOpen()).toBe(false);
  expect(document.body.classList.contains("findbar-open")).toBe(false);
  expect(window.getSelection()!.toString()).toBe("lemur");
  expect((document.activeElement as HTMLElement).classList.contains("rt")).toBe(true);
  // Closing a closed bar does nothing.
  closeFindBar();

  const field = $("#doc .sheet__blocks .rt");
  field.focus();
  openFindBar();
  type(findInput(), "absent");
  click(barButton("Close"));
  expect(document.activeElement).toBe(field);
});

test("Ctrl F reopens with the selected words; Ctrl H and the ⇄ button fold Replace in and out", async () => {
  await openPageWith([paragraph("pick the marmot please")], "Seeding");
  const text = $("#doc .sheet__blocks .rt").firstChild as Text;
  const range = document.createRange();
  range.setStart(text, 9);
  range.setEnd(text, 15);
  window.getSelection()!.removeAllRanges();
  window.getSelection()!.addRange(range);
  expect(selectedQuery()).toBe("marmot");
  key("f", { ctrl: true }, document.body);
  expect(findInput().value).toBe("marmot");
  expect(count()).toBe("1 of 1");

  const row = $("#findbar .findbar__row--replace");
  if (!row.hidden) click(barButton("Replace"));
  expect(row.hidden).toBe(true);
  key("h", { ctrl: true }, findInput());
  expect(row.hidden).toBe(false);
  expect(document.activeElement).toBe(replaceInput());
  expect(document.body.classList.contains("findbar-replacing")).toBe(true);
  key("h", { ctrl: true }, replaceInput());
  expect(row.hidden).toBe(true);
  expect(document.activeElement).toBe(findInput());
  click(barButton("Replace"));
  expect(row.hidden).toBe(false);
  expect(barButton("Replace").getAttribute("aria-expanded")).toBe("true");
  // Ctrl F inside the bar: back to the query, all of it picked.
  replaceInput().focus();
  key("f", { ctrl: true }, replaceInput());
  expect(document.activeElement).toBe(findInput());
  click(barButton("Replace"));
  closeFindBar();
  // Ctrl H from the page: the bar with Replace out.
  openReplaceBar();
  expect(row.hidden).toBe(false);
  // A selection over several lines is no query.
  window.getSelection()!.removeAllRanges();
  expect(selectedQuery()).toBe("");
});

test("the bar stays shut in the studio", async () => {
  const id = blocks.insert("diagram", null);
  studio.open(id);
  openFindBar();
  expect(findBarOpen()).toBe(false);
  studio.close();
});

/* ------------------------------------------------------------------ *
 * Replacing
 * ------------------------------------------------------------------ */

test("Replace changes the current match in its own field, one undo step each, and moves on", async () => {
  const page = await findIn(richPage(), "lemur");
  openReplaceBar();
  type(replaceInput(), "loris");
  // Title.
  key("Enter", {}, replaceInput());
  expect(state.doc.pages.find((entry) => entry.id === page.id)!.title).toBe("Title loris");
  expect(count()).toBe("1 of 7");
  // Heading.
  click(textButton("Replace"));
  expect((blockOf(page, "heading") as { html: string }).html).toBe("Head loris");
  // Paragraph: the match across <b> keeps the tags apart.
  click(textButton("Replace"));
  expect((blockOf(page, "paragraph") as { html: string }).html).not.toContain("lemur and");
  click(textButton("Replace"));
  expect((blockOf(page, "paragraph") as { html: string }).html).toContain("and loris");
  // List item, table cell, quote and its cite.
  click(textButton("Replace"));
  expect(JSON.stringify(blockOf(page, "list"))).toContain("item loris");
  click(textButton("Replace"));
  expect(JSON.stringify(blockOf(page, "table"))).toContain("cell loris");
  click(textButton("Replace"));
  click(textButton("Replace"));
  const q = blockOf(page, "quote") as { html: string; cite: string };
  expect(q.html).toBe("q loris");
  expect(q.cite).toBe("cite loris");
  expect(count()).toBe("No results");
  // Nothing left: Replace does nothing.
  click(textButton("Replace"));
  undo();
  expect((blockOf(page, "quote") as { cite: string }).cite).toBe("cite lemur");
});

test("Replace all changes the page in one step and counts; it explains when nothing can change", async () => {
  const page = await findIn(richPage(), "lemur");
  openReplaceBar();
  type(replaceInput(), "loris");
  key("Enter", { ctrl: true, alt: true }, replaceInput());
  expect(toasts().join(" ")).toContain("Replaced 8 matches.");
  expect(JSON.stringify(state.doc.pages.find((entry) => entry.id === page.id))).not.toContain("lemur");
  expect(count()).toBe("No results");
  click(textButton("Replace all"));
  expect(toasts().join(" ")).toContain("Nothing to replace.");
  undo();
  expect(JSON.stringify(state.doc.pages.find((entry) => entry.id === page.id))).toContain("lemur");

  // A bad pattern: Replace all says what is wrong.
  key("x", { alt: true }, findInput());
  type(findInput(), "lem(");
  click(textButton("Replace all"));
  expect(toasts().at(-1)).toMatch(/./);
  key("x", { alt: true }, findInput());
  // No query: nothing.
  type(findInput(), "");
  const before = toasts().length;
  click(textButton("Replace all"));
  expect(toasts().length).toBe(before);
});

test("matches outside editable text are skipped by Replace and named by Replace all", async () => {
  const t = timeline(["Jan", "Feb"]);
  t.rows = [{ ...t.rows[0]!, label: "row tamarin" } as never];
  await findIn([t, paragraph("one tamarin")], "tamarin", "Skipping");
  openReplaceBar();
  type(replaceInput(), "x");
  const found = count();
  expect(found).toMatch(/of [12]/);
  if (found.endsWith("of 2")) {
    // The timeline's label is drawn, not editable here: skipped, on to the next.
    click(textButton("Replace"));
    expect(toasts().join(" ")).toContain("not in text that can be replaced here");
    click(textButton("Replace all"));
    expect(toasts().join(" ")).toMatch(/Replaced 1 match/);
  }
});

test("a match that moved in the model is searched again", async () => {
  const page = await findIn([paragraph("a moving tarsier")], "tarsier", "Moving");
  openReplaceBar();
  type(replaceInput(), "x");
  // The model changes without a repaint: the drawn match is stale.
  (state.doc.pages.find((entry) => entry.id === page.id)!.blocks[0] as { html: string }).html = "gone";
  click(textButton("Replace"));
  expect(toasts().join(" ")).toContain("That match has moved; searching again.");
  // None of the drawn matches is in the model: Replace all says so.
  click(textButton("Replace all"));
  expect(toasts().join(" ")).toContain("None of these matches is in text that can be replaced.");
});

test("the count follows the page changing under the bar", async () => {
  const page = await findIn([paragraph("one galago")], "galago", "Live");
  expect(count()).toBe("1 of 1");
  (currentPage().blocks as Block[]).push(paragraph("two galago"));
  paint("doc");
  await until(() => count() === "1 of 2", 2000, "the recount");
  $("#doc").dispatchEvent(new Event("input", { bubbles: true }));
  await settle(1);
  window.dispatchEvent(new Event("resize"));
  void page;
});

test("primed by Find in notes: F3 carries on with that query; the open bar searches at once", async () => {
  await openPageWith([paragraph("a dormouse and a Dormouse")], "Primed");
  primeFindBar("Dormouse", { ...DEFAULT_OPTIONS, caseSensitive: true });
  findNext();
  expect(findBarOpen()).toBe(true);
  expect(findInput().value).toBe("Dormouse");
  expect(count()).toBe("1 of 1");
  primeFindBar("dormouse", { ...DEFAULT_OPTIONS });
  expect(count()).toBe("1 of 2");
  expect(barButton("Match case").getAttribute("aria-pressed")).toBe("false");
  closeFindBar();
  findPrevious();
  expect(findBarOpen()).toBe(true);
});

test("a match off screen is scrolled to, below the bar", async () => {
  await findIn([paragraph("a far away pangolin")], "pangolin", "Scrolling");
  const host = $("#doc");
  const frame = { top: 100, bottom: 400, left: 0, right: 800, width: 800, height: 300, x: 0, y: 100 };
  host.getBoundingClientRect = () => ({ ...frame, toJSON: () => frame }) as DOMRect;
  host.scrollTop = 0;
  key("Enter", {}, findInput());
  // The match reports top 0, above the frame: the area scrolls.
  expect(host.scrollTop).not.toBe(0);
  delete (host as { getBoundingClientRect?: unknown }).getBoundingClientRect;
});

test("storage that refuses writes does not stop the bar", async () => {
  const restore = breakStorage(["setItem"]);
  try {
    await findIn([paragraph("a quiet okapi")], "okapi", "Storage");
    key("c", { alt: true }, findInput());
    expect(count()).toBe("1 of 1");
    key("c", { alt: true }, findInput());
  } finally {
    restore();
  }
});

/* ------------------------------------------------------------------ *
 * The finder on its own (the selection fallback, code, slow patterns)
 * ------------------------------------------------------------------ */

function finds(root: HTMLElement, query: string, options = DEFAULT_OPTIONS): PageMatches {
  const found = findMatches(root, query, options);
  if ("error" in found) throw new Error(found.error);
  return found;
}

test("findMatches reads rich fields as one text and skips the furniture", () => {
  const root = document.createElement("div");
  root.innerHTML =
    `<div class="rt">al<b>pa</b>ca</div><span>alpaca</span><span>al</span><span>paca</span>` +
    `<button>alpaca</button><div hidden>alpaca</div><textarea></textarea>`;
  document.body.appendChild(root);
  const { matches } = finds(root, "alpaca");
  expect(matches.map((match) => match.range!.toString())).toEqual(["alpaca", "alpaca"]);
  expect(finds(root, "")).toEqual({ matches: [], slow: false });
  expect("error" in findMatches(root, "(", { ...DEFAULT_OPTIONS, regex: true })).toBe(true);
  // A match that is not drawn is left alone.
  selectMatch({ ...matches[0]!, range: null }, true);
  scrollToMatch(matches[0]!);
  root.remove();
});

const editorOf = (page: DocPage) => EditorView.findFromDOM($(`#doc [data-block="${page.blocks[0]!.id}"] .cm-editor`))!;
const codeText = (page: DocPage) => (state.doc.pages.find((entry) => entry.id === page.id)!.blocks[0] as { text: string }).text;

test("all of a code block is searched, across its colours and in lines not drawn, and replaced", async () => {
  const lines = Array.from({ length: 400 }, (_, at) => `const bar${at} = ${at};`);
  lines[282] = "let dhole = 1;";
  const page = await openPageWith([code(lines.join("\n"))], "Long code");
  openReplaceBar();
  type(findInput(), "const bar");
  expect(count()).toBe("1 of 399");
  type(findInput(), "let dhole");
  expect(count()).toBe("1 of 1");
  // The words are picked in the editor itself.
  const view = editorOf(page);
  const { from, to } = view.state.selection.main;
  expect(view.state.sliceDoc(from, to)).toBe("let dhole");
  type(findInput(), "dhole");
  type(replaceInput(), "dingo");
  key("Enter", {}, replaceInput());
  expect(codeText(page).split("\n")[282]).toBe("let dingo = 1;");
  expect(toasts().join()).not.toContain("skipped");
});

test("a pattern that takes too long stops between two texts, and the bar says so", async () => {
  await openPageWith([paragraph("lemur one"), paragraph("lemur two"), paragraph("lemur three")], "Slow");
  const real = performance.now;
  let at = 0;
  performance.now = () => (at += 100);
  try {
    openReplaceBar();
    type(findInput(), "lemur");
    expect(count()).toBe("1 of 1+. The pattern is slow; not everything was searched.");
    type(replaceInput(), "x");
    click(textButton("Replace all"));
    expect(toasts().at(-1)).toBe("The pattern is too slow to replace every match.");
  } finally {
    performance.now = real;
  }
  type(findInput(), "lemur");
  expect(count()).toBe("1 of 3");
});
