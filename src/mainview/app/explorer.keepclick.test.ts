/**
 * A click on the explorer is not lost to a repaint. In the real app a
 * repaint between a button's mousedown and its mouseup swapped the button
 * for a copy, and the click went nowhere (row 35: + after naming a page;
 * row 57: the headings button right after typing):
 * - leaving the page title repaints the explorer only when it changed;
 * - the explorer's head is kept while it would be drawn the same;
 * - so is the selection bar: a drawing's frame that loses the focus to a
 *   click on the bar's More writes its scene, a repaint in mid-click
 *   (the drawing's picks into the Selection, under Tauri);
 * - the outline's catch-up after typing waits while a button is held.
 */
import { beforeAll, expect, test } from "bun:test";
import { $, $$, boot, settle, until } from "../../../test/app";
import { page } from "../../../test/helpers/editor";
import { newPage as makePage, paragraph } from "../../shared/document";
import { closeMenu } from "../dom";
import { pageRef } from "../platform";
import { clearSelection, select, selection, setSelectMode } from "../selection";
import { currentPage, paint, state, typed } from "../state";
import { sameHead } from "../vaultview";

beforeAll(async () => {
  await boot();
});

const plus = () => $('#sidebar .vault__tools [aria-label="Add"]');
const shows = (title: string) => $$("#sidebar .tree__title").some((el) => el.textContent === title);
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

test("an unchanged title left by blur keeps the explorer's buttons; a changed one repaints it with the new name", async () => {
  await page(paragraph("x"));
  await settle();
  const title = $("#doc .sheet__title");
  title.focus();
  const button = plus();
  title.dispatchEvent(new FocusEvent("blur"));
  await settle();
  expect(button.isConnected).toBe(true);

  title.innerHTML = "Renamed here";
  title.dispatchEvent(new FocusEvent("blur"));
  await settle();
  expect(currentPage().title).toBe("Renamed here");
  expect($$("#sidebar .tree__title").some((el) => el.textContent?.trim() === "Renamed here")).toBe(true);
});

test("a repaint keeps the head's buttons and the rows while they look the same, and draws them anew when they change", async () => {
  await page(paragraph("x"));
  await settle();
  const button = plus();
  const row = $("#sidebar .tree__row[data-page]");
  paint("sidebar");
  expect(button.isConnected).toBe(true);
  expect(row.isConnected).toBe(true);
  // Select mode presses the Select button: a new head.
  setSelectMode(true, "pages");
  await settle();
  expect(button.isConnected).toBe(false);
  expect($('#sidebar [aria-label="Select several"]').getAttribute("aria-pressed")).toBe("true");
  setSelectMode(false, "pages");
  await settle();
  // One head only, first in the explorer.
  expect($$("#sidebar .vault__head")).toHaveLength(1);
  expect($("#sidebar .side__body").firstElementChild!.classList.contains("vault__head")).toBe(true);
});

test("a repaint keeps the selection bar while it looks the same: a press on its More still opens the menu", async () => {
  await page(paragraph("x"));
  state.doc.pages.push(makePage("Second"), makePage("Third"));
  paint("sidebar");
  await settle();
  const ids = state.doc.pages.map((entry) => entry.id);
  select([pageRef(ids[0]!), pageRef(ids[1]!)], { from: "pages", mode: "replace" });
  await settle();
  const more = $('#sidebar .selbar [aria-label="More actions"]');
  more.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
  // The repaint between the press and the release (the frame's blur writes its scene).
  paint("sidebar");
  expect(more.isConnected).toBe(true);
  // One bar, still the explorer's last part, under the redrawn tree.
  expect($$("#sidebar .selbar")).toHaveLength(1);
  expect($("#sidebar .side__body").lastElementChild).toBe(more.closest(".selbar")!);
  expect(more.closest(".selbar")!.previousElementSibling!.classList.contains("vault__tree")).toBe(true);
  more.click();
  expect(document.querySelector(".pop")?.textContent).toContain("2 pages selected");
  closeMenu();
  // Three picked: drawn anew, with the new count.
  select([pageRef(ids[0]!), pageRef(ids[1]!), pageRef(ids[2]!)], { from: "pages", mode: "replace" });
  await settle();
  expect(more.isConnected).toBe(false);
  expect($("#sidebar .selbar__count").textContent).toBe("3 pages selected");
  // The bar's buttons act on the selection as it is when clicked.
  select([pageRef(ids[1]!), pageRef(ids[2]!)], { from: "pages", mode: "replace" });
  await settle();
  expect(selection()).toHaveLength(2);
  clearSelection("pages");
  await settle();
  expect($$("#sidebar .selbar")).toHaveLength(0);
});

test("sameHead: the same markup is the same head; a pressed state differs; an open menu's marks don't count", () => {
  const make = (pressed: boolean, open = false) => {
    const head = document.createElement("div");
    head.innerHTML = `<button aria-label="Add" aria-haspopup="menu" aria-expanded="${open}"${open ? ' data-menu-open="true"' : ""}></button><button aria-pressed="${pressed}"></button>`;
    return head;
  };
  expect(sameHead(make(false), make(false))).toBe(true);
  expect(sameHead(make(false), make(true))).toBe(false);
  expect(sameHead(make(false, true), make(false))).toBe(true);
});

test("a button held down holds back the outline's catch-up after typing; the release lets it through", async () => {
  await page(paragraph("x"));
  await settle();
  document.dispatchEvent(new Event("pointerdown"));
  currentPage().title = "Typed under a press";
  typed();
  await sleep(600);
  expect(shows("Typed under a press")).toBe(false);
  document.dispatchEvent(new Event("pointerup"));
  await until(() => shows("Typed under a press"), 1000, "the explorer redrawn after the release");
});

test("without a press the catch-up comes after a short pause", async () => {
  await page(paragraph("x"));
  await settle();
  currentPage().title = "Typed and paused";
  typed();
  await sleep(100);
  expect(shows("Typed and paused")).toBe(false);
  await until(() => shows("Typed and paused"), 1000, "the explorer redrawn");
});
