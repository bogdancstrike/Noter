/**
 * index.ts, the title bar's menus driven entry by entry in the booted
 * app: File (new, open, recent, save, this note, export, close), Edit
 * (undo, find, block and table clipboard, the studio's own entries),
 * Insert (every block, starter drawings and sequences, plans from a
 * file), Project (plans in the note, the .mpp check), View (go to, notes,
 * zoom, theme, interface size, sheets), the compact menu, and the two
 * plain buttons.
 */
import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { state as ui, planner } from "../../plugins/planner/bridge";
import { projectBlock } from "../../plugins/planner/planblock";
import { $, $$, backend, boot, click, key, settle, until } from "../../../test/app";
import { dialogs, windowCalls } from "../../../test/fakes/host";
import {
  button,
  closeMenus,
  dialog,
  entry,
  isDisabled,
  labels,
  menuPath,
  openMenu,
  openSub,
  resetShell,
  toastWith,
  toasts,
  topDialog,
} from "../../../test/helpers/shell";
import { diagramBlock, paragraph, sequenceBlock, table } from "../../shared/document";import { starterProject } from "../../plugins/planner/project";
import { settings } from "../settings";
import { blockRange, blocks, canUndo, currentPage, file, paint, pages, state, studio, tablePick, tabs } from "../state";
import type { Block } from "../../shared/types";

beforeAll(boot);

/** Closing the window would end the test process: answered here instead. */
function quietWindow(): string[] {
  const asked: string[] = [];
  backend.on("windowControl", ({ action }: { action: string }) => {
    asked.push(action);
    return { maximized: action === "toggleMaximize" };
  });
  return asked;
}

let windowAsked: string[] = [];

beforeEach(async () => {
  await resetShell();
  windowAsked = quietWindow();
  dialogs.reset();
});

/** Words on the note in front, so a new note opens beside it rather than in its place. */
function touch(): void {
  currentPage().blocks = [paragraph("kept")];
}

/** A second note in a tab of its own. */
async function another(): Promise<void> {
  touch();
  await file.new();
  touch();
}

/** Puts these blocks on the page in front. */
async function sheet(...list: Block[]): Promise<Block[]> {
  currentPage().blocks = list;
  state.blockId = list[0]?.id ?? null;
  paint();
  await settle();
  return list;
}

