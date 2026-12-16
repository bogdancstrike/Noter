import { describe, expect, test } from "bun:test";
import { emptyDoc, newPage, paragraph } from "./document";
import { applyChanges, applyTextChanges, type NoteEdit } from "./replaceplan";
import { joinPath, movedPath, planFileMove, planFileMoves, planPageRename, relativePath, renameCounts, type RenameSource } from "./renameplan";
import type { NoterDoc } from "./types";

function note(path: string, title: string, pages: [string, string[]][], id?: string): RenameSource & { doc: NoterDoc } {
  const doc = emptyDoc(title);
  doc.pages = pages.map(([pageTitle, html]) => {
    const page = newPage(pageTitle, html.map((value) => paragraph(value)));
    if (id && pageTitle === "Auth") page.id = id;
    return page;
  });
  return { note: { path, noteId: "" }, path, mtime: 1, title, doc };
}

function htmlOf(edit: NoteEdit | undefined, source: RenameSource & { doc: NoterDoc }): string[] {
  const doc = JSON.parse(JSON.stringify(source.doc)) as NoterDoc;
  if (edit) expect(applyChanges(doc, edit.changes).ok).toBe(true);
  return doc.pages.flatMap((page) => page.blocks.map((block) => (block as { html: string }).html));
}

describe("planPageRename", () => {
  const home = note("/v/Platform.noter.html", "Platform", [
    ["Auth", []],
    ["Overview", ['See <a href="#pgAUTH">Auth</a> and <a href="#pgAUTH" class="mention">@Auth</a>, <a href="#pgAUTH">the login bit</a>.', "Also [[Auth]] and [[Auth|sign-in]] and [[Auth#Tokens]]."]],
  ], "pgAUTH");
  const other = note("/v/sub/Ops.noter.html", "Ops", [
    ["Runbook", ['Per <a href="../Platform.noter.html#pgAUTH">Auth</a>, [[Platform#Auth]] and <a href="#wiki:Platform%23Auth">Auth</a>.', "[[Auth]] here."]],
  ]);
  const shadow = note("/v/Shadow.noter.html", "Shadow", [
    ["Auth", []],
    ["Notes", ["[[Auth]] is our own page; [[Platform#Auth]] is theirs."]],
  ]);
  const md = { note: { path: "/v/readme.md", noteId: "" }, path: "/v/readme.md", mtime: 2, title: "readme", markdown: "Read [[Auth|the auth page]] and [Auth](Platform.noter.html#pgAUTH), `[[Other]]`.\n" };
  const target = { note: home.note, pageId: "pgAUTH", noteTitle: "Platform" };

  const edits = planPageRename([home, other, shadow, md], target, "Auth", "Identity");
  const editFor = (source: RenameSource) => edits.find((edit) => edit.path === source.path);

  test("same-note links: labels by id, wikilinks with alias and heading", () => {
    expect(htmlOf(editFor(home), home)).toEqual([
      'See <a href="#pgAUTH">Identity</a> and <a href="#pgAUTH" class="mention">@Identity</a>, <a href="#pgAUTH">the login bit</a>.',
      "Also [[Identity]] and [[Identity|sign-in]] and [[Identity#Tokens]].",
    ]);
  });

  test("other notes: file links' labels, [[Note#Page]], pending #wiki: links, bare [[Old]]", () => {
    expect(htmlOf(editFor(other), other)).toEqual([
      'Per <a href="../Platform.noter.html#pgAUTH">Identity</a>, [[Platform#Identity]] and <a href="#wiki:Platform%23Identity">Identity</a>.',
      "[[Identity]] here.",
    ]);
  });

  test("a note with its own page of that title keeps its [[Old]]", () => {
    expect(htmlOf(editFor(shadow), shadow)).toEqual(["[[Auth]] is our own page; [[Platform#Identity]] is theirs."]);
  });

  test("Markdown: wikilink alias kept, link label updated", () => {
    const edit = editFor(md)!;
    expect(edit.format).toBe("md");
    expect(applyTextChanges(md.markdown, edit.changes)).toBe("Read [[Identity|the auth page]] and [Identity](Platform.noter.html#pgAUTH), `[[Other]]`.\n");
  });

  test("counts", () => {
    expect(renameCounts(edits)).toEqual({ links: 5 + 4 + 1 + 2, notes: 4 });
    expect(planPageRename([home], target, "Auth", "Auth")).toEqual([]);
  });
});

