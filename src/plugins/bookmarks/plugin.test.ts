import { describe, expect, test } from "bun:test";
import { emptyDoc, newPage } from "../../shared/document";
import type { ContextMenuContext } from "../../mainview/plugins/api";
import { activateAll, fakeApi } from "../fakeapi";
import { bookmarksOf, isBookmarked, retitled, withBookmark, withoutBookmark } from "./bookmarks";
import plugin from "./index";

const mark = (path: string, pageId: string, title = "T") => ({ path, pageId, title, note: "N" });

describe("bookmark list", () => {
  test("keeps only well-formed entries", () => {
    expect(bookmarksOf("x")).toEqual([]);
    expect(bookmarksOf([mark("/a", "p"), { path: 1 }, null])).toEqual([mark("/a", "p")]);
  });

  test("adds to the top without duplicates, removes, follows renames", () => {
    let list = withBookmark([], mark("/a", "p1"));
    list = withBookmark(list, mark("/a", "p2"));
    list = withBookmark(list, mark("/a", "p1", "again"));
    expect(list.map((entry) => [entry.pageId, entry.title])).toEqual([
      ["p1", "again"],
      ["p2", "T"],
    ]);
    expect(isBookmarked(list, "/a", "p2")).toBe(true);
    expect(isBookmarked(list, null, "p2")).toBe(false);
    list = withoutBookmark(list, "/a", "p1");
    expect(list.map((entry) => entry.pageId)).toEqual(["p2"]);
    expect(retitled(list, "/a", new Map([["p2", "Renamed"]]), "Note")[0]).toEqual({ path: "/a", pageId: "p2", title: "Renamed", note: "Note" });
    expect(retitled(list, "/b", new Map([["p2", "Renamed"]]), "Note")).toEqual(list);
  });
});

function setup(path: string | null = "/notes/a.noter.html") {
  const doc = emptyDoc("My note");
  doc.pages = [newPage("Intro"), newPage("Plan")];
  return activateAll(fakeApi({ doc, path }), plugin);
}

const ctx = (where: ContextMenuContext["where"], path: string | null, pageId: string | null): ContextMenuContext => ({
  where,
  path,
  noteId: "n1",
  pageId,
  blockId: null,
  block: null,
  selection: "",
});

describe("bookmarks plugin", () => {
  test("page and editor menus bookmark the page, then offer removing it", async () => {
    const api = await setup();
    const page = api.docState.pages[1]!;
    const offered = (where: ContextMenuContext["where"]) =>
      api.contextItems.filter((entry) => entry.where.includes(where) && (entry.item.when?.(ctx(where, api.pathState, page.id)) ?? true)).map((entry) => entry.item);
    expect(offered("page").map((item) => item.label)).toEqual(["Bookmark"]);
    await offered("page")[0]!.run!(ctx("page", api.pathState, page.id));
    expect(api.settings.get<unknown>("items")).toEqual([{ path: "/notes/a.noter.html", pageId: page.id, title: "Plan", note: "a" }]);
    expect(offered("editor").map((item) => item.label)).toEqual(["Remove the bookmark"]);
    await offered("editor")[0]!.run!(ctx("editor", api.pathState, page.id));
    expect(api.settings.get<unknown>("items")).toEqual([]);
  });

  test("an unsaved note cannot be bookmarked: it says why", async () => {
    const api = await setup(null);
    await api.run("bookmarks.toggle");
    expect(api.settings.get("items", [])).toEqual([]);
    expect(api.toasts.at(-1)?.message).toContain("Save the note first");
  });

  test("the tab menu bookmarks the note's first page", async () => {
    const api = await setup();
    const tab = api.contextItems.find((entry) => entry.where.includes("tab"))!.item;
    await tab.run!(ctx("tab", api.pathState, null));
    expect((api.settings.get("items") as { pageId: string }[])[0]!.pageId).toBe(api.docState.pages[0]!.id);
  });

  test("the panel lists them, opens one, removes one, and redraws as the list changes", async () => {
    const api = await setup();
    // Hidden while there is nothing in it.
    expect(api.panels[0]!.when!()).toBe(false);
    await api.run("bookmarks.toggle");
    expect(api.panels[0]!.when!()).toBe(true);
    const el = document.createElement("div");
    let redrawn = 0;
    const cleanup = api.panels[0]!.render({ el, refresh: () => redrawn++ });
    expect([...el.querySelectorAll(".bookmarks__open")].map((button) => button.textContent)).toEqual(["Intro"]);
    el.querySelector<HTMLButtonElement>(".bookmarks__open")!.click();
    await Promise.resolve();
    await Promise.resolve();
    expect(api.opened).toEqual(["/notes/a.noter.html"]);
    expect(api.visited.at(-1)?.pageId).toBe(api.docState.pages[0]!.id);
    el.querySelector<HTMLButtonElement>(".bookmarks__remove")!.click();
    expect(api.settings.get<unknown>("items")).toEqual([]);
    expect(redrawn).toBe(1);
    if (typeof cleanup === "function") cleanup();
    api.settings.set("items", []);
    expect(redrawn).toBe(1);
  });

  test("explorer action bookmarks picked pages of saved notes; a rename is followed", async () => {
    const api = await setup();
    const action = api.actions.find((entry) => entry.id === "bookmarks.bookmark" || entry.id === "bookmark")!;
    const note = { path: "/notes/a.noter.html", noteId: "n1" };
    const selection = api.docState.pages.map((page) => ({ kind: "page" as const, note, pageId: page.id }));
    expect(action.appliesTo({ selection } as never)).toBe(true);
    expect(action.appliesTo({ selection: [{ kind: "page", note: { path: null, noteId: "x" }, pageId: "p" }] } as never)).toBe(false);
    await action.run({ selection } as never);
    expect((api.settings.get("items") as unknown[]).length).toBe(2);
    api.docState.pages[0]!.title = "Introduction";
    api.emit("change", { noteId: "n1", path: "/notes/a.noter.html" });
    expect((api.settings.get("items") as { title: string }[]).map((entry) => entry.title).sort()).toEqual(["Introduction", "Plan"]);
  });
});