describe("File", () => {
  test("its entries, in order, with their keys", () => {
    const pop = openMenu("File");
    expect(labels(pop)).toEqual([
      "New note",
      "New note from a template…",
      "New",
      "Open file…",
      "Open folder…",
      "Open recent",
      "Open other",
      "Workspace",
      "Save",
      "Save as…",
      "Save every open note",
      "This note",
      "Export",
      "Close note",
      "Close all notes",
      "Quit",
    ]);
    expect(entry(pop, "Save every open note").disabled).toBe(true);
    expect($("#tb-menu-file").getAttribute("aria-expanded")).toBe("true");
    expect($("#tb-menu-file").classList.contains("is-open")).toBe(true);
  });

  test("New note opens a blank note in a new tab", async () => {
    touch();
    const before = tabs.list().length;
    menuPath("File", "New note");
    await until(() => tabs.list().length === before + 1);
    expect(state.path).toBeNull();
  });

  test("New note follows the default template when Settings names one", async () => {
    const { changeSettings } = await import("../settings");
    await changeSettings({ defaultTemplate: "meeting" });
    touch();
    const before = tabs.list().length;
    menuPath("File", "New note");
    await until(() => tabs.list().length === before + 1);
    // The meeting template's note, not a blank page.
    expect(state.doc.pages[0]!.blocks.length).toBeGreaterThan(1);
    await changeSettings({ defaultTemplate: "blank" });
    expect(settings().defaultTemplate).toBe("blank");
  });

  test("New note from a template: the gallery, then a new tab; Make default keeps the choice", async () => {
    touch();
    const before = tabs.list().length;
    menuPath("File", "New note from a template…");
    const gallery = await until(() => topDialog());
    expect(gallery.querySelector(".tg__grid")).toBeTruthy();
    const checkbox = gallery.querySelector<HTMLInputElement>("#tg-default");
    if (checkbox) {
      checkbox.checked = true;
      checkbox.dispatchEvent(new Event("change", { bubbles: true }));
    }
    click(button(gallery, /^Create note$/));
    await until(() => tabs.list().length === before + 1);
    if (checkbox) await toastWith("New notes start from this template now");
    const { changeSettings } = await import("../settings");
    await changeSettings({ defaultTemplate: "blank" });
  });

  test("New › a page, today's daily note, plans and the sample note", async () => {
    const sub = openSub(openMenu("File"), "New");
    expect(labels(sub)).toEqual([
      "Page or directory in this note…",
      "Today's daily note",
      "Project plan",
      "Project plan from an example",
      "The sample note",
    ]);
    click(entry(sub, "Page or directory in this note…"));
    expect($$(".pop").length).toBeGreaterThan(0);
    closeMenus();
    const pagesBefore = state.doc.pages.length;
    menuPath("File", "New", "Today's daily note");
    await until(() => state.doc.pages.length > pagesBefore || tabs.list().length > 1);
    menuPath("File", "New", "Project plan");
    await until(() => !!ui.plan.blockId);
    planner.close();
    menuPath("File", "New", "Project plan from an example");
    await until(() => !!ui.plan.blockId);
    planner.close();
    touch();
    const tabsBefore = tabs.list().length;
    menuPath("File", "New", "The sample note");
    await until(() => tabs.list().length > tabsBefore);
  });

  test("Open file… asks for a file; cancelled, nothing changes", async () => {
    const before = tabs.list().length;
    menuPath("File", "Open file…");
    await until(() => dialogs.calls.length > 0);
    await settle();
    expect(tabs.list().length).toBe(before);
  });

  test("Open recent lists the last notes and forgets them on request", async () => {
    state.recent = [];
    let sub = openSub(openMenu("File"), "Open recent");
    expect(labels(sub)).toEqual(["No recent notes"]);
    closeMenus();
    state.recent = ["/notes/a.noter.html", "/notes/deep/b.noter.html"];
    sub = openSub(openMenu("File"), "Open recent");
    expect(labels(sub)).toEqual(["a.noter.html", "b.noter.html", "Clear the list"]);
    backend.on("openFile", () => ({ cancelled: true, message: "" }));
    click(entry(sub, "a.noter.html"));
    await until(() => backend.callsTo("openFile").length === 1);
    expect(backend.callsTo("openFile")[0]).toEqual({ path: "/notes/a.noter.html" });
    menuPath("File", "Open recent", "Clear the list");
    await toastWith("The recent list is clear");
    expect(state.recent).toEqual([]);
    expect(backend.callsTo("clearRecent").length).toBe(1);
  });

  test("Open other: each kind of file asks for one", async () => {
    const sub = openSub(openMenu("File"), "Open other");
    const kinds = labels(sub);
    expect(kinds).toEqual([
      "Markdown file (.md)…",
      "Folder of Markdown (Obsidian vault)…",
      "JSON Canvas (.canvas)…",
      "HTML document…",
      "Project file (.mpp, .xml, .xlsx, .csv)…",
    ]);
    closeMenus();
    for (const kind of kinds) {
      backend.calls.length = 0;
      menuPath("File", "Open other", kind);
      await until(() => backend.calls.length > 0, 2000, kind);
      await settle();
    }
  });

  test("Save on a note with no file asks for a name; Save as writes it where it is put", async () => {
    currentPage().blocks = [paragraph("Saved words")];
    state.doc.title = "Saved note";
    paint();
    menuPath("File", "Save as…");
    const dlg = await dialog("Save note as");
    const name = dlg.querySelector<HTMLInputElement>("#save-name")!;
    expect(name.value).toBe("Saved note.noter.html");
    expect(dlg.textContent).toContain("Saved as a .noter.html file unless you are exporting.");
    // The folder list comes from the back end: the (scratch) home folder.
    await until(() => dlg.querySelector(".browser__path")?.textContent);
    const where = dlg.querySelector(".browser__path")!.textContent!;
    click(button(dlg, "Save"));
    await until(() => state.path === `${where}/Saved note.noter.html`, 3000, "the note saved");
    expect(state.dirty).toBe(false);
    // Save again: straight to the same file.
    state.dirty = true;
    menuPath("File", "Save");
    await until(() => !state.dirty);
    expect(state.path).toBe(`${where}/Saved note.noter.html`);
  });

  test("Save every open note is on when a note has changes", async () => {
    tabs.list()[0]!.dirty = true;
    state.dirty = true;
    expect(isDisabled("File", "Save every open note")).toBe(false);
    backend.on("saveFile", () => ({ cancelled: true, message: "" }));
    menuPath("File", "Save every open note");
    await settle();
    closeDialogsNow();
  });

  test("This note: rename, template, page setup, reveal, discard", async () => {
    const sub = openSub(openMenu("File"), "This note");
    expect(labels(sub)).toEqual([
      "Rename…",
      "Save as a template…",
      "Page setup…",
      "Reveal in file manager",
      "Discard changes (revert to saved)",
    ]);
    expect(entry(sub, "Reveal in file manager").disabled).toBe(true);
    expect(entry(sub, "Discard changes (revert to saved)").disabled).toBe(true);
    closeMenus();
    state.path = "/somewhere/x.noter.html";
    state.dirty = true;
    backend.on("reveal", () => ({ ok: true }));
    menuPath("File", "This note", "Reveal in file manager");
    await until(() => backend.callsTo("reveal").length === 1);
    expect(backend.callsTo("reveal")[0]).toEqual({ path: "/somewhere/x.noter.html" });
    menuPath("File", "This note", "Discard changes (revert to saved)");
    await until(() => topDialog());
    closeDialogsNow();
    state.path = null;
    state.dirty = false;
  });

  test("Close note, Close all notes, Close the other notes and Quit", async () => {
    await another();
    await another();
    expect(tabs.list().length).toBe(3);
    const pop = openMenu("File");
    expect(labels(pop)).toContain("Close the other notes");
    expect(entry(pop, "Close all notes").querySelector(".pop__hint")?.textContent).toBe("Asks to save each unsaved one");
    closeMenus();
    menuPath("File", "Close the other notes");
    await until(() => tabs.list().length === 1);
    await another();
    for (const note of tabs.list()) note.dirty = false;
    state.dirty = false;
    menuPath("File", "Close note");
    await until(() => tabs.list().length === 1);
    await another();
    for (const note of tabs.list()) note.dirty = false;
    state.dirty = false;
    menuPath("File", "Close all notes");
    await until(() => tabs.list().length === 1);
    menuPath("File", "Quit");
    await until(() => windowAsked.includes("close"));
  });
});

function closeDialogsNow(): void {
  document.getElementById("modal-root")!.replaceChildren();
}