describe("paths", () => {
  test("join, relative, moved", () => {
    expect(joinPath("/v/a", "../b/x.md")).toBe("/v/b/x.md");
    expect(relativePath("/v/a", "/v/b/x.md")).toBe("../b/x.md");
    expect(relativePath("/v", "/v/x.md")).toBe("x.md");
    expect(movedPath("/v/a/x.md", [{ from: "/v/a", to: "/v/z" }])).toBe("/v/z/x.md");
    expect(movedPath("/v/ab/x.md", [{ from: "/v/a", to: "/v/z" }])).toBeNull();
  });
});

describe("planFileMove", () => {
  test("links to a renamed file, by file:, relative path and [[name]]", () => {
    const linking = note("/v/Index.noter.html", "Index", [["Home", ['<a href="Specs/Auth.noter.html#pg1">Auth</a> · <a href="file:///v/Specs/Auth.noter.html">Auth.noter.html</a> · [[Auth#Tokens]] · <a href="https://x.io/Auth.noter.html">web</a>']]]);
    const md = { note: { path: "/v/notes/todo.md", noteId: "" }, path: "/v/notes/todo.md", title: "todo", markdown: "See [the spec](../Specs/Auth.noter.html#pg1) and [[Auth]].\n" };
    const edits = planFileMove([linking, md], "/v/Specs/Auth.noter.html", "/v/Specs/Identity.noter.html");
    const [first] = htmlOf(edits.find((edit) => edit.path === linking.path), linking);
    expect(first).toBe('<a href="Specs/Identity.noter.html#pg1">Identity</a> · <a href="file:///v/Specs/Identity.noter.html">Identity.noter.html</a> · [[Identity#Tokens]] · <a href="https://x.io/Auth.noter.html">web</a>');
    const mdEdit = edits.find((edit) => edit.path === md.path)!;
    expect(applyTextChanges(md.markdown, mdEdit.changes)).toBe("See [the spec](../Specs/Identity.noter.html#pg1) and [[Identity]].\n");
  });

  test("a moved note's own relative links are re-anchored, and its edit names the new path", () => {
    const moving = note("/v/a/Plan.noter.html", "Plan", [["P", ['<a href="Other.noter.html">Other</a> <a href="../top.md">top</a> <a href="#pg2">here</a>']]]);
    const edits = planFileMove([moving], "/v/a/Plan.noter.html", "/v/b/c/Plan.noter.html");
    expect(edits).toHaveLength(1);
    expect(edits[0]!.path).toBe("/v/b/c/Plan.noter.html");
    expect(htmlOf(edits[0], moving)).toEqual(['<a href="../../a/Other.noter.html">Other</a> <a href="../../top.md">top</a> <a href="#pg2">here</a>']);
  });

  test("a folder moved: links into it follow, links inside it between its notes stay", () => {
    const inside = { note: { path: "/v/docs/a.md", noteId: "" }, path: "/v/docs/a.md", title: "a", markdown: "[b](b.md) [out](../x.md)" };
    const outside = { note: { path: "/v/x.md", noteId: "" }, path: "/v/x.md", title: "x", markdown: "[a](docs/a.md) [[a]]" };
    const edits = planFileMoves([inside, outside], [{ from: "/v/docs", to: "/v/archive/docs" }]);
    const byPath = new Map(edits.map((edit) => [edit.path, edit]));
    expect(applyTextChanges(inside.markdown, byPath.get("/v/archive/docs/a.md")!.changes)).toBe("[b](b.md) [out](../../x.md)");
    expect(applyTextChanges(outside.markdown, byPath.get("/v/x.md")!.changes)).toBe("[a](archive/docs/a.md) [[a]]");
  });

  test("nothing points at it: no edits", () => {
    const quiet = note("/v/q.noter.html", "q", [["Q", ["no links"]]]);
    expect(planFileMove([quiet], "/v/z.md", "/v/y.md")).toEqual([]);
  });
});
