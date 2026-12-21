/**
 * The explorer's page part (sidebar.ts), in the booted app: the open
 * note's directories and pages as rows of the one tree, under the note's
 * row, with the outline of the open page; clicking, folding, picking,
 * renaming, the keys of a page row, the "+" and page menus and the
 * dialogs they open.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { $, $$, backend, boot, click, contextMenu, key, settle, type, until } from "../../../test/app";
import {
  chooseMenu,
  closeAllDialogs,
  dialogButton,
  dismissQuick,
  doubleClick,
  escapeMenus,
  menuItem,
  menuLabels,
  pageRow,
  pickQuick,
  toasts,
  topDialog,
  waitMenuItem,
  forgetLastClick,
} from "../../../test/helpers/explorer";
import { diagramBlock, heading, newFolder, newPage, paragraph } from "../../shared/document";
import type { DocPage, NoterDoc } from "../../shared/types";
import { clipboard, collapsedPages, file, state } from "../state";
import { clearSelection, selection, selectModeOn, setSelectMode } from "../selection";
import {
  confirmDelete,
  exportHook,
  focusNewPage,
  foldPage,
  moveSelectionInto,
  newFolderDialog,
  openDailyNote,
  outlineShown,
  pageMenuEntries,
  quickCreate,
  registerPageKind,
  selectedPageIds,
  setOutlineShown,
} from "../sidebar";
import { isoDate } from "../../shared/notetemplates";
import { ancestors } from "../../shared/pagetree";

beforeAll(boot);

let projects: DocPage;
let alpha: DocPage;
let beta: DocPage;
let notes: DocPage;
let misc: DocPage;

/** A fresh note in front: Projects (a directory) › Alpha, Beta; Notes; Misc. */
async function openTestNote(): Promise<void> {
  projects = newFolder("Projects", "Project");
  alpha = newPage("Alpha", [heading("Intro", 1), paragraph("text"), heading("Details", 2), diagramBlock(undefined, "Flow")], "content", 1);
  beta = newPage("Beta", [paragraph("")], "content", 1);
  notes = newPage("Notes", [paragraph("hello")]);
  misc = newPage("Misc", [paragraph("")]);
  const doc: NoterDoc = { version: 1, title: "Tree test", print: undefined as never, pages: [projects, alpha, beta, notes, misc] } as NoterDoc;
  file.openDoc({ ...doc, print: state.doc.print });
  state.pageId = alpha.id;
  await settle();
  const { paint } = await import("../state");
  paint();
  await settle();
}

beforeEach(openTestNote);

afterEach(async () => {
  escapeMenus();
  closeAllDialogs();
  backend.reset();
  setSelectMode(false);
  if (selection().length) clearSelection("pages");
  await settle();
});

const titles = () => state.doc.pages.map((page) => page.title);