describe("File › Export", () => {
  test("the formats; the plan formats only when the note holds a plan", async () => {
    let sub = openSub(openMenu("File"), "Export");
    expect(labels(sub)).toEqual([
      "PDF",
      "Word document",
      "Markdown (one file)…",
      "Markdown vault (a folder)…",
      "JSON",
      "SVG of a drawing",
      "JSON Canvas of a drawing…",
      "With a preset…",
    ]);
    closeMenus();
    await sheet(projectBlock(starterProject()));
    sub = openSub(openMenu("File"), "Export");
    expect(labels(sub).slice(-4)).toEqual(["MS Project XML", "Excel workbook", "CSV task list", "Picture of a plan (PNG, SVG)…"]);
  });

  test("PDF and Word (the pdf and word plugins) render in the view and the back end writes what they rendered", async () => {
    state.doc.title = "Report";
    for (const [label, title, ext, shape] of [
      ["PDF", "Export PDF", "pdf", "pdf"],
      ["Word document", "Export Word document", "docx", "entries"],
    ] as const) {
      backend.on("exportRendered", () => ({ cancelled: false, message: "Exported", path: null }));
      menuPath("File", "Export", label);
      const dlg = await dialog(title);
      expect(dlg.querySelector<HTMLInputElement>("#save-name")!.value).toBe(`Report.${ext}`);
      await until(() => dlg.querySelector(".browser__path")?.textContent);
      key("Enter", {}, dlg.querySelector("#save-name")!);
      await until(() => backend.callsTo("exportRendered").length > 0, 4000, label);
      const call = backend.callsTo("exportRendered").at(-1) as { extension: string; filename: string; rendered: Record<string, unknown> };
      expect(call).toMatchObject({ extension: `.${ext}`, filename: `Report.${ext}` });
      expect(Object.keys(call.rendered)).toContain(shape);
      backend.calls.length = 0;
    }
  });

  test("JSON asks for a name, then exports through the back end", async () => {
    state.doc.title = "Report";
    for (const [label, title, ext, format] of [["JSON", "Export JSON", "noter.json", "json"]] as const) {
      backend.on("exportFile", () => ({ cancelled: false, message: "Exported", path: "/x" }));
      menuPath("File", "Export", label);
      const dlg = await dialog(title);
      expect(dlg.querySelector<HTMLInputElement>("#save-name")!.value).toBe(`Report.${ext}`);
      await until(() => dlg.querySelector(".browser__path")?.textContent);
      key("Enter", {}, dlg.querySelector("#save-name")!);
      await until(() => backend.callsTo("exportFile").length > 0, 2000, label);
      expect(backend.callsTo("exportFile").at(-1)).toMatchObject({ format, filename: `Report.${ext}` });
      backend.calls.length = 0;
    }
  });

  test("an empty name does not save; Cancel resolves without saving", async () => {
    menuPath("File", "Save as…");
    const dlg = await dialog("Save note as");
    const name = dlg.querySelector<HTMLInputElement>("#save-name")!;
    name.value = "  ";
    click(button(dlg, "Save"));
    expect(topDialog()).toBe(dlg);
    click(button(dlg, "Cancel"));
    expect(topDialog()).toBeNull();
    expect(backend.callsTo("saveFileAs").length).toBe(0);
  });

  test("the folder browser goes into folders, up, and picks a file's name", async () => {
    backend.on("listDirectory", ({ path }: { path?: string }) =>
      path === "/root/sub"
        ? { path: "/root/sub", parent: "/root", entries: [{ name: "old.noter.html", path: "/root/sub/old.noter.html", isDirectory: false }] }
        : { path: "/root", parent: null, entries: [{ name: "sub", path: "/root/sub", isDirectory: true }] },
    );
    backend.on("pickFolder", () => ({ path: "/root/sub" }));
    menuPath("File", "Save as…");
    const dlg = await dialog("Save note as");
    await until(() => dlg.querySelector(".browser__path")?.textContent === "/root");
    click(button(dlg, "sub"));
    await until(() => dlg.querySelector(".browser__path")?.textContent === "/root/sub");
    click(button(dlg, "old.noter.html"));
    expect(dlg.querySelector<HTMLInputElement>("#save-name")!.value).toBe("old.noter.html");
    click(button(dlg, ".."));
    await until(() => dlg.querySelector(".browser__path")?.textContent === "/root");
    click(button(dlg, "Browse for folder"));
    await until(() => dlg.querySelector(".browser__path")?.textContent === "/root/sub");
    backend.on("pickFolder", () => ({ path: "" }));
    click(button(dlg, "Browse for folder"));
    await settle();
    expect(dlg.querySelector(".browser__path")?.textContent).toBe("/root/sub");
    click(button(dlg, "Cancel"));
  });

  test("a note with a plan saves as a note or as MS Project XML; the type swaps the extension", async () => {
    await sheet(projectBlock(starterProject()));
    state.doc.title = "Plan";
    menuPath("File", "Save as…");
    const dlg = await dialog("Save note as");
    const name = dlg.querySelector<HTMLInputElement>("#save-name")!;
    const type = dlg.querySelector<HTMLSelectElement>("select")!;
    expect(name.value).toBe("Plan.noter.html");
    type.value = "mspdi";
    type.dispatchEvent(new Event("change", { bubbles: true }));
    expect(name.value).toBe("Plan.xml");
    name.value = "renamed.txt";
    type.value = "noter";
    type.dispatchEvent(new Event("change", { bubbles: true }));
    expect(name.value).toBe("renamed.noter.html");
    type.value = "mspdi";
    type.dispatchEvent(new Event("change", { bubbles: true }));
    backend.on("saveFileAs", () => ({ cancelled: true, message: "" }));
    click(button(dlg, "Save"));
    await until(() => backend.callsTo("saveFileAs").length > 0);
    expect(backend.callsTo("saveFileAs")[0]).toMatchObject({ filename: "renamed.xml", format: "mspdi" });
  });

  test("SVG of a drawing: none, one (straight to the name), or a choice of several", async () => {
    menuPath("File", "Export", "SVG of a drawing");
    await toastWith("This note has no diagrams yet");
    const [d] = await sheet(diagramBlock());
    menuPath("File", "Export", "SVG of a drawing");
    await dialog("Export SVG");
    closeDialogsNow();
    await sheet(d!, sequenceBlock());
    menuPath("File", "Export", "SVG of a drawing");
    const pick = await dialog("Export a drawing");
    const rows = $$(".browser__row", pick);
    expect(rows.length).toBe(2);
    click(rows[1]!);
    await dialog("Export SVG");
    closeDialogsNow();
    menuPath("File", "Export", "SVG of a drawing");
    click(button(await dialog("Export a drawing"), "Cancel"));
    expect(topDialog()).toBeNull();
  });

  test("plan exports: one plan goes straight on; several ask which; a picture asks view and format", async () => {
    const one = projectBlock(starterProject());
    await sheet(one);
    menuPath("File", "Export", "MS Project XML");
    await dialog("Export MS Project XML");
    closeDialogsNow();
    menuPath("File", "Export", "Excel workbook");
    await dialog("Export Excel workbook");
    closeDialogsNow();
    menuPath("File", "Export", "CSV task list");
    await dialog("Export CSV task list");
    closeDialogsNow();
    menuPath("File", "Export", "Picture of a plan (PNG, SVG)…");
    const pic = await dialog("Export a picture of the plan");
    const [view, format] = $$("select", pic) as HTMLSelectElement[];
    view!.value = "gantt";
    view!.dispatchEvent(new Event("change", { bubbles: true }));
    format!.value = "svg";
    format!.dispatchEvent(new Event("change", { bubbles: true }));
    click(button(pic, "Next"));
    const named = await dialog(/as SVG$/);
    expect(named.querySelector<HTMLInputElement>("#save-name")!.value).toMatch(/\.svg$/);
    backend.on("exportImage", () => ({ cancelled: false, message: "Picture saved" }));
    click(button(named, "Save"));
    await toastWith("Picture saved");
    // PNG: drawn first; when it cannot be drawn (no canvas here) the person is told.
    menuPath("File", "Export", "Picture of a plan (PNG, SVG)…");
    const again = await dialog("Export a picture of the plan");
    click(button(again, "Next"));
    const png = await dialog(/as PNG$/);
    click(button(png, "Save"));
    await until(() => toasts().some((t) => /picture could not be drawn|Picture saved|Export cancelled/.test(t)));
    closeDialogsNow();
    menuPath("File", "Export", "Picture of a plan (PNG, SVG)…");
    click(button(await dialog("Export a picture of the plan"), "Cancel"));
    // Two plans: which one?
    await sheet(one, projectBlock(starterProject()));
    menuPath("File", "Export", "CSV task list");
    const which = await dialog("Export which plan?");
    expect($$(".browser__row", which).length).toBe(2);
    click($$(".browser__row", which)[0]!);
    await dialog("Export CSV task list");
    closeDialogsNow();
    menuPath("File", "Export", "MS Project XML");
    click(button(await dialog("Export which plan?"), "Cancel"));
  });

  test("the other exports open their own dialogs", async () => {
    for (const label of ["Markdown (one file)…", "Markdown vault (a folder)…", "JSON Canvas of a drawing…", "With a preset…"]) {
      menuPath("File", "Export", label);
      await settle(5);
      closeDialogsNow();
      closeMenus();
    }
  });
});

