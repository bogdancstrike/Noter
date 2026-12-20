import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import type { ItemRef } from "../shared/itemref";
import { actionBarFor, actionsFor, applicableActions, registerAction, registerCoreActions, runAction, type ActionContext, type CoreOps } from "./actions";
import { clearSelection, isSelected, onSelection, select, selection, selectionAnchor, selectModeOn, setSelectMode } from "./selection";

const NOTE = { path: "/v/a.noter.html", noteId: "s1" };
const page = (id: string): ItemRef => ({ kind: "page", note: NOTE, pageId: id });
const file = (path: string): ItemRef => ({ kind: "note", note: { path, noteId: "" } });
const folder = (path: string): ItemRef => ({ kind: "folder", path });
const ctx = (refs: ItemRef[]): ActionContext => ({ selection: refs, focus: page("p0"), surface: "test" });

function fakeOps(confirm: boolean) {
  const calls: string[] = [];
  const ops: CoreOps = {
    activeNoteId: () => "s1",
    pageRoots: (ids) => ids,
    open: () => void calls.push("open"),
    openToSide: () => void calls.push("side"),
    graphFromPages: (roots) => void calls.push(`graph:${roots}`),
    showInGraph: () => void calls.push("show"),
    movePagesInto: () => void calls.push("movePages"),
    moveFilesInto: () => void calls.push("moveFiles"),
    duplicatePages: () => void calls.push("dup"),
    exportPages: (roots) => void calls.push(`export:${roots}`),
    copyText: (text) => void calls.push(`copy:${text}`),
    linkFor: (ref) => `[[${(ref as { pageId: string }).pageId}]]`,
    confirmDelete: async (what) => {
      calls.push(`confirm:${what.pageIds.length}+${what.paths.length}`);
      return confirm;
    },
    deletePages: (roots) => void calls.push(`delete:${roots}`),
    trashFiles: (paths) => void calls.push(`trash:${paths}`),
    clearSelection: () => void calls.push("clear"),
  };
  return { ops, calls };
}

const ids = (refs: ItemRef[]) => applicableActions(ctx(refs)).map((action) => action.id);
const labels = (refs: ItemRef[]) => actionsFor(ctx(refs)).filter((entry) => entry.label).map((entry) => entry.label);

let dispose: () => void = () => {};
let calls: string[] = [];

beforeEach(() => {
  const made = fakeOps(true);
  calls = made.calls;
  dispose = registerCoreActions(made.ops);
});
afterEach(() => dispose());

describe("actionsFor: which core actions apply", () => {
  test("nothing picked: nothing offered", () => {
    expect(ids([])).toEqual([]);
    expect(actionsFor(ctx([]))).toEqual([]);
    expect(actionBarFor(ctx([]))).toEqual([]);
  });

  test("pages only: the page actions, grouped open › create › view › organise › share › danger", () => {
    expect(ids([page("a"), page("b")])).toEqual([
      "core.graph-from",
      "core.show-in-graph",
      "core.move-pages",
      "core.duplicate",
      "core.export",
      "core.copy",
      "core.clear",
      "core.delete",
    ]);
    expect(labels([page("a"), page("b")])).toContain("Create a graph from them");
    expect(actionBarFor(ctx([page("a"), page("b")])).map((button) => button.title)).toEqual(["Create a graph from them", "Export…", "Move into…", "Copy links", "Delete 2 pages…"]);
  });

  test("one page: Open and Open to the side join", () => {
    expect(ids([page("a")]).slice(0, 2)).toEqual(["core.open", "core.open-side"]);
  });

  test("files only: open, move, copy paths, delete; no page actions", () => {
    const refs = [file("/v/x.md"), folder("/v/dir")];
    expect(ids(refs)).toEqual(["core.move-files", "core.copy", "core.clear", "core.delete"]);
    expect(ids([file("/v/x.md"), file("/v/y.md")])).toContain("core.open");
    expect(labels(refs)).toContain("Copy the paths");
    expect(actionBarFor(ctx([file("/v/x.md"), file("/v/y.md")])).map((button) => button.id)).toEqual(["core.move-files", "core.copy", "core.open", "core.delete"]);
  });

  test("mixed: what works on both (graph from the pages, copy, delete)", () => {
    const refs = [page("a"), page("b"), file("/v/x.md")];
    expect(ids(refs)).toEqual(["core.graph-from", "core.copy", "core.clear", "core.delete"]);
    expect(labels(refs)).toContain("Delete 2 pages, 1 file…");
    expect(labels(refs)).toContain("Copy links and paths");
  });

  test("a page of a note not in front, or a tag, rules the page actions out", () => {
    const other: ItemRef = { kind: "page", note: { path: null, noteId: "s9" }, pageId: "x" };
    expect(ids([page("a"), other])).not.toContain("core.export");
    expect(ids([page("a"), other])).not.toContain("core.delete");
    expect(ids([{ kind: "tag", name: "t" }])).toEqual(["core.clear"]);
  });

  test("separators fall between groups only", () => {
    const entries = actionsFor(ctx([page("a"), page("b")]), { heading: "2 pages selected" });
    expect(entries[0]).toEqual({ group: "2 pages selected" });
    expect(entries.at(-1)!.label).toBe("Delete 2 pages…");
    expect(entries.at(-1)!.className).toBe("danger");
    for (let at = 1; at < entries.length; at += 1) expect(!!entries[at]!.separator && !!entries[at - 1]!.separator).toBe(false);
  });

  test("exclude leaves ids out (a single row's menu has its own Delete)", () => {
    expect(ids([page("a")])).toContain("core.delete");
    expect(applicableActions(ctx([page("a")]), { exclude: ["core.delete"] }).map((action) => action.id)).not.toContain("core.delete");
  });
});

