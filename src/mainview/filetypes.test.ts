import { describe, expect, test } from "bun:test";
import { emptyDoc, newPage, paragraph } from "../shared/document";
import { buildDoc } from "../shared/importbuild";
import { docForScope, extensionOf, fileType, openingType, openRefusal, registerFileType, renderWith, savesBack, toRendered, viewExtensions, writingType } from "./filetypes";

const owner = { pluginId: "p", pluginName: "P" };

describe("the file type registry", () => {
  test("a type is found by its extensions while registered, and gone after", () => {
    expect(openRefusal("/x/Report.DOCX")).toBe("Report.DOCX is a Word document: turn on the Word plugin in Settings › Plugins to open it.");
    const undo = registerFileType({ id: "docx", label: "Word document", extensions: ["DOCX"], open: "native", saveBack: true, write: () => ({ text: "w" }) }, owner);
    expect(openingType("a/b/Report.docx")?.id).toBe("docx");
    expect(openRefusal("Report.docx")).toBeNull();
    expect(writingType("docx")?.pluginName).toBe("P");
    expect(fileType("docx")?.extensions).toEqual([".docx"]);
    undo();
    expect(openingType("Report.docx")).toBeNull();
    expect(writingType("docx")).toBeNull();
    // Files Noter has no owner for are never refused here (the back end says what it cannot read).
    expect(openRefusal("notes.noter.html")).toBeNull();
    expect(openRefusal("plan.xlsx")).toBeNull();
  });

  test("ids and opened extensions are each one type's", () => {
    const undo = registerFileType({ id: "csv", label: "CSV", extensions: [".csv"], open: "native" }, owner);
    expect(() => registerFileType({ id: "csv", label: "Again", extensions: [".x"] }, owner)).toThrow("already registered");
    expect(() => registerFileType({ id: "other", label: "Other", extensions: [".csv"], open: "native" }, owner)).toThrow("already opens .csv");
    // Writing the same extension is fine (an export of another kind).
    const writer = registerFileType({ id: "csv-excel", label: "CSV for Excel", extensions: [".csv"], write: () => ({ text: "" }) }, owner);
    expect(() => registerFileType({ id: "Bad Id", label: "x", extensions: [".y"] }, owner)).toThrow();
    expect(() => registerFileType({ id: "none", label: "x", extensions: [] }, owner)).toThrow();
    writer();
    undo();
  });

  test("a reader in the view: its extension goes to the back end, a file recipe builds through it", () => {
    const undo = registerFileType(
      { id: "org", label: "Org", extensions: [".org"], open: (file) => ({ ...emptyDoc(file.name), pages: [newPage("Org", [paragraph(file.text())])] }) },
      owner,
    );
    expect(viewExtensions()).toEqual([".org"]);
    const doc = buildDoc({ kind: "file", name: "a.org", base64: btoa("* Heading"), source: "/n/a.org" });
    expect(doc.title).toBe("a.org");
    expect(doc.pages[0]!.blocks[0]).toMatchObject({ kind: "paragraph", html: "* Heading" });
    undo();
    expect(viewExtensions()).toEqual([]);
    expect(() => buildDoc({ kind: "file", name: "a.org", base64: "" })).toThrow("No plugin reads a.org");
  });

  test("save back is the type's to decide, and only for a type that writes", () => {
    const info = { name: "a.csv", path: "/a.csv", meta: { whole: false } };
    const undo = registerFileType({ id: "csv", label: "CSV", extensions: [".csv"], open: "native", saveBack: (i) => i.meta.whole !== false, write: () => ({ text: "" }) }, owner);
    expect(savesBack(fileType("csv"), info)).toBe(false);
    expect(savesBack(fileType("csv"), { ...info, meta: {} })).toBe(true);
    undo();
    const reader = registerFileType({ id: "pdf", label: "PDF", extensions: [".pdf"], open: "native", saveBack: true }, owner);
    expect(savesBack(fileType("pdf"), info)).toBe(false);
    reader();
  });

  test("the longest extension wins", () => {
    expect(extensionOf("a.tar.gz", [".gz", ".tar.gz"])).toBe(".tar.gz");
    expect(extensionOf("/x/y.Noter.HTML")).toBe(".html");
    expect(extensionOf("README")).toBe("");
  });
});

describe("writing", () => {
  test("outputs become what the back end writes", () => {
    expect(toRendered({ text: "a" })).toEqual({ text: "a" });
    expect(toRendered({ bytes: new Uint8Array([0, 1, 2]) })).toEqual({ base64: "AAEC" });
    expect(toRendered({ entries: [{ name: "x", data: "t" }, { name: "y", data: new Uint8Array([255]) }] })).toEqual({ entries: [{ name: "x", text: "t" }, { name: "y", base64: "/w==" }] });
    expect(toRendered({ printHtml: "<p/>", htmlWithComments: "<p/>" })).toEqual({ pdf: "<p/>" });
    expect(toRendered({ printHtml: "<p/>", htmlWithComments: "<p c/>", preset: true })).toEqual({ pdf: "<p/>", pdfComments: "<p c/>", preset: true });
  });

  test("a type's throw is the export's message", async () => {
    const undo = registerFileType({ id: "bad", label: "Bad", extensions: [".bad"], write: () => { throw new Error("No table here."); } }, owner);
    const doc = emptyDoc("N");
    expect(await renderWith(fileType("bad")!, doc, { reason: "export", path: null, meta: {}, scope: "note", whole: doc })).toEqual({ error: "No table here." });
    undo();
  });

  test("the note cut to a page, a branch, or some blocks", () => {
    const doc = emptyDoc("Note");
    const a = paragraph("a");
    const b = paragraph("b");
    const top = newPage("Top", [a, b]);
    const child = newPage("Child", [paragraph("c")]);
    child.level = 1;
    const next = newPage("Next", []);
    doc.pages = [top, child, next];
    expect(docForScope(doc, "note")).toBe(doc);
    const page = docForScope(doc, "page", { pageId: top.id });
    expect(page.title).toBe("Top");
    expect(page.pages.map((p) => p.title)).toEqual(["Top"]);
    expect(docForScope(doc, "page", { pageId: top.id, withChildren: true }).pages.map((p) => [p.title, p.level])).toEqual([["Top", 0], ["Child", 1]]);
    expect(docForScope(doc, "page", { pageId: child.id }).pages[0]!.level).toBe(0);
    const part = docForScope(doc, "selection", { pageId: top.id, blockIds: [b.id] });
    expect(part.pages[0]!.blocks).toEqual([b]);
  });
});