describe("Edit", () => {
  test("undo and redo follow the history; block entries need a block in hand", async () => {
    const [a, b] = await sheet(paragraph("A"), paragraph("B"));
    state.blockId = null;
    let pop = openMenu("Edit");
    expect(entry(pop, "Duplicate block").disabled).toBe(true);
    expect(entry(pop, "Cut block").disabled).toBe(true);
    closeMenus();
    state.blockId = a!.id;
    menuPath("Edit", "Duplicate block");
    expect(currentPage().blocks.length).toBe(3);
    expect(canUndo()).toBe(true);
    menuPath("Edit", "Undo");
    expect(currentPage().blocks.length).toBe(2);
    menuPath("Edit", "Redo");
    expect(currentPage().blocks.length).toBe(3);
    state.blockId = b!.id;
    menuPath("Edit", "Move block up");
    expect(currentPage().blocks.findIndex((x) => x.id === b!.id)).toBe(1);
    menuPath("Edit", "Move block down");
    expect(currentPage().blocks.findIndex((x) => x.id === b!.id)).toBe(2);
    state.blockId = b!.id;
    menuPath("Edit", "Copy block");
    pop = openMenu("Edit");
    expect(labels(pop)).toContain(`Paste ${blocks.clipboardLabel()}`);
    closeMenus();
    menuPath("Edit", /^Paste/);
    expect(currentPage().blocks.length).toBe(4);
    state.blockId = b!.id;
    menuPath("Edit", "Cut block");
    expect(currentPage().blocks.some((x) => x.id === b!.id)).toBe(false);
    state.blockId = a!.id;
    menuPath("Edit", "Delete block");
    expect(currentPage().blocks.some((x) => x.id === a!.id)).toBe(false);
  });

  test("with rows picked in a table, cut and copy are about the rows", async () => {
    const t = table(3, 2);
    t.rows[1]!.cells[0]!.html = "x";
    await sheet(t);
    tablePick.set({ blockId: t.id, axis: "row", from: 1, to: 1 });
    const pop = openMenu("Edit");
    expect(labels(pop)).toContain("Cut picked rows or columns");
    closeMenus();
    menuPath("Edit", "Copy picked rows or columns");
    await toastWith("Copied");
    tablePick.set({ blockId: t.id, axis: "row", from: 1, to: 1 });
    menuPath("Edit", "Cut picked rows or columns");
    await toastWith("Cut");
  });

  test("find and replace on the page, and across notes", async () => {
    menuPath("Edit", "Find on this page");
    await settle();
    expect(document.querySelector(".findbar, [class*=find]")).toBeTruthy();
    menuPath("Edit", "Replace on this page");
    await settle();
    menuPath("Edit", "Find in notes…");
    await settle();
    closeDialogsNow();
    menuPath("Edit", "Replace across notes…");
    await settle();
    closeDialogsNow();
    menuPath("Edit", "Undo last replace across notes");
    await settle(5);
  });

  test("in the studio: the drawing's own cut, copy, paste, duplicate, select all and delete", async () => {
    const { template } = await import("../templates");
    const d = diagramBlock();
    d.diagram.elements.push(...template("flow"));
    await sheet(d);
    studio.open(d.id);
    await settle();
    const pop = openMenu("Edit");
    expect(labels(pop)).toEqual(expect.arrayContaining(["Cut", "Copy", "Paste", "Duplicate", "Select all", "Delete"]));
    expect(entry(pop, "Find on this page").disabled).toBe(true);
    expect(entry(pop, "Cut").disabled).toBe(true);
    closeMenus();
    menuPath("Edit", "Select all");
    expect(state.dia.selection.size).toBeGreaterThan(0);
    const count = d.diagram.elements.length;
    menuPath("Edit", "Copy");
    menuPath("Edit", "Paste");
    expect(d.diagram.elements.length).toBeGreaterThan(count);
    menuPath("Edit", "Duplicate");
    menuPath("Edit", "Cut");
    menuPath("Edit", "Select all");
    menuPath("Edit", "Delete");
    expect(d.diagram.elements.length).toBe(0);
    studio.close();
  });
});

