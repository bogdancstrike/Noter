import { describe, expect, test } from "bun:test";
import { defaultPrint, heading, newPage, paragraph } from "./document";
import type { NoteKey } from "./itemref";
import { DOC_VERSION, type DocPage, type NoterDoc } from "./types";
import { buildWorkspace, indexNote, pageNodeId, scopePages, targetOfHref } from "./workspaceindex";

const doc = (title: string, pages: DocPage[]): NoterDoc => ({ version: DOC_VERSION, title, print: defaultPrint(), pages });
const key = (path: string): NoteKey => ({ path, noteId: "" });

describe("targetOfHref edge cases", () => {
  test("a file URL that does not parse is no target", () => {
    expect(targetOfHref("file://a b/x.noter.html", null, () => null)).toBeNull();
  });

  test("a percent-escape that does not decode is kept as written", () => {
    expect(targetOfHref("file:///v/%E0%A4%A.md#pgx", null, () => null)).toEqual({ kind: "file", path: "/v/%E0%A4%A.md", pageId: "pgx" });
    expect(targetOfHref("#wiki:%E0%A4%A", null, () => null)).toEqual({ kind: "wiki", page: "%E0%A4%A" });
  });
});

describe("indexNote dates", () => {
  test("a created or updated property that is not ISO is read as a date when it parses, else the file's day stands", () => {
    const page = newPage("Dated");
    page.properties = [
      { key: "created", type: "text", value: "March 5, 2026" },
      { key: "updated", type: "text", value: "not a date" },
    ];
    const mtime = new Date(2026, 5, 1, 12).getTime();
    const [entry] = indexNote(doc("N", [page]), key("/v/n.noter.html"), { mtime, size: 10 }).pages;
    expect(entry).toMatchObject({ created: "2026-03-05", createdFrom: "property", updated: "2026-06-01", updatedFrom: "file" });
  });
});

describe("resolving and scoping", () => {
  function vault() {
    const home = newPage("Home");
    const goals = heading("Goals", 2);
    const body = paragraph("Body");
    home.blocks = [goals, body];
    const other = newPage("Other");
    other.blocks = [paragraph("See [[Target#Nowhere]] and [[Target#Second]].")];
    const first = newPage("First");
    const second = newPage("Second");
    const target = indexNote(doc("Target", [first, second]), key("/v/target.noter.html"));
    const source = indexNote(doc("Source", [home, other]), key("/v/source.noter.html"));
    return { home, goals, body, other, first, second, target, source };
  }

  test("a wiki link to a note's missing page lands on the note's first page", () => {
    const { other, first, second, target, source } = vault();
    const ws = buildWorkspace([source, target]);
    expect(ws.resolve(source, { kind: "wiki", note: "Target", page: "Nowhere" })?.page.pageId).toBe(first.id);
    expect(ws.resolve(source, { kind: "wiki", note: "Target", page: "Second" })?.page.pageId).toBe(second.id);
    expect(ws.resolve(source, { kind: "wiki", note: "Absent", page: "Second" })).toBeNull();
    expect(source.pages.find((page) => page.pageId === other.id)!.links.length).toBe(2);
  });

  test("a block ref without its page is scoped to the page holding that heading", () => {
    const { home, goals, source, target } = vault();
    const scope = scopePages([source, target], [{ kind: "block", note: source.note, pageId: "", blockId: goals.id }]);
    expect([...scope]).toEqual([pageNodeId(source.note, home.id)]);
    expect([...scopePages([source], [{ kind: "heading", note: source.note, pageId: "", blockId: "nope" }])]).toEqual([]);
  });
});