describe("delete is always confirmed", () => {
  test("confirmed: pages deleted, files trashed, selection cleared", async () => {
    await applicableActions(ctx([page("a"), file("/v/x.md")])).find((action) => action.id === "core.delete")!.run(ctx([page("a"), file("/v/x.md")]));
    expect(calls).toEqual(["confirm:1+1", "delete:a", "trash:/v/x.md", "clear"]);
  });

  test("cancelled: nothing changes", async () => {
    dispose();
    const made = fakeOps(false);
    dispose = registerCoreActions(made.ops);
    const action = applicableActions(ctx([page("a")])).find((entry) => entry.id === "core.delete")!;
    await action.run(ctx([page("a")]));
    expect(made.calls).toEqual(["confirm:1+0"]);
  });

  test("every danger action of the core asks before it acts", async () => {
    dispose();
    const made = fakeOps(false);
    dispose = registerCoreActions(made.ops);
    for (const action of applicableActions(ctx([page("a"), file("/v/x.md")])).filter((entry) => entry.danger)) {
      await action.run(ctx([page("a"), file("/v/x.md")]));
    }
    expect(made.calls.every((call) => call.startsWith("confirm:"))).toBe(true);
  });
});

describe("the registry", () => {
  test("a registered action shows up and goes away with its disposer", () => {
    const run = mock(() => {});
    const off = registerAction({ id: "test.count", title: "Count", group: "view", appliesTo: (c) => c.selection.length > 0, run });
    expect(ids([page("a")])).toContain("test.count");
    expect(runAction("test.count", ctx([page("a")]))).toBe(true);
    expect(run).toHaveBeenCalledTimes(1);
    expect(runAction("test.count", ctx([]))).toBe(false);
    off();
    expect(ids([page("a")])).not.toContain("test.count");
  });

  test("bad actions are refused; a throwing appliesTo is just not offered", () => {
    expect(() => registerAction({ id: "", title: "x", group: "view", appliesTo: () => true, run: () => {} })).toThrow();
    expect(() => registerAction({ id: "x", title: "x", group: "nope" as never, appliesTo: () => true, run: () => {} })).toThrow();
    const off = registerAction({ id: "test.throws", title: "T", group: "view", appliesTo: () => { throw new Error("no"); }, run: () => {} });
    expect(ids([page("a")])).not.toContain("test.throws");
    off();
  });
});

describe("the selection", () => {
  afterEach(() => clearSelection("test"));

  test("replace, add, toggle, range", () => {
    select([page("a")], { from: "test" });
    select([page("b")], { from: "test", mode: "add" });
    expect(selection().length).toBe(2);
    select([page("a")], { from: "test", mode: "toggle" });
    expect(isSelected(page("a"))).toBe(false);
    expect(selectionAnchor()).toEqual(page("a"));
    select([page("c"), page("d")], { from: "test", mode: "range" });
    expect(selection().map((ref) => (ref as { pageId: string }).pageId)).toEqual(["b", "c", "d"]);
    expect(selectionAnchor()).toEqual(page("a"));
    select([file("/v/x.md")], { from: "test" });
    expect(selection()).toEqual([file("/v/x.md")]);
  });

  test("a file picked on disk is the same as the note open in a tab", () => {
    select([file("/v/a.noter.html")], { from: "test" });
    expect(isSelected({ kind: "note", note: NOTE })).toBe(true);
  });

  test("listeners hear real changes only, with who made them", () => {
    const heard: string[] = [];
    const off = onSelection((refs, from) => heard.push(`${from}:${refs.length}`));
    select([page("a")], { from: "pages" });
    select([page("a")], { from: "pages" });
    select([page("b")], { from: "files", mode: "add" });
    clearSelection("palette");
    clearSelection("palette");
    off();
    expect(heard).toEqual(["pages:1", "files:2", "palette:0"]);
  });

  test("select mode is part of it; turning it off empties the selection", () => {
    setSelectMode(true, "test");
    expect(selectModeOn()).toBe(true);
    select([page("a")], { from: "test" });
    setSelectMode(false, "test");
    expect(selectModeOn()).toBe(false);
    expect(selection()).toEqual([]);
  });
});

describe("actionsFor: cards and tasks (block refs with an item)", () => {
  const card = (item: string): ItemRef => ({ kind: "block", note: NOTE, pageId: "p1", blockId: "kb1", item });

  test("one card: Open and Open to the side, no page-only actions", () => {
    const got = ids([card("a")]);
    expect(got.slice(0, 2)).toEqual(["core.open", "core.open-side"]);
    for (const pageOnly of ["core.graph-from", "core.show-in-graph", "core.move-pages", "core.duplicate", "core.export", "core.copy", "core.delete"]) {
      expect(got).not.toContain(pageOnly);
    }
  });

  test("several cards: no single-item open; a card with pages is not a page selection", () => {
    expect(ids([card("a"), card("b")])).not.toContain("core.open");
    expect(ids([card("a"), page("x")])).not.toContain("core.export");
  });

  test("a feature's item action joins the same menu, in its group's place", () => {
    const off = registerAction({
      id: "test.item-linked",
      group: "open",
      order: 1,
      title: "Open linked page",
      appliesTo: (c) => c.selection.length === 1 && c.selection[0]!.kind === "block" && !!(c.selection[0] as { item?: string }).item,
      run: () => {},
    });
    try {
      expect(ids([card("a")]).slice(0, 3)).toEqual(["core.open", "core.open-side", "test.item-linked"]);
      expect(ids([page("a")])).not.toContain("test.item-linked");
    } finally {
      off();
    }
  });
});