describe("Insert", () => {
  test("each block kind goes in after the block in hand; drawings and plans open their editors", async () => {
    const [a] = await sheet(paragraph("A"));
    const pop = openMenu("Insert");
    const all = labels(pop);
    // First the searchable picker, then every block the picker offers.
    expect(all[0]).toBe("Find a block\u2026");
    for (const label of ["Text", "Heading 1", "Bulleted list", "Table", "Code", "Mermaid diagram", "Drawing", "Graph", "Image", "Kanban board", "Base", "Embed a page or block", "Divider", "Cover"]) {
      expect(all).toContain(label);
    }
    const kinds = ["Text", "Heading 1", "Bulleted list", "Table", "Quote", "Code", "Divider", "Diagram", "Project plan"];
    closeMenus();
    for (const label of kinds) {
      state.blockId = a!.id;
      menuPath("Insert", label);
      await settle();
      if (state.dia.blockId) studio.close();
      if (ui.plan.blockId) planner.close();
    }
    // Nine blocks, and the line a divider leaves to write in under it.
    expect(currentPage().blocks.length).toBe(11);
  });

  test("on an empty line the block takes its place; on a line with words it goes in under it", async () => {
    const [a, empty] = await sheet(paragraph("Above the table"), paragraph(""));
    state.blockId = empty!.id;
    menuPath("Insert", "Table");
    await settle();
    expect(currentPage().blocks.map((b) => b.kind)).toEqual(["paragraph", "table"]);
    expect(currentPage().blocks[0]!.id).toBe(a!.id);
    state.blockId = a!.id;
    menuPath("Insert", "Quote");
    await settle();
    expect(currentPage().blocks.map((b) => b.kind)).toEqual(["paragraph", "quote", "table"]);
  });

  test("starter drawings and sequences are added with a word", async () => {
    await sheet(paragraph("A"));
    for (const [label, said] of [
      ["Network diagram", "Network diagram added"],
      ["Campus topology", "Campus topology diagram added"],
      ["Business flow", "Business flow diagram added"],
      ["Cloud architecture", "Cloud architecture diagram added"],
      ["Entity relationships", "Entity relationship diagram added"],
      ["BPMN process", "BPMN process diagram added"],
      ["Server rack", "Server rack diagram added"],
      ["Row of racks", "Rack row diagram added"],
      ["Sign-in sequence", "added"],
      ["Write path sequence", "added"],
      ["Retry loop sequence", "added"],
    ] as const) {
      const count = currentPage().blocks.length;
      menuPath("Insert", label);
      await until(() => currentPage().blocks.length === count + 1, 2000, label);
      expect(toasts().at(-1)).toContain(said);
    }
    expect(currentPage().blocks.filter((x) => x.kind === "diagram").length).toBe(8);
    expect(currentPage().blocks.filter((x) => x.kind === "sequence").length).toBe(3);
  });

  test("a plan from a file: cancelled says why; read, it goes in at the caret", async () => {
    await sheet(paragraph("A"));
    backend.on("openProject", () => ({ cancelled: true, message: "Nothing picked" }));
    menuPath("Insert", "Project plan from a file…");
    await toastWith("Nothing picked");
    const project = starterProject();
    project.name = "Imported";
    backend.on("openProject", () => ({ cancelled: false, message: "", doc: { pages: [{ blocks: [projectBlock(project)] }] } }));
    menuPath("Insert", "Project plan from a file…");
    await toastWith("Imported added");
    expect(currentPage().blocks.some((x) => x.kind === "project")).toBe(true);
    backend.on("openProject", () => ({ cancelled: false, message: "" }));
    menuPath("Insert", "Project plan from a file…");
    await settle();
  });

  test("embed, base and a new page", async () => {
    await sheet(paragraph("A"));
    menuPath("Insert", "Embed a page or block");
    await settle();
    closeMenus();
    closeDialogsNow();
    menuPath("Insert", "Base");
    expect(currentPage().blocks.some((x) => x.kind === "base")).toBe(true);
    const before = state.doc.pages.length;
    menuPath("Insert", "New page");
    expect(state.doc.pages.length).toBe(before + 1);
  });

  test("in the studio: a legend, an entity and a rack", async () => {
    const d = diagramBlock();
    await sheet(d);
    studio.open(d.id);
    await settle();
    menuPath("Insert", "Legend");
    menuPath("Insert", "Entity");
    menuPath("Insert", "Rack");
    expect(d.diagram.elements.length).toBeGreaterThanOrEqual(3);
    studio.close();
  });
});

