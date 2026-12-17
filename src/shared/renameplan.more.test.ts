import { describe, expect, test } from "bun:test";
import { emptyDoc, newPage, paragraph } from "./document";
import { applyChanges, type NoteEdit } from "./replaceplan";
import { planFileMove, planPageRename, type RenameSource } from "./renameplan";
import type { NoterDoc } from "./types";

function note(path: string, title: string, pages: [string, string[]][], authId?: string): RenameSource & { doc: NoterDoc } {
  const doc = emptyDoc(title);
  doc.pages = pages.map(([pageTitle, html]) => {
    const page = newPage(pageTitle, html.map((value) => paragraph(value)));
    if (authId && pageTitle === "Auth") page.id = authId;
    return page;
  });
  return { note: { path, noteId: "" }, path, mtime: 1, title, doc };
}

function htmlAfter(edit: NoteEdit | undefined, source: RenameSource & { doc: NoterDoc }): string[] {
  const doc = JSON.parse(JSON.stringify(source.doc)) as NoterDoc;
  if (edit) expect(applyChanges(doc, edit.changes).ok).toBe(true);
  return doc.pages.flatMap((page) => page.blocks.map((block) => (block as { html: string }).html));
}

describe("renaming a page: more link shapes", () => {
  test("a formatted label keeps its tags; [[#Old]] in its own note follows; others stay", () => {
    const home = note("/v/Platform.noter.html", "Platform", [
      ["Auth", []],
      ["Overview", ['<a href="#pgAUTH"><b>Auth</b></a> and [[#Auth]] and [[#Other]] and [[Else#Thing]]']],
    ], "pgAUTH");
    const edits = planPageRename([home], { note: home.note, pageId: "pgAUTH", noteTitle: "Platform" }, "Auth", "Identity");
    expect(htmlAfter(edits[0], home)).toEqual(['<a href="#pgAUTH"><b>Identity</b></a> and [[#Identity]] and [[#Other]] and [[Else#Thing]]']);
  });

  test("a pending wiki href with a broken escape is left alone", () => {
    const home = note("/v/Platform.noter.html", "Platform", [
      ["Auth", []],
      ["Overview", ['<a href="#wiki:Auth%E0%A4%A">Auth</a>']],
    ], "pgAUTH");
    const edits = planPageRename([home], { note: home.note, pageId: "pgAUTH", noteTitle: "Platform" }, "Auth", "Identity");
    expect(edits).toEqual([]);
  });
});

describe("moving a note file: pending wiki links", () => {
  test("a #wiki: link to the renamed note follows its new name", () => {
    const linker = note("/v/Linker.noter.html", "Linker", [["Main", ['<a href="#wiki:Old%23Intro">Old</a> and <a href="#wiki:Unrelated">x</a>']]]);
    const edits = planFileMove([linker], "/v/Old.md", "/v/New.md");
    expect(htmlAfter(edits[0], linker)).toEqual(['<a href="#wiki:New%23Intro">Old</a> and <a href="#wiki:Unrelated">x</a>']);
  });
});
