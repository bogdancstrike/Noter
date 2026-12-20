/**
 * Markdown vaults and JSON Canvas from the view (vaultops.ts), in the
 * booted app: opening a Markdown file, a folder or a canvas, a dropped
 * file, exporting the note or a branch (the Export dialog with its
 * presets and formats), and importing files into the open note.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { $, $$, backend, boot, click, settle, until } from "../../../test/app";
import { closeAllDialogs, dialogButton, onlyNote, toasts, topDialog } from "../../../test/helpers/explorer";
import { diagramBlock, newFolder, newPage, paragraph } from "../../../src/shared/document";
import type { DocPage, NoterDoc } from "../../../src/shared/types";
import { state, tabs } from "../state";
import {
  exportCanvasDialog,
  exportDocDialog,
  exportMarkdownFile,
  exportMarkdownVault,
  exportNoteDialog,
  exportNotesDialog,
  exportSubtree,
  exportSubtreeDialog,
  importInto,
  importIntoDialog,
  isVaultFileName,
  openCanvasFile,
  openDroppedFile,
  openMarkdownFile,
  openMarkdownFolder,
  pagesFromNotes,
  subtreeDoc,
} from "../vaultops";

beforeAll(boot);

let top: DocPage;
let child: DocPage;
let grandchild: DocPage;
let other: DocPage;

async function openTestNote(withDrawings = 0): Promise<void> {
  top = newFolder("Top", "Project");
  child = newPage("Child", [paragraph("c")], "content", 1);
  grandchild = newPage("Grandchild", [paragraph("g")], "content", 2);
  const drawings = Array.from({ length: withDrawings }, (_, i) => diagramBlock(undefined, `Drawing ${i + 1}`));
  other = newPage("Other", [paragraph("o"), ...drawings]);
  await onlyNote({ ...state.doc, title: "Ops test", pages: [top, child, grandchild, other] });
}

beforeEach(() => openTestNote());

afterEach(async () => {
  closeAllDialogs();
  backend.reset();
  await settle();
});

describe("opening", () => {
  test("Open a Markdown file, a folder, a canvas: picked, then opened as a new note", async () => {
    const dir = join(tmpdir(), `vaultops-${process.pid}-${Date.now()}`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "a.md"), "# From disk\n\nWords.\n");
    backend.on("pickVaultSource", () => ({ path: join(dir, "a.md") }));
    const before = tabs.list().length;
    await openMarkdownFile();
    expect(backend.callsTo("pickVaultSource")[0]).toEqual({ kind: "markdown" });
    expect(tabs.list().length).toBe(before + 1);
    expect(toasts()).toContain("Reading the Markdown…");

    backend.on("pickVaultSource", () => ({ path: null }));
    await openMarkdownFolder();
    expect(backend.callsTo("pickVaultSource")[1]).toEqual({ kind: "folder" });
    expect(tabs.list().length).toBe(before + 1);
    await openCanvasFile();
    expect(backend.callsTo("pickVaultSource")[2]).toEqual({ kind: "canvas" });
  });

  test("isVaultFileName knows .md, .markdown and .canvas", () => {
    expect(isVaultFileName("a.md")).toBe(true);
    expect(isVaultFileName("A.MARKDOWN")).toBe(true);
    expect(isVaultFileName("b.canvas")).toBe(true);
    expect(isVaultFileName("c.noter.html")).toBe(false);
  });

  test("a dropped .md or .canvas opens as a note; a file that cannot be read says why", async () => {
    await openDroppedFile(new File(["# Dropped\n\nHello\n"], "dropped.md"));
    await until(() => state.doc.pages.some((page) => page.title === "Dropped") || state.doc.title === "dropped", 2000, "markdown note");
    const canvas = JSON.stringify({ nodes: [{ id: "n", type: "text", text: "Box", x: 0, y: 0, width: 80, height: 40 }], edges: [] });
    await openDroppedFile(new File([canvas], "plan.canvas"));
    await until(() => state.doc.pages[0]?.blocks[0]?.kind === "diagram", 2000, "canvas note");
    expect(state.doc.pages[0]!.orientation).toBe("landscape");
    expect(state.doc.pages[0]!.title).toBe("plan");
    const broken = { name: "bad.md", text: () => Promise.reject(new Error("unreadable")) } as unknown as File;
    await openDroppedFile(broken);
    expect(toasts()).toContain("bad.md: unreadable");
    const odd = { name: "odd.md", text: () => Promise.reject("plain") } as unknown as File;
    await openDroppedFile(odd);
    expect(toasts()).toContain("odd.md: plain");
  });
});

describe("exporting", () => {
  test("Markdown vault and single file send the note as saved, and report", async () => {
    backend.on("exportMarkdown", ({ mode }) => ({ cancelled: false, path: "/x", message: `Wrote ${mode}` }));
    await exportMarkdownVault();
    await exportMarkdownFile();
    const calls = backend.callsTo("exportMarkdown");
    expect(calls.map((c) => c.mode)).toEqual(["vault", "file"]);
    expect(calls[0].doc.pages.map((p: DocPage) => p.title)).toEqual(["Top", "Child", "Grandchild", "Other"]);
    expect(toasts()).toContain("Wrote vault");
    backend.on("exportMarkdown", () => ({ cancelled: true, path: null, message: "" }));
    const count = toasts().length;
    await exportMarkdownFile();
    expect(toasts().length).toBe(count);
  });

  test("JSON Canvas: none, one, a named one, or a choice among several", async () => {
    await exportCanvasDialog();
    expect(toasts()).toContain("This note has no drawings to export");

    backend.on("exportCanvas", ({ filename }) => ({ cancelled: false, path: "/x", message: `Exported ${filename}` }));
    await openTestNote(1);
    await exportCanvasDialog();
    expect(backend.callsTo("exportCanvas")[0].filename).toBe("Drawing 1");

    await openTestNote(2);
    const second = other.blocks[2]!.id;
    await exportCanvasDialog(second);
    expect(backend.callsTo("exportCanvas")[1].blockId).toBe(second);

    await exportCanvasDialog();
    const dialog = await until(topDialog, 2000, "choice");
    const rows = $$(".browser__row", dialog);
    expect(rows).toHaveLength(2);
    expect(rows[0]!.textContent).toContain("Other —");
    click(rows[1]!);
    await until(() => backend.callsTo("exportCanvas").length === 3, 2000, "third export");
    expect(backend.callsTo("exportCanvas")[2].blockId).toBe(second);
    await exportCanvasDialog();
    await until(topDialog, 2000, "choice");
    click(dialogButton("Cancel"));
    expect(topDialog()).toBeNull();
  });

  test("subtreeDoc: one branch re-based to the top, or several, or none", () => {
    const one = subtreeDoc(child.id)!;
    expect(one.title).toBe("Child");
    expect(one.pages.map((p) => [p.title, p.level])).toEqual([["Child", 0], ["Grandchild", 1]]);
    const two = subtreeDoc([child.id, other.id])!;
    expect(two.title).toBe("Ops test (2 pages)");
    expect(subtreeDoc("missing")).toBeNull();
  });

  test("a branch in every format", async () => {
    backend.on("exportMarkdown", ({ mode }) => ({ cancelled: false, path: "/x", message: `md ${mode}` }));
    backend.on("exportFile", ({ format }) => ({ cancelled: false, path: "/x", message: `file ${format}` }));
    // PDF and Word are the pdf and word plugins': rendered in the view, written by the back end.
    backend.on("exportRendered", ({ extension }) => ({ cancelled: false, path: null, message: `file ${extension.slice(1)}` }));
    await exportSubtree(top.id, "markdown");
    await exportSubtree(top.id, "markdown-file");
    await exportSubtree(top.id, "noter");
    await exportSubtree(top.id, "pdf");
    await exportSubtree(top.id, "docx");
    expect(backend.callsTo("exportMarkdown").map((c) => c.mode)).toEqual(["vault", "file"]);
    const files = backend.callsTo("exportFile");
    expect(files.map((c) => c.format)).toEqual(["html"]);
    expect(files[0].project).toBe("Ops test");
    expect(files[0].filename).toBe("Top");
    const rendered = backend.callsTo("exportRendered");
    expect(rendered.map((c) => [c.extension, c.filename, Object.keys(c.rendered)[0]])).toEqual([
      [".pdf", "Top", "pdf"],
      [".docx", "Top", "entries"],
    ]);
    expect(toasts()).toContain("Rendering the PDF…");
    expect(toasts()).toContain("file docx");
    backend.on("exportFile", () => ({ cancelled: true, path: null, message: "" }));
    await exportSubtree(top.id, "noter");
    expect(toasts()).toContain("Export cancelled");
    await exportSubtree("missing", "pdf");
    expect(backend.callsTo("exportFile")).toHaveLength(2);
    expect(backend.callsTo("exportRendered")).toHaveLength(2);
  });

  test("the Export dialog for a branch: the note, the preset, the formats", async () => {
    backend.on("exportRendered", ({ extension }) => ({ cancelled: false, path: null, message: `file ${extension}` }));
    exportSubtreeDialog(top.id);
    const dialog = await until(topDialog, 2000, "export dialog");
    expect(dialog.textContent).toContain("Export “Top”");
    expect(dialog.textContent).toContain("This page and the 2 pages under it.");
    const buttons = $$(".vault-dialog__choice", dialog);
    expect(buttons.map((b) => b.dataset.format)).toEqual(["markdown", "markdown-file", "noter", "pdf", "docx"]);
    // The preset's own format is marked; changing the preset marks again.
    expect(buttons.filter((b) => b.classList.contains("is-preset-format"))).toHaveLength(1);
    const select = $("select", dialog) as HTMLSelectElement;
    select.dispatchEvent(new Event("change"));
    click(buttons.find((b) => b.dataset.format === "pdf")!);
    await until(() => backend.callsTo("exportRendered").length, 2000, "export");
    expect(topDialog()).toBeNull();
    // The preset is applied in the view: the PDF comes printed in its look.
    expect(backend.callsTo("exportRendered")[0].rendered.preset).toBe(true);

    exportSubtreeDialog([child.id, other.id]);
    const several = await until(topDialog, 2000, "export dialog");
    expect(several.textContent).toContain("Export 2 pages");
    expect(several.textContent).toContain("These 2 pages and the 1 page under them.");
    closeAllDialogs();
    exportSubtreeDialog(other.id);
    expect((await until(topDialog, 2000, "export dialog")).textContent).toContain("This page.");
    closeAllDialogs();
    exportSubtreeDialog("missing");
    expect(topDialog()).toBeNull();
  });

  test("the Export dialog for the whole note, and Cancel", async () => {
    backend.on("exportMarkdown", () => ({ cancelled: false, path: "/x", message: "done" }));
    exportNoteDialog();
    const dialog = await until(topDialog, 2000, "export dialog");
    expect(dialog.textContent).toContain("Export “Ops test”");
    expect(dialog.textContent).toContain("The whole note: 4 pages.");
    click($$(".vault-dialog__choice", dialog).find((b) => b.dataset.format === "markdown")!);
    await until(() => backend.callsTo("exportMarkdown").length, 2000, "export");
    expect(backend.callsTo("exportMarkdown")[0].doc.pages).toHaveLength(4);
    exportNoteDialog();
    await until(topDialog, 2000, "export dialog");
    click(dialogButton("Cancel"));
    expect(topDialog()).toBeNull();
    // A one-page note says "1 page".
    await onlyNote({ ...state.doc, title: "", pages: [newPage("Solo")] });
    exportNoteDialog();
    const solo = await until(topDialog, 2000, "export dialog");
    // An empty title is given one when the note opens.
    expect(solo.textContent).toContain("Export “Untitled note”");
    expect(solo.textContent).toContain("The whole note: 1 page.");
  });

  test("Manage presets… leaves the dialog for the presets", async () => {
    exportNoteDialog();
    const dialog = await until(topDialog, 2000, "export dialog");
    click(dialogButton("Manage presets…"));
    await settle();
    expect(dialog.isConnected).toBe(false);
    closeAllDialogs();
  });

  test("exportDocDialog: a document made elsewhere", async () => {
    backend.on("exportMarkdown", () => ({ cancelled: false, path: "/x", message: "ok" }));
    exportDocDialog({ ...state.doc, title: "", pages: [newPage("Card")] }, "The card as a page of its own.");
    const dialog = await until(topDialog, 2000, "export dialog");
    expect(dialog.textContent).toContain("Export “Untitled”");
    click($$(".vault-dialog__choice", dialog).find((b) => b.dataset.format === "markdown-file")!);
    await until(() => backend.callsTo("exportMarkdown").length, 2000, "export");
    expect(backend.callsTo("exportMarkdown")[0].doc.pages[0].title).toBe("Card");
  });
});

describe("pages of several notes", () => {
  const noteA = (): NoterDoc => ({ ...state.doc, title: "A", pages: [newPage("A1"), newPage("A2", undefined, "content", 1), newPage("A3")] });

  test("pagesFromNotes: one note's pages, a whole note, several notes under directories", () => {
    const a = noteA();
    const picked = pagesFromNotes([{ doc: a, title: "A", pageIds: [a.pages[0]!.id, a.pages[1]!.id] }])!;
    // A2 is inside A1: it comes with it once.
    expect(picked.pages.map((p) => p.title)).toEqual(["A1", "A2"]);
    const whole = pagesFromNotes([{ doc: a, title: "Whole A", pageIds: [] }])!;
    expect(whole.title).toBe("Whole A");
    expect(whole.pages).toHaveLength(3);
    const b: NoterDoc = { ...state.doc, title: "B", pages: [newPage("B1")] };
    const both = pagesFromNotes([
      { doc: a, title: "A", pageIds: [a.pages[2]!.id] },
      { doc: b, title: "", pageIds: [] },
    ])!;
    expect(both.title).toBe("2 pages from 2 notes");
    expect(both.pages.map((p) => [p.title, p.level])).toEqual([["A", 0], ["A3", 1], ["Untitled note", 0], ["B1", 1]]);
    expect(pagesFromNotes([{ doc: a, title: "A", pageIds: ["missing"] }])).toBeNull();
  });

  test("exportNotesDialog reads notes that are only on disk; one that cannot be read says so", async () => {
    const onDisk: NoterDoc = { ...state.doc, title: "Disk", pages: [newPage("D1"), newPage("D2")] };
    backend.on("readForImport", ({ path }) => (path === "/notes/disk.noter.html" ? { doc: onDisk, message: "" } : { doc: null, message: "" }));
    await exportNotesDialog([
      { note: { path: "/notes/disk.noter.html", noteId: "" }, title: "Disk", pageIds: [] },
      { note: { path: "/notes/gone.noter.html", noteId: "" }, title: "Gone", pageIds: [] },
      { note: { path: null, noteId: tabs.activeId() }, title: "", pageIds: [other.id], doc: state.doc },
    ]);
    expect(toasts()).toContain("Gone: could not be read");
    const dialog = await until(topDialog, 2000, "export dialog");
    expect(dialog.textContent).toContain("from 2 notes, each under a directory named after it");
    closeAllDialogs();
    await exportNotesDialog([{ note: { path: null, noteId: "x" }, title: "Nothing", pageIds: [] }]);
    expect(toasts()).toContain("Nothing to export: the pages were not found.");
    await exportNotesDialog([{ note: { path: null, noteId: "x" }, title: "One", pageIds: [other.id], doc: state.doc }]);
    expect((await until(topDialog, 2000, "export dialog")).textContent).toContain("1 page.");
  });
});

describe("importing", () => {
  const imported = (): NoterDoc => ({ ...state.doc, title: "Vault", pages: [newPage("I1"), newPage("I2", undefined, "content", 1)] });

  test("a folder arrives as a directory holding its tree, under the page chosen", async () => {
    backend.on("pickVaultSource", () => ({ path: "/somewhere/Vault" }));
    backend.on("readForImport", () => ({ doc: imported(), message: "Read Vault" }));
    await importInto(top.id, "folder");
    const titles = state.doc.pages.map((p) => [p.title, p.level]);
    expect(titles).toEqual([["Top", 0], ["Child", 1], ["Grandchild", 2], ["Vault", 1], ["I1", 2], ["I2", 3], ["Other", 0]]);
    expect(state.doc.pages.find((p) => p.title === "Vault")!.folderKind).toBe("Folder");
    expect(state.pageId).toBe(state.doc.pages.find((p) => p.title === "Vault")!.id);
    expect(toasts()).toContain("Read Vault: 3 pages");
  });

  test("a note's pages at the end of the note; nothing picked; nothing read; no pages", async () => {
    backend.on("pickVaultSource", () => ({ path: "/somewhere/n.noter.html" }));
    backend.on("readForImport", () => ({ doc: imported(), message: "Read" }));
    await importInto(null, "note");
    expect(state.doc.pages.slice(-2).map((p) => p.title)).toEqual(["I1", "I2"]);
    expect(toasts()).toContain("Read: 2 pages");

    backend.on("pickVaultSource", () => ({ path: null }));
    await importInto(null, "markdown");
    expect(backend.callsTo("readForImport")).toHaveLength(1);

    backend.on("pickVaultSource", () => ({ path: "/x.md" }));
    backend.on("readForImport", () => ({ doc: null, message: "" }));
    await importInto(null, "markdown");
    expect(toasts()).toContain("Nothing could be read");

    backend.on("readForImport", () => ({ doc: { ...state.doc, pages: [] }, message: "" }));
    await importInto(null, "canvas");
    expect(toasts()).toContain("There were no pages to import");
  });

  test("Import here…: what to bring in, then the file", async () => {
    backend.on("pickVaultSource", () => ({ path: null }));
    importIntoDialog(child.id);
    const dialog = await until(topDialog, 2000, "import dialog");
    expect(dialog.textContent).toContain("Import into “Child”");
    const choices = $$(".vault-dialog__choice", dialog);
    expect(choices.map((c) => $(".vault-dialog__label", c).textContent)).toEqual([
      "A folder of Markdown…",
      "A Markdown file…",
      "A Noter note (.noter.html)…",
      "A JSON Canvas (.canvas)…",
    ]);
    click(choices[3]!);
    await until(() => backend.callsTo("pickVaultSource").length, 2000, "picked");
    expect(backend.callsTo("pickVaultSource")[0]).toEqual({ kind: "canvas" });
    importIntoDialog(null);
    expect((await until(topDialog, 2000, "import dialog")).textContent).toContain("Import into this note");
    click(dialogButton("Cancel"));
    expect(topDialog()).toBeNull();
  });
});