describe("Project", () => {
  test("without plans: new plans, open files, and the .mpp check", async () => {
    await sheet(paragraph("A"));
    const pop = openMenu("Project");
    expect(labels(pop)).toEqual([
      "New project plan",
      "New project plan from an example",
      "Open a Microsoft Project file (.mpp, .xml) …",
      "Open an Excel or CSV task list …",
      "New project plan in this note",
      "Add a plan from a file to this note …",
      "Can Noter open .mpp files here?",
    ]);
    closeMenus();
    menuPath("Project", "New project plan in this note");
    expect(ui.plan.blockId).toBeTruthy();
    planner.close();
    backend.on("openProject", () => ({ cancelled: true, message: "" }));
    menuPath("Project", "Open a Microsoft Project file (.mpp, .xml) …");
    menuPath("Project", "Open an Excel or CSV task list …");
    menuPath("Project", "Add a plan from a file to this note …");
    await settle();
    for (const label of ["New project plan", "New project plan from an example"]) {
      menuPath("Project", label);
      await until(() => !!ui.plan.blockId);
      planner.close();
    }
  });

  test("the .mpp check says what is there and what is missing", async () => {
    backend.on("projectTools", () => ({ java: true, reader: true, folder: "/tools/mpp", uv: true }));
    menuPath("Project", "Can Noter open .mpp files here?");
    let dlg = await dialog("Ready to open .mpp files");
    expect(dlg.textContent).toContain("Java is installed.");
    click(button(dlg, "OK"));
    backend.on("projectTools", () => ({ java: false, reader: false, folder: "/tools/mpp", uv: false }));
    menuPath("Project", "Can Noter open .mpp files here?");
    dlg = await dialog("Opening .mpp files needs a one-time setup");
    expect(dlg.textContent).toContain("Java is missing");
    expect(dlg.textContent).toContain("install uv first");
    closeDialogsNow();
    backend.on("projectTools", () => ({ java: true, reader: false, folder: "", uv: true }));
    menuPath("Project", "Can Noter open .mpp files here?");
    dlg = await dialog("Opening .mpp files needs a one-time setup");
    expect(dlg.textContent).toContain("The reader (tools/mpp) is not next to the app.");
    closeDialogsNow();
    backend.on("projectTools", () => ({ java: true, reader: false, folder: "/f", uv: true }));
    menuPath("Project", "Can Noter open .mpp files here?");
    dlg = await dialog("Opening .mpp files needs a one-time setup");
    expect(dlg.textContent).toContain("cd /f && uv sync");
    expect(dlg.textContent).not.toContain("install uv first");
  });

  test("with plans: open each in the planner, save as XML, and every export", async () => {
    const project = starterProject();
    project.name = "Alpha";
    const p = projectBlock(project);
    await sheet(p);
    const pop = openMenu("Project");
    expect(labels(pop)).toContain("Open the planner: Alpha");
    closeMenus();
    menuPath("Project", "Open the planner: Alpha");
    expect(ui.plan.blockId).toBe(p.id);
    planner.close();
    for (const [label, title] of [
      ["Save as MS Project XML (opens in Microsoft Project) …", "Save note as"],
      ["Export MS Project XML …", "Export MS Project XML"],
      ["Export Excel workbook …", "Export Excel workbook"],
      ["Export CSV task list …", "Export CSV task list"],
      ["Export a picture (PNG, SVG) …", "Export a picture of the plan"],
      ["Export PDF …", "Export PDF"],
    ] as const) {
      menuPath("Project", label);
      await dialog(title);
      closeDialogsNow();
    }
  });
});