describe("rows", () => {
  test("the pages hang under the note's row, a level deeper, with the open page's outline", () => {
    const row = pageRow(projects.id)!;
    expect(row.getAttribute("role")).toBe("treeitem");
    expect(row.getAttribute("aria-level")).toBe("2");
    expect(pageRow(alpha.id)!.getAttribute("aria-level")).toBe("3");
    expect(row.classList.contains("tree__row--dir")).toBe(true);
    expect(row.querySelector(".tree__kind")!.textContent).toBe("Project");
    expect(row.classList.contains("is-path")).toBe(true);
    expect(pageRow(alpha.id)!.getAttribute("aria-current")).toBe("page");
    // The outline: headings and drawings of the open page.
    const outline = $$(".outline__row").map((el) => el.textContent);
    expect(outline).toEqual(["Intro", "Details", expect.stringContaining("Flow")]);
    expect($(".outline__row").getAttribute("aria-level")).toBe("4");
  });

  test("clicking a row opens its page; the caret folds and unfolds a branch", async () => {
    click(pageRow(notes.id)!);
    await settle();
    expect(state.pageId).toBe(notes.id);
    click($(".tree__caret", pageRow(projects.id)!));
    await settle();
    expect(collapsedPages().has(projects.id)).toBe(true);
    expect(pageRow(alpha.id)).toBeNull();
    expect(pageRow(projects.id)!.querySelector(".tree__count")!.textContent).toBe("2");
    click($(".tree__caret", pageRow(projects.id)!));
    await settle();
    expect(pageRow(alpha.id)).not.toBeNull();
    // A leaf's caret does nothing.
    click($(".tree__caret", pageRow(misc.id)!));
    await settle();
    expect(collapsedPages().has(misc.id)).toBe(false);
  });

  test("a double-click renames the page in place", async () => {
    forgetLastClick();
    doubleClick(pageRow(misc.id)!);
    const input = await until(() => document.querySelector<HTMLInputElement>(".tree__row .inline-rename"), 2000, "rename box");
    expect(input.value).toBe("Misc");
    input.value = "Miscellany";
    key("Enter", {}, input);
    await until(() => titles().includes("Miscellany"), 2000, "renamed");
  });

  test("an outline row reveals its heading", async () => {
    const details = $$(".outline__row").find((el) => el.textContent === "Details")!;
    click(details);
    await until(() => state.blockId === alpha.blocks[2]!.id, 2000, "the heading revealed");
  });

  test("the head's buttons: select mode, fold every directory, the outline", async () => {
    const head = $(".vault__head");
    click($('button[aria-label="Fold or unfold every directory"]', head));
    await settle();
    expect(collapsedPages().has(projects.id)).toBe(true);
    click($('.vault__head button[aria-label="Fold or unfold every directory"]'));
    await settle();
    expect(collapsedPages().size).toBe(0);

    expect(outlineShown()).toBe(true);
    click($('.vault__head button[aria-label="Headings under the open page"]'));
    await settle();
    expect(outlineShown()).toBe(false);
    expect($$(".outline__row")).toHaveLength(0);
    setOutlineShown(true);

    click($('.vault__head button[aria-label="Select several"]'));
    await settle();
    expect(selectModeOn()).toBe(true);
    // Checkboxes on every row (the page rows' five here; the vault's rows have their own); a click on a row ticks it.
    expect($$(".tree__check:not(.vault__check)").length).toBe(5);
    expect($$(".vault__check").length).toBeGreaterThan(0);
    click(pageRow(notes.id)!);
    await settle();
    expect(selectedPageIds()).toEqual([notes.id]);
    // The checkbox ticks; Shift on it takes a run.
    click($(".tree__check", pageRow(misc.id)!));
    await settle();
    expect(selectedPageIds()).toEqual([notes.id, misc.id]);
    click($(".tree__check", pageRow(misc.id)!));
    await settle();
    expect(selectedPageIds()).toEqual([notes.id]);
    click($(".tree__check", pageRow(misc.id)!), { shiftKey: true });
    await settle();
    expect(selectedPageIds()).toEqual([notes.id, misc.id]);
    click($('.vault__head button[aria-label="Select several"]'));
    await settle();
    expect(selectModeOn()).toBe(false);
  });

  test("the pages filter narrows to matches and their parents", async () => {
    const input = $(".explorer__filter") as HTMLInputElement;
    input.focus();
    type(input, "beta");
    await settle();
    expect(pageRow(beta.id)).not.toBeNull();
    expect(pageRow(projects.id)).not.toBeNull();
    expect(pageRow(notes.id)).toBeNull();
    // No outline while filtering.
    expect($$(".outline__row")).toHaveLength(0);
    type($(".explorer__filter") as HTMLInputElement, "zzzz");
    await settle();
    key("Escape", {}, $(".explorer__filter"));
    await settle();
    expect(pageRow(notes.id)).not.toBeNull();
  });

  test("a note with no pages says so", async () => {
    const { edit } = await import("../state");
    edit((doc) => void (doc.pages = []), "sidebar");
    await settle();
    expect($(".tree.pages .side__empty").textContent).toBe("No pages.");
  });
});

