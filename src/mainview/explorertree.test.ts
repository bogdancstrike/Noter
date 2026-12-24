/** explorertree.ts: the list of the explorer's rows, read without drawing it. */
import { beforeEach, expect, test } from "bun:test";
import type { ItemRef } from "../shared/itemref";
import { filtering, passesFilter, pickRange, RowList, setExplorerFilter, showRows, type ExplorerRow } from "./explorertree";
import { clearSelection, select, selection, setSelectionAnchor } from "./selection";

const file = (path: string): ItemRef => ({ kind: "note", note: { path, noteId: "" } });
const page = (id: string): ItemRef => ({ kind: "page", note: { path: "/v/a.md", noteId: "s1" }, pageId: id });

let list: RowList;
let row: Record<string, ExplorerRow>;

/** The open note a.md between a folder and b.md, its pages (one with a heading) under it. */
beforeEach(() => {
  clearSelection();
  setSelectionAnchor(null);
  list = new RowList();
  row = {};
  const add = (key: string, kind: ExplorerRow["kind"], level: number, ref: ItemRef | null, expanded: boolean | null = null) => {
    const el = document.createElement("div");
    el.setAttribute("role", "treeitem");
    el.dataset.key = key;
    row[key] = list.add({ kind, key, level, depth: level - 1, expanded, ref, el, ...(kind === "page" || kind === "heading" ? { pageId: key } : { path: key }) });
  };
  add("F", "folder", 1, { kind: "folder", path: "F" }, true);
  add("F/in", "file", 2, file("F/in"));
  add("a", "file", 1, file("a"), true);
  add("p1", "page", 2, page("p1"), true);
  add("h", "heading", 3, null);
  add("p2", "page", 3, page("p2"));
  add("p3", "page", 2, page("p3"));
  add("b", "file", 1, file("b"));
  showRows(list);
});

const keys = (rows: ExplorerRow[] | null) => rows?.map((entry) => entry.key);

test("each row knows its parent, what is under it and what comes after", () => {
  expect(Object.values(row).map((entry) => entry.parent?.key ?? null)).toEqual([null, "F", null, "a", "p1", "p1", "a", null]);
  expect(keys(list.under(row.a!))).toEqual(["p1", "h", "p2", "p3"]);
  expect(list.under(row.b!)).toEqual([]);
  expect(list.after(row.p1!)?.key).toBe("h");
  expect(list.after(row.p1!, true)?.key).toBe("p3");
  expect(list.after(row.b!, true)).toBeNull();
});

test("a row is found by its key, or from anything inside its element", () => {
  const label = row.p2!.el!.appendChild(document.createElement("span"));
  expect(list.of(label)).toBe(row.p2!);
  expect(list.of(document.body)).toBeNull();
  expect(list.byKey("b")).toBe(row.b!);
  expect(list.byKey(null)).toBeNull();
});

test("a Shift range keeps to one kind: files skip the pages between them, pages the headings; either way up", () => {
  expect(keys(list.between(file("F/in"), row.b!))).toEqual(["F/in", "a", "b"]);
  expect(keys(list.between(page("p3"), row.p1!))).toEqual(["p1", "p2", "p3"]);
  // From a file to a page there is no run.
  expect(list.between(file("a"), row.p2!)).toBeNull();
});

test("pickRange adds the run from the anchor to what is picked, and says when there is none", () => {
  select([file("F/in")], { from: "files" });
  expect(pickRange(row.a!, "files")).toBe(true);
  expect(selection()).toEqual([file("F/in"), file("a")]);
  expect(pickRange(row.p2!, "pages")).toBe(false);
  expect(pickRange(row.p2!, "pages", page("p1"))).toBe(true);
  expect(selection()).toHaveLength(4);
});

test("the filter takes a name with every word in it, in any order and case; blanks alone filter nothing", () => {
  setExplorerFilter("  ");
  expect(filtering()).toBe(false);
  expect(passesFilter("Anything")).toBe(true);
  setExplorerFilter(" plan  road ");
  expect(filtering()).toBe(true);
  expect(passesFilter("Road map PLAN")).toBe(true);
  expect(passesFilter("Road map")).toBe(false);
  setExplorerFilter("");
});