describe("View", () => {
  test("its entries; with several notes, the notes and stepping between them", async () => {
    let pop = openMenu("View");
    expect(labels(pop)).not.toContain("Next note");
    expect(entry(pop, "Diagram zoom").disabled).toBe(true);
    closeMenus();
    await another();
    pop = openMenu("View");
    const names = labels(pop);
    expect(names).toContain("Next note");
    expect(names.some((label) => label.startsWith("1  "))).toBe(true);
    closeMenus();
    const front = tabs.activeId();
    menuPath("View", "Next note");
    expect(tabs.activeId()).not.toBe(front);
    menuPath("View", "Previous note");
    expect(tabs.activeId()).toBe(front);
    menuPath("View", /^1 {2}/);
    expect(tabs.activeId()).toBe(tabs.list()[0]!.id);
  });

  test("Go to: the pickers, and the next and previous page", async () => {
    const first = state.doc.pages[0]!;
    pages.add();
    pages.select(first.id);
    menuPath("View", "Go to", "Next page");
    expect(state.pageId).toBe(state.doc.pages[1]!.id);
    menuPath("View", "Go to", "Previous page");
    expect(state.pageId).toBe(first.id);
    menuPath("View", "Go to", "Previous page");
    expect(state.pageId).toBe(first.id);
    for (const label of ["Page…", "Heading on this page…", "File in the vault…"]) {
      menuPath("View", "Go to", label);
      await settle();
      key("Escape");
      closeDialogsNow();
    }
  });

  test("the diagram zoom while the studio is open", async () => {
    const d = diagramBlock();
    await sheet(d);
    studio.open(d.id);
    await settle();
    const zoom = () => state.dia.zoom;
    menuPath("View", "Diagram zoom", "Actual size");
    expect(zoom()).toBe(1);
    menuPath("View", "Diagram zoom", "Zoom in");
    expect(zoom()).toBeGreaterThan(1);
    menuPath("View", "Diagram zoom", "Zoom out");
    menuPath("View", "Diagram zoom", "Fit diagram to window");
    studio.close();
  });

  test("Theme, interface size, the sidebar, graphs, the palette and the sheets", async () => {
    const { changeSettings } = await import("../settings");
    const themes = openSub(openMenu("View"), "Theme");
    expect(labels(themes)).toEqual(["Light", "Dark", "System"]);
    closeMenus();
    menuPath("View", "Theme", "Dark");
    await until(() => settings().theme === "dark");
    menuPath("View", "Theme", "System");
    await until(() => settings().theme === "system");
    await changeSettings({ uiZoom: 1 });
    menuPath("View", "Interface size", "Bigger");
    await until(() => settings().uiZoom === 1.1);
    menuPath("View", "Interface size", "Smaller");
    await until(() => settings().uiZoom === 1);
    menuPath("View", "Interface size", "Smaller");
    await until(() => settings().uiZoom === 0.9);
    menuPath("View", "Interface size", "100%");
    await until(() => settings().uiZoom === 1);
    expect(backend.callsTo("setPageZoom").length).toBeGreaterThan(0);
    const hidden = () => document.body.classList.contains("sidebar-hidden") || document.body.classList.contains("side-hidden");
    const was = hidden();
    menuPath("View", "Show or hide the sidebar");
    menuPath("View", "Show or hide the sidebar");
    expect(hidden()).toBe(was);
    for (const label of ["Graph view", "Local graph", "Command palette"]) {
      menuPath("View", label);
      await settle();
      key("Escape");
      closeDialogsNow();
    }
    menuPath("View", "Keyboard shortcuts");
    await dialog("Keyboard shortcuts");
    closeDialogsNow();
    menuPath("View", "Planner keyboard shortcuts");
    await dialog("Planner keyboard shortcuts");
    closeDialogsNow();
    for (const sub of ["Split view", "Comments"]) {
      expect(labels(openSub(openMenu("View"), sub)).length).toBeGreaterThan(0);
      closeMenus();
    }
  });
});