describe("picking pages", () => {
  test("Ctrl-click picks (the open page too), again unpicks; Shift-click takes a run", async () => {
    click(pageRow(notes.id)!, { ctrlKey: true });
    await settle();
    expect(selectedPageIds()).toEqual([alpha.id, notes.id]);
    click(pageRow(notes.id)!, { ctrlKey: true });
    await settle();
    expect(selectedPageIds()).toEqual([alpha.id]);
    // The run starts at the row clicked last (Notes).
    click(pageRow(misc.id)!, { shiftKey: true });
    await settle();
    expect(selectedPageIds()).toEqual([alpha.id, notes.id, misc.id]);
    expect(pageRow(misc.id)!.classList.contains("is-selected")).toBe(true);
    // A plain click drops the pick and opens the page.
    click(pageRow(beta.id)!);
    await settle();
    expect(selection()).toHaveLength(0);
    expect(state.pageId).toBe(beta.id);
  });

  test("right-click on a picked row: the menu for all of them; Move to… a directory", async () => {
    click(pageRow(notes.id)!, { ctrlKey: true });
    click(pageRow(misc.id)!, { ctrlKey: true });
    await settle();
    contextMenu(pageRow(misc.id)!);
    await waitMenuItem("Move to…");
    chooseMenu("Move to…");
    await pickQuick("Projects");
    await until(() => ancestors(state.doc.pages, misc.id)[0]?.id === projects.id, 2000, "moved inside");
    expect(ancestors(state.doc.pages, notes.id)[0]?.id).toBe(projects.id);
    expect(selection()).toHaveLength(0);
  });

  test("Move to… the top level, and dismissed", async () => {
    const done = moveSelectionInto([alpha.id]);
    await pickQuick("The top level");
    await done;
    expect(ancestors(state.doc.pages, alpha.id)).toHaveLength(0);
    expect(titles().at(-1)).toBe("Alpha");
    const none = moveSelectionInto([beta.id]);
    await dismissQuick();
    await none;
    expect(ancestors(state.doc.pages, beta.id)[0]?.id).toBe(projects.id);
  });

  test("right-click on a row not picked drops the pick", async () => {
    click(pageRow(notes.id)!, { ctrlKey: true });
    await settle();
    contextMenu(pageRow(beta.id)!);
    await waitMenuItem("Rename");
    expect(selection()).toHaveLength(0);
  });
});

describe("the keys of a page row", () => {
  test("Enter opens; Alt Shift arrows move, indent and outdent", async () => {
    const row = pageRow(notes.id)!;
    row.focus();
    key("Enter", {}, row);
    await settle();
    expect(state.pageId).toBe(notes.id);
    key("ArrowUp", { alt: true, shift: true }, pageRow(notes.id)!);
    await settle();
    expect(titles().indexOf("Notes")).toBeLessThan(titles().indexOf("Projects"));
    key("ArrowDown", { alt: true, shift: true }, pageRow(notes.id)!);
    await settle();
    key("ArrowRight", { alt: true, shift: true }, pageRow(misc.id)!);
    await settle();
    expect(ancestors(state.doc.pages, misc.id)[0]?.id).toBe(notes.id);
    key("ArrowLeft", { alt: true, shift: true }, pageRow(misc.id)!);
    await settle();
    expect(ancestors(state.doc.pages, misc.id)).toHaveLength(0);
    // Alt Shift with another key is not the row's.
    expect(key("x", { alt: true, shift: true }, pageRow(misc.id)!)).toBe(true);
  });

  test("→ and ← fold a branch from the keyboard", async () => {
    const row = pageRow(projects.id)!;
    row.focus();
    key("ArrowLeft", {}, row);
    await settle();
    expect(collapsedPages().has(projects.id)).toBe(true);
    key("ArrowRight", {}, pageRow(projects.id)!);
    await settle();
    expect(collapsedPages().has(projects.id)).toBe(false);
    expect(foldPage(misc.id, true)).toBe(false);
    expect(foldPage("nope", true)).toBe(false);
  });

  test("F2 renames in place; Delete asks first", async () => {
    pageRow(misc.id)!.focus();
    key("F2", {}, pageRow(misc.id)!);
    const input = await until(() => document.querySelector<HTMLInputElement>(".tree__row .inline-rename"), 2000, "rename box");
    input.value = "Other";
    key("Enter", {}, input);
    await until(() => titles().includes("Other"), 2000, "renamed");

    pageRow(misc.id)!.focus();
    key("Delete", {}, pageRow(misc.id)!);
    await until(topDialog, 2000, "confirmation");
    click(dialogButton("Delete"));
    await settle();
    expect(titles()).not.toContain("Other");
  });

  test("Delete with several picked deletes the picked roots; Ctrl A picks every page; Esc drops the pick", async () => {
    const row = pageRow(beta.id)!;
    row.focus();
    key("a", { ctrl: true }, row);
    await settle();
    expect(selectedPageIds()).toHaveLength(5);
    key("Escape", {}, pageRow(beta.id)!);
    await settle();
    expect(selection()).toHaveLength(0);
    // Esc with nothing picked is not the row's.
    expect(key("Escape", {}, pageRow(beta.id)!)).toBe(true);
    // A plain "a" is not the row's.
    expect(key("a", {}, pageRow(beta.id)!)).toBe(true);

    click(pageRow(projects.id)!, { ctrlKey: true });
    click(pageRow(beta.id)!, { ctrlKey: true });
    await settle();
    pageRow(beta.id)!.focus();
    key("Delete", {}, pageRow(beta.id)!);
    const dialog = await until(topDialog, 2000, "confirmation");
    // Projects (with what is inside) and Alpha (open, so picked first); Beta is inside Projects.
    expect(dialog.textContent).toContain("Projects");
    click(dialogButton(/^Delete/));
    await settle();
    expect(titles()).toEqual(["Notes", "Misc"]);
  });

  test("F2 on a row drawn without its title asks in a dialog", async () => {
    pageRow(notes.id)!.querySelector(".tree__title")!.remove();
    pageRow(notes.id)!.focus();
    key("F2", {}, pageRow(notes.id)!);
    // (The app-wide F2, "Rename the note", answers the same key too: the dialog asked here is under it.)
    const dialog = await until(() => $$("#modal-root .modal").find((el) => el.textContent?.includes("Rename page")), 2000, "rename dialog");
    expect(($("input", dialog) as HTMLInputElement).value).toBe("Notes");
  });

  test("the Menu key and Shift F10 open the page's menu; F10 alone does not", async () => {
    pageRow(notes.id)!.focus();
    key("ContextMenu", {}, pageRow(notes.id)!);
    await waitMenuItem("Rename");
    escapeMenus();
    key("F10", { shift: true }, pageRow(notes.id)!);
    await waitMenuItem("Rename");
    escapeMenus();
    expect(key("F10", {}, pageRow(notes.id)!)).toBe(true);
  });
});

