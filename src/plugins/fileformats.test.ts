/**
 * The Word, PDF and CSV plugins against the fake api: their file types
 * (what they open, save back and write) and every command.
 */
import { describe, expect, test } from "bun:test";
import { baseBlock, heading, newPage, paragraph, table, tableRow } from "../shared/document";
import { activateAll, docWith, fakeApi } from "./fakeapi";
import word from "./word";
import pdf from "./pdf";
import csv from "./csv";
import type { FileWriteContext } from "../mainview/plugins/api";
import type { NoterDoc, TableBlock } from "../shared/types";

const ctx = (doc: NoterDoc, patch: Partial<FileWriteContext> = {}): FileWriteContext => ({ reason: "export", path: null, meta: {}, scope: "note", whole: doc, ...patch });

describe("word", () => {
  test("registers .docx (opened, saved back, written) and .doc/.rtf (opened)", async () => {
    const api = await activateAll(fakeApi(), word);
    const [docx, old] = api.fileTypes;
    expect(docx).toMatchObject({ id: "docx", extensions: [".docx"], open: "native", saveBack: true });
    expect(old).toMatchObject({ id: "doc", extensions: [".doc", ".rtf"], open: "native" });
    expect(old!.write).toBeUndefined();
    const { doc } = docWith([heading("Hello", 1), paragraph("world")]);
    const out = (await docx!.write!(doc, ctx(doc))) as { entries: { name: string; data: string | Uint8Array }[] };
    const body = out.entries.find((entry) => entry.name === "word/document.xml")!.data as string;
    expect(body).toContain("Hello");
    expect(body).toContain('w:val="Heading2"');
  });

  test("a preset's header and footer reach the Word file", async () => {
    const api = await activateAll(fakeApi(), word);
    const { doc } = docWith([paragraph("x")]);
    const preset = { ...api.files.presets()[1]!, header: { left: "{title}", centre: "", right: "Confidential" }, footer: { left: "", centre: "{page} / {pages}", right: "" } };
    const out = (await api.fileTypes[0]!.write!(doc, ctx(doc, { preset }))) as { entries: { name: string; data: string }[] };
    const parts = out.entries.map((entry) => entry.name);
    expect(parts.some((name) => /word\/header\d*\.xml/.test(name))).toBe(true);
    expect(out.entries.some((entry) => /word\/header\d*\.xml/.test(entry.name) && entry.data.includes("Confidential"))).toBe(true);
    expect(out.entries.some((entry) => /word\/footer\d*\.xml/.test(entry.name) && entry.data.includes("NUMPAGES"))).toBe(true);
  });

  test("its commands export the note, the page, a branch, the selection, with a preset, and save as", async () => {
    const { doc, page } = docWith([paragraph("x")]);
    const api = await activateAll(fakeApi({ doc, caret: { blockId: page.blocks[0]!.id }, picks: ["builtin-corporate"] }), word);
    for (const id of ["export-note", "export-page", "export-branch", "export-selection", "export-preset"]) await api.run(`word.${id}`);
    expect(api.exported.map((entry) => [entry.type, entry.options.scope ?? "note", !!entry.options.withChildren, entry.options.preset?.id ?? ""])).toEqual([
      ["docx", "note", false, ""],
      ["docx", "page", false, ""],
      ["docx", "page", true, ""],
      ["docx", "selection", false, ""],
      ["docx", "note", false, "builtin-corporate"],
    ]);
    await api.run("word.save-as");
    await api.run("word.open");
    expect(api.savedAs).toEqual(["docx"]);
    expect(api.openPanels).toBe(1);
  });
});

describe("pdf", () => {
  test("writes the printed page, with comments when the note has some, and themed by a preset", async () => {
    const api = await activateAll(fakeApi(), pdf);
    const type = api.fileTypes[0]!;
    expect(type).toMatchObject({ id: "pdf", extensions: [".pdf"], open: "native" });
    expect(type.saveBack).toBeUndefined();
    const { doc } = docWith([heading("Title", 1), paragraph("words")]);
    const plain = (await type.write!(doc, ctx(doc))) as { printHtml: string; htmlWithComments?: string };
    expect(plain.printHtml).toContain("words");
    expect(plain.printHtml).not.toContain("noter-comments\"");
    const themed = (await type.write!(doc, ctx(doc, { preset: api.files.presets()[0]! }))) as { printHtml: string; preset?: boolean };
    expect(themed.preset).toBe(true);
  });

  test("each page to a folder, and the page setup from the palette (one undo step each)", async () => {
    const { doc } = docWith([paragraph("a")], "Intro");
    doc.pages.push(newPage("Intro", [paragraph("b")]), newPage("Design / API", []));
    const api = await activateAll(fakeApi({ doc, picks: ["Letter", "landscape", "landscape", "wide", "custom"], answers: ["10 15"] }), pdf);
    await api.run("pdf.export-each");
    expect(api.exported.map((entry) => [entry.options.pageId, entry.options.directory, entry.options.filename])).toEqual([
      [doc.pages[0]!.id, "/tmp/out", "Intro"],
      [doc.pages[1]!.id, "/tmp/out", "Intro 2"],
      [doc.pages[2]!.id, "/tmp/out", "Design API"],
    ]);
    await api.run("pdf.page-size");
    expect(api.docState.print.size).toBe("Letter");
    await api.run("pdf.orientation");
    expect(api.docState.pages.map((p) => p.orientation)).toEqual(["landscape", "portrait", "portrait"]);
    await api.run("pdf.orientation-all");
    expect(api.docState.pages.every((p) => p.orientation === "landscape")).toBe(true);
    await api.run("pdf.margins");
    expect(api.docState.print.margin).toEqual({ top: 25, right: 50, bottom: 25, left: 50 });
    await api.run("pdf.margins");
    expect(api.docState.print.margin).toEqual({ top: 10, right: 15, bottom: 10, left: 15 });
    expect(api.edits).toBe(5);
  });

  test("a cancelled folder exports nothing; bad margins change nothing", async () => {
    const api = await activateAll(fakeApi({ picks: ["custom"], answers: ["abc"] }), pdf);
    api.folder = null;
    await api.run("pdf.export-each");
    expect(api.exported).toEqual([]);
    const before = { ...api.docState.print.margin };
    await api.run("pdf.margins");
    expect(api.docState.print.margin).toEqual(before);
    expect(api.toasts.at(-1)?.kind).toBe("error");
  });
});

