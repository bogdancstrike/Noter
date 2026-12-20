/**
 * The action registry's edges and the core actions' runs (actions.ts),
 * and the Selection's contract (selection.ts), beside actions.test.ts.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { ItemRef } from "../shared/itemref";
import {
  actionBarFor,
  actionEntry,
  actionsFor,
  allActions,
  applicableActions,
  exportPages,
  planMenu,
  registerAction,
  registerCoreActions,
  runAction,
  splitSelection,
  type Action,
  type ActionContext,
  type CoreOps,
} from "./actions";
import {
  clearSelection,
  isSelected,
  onSelection,
  pruneSelection,
  select,
  selection,
  selectionAnchor,
  selectionSource,
  selectModeOn,
  setSelectionAnchor,
  setSelectMode,
} from "./selection";

const NOTE = { path: "/v/a.noter.html", noteId: "s1" };
const page = (id: string): ItemRef => ({ kind: "page", note: NOTE, pageId: id });
const file = (path: string): ItemRef => ({ kind: "note", note: { path, noteId: "" } });
const folder = (path: string): ItemRef => ({ kind: "folder", path });
const ctx = (refs: ItemRef[]): ActionContext => ({ selection: refs, focus: null, surface: "test" });

function fakeOps(confirm: boolean) {
  const calls: string[] = [];
  const ops: CoreOps = {
    activeNoteId: () => "s1",
    pageRoots: (ids) => ids.filter((id) => id !== "child"),
    open: () => void calls.push("open"),
    openToSide: (ref) => void calls.push(`side:${(ref as { pageId?: string }).pageId}`),
    graphFromPages: (roots) => void calls.push(`graph:${roots}`),
    showInGraph: (roots) => void calls.push(`show:${roots}`),
    movePagesInto: (roots) => void calls.push(`movePages:${roots}`),
    moveFilesInto: (paths) => void calls.push(`moveFiles:${paths}`),
    duplicatePages: (roots) => void calls.push(`dup:${roots}`),
    exportPages: (roots) => void calls.push(`export:${roots}`),
    copyText: (text, what) => void calls.push(`copy:${text}|${what}`),
    linkFor: (ref) => `[[${(ref as { pageId: string }).pageId}]]`,
    confirmDelete: async (what) => {
      calls.push(`confirm:${what.pageIds.join(",")}+${what.paths.join(",")}`);
      return confirm;
    },
    deletePages: (roots) => void calls.push(`delete:${roots}`),
    trashFiles: async (paths) => void calls.push(`trash:${paths}`),
    clearSelection: () => void calls.push("clear"),
  };
  return { ops, calls };
}

function noisy<T>(run: () => T): T {
  const error = console.error;
  console.error = () => {};
  try {
    return run();
  } finally {
    console.error = error;
  }
}

describe("the registry", () => {
  test("refuses an action without its parts or with an unknown group", () => {
    expect(() => registerAction({ id: "", title: "x", group: "open", appliesTo: () => true, run: () => {} })).toThrow(/needs an id/);
    expect(() => registerAction({ id: "a", title: "x", group: "open", appliesTo: () => true } as unknown as Action)).toThrow(/needs an id/);
    expect(() => registerAction({ id: "a", title: "x", group: "nowhere" as never, appliesTo: () => true, run: () => {} })).toThrow(/Unknown action group/);
  });

  test("registering an id again replaces it; the old disposer then leaves the new one alone", () => {
    const first = registerAction({ id: "t.same", title: "First", group: "view", appliesTo: () => true, run: () => {} });
    const second = registerAction({ id: "t.same", title: "Second", group: "view", appliesTo: () => true, run: () => {} });
    expect(allActions().filter((action) => action.id === "t.same").map((action) => action.title)).toEqual(["Second"]);
    first();
    expect(allActions().some((action) => action.id === "t.same")).toBe(true);
    second();
    expect(allActions().some((action) => action.id === "t.same")).toBe(false);
  });

  test("an appliesTo that throws leaves the action out; the others still come", () => {
    const off = registerAction({
      id: "t.broken",
      title: "Broken",
      group: "view",
      appliesTo: () => {
        throw new Error("no");
      },
      run: () => {},
    });
    const ok = registerAction({ id: "t.fine", title: "Fine", group: "view", appliesTo: () => true, run: () => {} });
    const ids = noisy(() => applicableActions(ctx([page("a")])).map((action) => action.id));
    expect(ids).toContain("t.fine");
    expect(ids).not.toContain("t.broken");
    off();
    ok();
  });

  test("runAction by id: only when registered and applicable; failures are reported, not thrown", async () => {
    const ran: string[] = [];
    const offA = registerAction({ id: "t.never", title: "Never", group: "view", appliesTo: () => false, run: () => void ran.push("never") });
    const offB = registerAction({
      id: "t.throws",
      title: "Throws",
      group: "view",
      appliesTo: () => true,
      run: () => {
        ran.push("throws");
        throw new Error("sync failure");
      },
    });
    const offC = registerAction({
      id: "t.rejects",
      title: "Rejects",
      group: "view",
      appliesTo: () => true,
      run: async () => {
        ran.push("rejects");
        throw "";
      },
    });
    expect(runAction("t.missing", ctx([]))).toBe(false);
    expect(runAction("t.never", ctx([]))).toBe(false);
    const errors: unknown[] = [];
    const error = console.error;
    console.error = (...args: unknown[]) => void errors.push(args[0]);
    try {
      expect(runAction("t.throws", ctx([]))).toBe(true);
      expect(runAction("t.rejects", ctx([]))).toBe(true);
      // An action given itself runs even where its appliesTo says no.
      expect(runAction(allActions().find((action) => action.id === "t.never")!, ctx([]))).toBe(true);
      await new Promise((resolve) => setTimeout(resolve, 20));
    } finally {
      console.error = error;
    }
    expect(ran).toEqual(["throws", "rejects", "never"]);
    expect(errors).toEqual(["action t.throws failed", "action t.rejects failed"]);
    offA();
    offB();
    offC();
  });

  test("actionEntry: SVG icons kept as they are, icon ids drawn, hints from functions", () => {
    const action: Action = {
      id: "t.entry",
      title: (c) => `Do ${c.selection.length}`,
      icon: "<svg></svg>",
      hint: (c) => `for ${c.surface}`,
      group: "view",
      danger: true,
      appliesTo: () => true,
      run: () => {},
    };
    const entry = actionEntry(action, ctx([page("a")]));
    expect(entry.label).toBe("Do 1");
    expect(entry.icon).toBe("<svg></svg>");
    expect(entry.hint).toBe("for test");
    expect(entry.className).toBe("danger");
    expect(actionEntry({ ...action, icon: "lucide:link" }, ctx([])).icon).toContain("<svg");
    expect(actionEntry({ ...action, icon: undefined }, ctx([])).icon).toBeUndefined();
  });

  test("actionsFor puts a heading first when asked", () => {
    const off = registerAction({ id: "t.head", title: "Headed", group: "view", appliesTo: () => true, run: () => {} });
    const entries = actionsFor(ctx([page("a")]), { heading: "1 page selected" });
    expect(entries[0]).toEqual({ group: "1 page selected" });
    off();
  });
});

describe("the core actions, run", () => {
  let dispose: () => void = () => {};
  let calls: string[] = [];
  beforeEach(() => {
    const made = fakeOps(true);
    calls = made.calls;
    dispose = registerCoreActions(made.ops);
  });
  afterEach(() => dispose());

  const run = async (id: string, refs: ItemRef[]) => {
    expect(runAction(id, ctx(refs))).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
  };

  test("open, open to the side, graph, show in graph, move, duplicate, export", async () => {
    await run("core.open", [page("a")]);
    await run("core.open-side", [page("a")]);
    await run("core.graph-from", [page("a"), page("child")]);
    await run("core.show-in-graph", [page("a")]);
    await run("core.move-pages", [page("a"), page("b")]);
    await run("core.move-files", [file("/v/x.md"), folder("/v/dir")]);
    await run("core.duplicate", [page("a")]);
    await run("core.export", [page("a"), page("child")]);
    expect(calls).toEqual(["open", "side:a", "graph:a", "show:a", "movePages:a,b", "moveFiles:/v/x.md,/v/dir", "dup:a", "clear", "export:a"]);
  });

  test("copy: links for pages, paths for files, both together", async () => {
    const title = (refs: ItemRef[]) => actionsFor(ctx(refs)).find((entry) => entry.label?.startsWith("Copy"))!;
    expect(title([page("a")]).label).toBe("Copy link");
    expect(title([page("a"), page("b")]).label).toBe("Copy links");
    expect(title([file("/v/x.md")]).label).toBe("Copy the path");
    expect(title([file("/v/x.md"), folder("/v/d")]).label).toBe("Copy the paths");
    const mixed = title([page("a"), file("/v/x.md")]);
    expect(mixed.label).toBe("Copy links and paths");
    expect(mixed.hint).toContain("[[Title]]");
    await run("core.copy", [page("a"), file("/v/x.md")]);
    expect(calls).toEqual(["copy:[[a]]\n/v/x.md|1 link and 1 path"]);
  });

  test("delete confirms first, then deletes pages and trashes files, then clears", async () => {
    await run("core.delete", [page("a"), file("/v/x.md")]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls).toEqual(["confirm:a+/v/x.md", "delete:a", "trash:/v/x.md", "clear"]);
    expect(actionsFor(ctx([file("/v/x.md")])).find((entry) => entry.label?.startsWith("Delete"))!.hint).toBe("Files go to the Trash");
  });

  test("delete does nothing when the confirmation says no", async () => {
    dispose();
    const made = fakeOps(false);
    calls = made.calls;
    dispose = registerCoreActions(made.ops);
    await run("core.delete", [page("a")]);
    expect(calls).toEqual(["confirm:a+"]);
  });

  test("the selection bar: at most four primary buttons, then Delete", () => {
    const bar = actionBarFor(ctx([page("a"), page("b")]));
    expect(bar.map((button) => button.id)).toEqual(["core.graph-from", "core.export", "core.move-pages", "core.copy", "core.delete"]);
    expect(bar.at(-1)!.danger).toBe(true);
    expect(bar[0]!.icon).toContain("<svg");
    bar[1]!.run();
    expect(calls).toEqual(["export:a,b"]);
  });

  test("the selection bar keeps Move beside Graph and Export when the knowledge graph takes the first slot (row 77)", () => {
    const off = registerAction({ id: "t.kg", title: "Knowledge graph from these", group: "view", primary: 0, appliesTo: () => true, run: () => {} });
    try {
      const ids = actionBarFor(ctx([page("a"), page("b")])).map((button) => button.id);
      expect(ids).toEqual(["t.kg", "core.graph-from", "core.export", "core.move-pages", "core.delete"]);
    } finally {
      off();
    }
  });

  test("clear the selection", async () => {
    await run("core.clear", [page("a")]);
    expect(calls).toEqual(["clear"]);
  });

  test("exportPages goes through the installed ops' roots, and ignores an empty list", () => {
    exportPages([]);
    expect(calls).toEqual([]);
    exportPages(["a", "child", "b"]);
    expect(calls).toEqual(["export:a,b"]);
  });

  test("splitSelection: a page of another note and a tag are 'other'", () => {
    const other: ItemRef = { kind: "page", note: { path: null, noteId: "s2" }, pageId: "z" };
    const tag = { kind: "tag", tag: "x" } as unknown as ItemRef;
    const parts = splitSelection([page("a"), other, file("/v/x.md"), folder("/v/d"), tag], "s1");
    expect(parts.pages.map((ref) => ref.pageId)).toEqual(["a"]);
    expect(parts.paths).toEqual(["/v/x.md", "/v/d"]);
    expect(parts.other).toEqual([other, tag]);
  });
});

describe("planMenu: one order for every menu", () => {
  const act = (id: string, group: Action["group"], extra: Partial<Action> = {}): Action => ({ id, title: id, group, appliesTo: () => true, run: () => {}, ...extra });

  test("lead verbs in LEAD_VERBS order, a plugin's open verb after them, primaries inline, the rest in More, danger last", () => {
    const plan = planMenu([
      act("core.copy", "share", { primary: 4 }),
      act("plugin.open-raw", "open"),
      act("core.open", "open", { primary: 5 }),
      act("core.open-side", "open"),
      act("core.export", "share", { primary: 2 }),
      act("core.duplicate", "organise"),
      act("core.clear", "danger"),
      act("core.delete", "danger", { danger: true }),
    ]);
    expect(plan.lead.map((a) => a.id)).toEqual(["core.open", "core.open-side", "plugin.open-raw", "core.copy"]);
    expect(plan.inline.map((a) => a.id)).toEqual(["core.export"]);
    expect(plan.more.map((a) => a.id)).toEqual(["core.duplicate"]);
    expect(plan.danger.map((a) => a.id)).toEqual(["core.clear", "core.delete"]);
  });
});

describe("the Selection", () => {
  afterEach(() => clearSelection());

  test("replace, add, toggle and range; the anchor stays put on a range", () => {
    const seen: string[] = [];
    const off = onSelection((refs, from) => seen.push(`${from}:${refs.length}`));
    select([page("a"), page("a"), page("b")], { from: "pages" });
    expect(selection().map((ref) => (ref as { pageId: string }).pageId)).toEqual(["a", "b"]);
    expect(selectionSource()).toBe("pages");
    expect((selectionAnchor() as { pageId: string }).pageId).toBe("b");
    select([page("c")], { from: "files", mode: "range" });
    expect((selectionAnchor() as { pageId: string }).pageId).toBe("b");
    expect(selectionSource()).toBe("files");
    select([page("a")], { from: "pages", mode: "toggle" });
    expect(isSelected(page("a"))).toBe(false);
    select([page("a")], { from: "pages", mode: "toggle" });
    expect(isSelected(page("a"))).toBe(true);
    // No change, no news.
    const before = seen.length;
    select([page("a")], { from: "pages", mode: "add" });
    expect(seen.length).toBe(before);
    off();
    expect(seen).toEqual(["pages:2", "files:3", "pages:2", "pages:3"]);
  });

  test("a listener that throws does not stop the others", () => {
    const seen: number[] = [];
    const offA = onSelection(() => {
      throw new Error("bad listener");
    });
    const offB = onSelection((refs) => void seen.push(refs.length));
    noisy(() => select([page("a")], { from: "pages" }));
    expect(seen).toEqual([1]);
    offA();
    offB();
  });

  test("setSelectionAnchor and pruneSelection (quietly)", () => {
    const seen: number[] = [];
    const off = onSelection((refs) => void seen.push(refs.length));
    setSelectionAnchor(page("z"));
    expect((selectionAnchor() as { pageId: string }).pageId).toBe("z");
    select([page("a"), page("b")], { from: "pages", mode: "add" });
    pruneSelection((ref) => (ref as { pageId: string }).pageId === "a");
    expect(selection().length).toBe(1);
    expect(selectionAnchor()).toBeNull();
    pruneSelection(() => false);
    expect(selection().length).toBe(0);
    expect(selectionSource()).toBeNull();
    expect(seen).toEqual([2]);
    off();
  });

  test("select mode: on once, off empties the selection", () => {
    const seen: string[] = [];
    const off = onSelection((_refs, from) => void seen.push(from));
    setSelectMode(true, "pages");
    setSelectMode(true, "pages");
    expect(selectModeOn()).toBe(true);
    select([page("a")], { from: "pages", mode: "add" });
    setSelectMode(false, "pages");
    expect(selectModeOn()).toBe(false);
    expect(selection()).toEqual([]);
    // Already empty and off: nothing to tell.
    clearSelection();
    expect(seen).toEqual(["pages", "pages", "pages"]);
    off();
  });
});