describe("the page menu", () => {
  test("is short: Rename, New inside, Move and copy, Export, More, Delete", async () => {
    click($('.tree__act[aria-label="Options for Notes"]'));
    await waitMenuItem("Rename");
    const labels = menuLabels();
    for (const label of ["Rename", "New inside", "Move and copy", "Export", "More", "Delete…"]) expect(labels).toContain(label);
    escapeMenus();
    contextMenu(pageRow(projects.id)!);
    await waitMenuItem("New here");
    expect(menuLabels()).toContain("Delete, with the 2 inside…");
  });

  test("Rename… a directory renames it and changes its kind", async () => {
    contextMenu(pageRow(projects.id)!);
    await waitMenuItem("Rename");
    chooseMenu("Rename");
    const dialog = await until(topDialog, 2000, "rename dialog");
    expect(dialog.textContent).toContain("Rename project");
    const [name, kind] = $$("input", dialog) as HTMLInputElement[];
    name!.value = "Work";
    kind!.value = "Epic";
    key("Enter", {}, kind!);
    await until(() => state.doc.pages[0]!.title === "Work", 2000, "renamed");
    expect(state.doc.pages[0]!.folderKind).toBe("Epic");
  });

  test("Rename… a page; Cancel keeps it", async () => {
    contextMenu(pageRow(notes.id)!);
    await waitMenuItem("Rename");
    chooseMenu("Rename");
    let dialog = await until(topDialog, 2000, "rename dialog");
    expect(dialog.textContent).toContain("Rename page");
    expect($$("input", dialog)).toHaveLength(1);
    click(dialogButton("Cancel"));
    contextMenu(pageRow(notes.id)!);
    await waitMenuItem("Rename");
    chooseMenu("Rename");
    dialog = await until(topDialog, 2000, "rename dialog");
    ($("input", dialog) as HTMLInputElement).value = "Journal notes";
    click(dialogButton("Rename"));
    await until(() => titles().includes("Journal notes"), 2000, "renamed");
  });

  test("Move and copy: Up, Down, Into the page above, Out one level, Duplicate, Copy and Paste", async () => {
    const run = async (page: DocPage, ...path: (string | RegExp)[]) => {
      contextMenu(pageRow(page.id)!);
      for (const label of path) {
        await waitMenuItem(label);
        chooseMenu(label);
      }
      await settle();
    };
    await run(misc, "Move and copy", "Up");
    expect(titles().slice(-2)).toEqual(["Misc", "Notes"]);
    await run(misc, "Move and copy", "Down");
    expect(titles().slice(-2)).toEqual(["Notes", "Misc"]);
    await run(misc, "Move and copy", "Into the page above");
    expect(ancestors(state.doc.pages, misc.id)[0]?.id).toBe(notes.id);
    await run(misc, "Move and copy", "Out one level");
    expect(ancestors(state.doc.pages, misc.id)).toHaveLength(0);
    await run(projects, "Move and copy", /^Duplicate/);
    expect(titles()).toContain("Projects copy");
    expect(titles().filter((t) => t === "Alpha")).toHaveLength(2);
    await run(notes, "Move and copy", "Copy page");
    expect(clipboard.has()).toBe(true);
    await run(misc, "Move and copy", /^Paste .* after it$/);
    expect(titles().filter((t) => t === "Notes")).toHaveLength(2);
  });

  test("More: make it a directory and back, the print role, orientation and title", async () => {
    const run = async (page: DocPage, ...path: (string | RegExp)[]) => {
      contextMenu(pageRow(page.id)!);
      for (const label of path) {
        await waitMenuItem(label);
        chooseMenu(label);
      }
      await settle();
    };
    await run(notes, "More", "Make it a directory…");
    const dialog = await until(topDialog, 2000, "kind dialog");
    ($("input", dialog) as HTMLInputElement).value = "Module";
    click(dialogButton("Make it a directory"));
    await settle();
    const find = (id: string) => state.doc.pages.find((page) => page.id === id)!;
    expect(find(notes.id).folderKind).toBe("Module");
    await run(notes, "More", "Make it a plain page");
    expect(find(notes.id).folderKind).toBe("");
    await run(notes, "More", "Landscape");
    expect(find(notes.id).orientation).toBe("landscape");
    await run(notes, "More", "Portrait");
    expect(find(notes.id).orientation).toBe("portrait");
    const shown = find(notes.id).showTitle;
    await run(notes, "More", shown ? "Hide the title in print" : "Print the title");
    expect(find(notes.id).showTitle).toBe(!shown);
    contextMenu(pageRow(notes.id)!);
    await waitMenuItem("More");
    chooseMenu("More");
    await waitMenuItem("Make it a directory…");
    const roles = menuLabels();
    expect(roles.length).toBeGreaterThan(5);
    escapeMenus();
    // The Make-a-directory dialog: Enter accepts; an empty kind is "Folder".
    await run(misc, "More", "Make it a directory…");
    const d2 = await until(topDialog, 2000, "kind dialog");
    const input = $("input", d2) as HTMLInputElement;
    input.value = " ";
    key("Enter", {}, input);
    await settle();
    expect(find(misc.id).folderKind).toBe("Folder");
    await run(misc, "More", "Make it a plain page");
    await run(misc, "More", "Make it a directory…");
    click(dialogButton("Cancel"));
    await settle();
    expect(find(misc.id).folderKind).toBe("");
  });

  test("a print role from More", async () => {
    const { PAGE_ROLE_LABEL } = await import("../../shared/types");
    contextMenu(pageRow(misc.id)!);
    await waitMenuItem("More");
    chooseMenu("More");
    await waitMenuItem(PAGE_ROLE_LABEL.front);
    chooseMenu(PAGE_ROLE_LABEL.front);
    await settle();
    expect(state.doc.pages.find((page) => page.id === misc.id)!.role).toBe("front");
  });

  test("Export › the shell's own entries", async () => {
    contextMenu(pageRow(projects.id)!);
    await waitMenuItem("Export");
    chooseMenu("Export");
    await waitMenuItem("Export this project…");
    expect(menuItem("Import into it…")).not.toBeNull();
    chooseMenu("Export this project…");
    const dialog = await until(topDialog, 2000, "export dialog");
    expect(dialog.textContent).toContain("Export “Projects”");
    expect(dialog.textContent).toContain("the 2 pages under it");
  });

  test("Delete… asks, Cancel keeps the page", async () => {
    contextMenu(pageRow(misc.id)!);
    await waitMenuItem("Delete…");
    chooseMenu("Delete…");
    await until(topDialog, 2000, "confirmation");
    click(dialogButton("Cancel"));
    await settle();
    expect(titles()).toContain("Misc");
    confirmDelete([misc.id]);
    await until(topDialog, 2000, "confirmation");
    click(dialogButton("Delete"));
    await settle();
    expect(titles()).not.toContain("Misc");
  });

  test("exportHook (the old name) opens the export dialog", async () => {
    exportHook([notes.id]);
    const dialog = await until(topDialog, 2000, "export dialog");
    expect(dialog.textContent).toContain("Notes");
  });

  test("pageMenuEntries without the shell's export entries keeps the shared Export", async () => {
    const { setSidebarHooks } = await import("../sidebar");
    setSidebarHooks({});
    const labels = pageMenuEntries(notes).map((entry) => entry.label);
    expect(labels).toContain("Export");
    // Put the shell's back.
    const { exportSubtreeDialog, importIntoDialog } = await import("../vaultops");
    setSidebarHooks({
      pageEntries: (page) => [
        { group: "Export and import" },
        { label: page.folderKind ? `Export this ${page.folderKind.toLowerCase()}…` : "Export this page and its sub-pages…", run: () => exportSubtreeDialog(page.id) },
        { label: "Import into it…", run: () => importIntoDialog(page.id) },
      ],
    });
  });
});

