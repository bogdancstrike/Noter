/**
 * Word, RTF, PDF, CSV and Excel files in the booted app: dropped on the
 * window or picked in File › Open, each opens as a new note in its own
 * tab (or a plan, for a task list), read by the Rust back end — with no
 * outside programs on its PATH (no LibreOffice, catdoc or pdftotext).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { backend, boot, settle, until } from "../../../test/app";
import { dialogs } from "../../../test/fakes/host";
import { makeDocx } from "../../../test/helpers/importfixtures";
import { resetShell, toastWith } from "../../../test/helpers/shell";
import { backendEnv } from "../../../test/fakes/backend";
import { projectToCsv, starterProject } from "../../plugins/planner/project";
import { runCommand } from "../commands";
import { activeNote, currentPage, state, tabs } from "../state";

let scratch: string;

beforeAll(async () => {
  scratch = mkdtempSync(join(tmpdir(), "noter-import-view-"));
  mkdirSync(join(scratch, "no-programs"));
  backendEnv({ PATH: join(scratch, "no-programs") });
  await boot();
});
afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});
beforeEach(async () => {
  await resetShell();
  dialogs.reset();
});

function dropFiles(files: File[]): void {
  const event = new Event("drop", { bubbles: true, cancelable: true }) as DragEvent;
  Object.defineProperty(event, "dataTransfer", { value: { files } });
  window.dispatchEvent(event);
}

const docx = (text: string) => makeDocx(`<w:p><w:pPr><w:pStyle w:val="H"/></w:pPr><w:r><w:t>${text}</w:t></w:r></w:p><w:p><w:r><w:t>Body</w:t></w:r></w:p>`, { styles: `<w:style w:styleId="H"><w:name w:val="heading 1"/></w:style>` });

describe("dropped on the window", () => {
  test("a .docx, an .rtf and a CSV table each open in a tab of their own, as bytes to the back end", async () => {
    const before = tabs.list().length;
    dropFiles([
      new File([docx("From Word") as Uint8Array<ArrayBuffer>], "Memo.docx"),
      new File(["{\\rtf1\\ansi {\\i Rich}\\par}"], "Letter.rtf"),
      new File(["City,Country\nParis,France\n"], "cities.csv", { type: "text/csv" }),
    ]);
    await until(() => backend.callsTo("openDocument").length === 3, 3000, "three documents read");
    await until(() => tabs.list().length >= before + 2 && state.doc.title === "cities", 3000, "the last one in front");
    expect(backend.callsTo("openDocument").map((c) => c.name)).toEqual(["Memo.docx", "Letter.rtf", "cities.csv"]);
    expect(backend.callsTo("openProject")).toHaveLength(0);
    const titles = tabs.list().map((note) => note.doc.title);
    expect(titles).toEqual(expect.arrayContaining(["Memo", "Letter", "cities"]));
    const memo = tabs.list().find((note) => note.doc.title === "Memo")!;
    expect(memo.path).toBeNull();
    expect(memo.format).toBe("noter");
    expect(memo.doc.pages[0]!.blocks.map((b) => b.kind)).toEqual(["heading", "paragraph"]);
    expect(currentPage().blocks[0]!.kind).toBe("table");
    await toastWith("Opened cities.csv as a new note");
    await settle(5);
  });

  test("a task-list CSV dropped opens as a plan", async () => {
    dropFiles([new File([projectToCsv(starterProject("2026-10-05"))], "plan.csv")]);
    await until(() => state.doc.title === "plan", 3000, "the plan to open");
    expect(currentPage().blocks[0]!.kind).toBe("project");
    expect(activeNote().format).toBe("mspdi");
    await toastWith("Opened plan.csv as a plan.");
  });

  test("a file that cannot be read is an error toast naming it, and no tab", async () => {
    const before = tabs.list().length;
    dropFiles([new File([new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 9])], "old.doc")]);
    await toastWith("Opening old Word files (.doc) needs LibreOffice or catdoc installed");
    expect(tabs.list().length).toBe(before);
  });

  test("Markdown and binary plans keep their own ways in", async () => {
    backend.on("openProject", () => ({ cancelled: true, path: null, doc: null, message: "Not a plan" }));
    dropFiles([new File([new Uint8Array([1])], "x.mpp"), new File(["# Hi"], "n.md")]);
    await until(() => backend.callsTo("openProject").length === 1, 3000, "the plan to go to openProject");
    await settle(5);
    expect(backend.callsTo("openDocument")).toHaveLength(0);
  });
});

describe("File › Open", () => {
  test("a .docx and a .pdf picked together open in tabs of their own", async () => {
    const memo = join(scratch, "Picked.docx");
    writeFileSync(memo, docx("Picked heading"));
    const pdf = join(scratch, "broken.pdf");
    writeFileSync(pdf, "not a pdf");
    dialogs.open.push([memo, pdf]);
    runCommand("menu.file.open-file");
    await until(() => state.doc.title === "Picked", 3000, "the .docx to open");
    expect(currentPage().blocks[0]).toMatchObject({ kind: "heading", level: 1, html: "Picked heading" });
    // Kept as the file it came from: saving writes the .docx back (Row 158).
    expect(activeNote().path).toBe(memo);
    await toastWith(/Opened Picked.*could not read broken\.pdf \(Could not open broken\.pdf: This is not a PDF file\.\)/);
  });
});
