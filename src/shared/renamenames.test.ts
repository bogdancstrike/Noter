/** Names a rename must write as they are, and titles two pages share. */
import { expect, test } from "bun:test";
import { emptyDoc, newPage, paragraph } from "./document";
import { planFileMoves, planPageRename, type RenameSource } from "./renameplan";
import type { DocPage } from "./types";

function note(path: string, title: string, pages: DocPage[]): RenameSource {
  const doc = emptyDoc(title);
  doc.pages = pages;
  return { note: { path, noteId: "" }, path, mtime: 1, title, doc };
}

const markdown = (path: string, text: string): RenameSource => ({ note: { path, noteId: "" }, path, mtime: 1, title: "m", markdown: text });

const after = (edits: ReturnType<typeof planFileMoves>) => Object.fromEntries(edits.map((edit) => [edit.path, edit.changes.map((change) => change.after)]));

test("a name with $ in it is written as it is", () => {
  for (const name of ["Cost $& now", "Cash $$ plan", "US$' x", "$1 $`"]) {
    const home = note("/v/n.noter.html", "N", [newPage("Budget", []), newPage("B", [paragraph('[[Budget]] <b>[[N#Budget]]</b> <a href="#wiki:Budget">Budget</a>')])]);
    const target = { note: home.note, pageId: home.doc!.pages[0]!.id, noteTitle: "N" };
    const shown = name.replace("&", "&amp;");
    expect(after(planPageRename([home], target, "Budget", name))).toEqual({
      "/v/n.noter.html": [`[[${shown}]] <b>[[N#${shown}]]</b> <a href="#wiki:${encodeURIComponent(name)}">${shown}</a>`],
    });
    const links = note("/v/b.noter.html", "b", [newPage("B", [paragraph('<a href="old.md">old</a>')])]);
    expect(after(planFileMoves([links], [{ from: "/v/old.md", to: `/v/${name}.md` }]))["/v/b.noter.html"]![0]).toContain(`href="${shown}.md"`);
  }
});

test("a file named C# or 100% keeps the links to it", () => {
  const sources = [
    note("/v/b.noter.html", "b", [newPage("B", [paragraph('<a href="old.md#pg1">x</a> <a href="file:///v/old.md">y</a>')])]),
    markdown("/v/c.md", "[x](old.md) [y](<old.md>) [z](old.md#Top)"),
  ];
  expect(after(planFileMoves(sources, [{ from: "/v/old.md", to: "/v/C# notes?.md" }]))).toEqual({
    "/v/b.noter.html": ['<a href="C%23%20notes%3F.md#pg1">x</a> <a href="file:///v/C%23%20notes%3F.md">y</a>'],
    "/v/c.md": ["[x](C%23%20notes%3F.md) [y](<C%23%20notes%3F.md>) [z](C%23%20notes%3F.md#Top)"],
  });
  // And back: the link leads to the file it names, so the next rename finds it.
  const back = [note("/v/b.noter.html", "b", [newPage("B", [paragraph('<a href="C%23.md">x</a> <a href="100%25.md">y</a>')])]), markdown("/v/c.md", "[x](C%23.md)")];
  expect(after(planFileMoves(back, [{ from: "/v/C#.md", to: "/v/D.md" }]))).toEqual({ "/v/b.noter.html": ['<a href="D.md">x</a> <a href="100%25.md">y</a>'], "/v/c.md": ["[x](D.md)"] });
});

test("a plain name with a space stays readable", () => {
  const links = note("/v/b.noter.html", "b", [newPage("B", [paragraph('<a href="old.md">x</a>')])]);
  const moves = [{ from: "/v/old.md", to: "/v/new name.md" }];
  expect(after(planFileMoves([links, markdown("/v/c.md", "[x](old.md) [y](<old.md>)")], moves))).toEqual({
    "/v/b.noter.html": ['<a href="new name.md">x</a>'],
    "/v/c.md": ["[x](new%20name.md) [y](<new name.md>)"],
  });
});

const T = "/v/t.noter.html";
const words = () => [paragraph("[[Notes]] [[N#Notes]]")];

test("of two pages with one title in a note, links follow the first", () => {
  const [one, two] = [newPage("Notes", []), newPage("Notes", [])];
  const home = note("/v/n.noter.html", "N", [one, two, newPage("Q", words())]);
  const other = note(T, "T", [newPage("T1", words())]);
  const rename = (page: DocPage) => after(planPageRename([home, other], { note: home.note, pageId: page.id, noteTitle: "N" }, "Notes", "Ideas"));
  expect(rename(two)).toEqual({});
  expect(rename(one)).toEqual({ "/v/n.noter.html": ["[[Ideas]] [[N#Ideas]]"], [T]: ["[[Ideas]] [[N#Ideas]]"] });
});

test("of two notes with a page of one title, a bare link follows the first", () => {
  const [a, z] = ["/v/a.noter.html", "/v/z.noter.html"].map((path) => note(path, path === "/v/a.noter.html" ? "A" : "N", [newPage("Notes", [])]));
  const other = note(T, "T", [newPage("T1", words())]);
  const target = (source: RenameSource) => ({ note: source.note, pageId: source.doc!.pages[0]!.id, noteTitle: source.title });
  expect(after(planPageRename([a!, z!, other], target(z!), "Notes", "Ideas"))).toEqual({ [T]: ["[[Notes]] [[N#Ideas]]"] });
  expect(after(planPageRename([a!, z!, other], target(a!), "Notes", "Ideas"))).toEqual({ [T]: ["[[Ideas]] [[N#Notes]]"] });
  // The same where the first is a note the plan was not given, and only the vault's index knows of it.
  expect(after(planPageRename([other], { ...target(z!), vault: { pageFirst: false, noteNamed: false } }, "Notes", "Ideas"))).toEqual({ [T]: ["[[Notes]] [[N#Ideas]]"] });
  expect(after(planPageRename([other], { ...target(z!), vault: { pageFirst: true, noteNamed: true } }, "Notes", "Ideas"))).toEqual({ [T]: ["[[Notes]] [[N#Ideas]]"] });
});

test("a heading of the title in the linking note is where its own link goes", () => {
  const home = note("/v/n.noter.html", "N", [newPage("Notes", [])]);
  const heading = { kind: "heading" as const, id: "h1", level: 2 as const, html: "Notes" };
  const other = note(T, "T", [newPage("T1", [heading, ...words()])]);
  expect(after(planPageRename([home, other], { note: home.note, pageId: home.doc!.pages[0]!.id, noteTitle: "N" }, "Notes", "Ideas"))).toEqual({ [T]: ["[[Notes]] [[N#Ideas]]"] });
});