describe("adding pages", () => {
  test("+ on a row: a page inside, named, from the gallery (Blank)", async () => {
    click($('.tree__act[aria-label="Add inside Projects"]'));
    await waitMenuItem("Page");
    expect(menuLabels()).toContain("Directory");
    chooseMenu("Page");
    const dialog = await until(topDialog, 2000, "gallery");
    expect(dialog.textContent).toContain("New page in “Projects”");
    ($(".tg__name", dialog) as HTMLInputElement).value = "Gamma";
    click(dialogButton("Create page"));
    await until(() => titles().includes("Gamma"), 2000, "added");
    const gamma = state.doc.pages.find((page) => page.title === "Gamma")!;
    expect(ancestors(state.doc.pages, gamma.id)[0]?.id).toBe(projects.id);
    expect(state.pageId).toBe(gamma.id);
  });

  test("a Blank page with no name is numbered", async () => {
    const { newPageDialog } = await import("../sidebar");
    newPageDialog();
    const dialog = await until(topDialog, 2000, "gallery");
    expect(dialog.textContent).toContain("New page");
    click(dialogButton("Create page"));
    await until(() => titles().includes("Page 6"), 2000, "added");
    // Beside the page in front (Alpha).
    expect(titles().indexOf("Page 6")).toBe(titles().indexOf("Alpha") + 1);
  });

  test("a directory: name, kind chips, Enter", async () => {
    newFolderDialog(null);
    const dialog = await until(topDialog, 2000, "directory dialog");
    expect(dialog.textContent).toContain("New directory");
    const chip = $(".chip--button", dialog);
    expect(chip.textContent).toBe("Project");
    const [name, kind] = $$("input", dialog) as HTMLInputElement[];
    kind!.value = "x";
    click(chip);
    expect(kind!.value).toBe("Project");
    name!.value = "Payments";
    key("Enter", {}, name!);
    await until(() => titles().includes("Payments"), 2000, "added");
    expect(state.doc.pages.find((page) => page.title === "Payments")!.folderKind).toBe("Project");
  });

  test("a directory inside a page, unnamed, takes its kind's name", async () => {
    contextMenu(pageRow(notes.id)!);
    await waitMenuItem("New inside");
    chooseMenu("New inside");
    await waitMenuItem("Directory");
    chooseMenu("Directory");
    const dialog = await until(topDialog, 2000, "directory dialog");
    expect(dialog.textContent).toContain("New directory in “Notes”");
    const [, kind] = $$("input", dialog) as HTMLInputElement[];
    kind!.value = "Epic";
    click(dialogButton("Create directory"));
    await until(() => titles().includes("New Epic"), 2000, "added");
    const made = state.doc.pages.find((page) => page.title === "New Epic")!;
    expect(ancestors(state.doc.pages, made.id)[0]?.id).toBe(notes.id);
    // Cancel makes nothing.
    newFolderDialog(null, "Module");
    await until(topDialog, 2000, "directory dialog");
    click(dialogButton("Cancel"));
    expect(titles()).toHaveLength(6);
  });

  test("Diagram and Graph pages are named first", async () => {
    contextMenu(pageRow(notes.id)!);
    await waitMenuItem("New inside");
    chooseMenu("New inside");
    await waitMenuItem("Diagram");
    chooseMenu("Diagram");
    let dialog = await until(topDialog, 2000, "name dialog");
    expect(dialog.textContent).toContain("New diagram");
    ($("input", dialog) as HTMLInputElement).value = "Flows";
    click(dialogButton("Create"));
    await until(() => titles().includes("Flows"), 2000, "diagram page");
    const flows = state.doc.pages.find((page) => page.title === "Flows")!;
    expect(flows.orientation).toBe("landscape");
    expect(flows.blocks[0]!.kind).toBe("diagram");

    contextMenu(pageRow(projects.id)!);
    await waitMenuItem("New here");
    chooseMenu("New here");
    await waitMenuItem("Graph");
    chooseMenu("Graph");
    dialog = await until(topDialog, 2000, "name dialog");
    const input = $("input", dialog) as HTMLInputElement;
    input.value = "";
    key("Enter", {}, input);
    await until(() => state.doc.pages.some((page) => page.blocks.some((block) => block.kind === "graph")), 2000, "graph page");

    // Cancel in the name dialog adds nothing.
    const count = titles().length;
    contextMenu(pageRow(projects.id)!);
    await waitMenuItem("New here");
    chooseMenu("New here");
    await waitMenuItem("Diagram");
    chooseMenu("Diagram");
    await until(topDialog, 2000, "name dialog");
    click(dialogButton("Cancel"));
    expect(titles()).toHaveLength(count);
  });

  test("the head's +: a Drawing (named), More › Project plan and Daily note", async () => {
    click($('.vault__head button[aria-label="Add"]'));
    await waitMenuItem("Drawing");
    chooseMenu("Drawing");
    let dialog = await until(topDialog, 2000, "name dialog");
    ($("input", dialog) as HTMLInputElement).value = "Sketch";
    click(dialogButton("Create"));
    await until(() => titles().includes("Sketch"), 2000, "drawing page");

    click($('.vault__head button[aria-label="Add"]'));
    await waitMenuItem("More");
    chooseMenu("More");
    await waitMenuItem("Project plan");
    chooseMenu("Project plan");
    dialog = await until(topDialog, 2000, "name dialog");
    click(dialogButton("Create"));
    await until(() => state.doc.pages.some((page) => page.blocks.some((block) => block.kind === "project")), 2000, "plan page");
    const plan = state.doc.pages.find((page) => page.blocks.some((block) => block.kind === "project"))!;
    expect(plan.orientation).toBe("landscape");
    expect(plan.showTitle).toBe(false);

    click($('.vault__head button[aria-label="Add"]'));
    await waitMenuItem("More");
    chooseMenu("More");
    await waitMenuItem("Daily note");
    chooseMenu("Daily note");
    await settle();
    const today = isoDate(new Date());
    const daily = state.doc.pages.find((page) => page.title === today)!;
    expect(daily).toBeDefined();
    expect(ancestors(state.doc.pages, daily.id)[0]?.title).toBe("Journal");
    // Again: the same page opens, nothing new.
    state.pageId = notes.id;
    const count = titles().length;
    openDailyNote();
    expect(titles()).toHaveLength(count);
    expect(state.pageId).toBe(daily.id);
  });

  test("a page kind that is not named is added at once", async () => {
    registerPageKind({ label: "Instant", hint: "No name asked", icon: "", named: false, make: () => [newPage("Instant page")] });
    click($('.vault__head button[aria-label="Add"]'));
    await waitMenuItem("Instant");
    chooseMenu("Instant");
    await settle();
    expect(titles()).toContain("Instant page");
  });

  test("quick templates: ADR from the + menu, a customised one, More templates › All templates…", async () => {
    click($('.vault__head button[aria-label="Add"]'));
    await waitMenuItem("More templates");
    const first = menuLabels().find((label) => /ADR|Architecture decision/i.test(label))!;
    chooseMenu(first);
    await until(() => titles().length > 5, 2000, "ADR pages");

    // A saved template that customises the runbook is used for it.
    const before = titles().length;
    backend.on("listTemplates", () => ({ templates: [] }));
    await quickCreate("runbook", projects.id);
    expect(titles().length).toBeGreaterThan(before);
    await quickCreate("no-such-template", null);

    click($('.tree__act[aria-label="Add inside Notes"]'));
    await waitMenuItem("More templates");
    chooseMenu("More templates");
    await waitMenuItem("All templates…");
    chooseMenu("All templates…");
    const dialog = await until(topDialog, 2000, "gallery");
    expect(dialog.textContent).toContain("New page in “Notes”");
  });

  test("right-click on the empty part of the pages offers what can be added", async () => {
    const tree = $(".tree.pages");
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 5, clientY: 5 });
    tree.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    await waitMenuItem("Page");
    expect(menuLabels()).toContain("Directory");
  });

  test("focusNewPage puts the caret in the new page's first empty block", async () => {
    state.pageId = misc.id;
    const { paint } = await import("../state");
    paint();
    await settle();
    (document.activeElement as HTMLElement | null)?.blur?.();
    focusNewPage(true);
    await until(() => document.getElementById("doc")?.contains(document.activeElement), 2000, "caret in the page");
    focusNewPage(false);
    await until(() => document.activeElement?.classList.contains("sheet__title") || document.getElementById("doc")?.contains(document.activeElement), 2000, "title");
  });
});

