/**
 * A click on the explorer is not lost to a repaint. In the real app a
 * repaint between a button's mousedown and its mouseup swapped the button
 * for a copy, and the click went nowhere (row 35: + after naming a page;
 * row 57: the headings button right after typing):
 * - leaving the page title repaints the explorer only when it changed;
 * - the explorer's head is kept while it would be drawn the same;
 * - the outline's catch-up after typing waits while a button is held.
 */
import { beforeAll, expect, test } from "bun:test";
import { $, $$, boot, settle, until } from "../../../test/app";
import { page } from "../../../test/helpers/editor";
import { paragraph } from "../../shared/document";
import { setSelectMode } from "../selection";
import { currentPage, paint, typed } from "../state";
import { sameHead } from "../vaultview";

beforeAll(async () => {
  await boot();
});

const plus = () => $('#sidebar .vault__tools [aria-label="Add"]');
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

test("a repaint keeps the head's buttons while they look the same, and draws them anew when they change", async () => {
  await page(paragraph("x"));
  await settle();
  const button = plus();
  const row = $("#sidebar .tree__row[data-page]");
  paint("sidebar");
  expect(button.isConnected).toBe(true);
  // The rest of the explorer is redrawn.
  expect(row.isConnected).toBe(false);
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
  const row = $("#sidebar .tree__row[data-page]");
  document.dispatchEvent(new Event("pointerdown"));
  typed();
  await sleep(600);
  expect(row.isConnected).toBe(true);
  document.dispatchEvent(new Event("pointerup"));
  await until(() => !row.isConnected, 1000, "the explorer redrawn after the release");
});

test("without a press the catch-up comes after a short pause", async () => {
  await page(paragraph("x"));
  await settle();
  const row = $("#sidebar .tree__row[data-page]");
  typed();
  await sleep(100);
  expect(row.isConnected).toBe(true);
  await until(() => !row.isConnected, 1000, "the explorer redrawn");
});