describe("the bar itself", () => {
  test("the compact Menu holds every menu, Documentation and Settings", async () => {
    const pop = openMenu("Menu");
    expect(labels(pop)).toEqual(["File", "Edit", "Insert", "Project", "View", "Documentation", "Settings"]);
    click(entry(pop, "Settings"));
    await settle();
    expect(document.body.classList.contains("settings-open")).toBe(true);
    menuPath("Menu", "Settings");
    await settle();
    expect(document.body.classList.contains("settings-open")).toBe(false);
    menuPath("Menu", "Documentation");
    await settle();
    expect(document.body.classList.contains("docs-open")).toBe(true);
    menuPath("Menu", "Documentation");
    await settle();
    expect(document.body.classList.contains("docs-open")).toBe(false);
  });

  test("the Documentation and Settings buttons open and close their pages, marked on", async () => {
    const plain = (text: string) => $$("#titlebar .tb__item").find((b) => b.textContent === text && !b.id)!;
    click(plain("Settings"));
    await settle();
    expect(document.body.classList.contains("settings-open")).toBe(true);
    expect(plain("Settings").classList.contains("is-on")).toBe(true);
    click(plain("Documentation"));
    await settle();
    expect(document.body.classList.contains("docs-open")).toBe(true);
    expect(document.body.classList.contains("settings-open")).toBe(false);
    click(plain("Documentation"));
    await settle();
    expect(document.body.classList.contains("docs-open")).toBe(false);
    click(plain("Settings"));
    click(plain("Settings"));
    await settle();
    expect(document.body.classList.contains("settings-open")).toBe(false);
  });

  test("← and → in an open menu open the menu beside it", async () => {
    const shown = $$('#titlebar .tb__item[aria-haspopup="menu"]');
    // happy-dom lays nothing out: every button counts as on show.
    for (const el of shown) Object.defineProperty(el, "offsetParent", { configurable: true, get: () => document.body });
    openMenu("Edit");
    const pop = $$(".pop").at(-1)!;
    const first = pop.querySelector<HTMLElement>("[role^=menuitem]")!;
    first.focus();
    key("ArrowRight", {}, first);
    await settle();
    expect($("#tb-menu-insert").classList.contains("is-open")).toBe(true);
    const next = $$(".pop").at(-1)!.querySelector<HTMLElement>("[role^=menuitem]")!;
    key("ArrowLeft", {}, next);
    await settle();
    expect($("#tb-menu-edit").classList.contains("is-open")).toBe(true);
    for (const el of shown) delete (el as { offsetParent?: unknown }).offsetParent;
    closeMenus();
    // The open mark goes when the menu does.
    await until(() => !$("#tb-menu-edit").classList.contains("is-open"), 1000, "the mark to go");
    expect($("#tb-menu-edit").getAttribute("aria-expanded")).toBe("false");
  });

  test("the window buttons, the title (rename) and a double-click on the bar", async () => {
    click($('#titlebar [aria-label="Minimise"]'));
    click($('#titlebar [aria-label="Maximise"]'));
    await until(() => windowAsked.length === 2);
    expect(windowAsked).toEqual(["minimize", "toggleMaximize"]);
    await until(() => document.body.classList.contains("window-maximized"));
    $("#titlebar .tb__drag").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    await until(() => windowAsked.length === 3);
    // A press with another button is kept from the desktop's drag.
    const right = new MouseEvent("mousedown", { bubbles: true, button: 2 });
    let reached = false;
    const listen = () => (reached = true);
    document.addEventListener("mousedown", listen);
    $("#titlebar .tb__drag").dispatchEvent(right);
    $("#titlebar .tb__drag").dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
    document.removeEventListener("mousedown", listen);
    expect(reached).toBe(true);
    click($('#titlebar [aria-label="Close"]'));
    await until(() => windowAsked.includes("close"));
    // The title renames the note.
    click($("#titlebar .tb__title"));
    const dlg = await dialog("Rename note");
    const input = dlg.querySelector("input")!;
    input.value = "Renamed";
    key("Enter", {}, input);
    expect(state.doc.title).toBe("Renamed");
    expect($("#titlebar .tb__title").textContent).toBe("Renamed");
    // An empty name keeps the old one.
    click($("#titlebar .tb__title"));
    const again = await dialog("Rename note");
    again.querySelector("input")!.value = "  ";
    click(button(again, "Rename"));
    expect(state.doc.title).toBe("Renamed");
    click($("#titlebar .tb__title"));
    click(button(await dialog("Rename note"), "Cancel"));
    void windowCalls;
  });

  test("the unsaved dot and the status bar's counts", async () => {
    state.dirty = true;
    paint("chrome");
    expect($("#titlebar .tb__dirty").getAttribute("aria-label")).toBe("Unsaved changes");
    state.dirty = false;
    const [, d] = await sheet(paragraph("one two three"), diagramBlock(), projectBlock(starterProject()));
    const home = state.pageId;
    const hint = () => $("#statusbar .status__hint").textContent ?? "";
    expect(hint()).toMatch(/^1 page · \d+ words · 1 diagrams · 1 plan$/);
    expect($("#statusbar .status__file").textContent).toBe("Not saved yet");
    const p2 = projectBlock(starterProject());
    currentPage().blocks.push(p2);
    pages.add();
    paint("chrome");
    expect(hint()).toMatch(/^2 pages · .* · 2 plans$/);
    planner.open(p2.id);
    await settle();
    expect(hint()).toContain("Drag a bar to move it");
    planner.close();
    pages.select(home);
    studio.open(d!.id);
    await settle();
    expect(hint()).toContain("Drag a node's dot to link it");
    studio.close();
  });
});

describe("every menu entry is a palette command", () => {
  test("menu commands run without an error", async () => {
    const { allCommands, runCommand } = await import("../commands");
    const ids = allCommands().map((c) => c.id).filter((id) => id.startsWith("menu.edit.") || id.startsWith("menu.view.go-to"));
    expect(ids.length).toBeGreaterThan(5);
    for (const id of ids) {
      runCommand(id);
      await settle();
      key("Escape");
      closeDialogsNow();
      closeMenus();
    }
    expect(toasts().filter((t) => /failed|error/i.test(t))).toEqual([]);
    blockRange.clear(false);
  });
});

describe("the web page's own menu and drops", () => {
  test("a right-click where no menu of ours answers gets nothing, not WebKit's Back / Reload / Inspect menu; text fields keep theirs", () => {
    const bare = document.createElement("div");
    document.body.appendChild(bare);
    const onBare = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    bare.dispatchEvent(onBare);
    expect(onBare.defaultPrevented).toBe(true);
    for (const field of [document.createElement("input"), document.createElement("textarea"), Object.assign(document.createElement("div"), { contentEditable: "true" })]) {
      document.body.appendChild(field);
      const onField = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
      field.dispatchEvent(onField);
      expect(onField.defaultPrevented).toBe(false);
      field.remove();
    }
    bare.remove();
  });

  test("the window takes a drag's entering, as it takes its moving (WebKit asks dragenter where it is let go)", () => {
    const enter = new Event("dragenter", { bubbles: true, cancelable: true });
    document.body.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);
  });
});