describe("moving across parents and notes, adding with Insert", () => {
  const shape = () => state.doc.pages.map((page) => `${page.title}:${page.level ?? 0}`);

  test("Move to… another open note: the page leaves this one and lands at the end of the other", async () => {
    const { allNotes, tabs } = await import("../state");
    const here = tabs.activeId();
    file.openDoc({ version: 1, title: "Other note", print: state.doc.print, pages: [newPage("Home", [paragraph("")])] } as NoterDoc);
    const other = tabs.activeId();
    tabs.select(here);
    await settle();
    const done = moveSelectionInto([projects.id]);
    await pickQuick("Other note");
    await done;
    expect(state.doc.pages.map((page) => page.title)).toEqual(["Notes", "Misc"]);
    const target = allNotes().find((note) => note.id === other)!;
    expect(target.doc.pages.map((page) => `${page.title}:${page.level ?? 0}`)).toEqual(["Home:0", "Projects:0", "Alpha:1", "Beta:1"]);
    expect(target.dirty).toBe(true);
    expect(toasts().some((text) => text.startsWith("Moved “Projects” to Other note"))).toBe(true);
    target.dirty = false;
    await tabs.close(other);
  });

  test("the page menu's Up is off where there is nowhere to go", () => {
    const flat = pageMenuEntries(projects).flatMap((entry) => [entry, ...(typeof entry.submenu === "function" ? entry.submenu() : [])]);
    expect(flat.find((entry) => entry.label === "Up")?.disabled).toBe(true);
    expect(flat.find((entry) => entry.label === "Down")?.disabled).toBe(false);
  });

  test("Alt Shift ↑ on a first sub-page takes it out, before its parent; ↓ on the last, after it", async () => {
    const row = pageRow(alpha.id)!;
    row.focus();
    key("ArrowUp", { alt: true, shift: true }, row);
    await settle();
    expect(shape()).toEqual(["Alpha:0", "Projects:0", "Beta:1", "Notes:0", "Misc:0"]);
    key("ArrowDown", { alt: true, shift: true }, pageRow(beta.id)!);
    await settle();
    expect(shape()).toEqual(["Alpha:0", "Projects:0", "Beta:0", "Notes:0", "Misc:0"]);
  });

  test("Insert on a row makes a page right after it, Shift Insert one inside it, each named in place", async () => {
    key("Insert", {}, pageRow(notes.id)!);
    await settle();
    expect(state.doc.pages[state.doc.pages.findIndex((page) => page.id === notes.id) + 1]!.id).toBe(state.pageId);
    expect(state.doc.pages.find((page) => page.id === state.pageId)!.title).toBe("New page");
    key("Insert", { shift: true }, pageRow(misc.id)!);
    await settle();
    expect(ancestors(state.doc.pages, state.pageId)[0]?.id).toBe(misc.id);
  });
});