describe("csv", () => {
  function grid(rows: string[][]): TableBlock {
    const block = table(0, 0);
    block.rows = rows.map((row) => tableRow(row));
    return block;
  }

  test("opens CSV and TSV, guesses the header, saves back only a whole file", async () => {
    const api = await activateAll(fakeApi(), csv);
    const [csvType, tsvType] = api.fileTypes;
    expect(csvType).toMatchObject({ id: "csv", extensions: [".csv"], open: "native" });
    expect(tsvType).toMatchObject({ id: "tsv", extensions: [".tsv"] });
    const block = grid([["name", "price"], ["apple", "1.50"]]);
    const { doc } = docWith([block]);
    const info = { name: "a.csv", path: "/a.csv", meta: { delimiter: ";", whole: true } as Record<string, string | boolean> };
    csvType!.afterOpen!(doc, info);
    expect(block.header).toBe(true);
    expect(info.meta).toMatchObject({ header: true });
    const saveBack = csvType!.saveBack as (i: typeof info) => boolean;
    expect(saveBack(info)).toBe(true);
    expect(saveBack({ ...info, meta: { whole: false } as never })).toBe(false);
  });

  test("writes the first table back in the style it came in; an export to .tsv is tabs", async () => {
    const api = await activateAll(fakeApi(), csv);
    const { doc } = docWith([paragraph("intro"), grid([["a", "b;c"], ["1", "2"]]), grid([["other"]])]);
    const saved = await api.fileTypes[0]!.write!(doc, ctx(doc, { reason: "save", meta: { delimiter: ";", bom: true, crlf: true } }));
    expect(saved).toEqual({ text: '\uFEFFa;"b;c"\r\n1;2\r\n' });
    expect(await api.fileTypes[1]!.write!(doc, ctx(doc))).toEqual({ text: "a\tb;c\n1\t2\n" });
    // A tab-separated note exported as .csv gets commas.
    expect(await api.fileTypes[0]!.write!(doc, ctx(doc, { meta: { delimiter: "\t" } }))).toEqual({ text: "a,b;c\n1,2\n" });
    const empty = docWith([paragraph("no table")]).doc;
    expect(() => api.fileTypes[0]!.write!(empty, ctx(empty))).toThrow("no table");
  });

  test("table commands copy, save files, and a base exports or freezes as a table", async () => {
    const block = grid([["name", "n"], ["a", "1"]]);
    block.header = true;
    const host = newPage("Host", []);
    const items = newPage("Item one", []);
    items.level = 1;
    const based = baseBlock();
    host.blocks.push(based);
    const { doc } = docWith([block], "Prices");
    doc.pages.push(host, items);
    const api = await activateAll(fakeApi({ doc, caret: { blockId: block.id } }), csv);
    await api.run("csv.copy-csv");
    expect(api.clipboard).toBe("name,n\na,1\n");
    await api.run("csv.copy-tsv");
    expect(api.clipboard).toBe("name\tn\na\t1\n");
    await api.run("csv.copy-markdown");
    expect(api.clipboard).toContain("| name | n   |");
    await api.run("csv.table-save-csv");
    await api.run("csv.table-save-tsv");
    expect(api.savedText).toEqual([
      { text: "\uFEFFname,n\na,1\n", extension: ".csv", filename: "Prices" },
      { text: "name\tn\na\t1\n", extension: ".tsv", filename: "Prices" },
    ]);
    // In the base.
    api.caretState.blockId = based.id;
    api.pageId = host.id;
    await api.run("csv.base-save-csv");
    expect(api.savedText[2]!.text).toContain("Item one");
    await api.run("csv.base-to-table");
    const made = api.docState.pages[1]!.blocks[1] as TableBlock;
    expect(made.kind).toBe("table");
    expect(api.commandsById.get("csv.save-note-as-csv")!.when!()).toBe(true);
    await api.run("csv.save-note-as-csv");
    expect(api.savedAs).toEqual(["csv"]);
  });
});
