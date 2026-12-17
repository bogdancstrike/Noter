/**
 * Export on pages of any note (docs/PLATFORM.md, "Integration matrix"):
 * `pagesFromNotes` puts picked pages of one or several notes into one
 * document, and the core Export applies to pages of other notes once the
 * app can read them (`CoreOps.exportRefs`).
 */
import { describe, expect, test } from "bun:test";
import { defaultPrint, newPage } from "../shared/document";
import type { ItemRef } from "../shared/itemref";
import { DOC_VERSION, type DocPage, type NoterDoc } from "../shared/types";
import { applicableActions, coreActions, type CoreOps } from "./actions";
import { pagesFromNotes } from "./vaultops";
import { crossNoteLink } from "./platform";

function doc(title: string, pages: DocPage[]): NoterDoc {
  return { version: DOC_VERSION, title, print: defaultPrint(), pages };
}

describe("pagesFromNotes", () => {
  const top = newPage("Top");
  const child = newPage("Child", undefined, "content", 1);
  const other = newPage("Other");
  const a = doc("A", [top, child, other]);
  const b = doc("B", [newPage("B one"), newPage("B two")]);

  test("one note's picked pages, each with what is under it; a page inside a picked one is not taken twice", () => {
    const out = pagesFromNotes([{ doc: a, title: "A", pageIds: [top.id, child.id] }])!;
    expect(out.pages.map((page) => page.title)).toEqual(["Top", "Child"]);
    expect(out.title).toBe("Top");
  });

  test("a whole note: every page, titled after the note", () => {
    const out = pagesFromNotes([{ doc: a, title: "Note A", pageIds: [] }])!;
    expect(out.pages.map((page) => page.title)).toEqual(["Top", "Child", "Other"]);
    expect(out.title).toBe("Note A");
  });

  test("several notes: each under a directory named after it", () => {
    const out = pagesFromNotes([
      { doc: a, title: "A", pageIds: [other.id] },
      { doc: b, title: "B", pageIds: [] },
    ])!;
    expect(out.pages.map((page) => `${page.level ?? 0}:${page.title}`)).toEqual(["0:A", "1:Other", "0:B", "1:B one", "1:B two"]);
    expect(out.pages[0]!.folderKind).toBe("Note");
    expect(out.title).toBe("3 pages from 2 notes");
  });

  test("nothing found: null", () => {
    expect(pagesFromNotes([{ doc: a, title: "A", pageIds: ["gone"] }])).toBeNull();
    expect(pagesFromNotes([])).toBeNull();
  });
});

describe("Export on pages of any note", () => {
  const NOTE = { path: "/v/a.noter.html", noteId: "s1" };
  const page = (id: string, note = NOTE): ItemRef => ({ kind: "page", note, pageId: id });
  const calls: string[] = [];
  const base = {
    activeNoteId: () => "s1",
    pageRoots: (ids: string[]) => ids,
    exportPages: (roots: string[]) => void calls.push(`pages:${roots}`),
  } as unknown as CoreOps;
  const exportOf = (ops: CoreOps) => coreActions(ops).find((action) => action.id === "core.export")!;
  const ctx = (refs: ItemRef[]) => ({ selection: refs, focus: null, surface: "test" });
  const elsewhere = page("x", { path: "/v/b.noter.html", noteId: "" });

  test("without exportRefs, only pages of the note in front", () => {
    expect(exportOf(base).appliesTo(ctx([elsewhere]))).toBe(false);
    expect(exportOf(base).appliesTo(ctx([page("a")]))).toBe(true);
  });

  test("with exportRefs: pages and notes anywhere go to it; pages in front still to the branch dialog", () => {
    const ops = { ...base, exportRefs: (refs: ItemRef[]) => void calls.push(`refs:${refs.length}`) } as CoreOps;
    const action = exportOf(ops);
    const note: ItemRef = { kind: "note", note: { path: "/v/c.noter.html", noteId: "" } };
    expect(action.appliesTo(ctx([elsewhere, note, page("a")]))).toBe(true);
    expect(action.appliesTo(ctx([{ kind: "folder", path: "/v" }]))).toBe(false);
    expect(action.appliesTo(ctx([{ kind: "block", note: NOTE, pageId: "a", blockId: "b", item: "c" }]))).toBe(false);
    calls.length = 0;
    void action.run(ctx([elsewhere, page("a")]));
    void action.run(ctx([page("a")]));
    expect(calls).toEqual(["refs:2", "pages:a"]);
    expect(applicableActions).toBeDefined();
  });
});

describe("Show in graph and Copy link on pages of any note", () => {
  const NOTE = { path: "/v/a.noter.html", noteId: "s1" };
  const page = (id: string, note = NOTE): ItemRef => ({ kind: "page", note, pageId: id });
  const elsewhere = page("x", { path: "/v/b.noter.html", noteId: "" });
  const calls: string[] = [];
  const base = {
    activeNoteId: () => "s1",
    pageRoots: (ids: string[]) => ids,
    showInGraph: (roots: string[]) => void calls.push(`note-graph:${roots}`),
    linkFor: () => "[[Here]]",
    copyText: (text: string, what: string) => void calls.push(`copy:${text.replace(/\n/g, ",")}:${what}`),
  } as unknown as CoreOps;
  const action = (ops: CoreOps, id: string) => coreActions(ops).find((entry) => entry.id === id)!;
  const ctx = (refs: ItemRef[]) => ({ selection: refs, focus: null, surface: "test" });

  test("without the ops, only the note in front", () => {
    expect(action(base, "core.show-in-graph").appliesTo(ctx([elsewhere]))).toBe(false);
    expect(action(base, "core.copy").appliesTo(ctx([elsewhere]))).toBe(false);
  });

  test("with them: the index's graph and [[Note#Page]] links, mixed with the note in front", async () => {
    const ops = {
      ...base,
      showRefsInGraph: (refs: ItemRef[]) => void calls.push(`refs-graph:${refs.length}`),
      linkAnywhere: async () => "[[B#Far]]",
    } as CoreOps;
    calls.length = 0;
    const graph = action(ops, "core.show-in-graph");
    expect(graph.appliesTo(ctx([elsewhere, { kind: "note", note: { path: "/v/c.noter.html", noteId: "" } }]))).toBe(true);
    expect(graph.appliesTo(ctx([{ kind: "tag", name: "x" }]))).toBe(false);
    void graph.run(ctx([elsewhere]));
    void graph.run(ctx([page("a")]));
    const copy = action(ops, "core.copy");
    expect(copy.appliesTo(ctx([elsewhere, page("a")]))).toBe(true);
    expect(copy.appliesTo(ctx([{ kind: "block", note: NOTE, pageId: "a", blockId: "b" }]))).toBe(false);
    expect(typeof copy.title === "function" ? copy.title(ctx([elsewhere, page("a")])) : copy.title).toBe("Copy links");
    await copy.run(ctx([page("a"), elsewhere]));
    expect(calls).toEqual(["refs-graph:1", "note-graph:a", "copy:[[Here]],[[B#Far]]:2 links"]);
  });

  test("crossNoteLink names the note, unless it has no name", () => {
    expect(crossNoteLink("Plans", "Q3")).toBe("[[Plans#Q3]]");
    expect(crossNoteLink(" ", "Q3")).toBe("[[Q3]]");
  });
});
