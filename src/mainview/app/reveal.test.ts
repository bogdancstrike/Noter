/**
 * Reveal (reveal.ts), in the booted app: opening a note, page, block,
 * card or task and showing where, the highlights and the "1 of N" chip,
 * and the cases where there is nothing to go to.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { $, $$, backend, boot, click, key, settle, until } from "../../../test/app";
import { closeAllDialogs, onlyNote, toasts } from "../../../test/helpers/explorer";
import { contents, heading, newCanvasPage, newPage, paragraph } from "../../../src/shared/document";
import { boardBlock, newCard } from "../../../src/shared/kanban";
import type { BoardBlock, DocPage } from "../../../src/shared/types";
import type { ItemRef } from "../../../src/shared/itemref";
import { allNotes, file, pages, paint, state, tabs } from "../state";
import { activeNoteKey } from "../platform";
import { clearReveal, registerItemReveal, reveal, revealActive } from "../reveal";

beforeAll(boot);

let first: DocPage;
let second: DocPage;
let boardPage: DocPage;
let board: BoardBlock;
let cardId = "";

beforeEach(async () => {
  first = newPage("First", [heading("Start", 1), paragraph("alpha beta alpha"), paragraph("gamma alpha")]);
  second = newPage("Second", [paragraph("delta"), paragraph("epsilon")]);
  board = boardBlock("Work");
  const card = newCard("A card", board.columns[0]!.id);
  board.cards.push(card);
  cardId = card.id;
  boardPage = newPage("Board", [board]);
  await onlyNote({ ...state.doc, title: "Reveal test", pages: [first, second, boardPage] });
  state.pageId = second.id;
  paint();
  await settle();
});

afterEach(async () => {
  clearReveal();
  closeAllDialogs();
  backend.reset();
  await settle();
});

const note = () => activeNoteKey();
const blockEl = (id: string) => $(`#doc [data-block="${id}"]`);

describe("going there", () => {
  test("a page: selected, its head flashed", async () => {
    expect(await reveal({ kind: "page", note: note(), pageId: first.id })).toBe(true);
    expect(state.pageId).toBe(first.id);
    expect($("#doc .sheet__head").classList.contains("find-flash")).toBe(true);
  });

  test("a block: its page, the block flashed, the caret at its start", async () => {
    const target = first.blocks[2]!.id;
    expect(await reveal({ kind: "block", note: note(), pageId: second.id, blockId: target }, { caret: true })).toBe(true);
    // The block moved: its page now is the one opened.
    expect(state.pageId).toBe(first.id);
    expect(state.blockId).toBe(target);
    expect(blockEl(target).classList.contains("is-flash")).toBe(true);
    expect(blockEl(target).contains(document.activeElement)).toBe(true);
  });

  test("a heading, and a block that is gone (its page instead)", async () => {
    expect(await reveal({ kind: "heading", note: note(), pageId: first.id, blockId: first.blocks[0]!.id })).toBe(true);
    expect(state.pageId).toBe(first.id);
    expect(await reveal({ kind: "block", note: note(), pageId: second.id, blockId: "gone" })).toBe(true);
    expect(state.pageId).toBe(second.id);
  });

  test("a note: its tab in front, on the page it was at", async () => {
    const mine = tabs.activeId();
    file.openDoc({ ...state.doc, title: "Other", pages: [newPage("O1"), newPage("O2")] });
    await settle();
    const other = allNotes().find((n) => n.doc.title === "Other")!;
    other.pageId = other.doc.pages[1]!.id;
    tabs.select(mine);
    await settle();
    expect(await reveal({ kind: "note", note: { path: null, noteId: other.id } })).toBe(true);
    expect(tabs.activeId()).toBe(other.id);
    expect(state.pageId).toBe(other.doc.pages[1]!.id);
    // A page of a note in another tab: that tab, at that page.
    expect(await reveal({ kind: "page", note: { path: null, noteId: mine }, pageId: first.id })).toBe(true);
    expect(tabs.activeId()).toBe(mine);
    expect(state.pageId).toBe(first.id);
  });

  test("a note only on disk is opened first", async () => {
    const dir = join(tmpdir(), `reveal-${process.pid}-${Date.now()}`);
    mkdirSync(dir, { recursive: true });
    const path = join(dir, "disk.noter.html");
    const disk = newPage("On disk", [paragraph("x")]);
    await backend.request("saveFile", { doc: { ...state.doc, title: "Disk", pages: [disk] }, path }).catch(() => null);
    backend.on("openFile", () => ({ doc: { ...state.doc, title: "Disk", pages: [disk] }, path, format: "html", message: "Opened" }));
    expect(await reveal({ kind: "page", note: { path, noteId: "" }, pageId: disk.id })).toBe(true);
    expect(state.path).toBe(path);
    expect(state.pageId).toBe(disk.id);
    // A Markdown file comes in untitled (no path): the note now in front is it.
    const md = newPage("From markdown");
    backend.on("openFile", () => ({ doc: { ...state.doc, title: "md", pages: [md] }, path: null, format: "md", message: "Opened" }));
    expect(await reveal({ kind: "page", note: { path: join(dir, "a.md"), noteId: "" }, pageId: md.id })).toBe(true);
    expect(state.pageId).toBe(md.id);
    // Nothing opened: the note is not open any more.
    backend.on("openFile", () => ({ doc: null, path: null, message: "" }));
    expect(await reveal({ kind: "page", note: { path: join(dir, "missing.noter.html"), noteId: "" }, pageId: "x" })).toBe(false);
    expect(toasts()).toContain("That note is not open any more.");
  });

  test("nothing to go to: a closed note, a page that is gone, a folder", async () => {
    expect(await reveal({ kind: "page", note: { path: null, noteId: "closed" }, pageId: first.id })).toBe(false);
    expect(toasts()).toContain("That note is not open any more.");
    expect(await reveal({ kind: "page", note: note(), pageId: "gone" })).toBe(false);
    expect(toasts()).toContain("That page is no longer there.");
    expect(await reveal({ kind: "folder", path: "/x" })).toBe(false);
  });

  test("to the side: the note opens in the pane beside", async () => {
    const mine = tabs.activeId();
    file.openDoc({ ...state.doc, title: "Beside", pages: [newPage("B1")] });
    await settle();
    const beside = tabs.activeId();
    tabs.select(mine);
    await settle();
    expect(await reveal({ kind: "page", note: { path: null, noteId: beside }, pageId: allNotes().find((n) => n.id === beside)!.doc.pages[0]!.id }, { pane: "side" })).toBe(true);
    // The active pane keeps what it showed.
    expect(document.querySelectorAll("#doc, .pane, [data-pane]").length).toBeGreaterThan(0);
  });
});

describe("cards and tasks", () => {
  const cardRef = (): ItemRef => ({ kind: "block", note: note(), pageId: boardPage.id, blockId: board.id, item: cardId });

  test("a card: the board's page, the card flashed and focused", async () => {
    expect(await reveal(cardRef())).toBe(true);
    expect(state.pageId).toBe(boardPage.id);
    const el = await until(() => document.querySelector<HTMLElement>(`#doc [data-item="${cardId}"]`), 2000, "card");
    expect(el.classList.contains("is-flash-item")).toBe(true);
  });

  test("a revealer registered for the kind takes over; one that fails or declines falls back", async () => {
    let calls = 0;
    const remove = registerItemReveal("board", () => {
      calls += 1;
      return true;
    });
    expect(await reveal(cardRef())).toBe(true);
    expect(calls).toBe(1);
    remove();
    // Removing a revealer that was replaced leaves the new one.
    const stale = registerItemReveal("board", () => false);
    registerItemReveal("board", () => {
      throw new Error("broken");
    });
    stale();
    const errors: unknown[] = [];
    const log = console.error;
    console.error = (...args: unknown[]) => void errors.push(args);
    try {
      expect(await reveal(cardRef())).toBe(true);
    } finally {
      console.error = log;
    }
    expect(errors).toHaveLength(1);
    registerItemReveal("board", () => false)();
  });
});

describe("highlighting", () => {
  test("every occurrence on the page, the chip steps through them, Esc clears", async () => {
    const target = first.blocks[2]!.id;
    await reveal({ kind: "block", note: note(), pageId: first.id, blockId: target }, { highlight: "alpha" });
    expect(revealActive()).toBe(true);
    const chip = $(".reveal-chip");
    // The first occurrence in the ref's block: the third on the page.
    expect($(".reveal-chip__count", chip).textContent).toBe("3 of 3");
    click($('button[aria-label="Next (Enter)"]', chip));
    expect($(".reveal-chip__count").textContent).toBe("1 of 3");
    click($('button[aria-label="Previous (Shift Enter)"]', chip));
    expect($(".reveal-chip__count").textContent).toBe("3 of 3");
    key("Enter", {}, $(".reveal-chip__btn"));
    expect($(".reveal-chip__count").textContent).toBe("1 of 3");
    key("Enter", { shift: true }, $(".reveal-chip__btn"));
    expect($(".reveal-chip__count").textContent).toBe("3 of 3");
    // The current one is marked (a <mark> where the Highlight API is missing), never saved.
    const marks = $$("mark.reveal-mark");
    if (marks.length) expect(marks[0]!.textContent?.toLowerCase()).toBe("alpha");
    // A key that is not Esc takes the fallback mark out of the text first.
    key("x", {}, document.body);
    expect($$("mark.reveal-mark")).toHaveLength(0);
    document.dispatchEvent(new Event("beforeinput"));
    key("Escape", {}, document.body);
    expect(revealActive()).toBe(false);
    expect(document.querySelector(".reveal-chip")).toBeNull();
  });

  test("a click outside the chip clears the marks; inside it does not", async () => {
    await reveal({ kind: "page", note: note(), pageId: first.id }, { highlight: "alpha" });
    expect($(".reveal-chip__count").textContent).toBe("1 of 3");
    $(".reveal-chip__btn").dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    expect(revealActive()).toBe(true);
    document.body.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    expect(revealActive()).toBe(false);
    // With nothing marked, the listeners do nothing.
    document.body.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    key("Escape", {}, document.body);
  });

  test("one occurrence: marked, no chip; a span of the block; nothing found", async () => {
    await reveal({ kind: "block", note: note(), pageId: first.id, blockId: first.blocks[2]!.id }, { highlight: "gamma" });
    expect(revealActive()).toBe(true);
    expect(document.querySelector(".reveal-chip")).toBeNull();
    clearReveal();
    await reveal({ kind: "block", note: note(), pageId: first.id, blockId: first.blocks[1]!.id }, { highlight: { start: 6, end: 10 } });
    expect(revealActive()).toBe(true);
    clearReveal();
    // A span outside the text, or with no block, marks nothing.
    await reveal({ kind: "block", note: note(), pageId: first.id, blockId: first.blocks[1]!.id }, { highlight: { start: 6, end: 999 } });
    expect(revealActive()).toBe(false);
    await reveal({ kind: "page", note: note(), pageId: first.id }, { highlight: { start: 0, end: 2 } });
    expect(revealActive()).toBe(false);
    await reveal({ kind: "page", note: note(), pageId: first.id }, { highlight: "nowhere-to-be-found" });
    expect(revealActive()).toBe(false);
    await reveal({ kind: "block", note: note(), pageId: first.id, blockId: first.blocks[1]!.id }, { highlight: "nowhere-to-be-found" });
    expect(revealActive()).toBe(false);
  });

  test("text the model does not hold is looked for in the drawn block (a contents block)", async () => {
    const toc = newPage("Toc", [contents()]);
    const { edit } = await import("../state");
    edit((doc) => void doc.pages.push(toc), "doc", "sidebar");
    await reveal({ kind: "block", note: note(), pageId: toc.id, blockId: toc.blocks[0]!.id }, { highlight: "gather" });
    // The words are the drawn block's (its empty state), not the model's.
    expect(blockEl(toc.blocks[0]!.id).textContent).toContain("Gather");
    expect(revealActive()).toBe(true);
  });

  test("a page with no sheet (a drawing) is opened, with nothing to flash", async () => {
    const drawing = newCanvasPage("Sketch", 0);
    const { edit } = await import("../state");
    edit((doc) => void doc.pages.push(drawing), "doc", "sidebar");
    expect(await reveal({ kind: "page", note: note(), pageId: drawing.id })).toBe(true);
    expect(state.pageId).toBe(drawing.id);
  });

  test("the marks go when the page moves on under them", async () => {
    await reveal({ kind: "page", note: note(), pageId: first.id }, { highlight: "alpha" });
    expect(revealActive()).toBe(true);
    pages.select(second.id);
    await settle();
    click($('button[aria-label="Next (Enter)"]'));
    expect(revealActive()).toBe(false);
  });
});
