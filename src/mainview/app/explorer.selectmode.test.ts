/**
 * Select mode in the one explorer tree (row 77): with the head's Select
 * button on, files, folders and open notes show a tick box like the page
 * rows, and a click ticks them instead of opening them; a folder's twisty
 * still opens it.
 */
import { afterEach, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { $, $$, boot, click, settle } from "../../../test/app";
import { escapeMenus, fileRow, forgetLastClick, seedVault, waitRow } from "../../../test/helpers/explorer";
import { refreshVault } from "../vaultview";
import { allNotes, state } from "../state";
import { clearSelection, selection, selectModeOn } from "../selection";

let root = "";
const p = (rel: string) => join(root, rel);

beforeAll(async () => {
  root = seedVault({ "Folder/": "", "Folder/inner.md": "# Inner\n", "one.md": "# One\n", "two.md": "# Two\n" });
  await boot();
  await refreshVault();
  await waitRow(p("Folder"));
});

afterEach(async () => {
  escapeMenus();
  clearSelection("files");
  forgetLastClick();
  await settle();
});

const selectButton = () => $('#sidebar .vault__tools [aria-label="Select several"]');

test("Select mode puts a tick box on every file, folder and open note row", async () => {
  expect(fileRow(p("one.md"))!.querySelector(".vault__check")).toBeNull();
  click(selectButton());
  await settle();
  expect(selectModeOn()).toBe(true);
  for (const path of [p("Folder"), p("one.md"), p("two.md")]) {
    const box = fileRow(path)!.querySelector<HTMLInputElement>(".vault__check")!;
    expect(box).not.toBeNull();
    expect(box.checked).toBe(false);
    expect(box.getAttribute("aria-label")).toMatch(/^Select /);
  }
  expect($$(".vault__row--note[data-session] .vault__check").length).toBeGreaterThan(0);
});

test("in Select mode a click ticks a file instead of opening it, and a second click unticks it", async () => {
  click(selectButton());
  await settle();
  const notesBefore = allNotes().length;
  click(fileRow(p("one.md"))!);
  await settle();
  expect(selection().map((ref) => (ref.kind === "note" ? ref.note.path : ref.kind === "folder" ? ref.path : ref.kind))).toEqual([p("one.md")]);
  expect(allNotes().length).toBe(notesBefore);
  expect(fileRow(p("one.md"))!.querySelector<HTMLInputElement>(".vault__check")!.checked).toBe(true);
  expect($(".selbar__count").textContent).toMatch(/1 file selected/);
  forgetLastClick();
  click(fileRow(p("one.md"))!);
  await settle();
  expect(selection()).toHaveLength(0);
});

test("the tick box ticks; Shift on it takes the run from the anchor", async () => {
  click(selectButton());
  await settle();
  click(fileRow(p("Folder"))!.querySelector(".vault__check")!);
  await settle();
  expect(selection()).toHaveLength(1);
  click(fileRow(p("two.md"))!.querySelector(".vault__check")!, { shiftKey: true });
  await settle();
  expect(selection().length).toBeGreaterThanOrEqual(3);
});

test("in Select mode a folder's twisty still opens it rather than ticking it", async () => {
  click(selectButton());
  await settle();
  const folder = fileRow(p("Folder"))!;
  const wasOpen = folder.getAttribute("aria-expanded") === "true";
  click(folder.querySelector(".vault__twisty")!);
  await settle();
  expect(fileRow(p("Folder"))!.getAttribute("aria-expanded")).toBe(String(!wasOpen));
  expect(selection()).toHaveLength(0);
});

test("an open note row ticks in Select mode instead of coming to the front", async () => {
  click(selectButton());
  await settle();
  const row = $$(".vault__row--note[data-session]")[0]!;
  const front = state.path;
  click(row.querySelector(".vault__label")!);
  await settle();
  expect(selection().some((ref) => ref.kind === "note")).toBe(true);
  expect(state.path).toBe(front);
});
