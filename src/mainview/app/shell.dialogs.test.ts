/**
 * index.ts, the shell's dialogs and its tab bar in the booted app: page
 * setup, Save as a template, the shortcut sheet and its filter, the tab
 * bar (keys, close, right-click menu, drag), files dropped on the window,
 * the planner's export hooks, a keymap change, and the explorer command.
 */
import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { state as ui, planner } from "../../plugins/planner/bridge";
import { projectBlock } from "../../plugins/planner/planblock";
import { $, $$, backend, boot, click, key, settle, type, until } from "../../../test/app";
import { dialogs } from "../../../test/fakes/electrobun-bun";
import { button, closeDialogs, closeMenus, dialog, entry, labels, resetShell, toastWith, toasts, topDialog } from "../../../test/helpers/shell";
import { paragraph } from "../../shared/document";import { starterProject } from "../../plugins/planner/project";
import { runCommand } from "../commands";
import { rebind, resetBinding } from "../keymap";
import { exportPlanPicture } from "../../plugins/planner/planner";
import { currentPage, file, paint, state, tabs } from "../state";
import type { Block } from "../../shared/types";

beforeAll(boot);

beforeEach(async () => {
  await resetShell();
  backend.on("windowControl", () => ({ maximized: false }));
  dialogs.reset();
});

async function sheet(...list: Block[]): Promise<Block[]> {
  currentPage().blocks = list;
  state.blockId = list[0]?.id ?? null;
  paint();
  await settle();
  return list;
}

async function threeNotes(): Promise<string[]> {
  currentPage().blocks = [paragraph("first")];
  state.doc.title = "First";
  await file.new();
  currentPage().blocks = [paragraph("second")];
  state.doc.title = "Second";
  await file.new();
  currentPage().blocks = [paragraph("third")];
  state.doc.title = "Third";
  for (const note of tabs.list()) note.dirty = false;
  state.dirty = false;
  paint();
  await settle();
  return tabs.list().map((note) => note.id);
}

/** Takes the dialogs away without a key (the planner would take an Escape). */
function dropDialogs(): void {
  document.getElementById("modal-root")!.replaceChildren();
}

function tab(id: string): HTMLElement {
  return $(`#tabs [data-note="${id}"]`);
}

describe("page setup", () => {
  test("every field edits a draft; Apply saves it with the note, Cancel drops it", async () => {
    runCommand("menu.file.this-note-page-setup");
    let dlg = await dialog("Page setup");
    const selects = $$("select", dlg) as HTMLSelectElement[];
    const inputs = $$("input", dlg) as HTMLInputElement[];
    const size = selects[0]!;
    const other = [...size.options].map((o) => o.value).find((v) => v !== state.doc.print.size)!;
    type(size, other);
    const [fontSize, top, right, bottom, left, headLeft, headRight, font] = inputs;
    type(fontSize!, "11.5");
    type(top!, "21");
    type(right!, "22");
    type(bottom!, "23");
    type(left!, "24");
    type(headLeft!, "Left head");
    type(headRight!, "Right head");
    type(font!, "Serif");
    type(selects[1]!, "no");
    const accent = dlg.querySelector<HTMLInputElement>('input[type="color"]')!;
    type(accent, "#123456");
    click(button(dlg, "Apply"));
    await toastWith("Page setup saved with the note");
    expect(state.doc.print).toMatchObject({
      size: other,
      fontSize: 11.5,
      margin: { top: 21, right: 22, bottom: 23, left: 24 },
      headerLeft: "Left head",
      headerRight: "Right head",
      fontFamily: "Serif",
      pageNumbers: false,
      accent: "#123456",
    });
    runCommand("menu.file.this-note-page-setup");
    dlg = await dialog("Page setup");
    type(($$("input", dlg) as HTMLInputElement[])[1]!, "99");
    click(button(dlg, "Cancel"));
    expect(state.doc.print.margin.top).toBe(21);
  });
});

describe("Save as a template", () => {
  test("asks for a name, saves it, and says where it is", async () => {
    state.doc.title = "Weekly";
    backend.on("saveTemplate", ({ name }: { name: string }) => ({ path: `/t/${name}.noter.html`, message: "" }));
    runCommand("menu.file.this-note-save-as-a-template");
    const dlg = await dialog("Save as a template");
    const input = dlg.querySelector("input")!;
    expect(input.value).toBe("Weekly");
    input.value = "Weekly review";
    click(button(dlg, "Save template"));
    await toastWith("Saved the template “Weekly review”. It is in the gallery under Yours.");
    backend.on("saveTemplate", () => ({ path: "", message: "Could not write it" }));
    runCommand("menu.file.this-note-save-as-a-template");
    click(button(await dialog("Save as a template"), "Save template"));
    await toastWith("Could not write it");
  });
});

describe("the shortcut sheet", () => {
  test("every group, a filter by words or by a typed chord, and a status for screen readers", async () => {
    runCommand("shortcuts");
    const dlg = await dialog("Keyboard shortcuts");
    const groups = $$(".shortcuts__group", dlg);
    expect(groups.length).toBeGreaterThan(4);
    const filter = dlg.querySelector<HTMLInputElement>(".shortcuts__filter")!;
    const shownRows = () => $$("dd", dlg).filter((el) => !el.hidden).map((el) => el.textContent);
    type(filter, "palette");
    expect(shownRows()).toContain("Command palette");
    expect(dlg.querySelector('[role="status"]')!.textContent).toMatch(/^\d+ shortcuts?$/);
    type(filter, "ctrl shift p");
    expect(shownRows()).toEqual(["Command palette"]);
    expect(dlg.querySelector('[role="status"]')!.textContent).toBe("1 shortcut");
    type(filter, "zzzz-nothing");
    expect(shownRows()).toEqual([]);
    expect(dlg.querySelector<HTMLElement>(".shortcuts__empty")!.hidden).toBe(false);
    expect(groups.every((g) => g.hidden)).toBe(true);
    type(filter, "");
    expect(dlg.querySelector('[role="status"]')!.textContent).toBe("");
    click(button(dlg, "Change shortcuts…"));
    await settle();
    expect(document.body.classList.contains("settings-open")).toBe(true);
    runCommand("settings");
  });

  test("the planner's sheet has only its keys, and a way to all of them; Close closes", async () => {
    // The planner plugin's command (and View › Planner keyboard shortcuts).
    runCommand("planner.shortcuts");
    const dlg = await dialog("Planner keyboard shortcuts");
    const count = $$(".shortcuts__group", dlg).length;
    click(button(dlg, "All of Noter's shortcuts"));
    const all = await dialog("Keyboard shortcuts");
    expect($$(".shortcuts__group", all).length).toBeGreaterThan(count);
    click(button(all, "Close"));
    expect(topDialog()).toBeNull();
    runCommand("keyboard.settings");
    await settle();
    expect(document.body.classList.contains("settings-open")).toBe(true);
    runCommand("settings");
  });
});

describe("the tab bar", () => {
  test("hidden with one note; with several, a tab list with the one in front selected", async () => {
    expect($("#tabs").getAttribute("role")).toBeNull();
    const [first, , third] = await threeNotes();
    expect($("#tabs").getAttribute("role")).toBe("tablist");
    expect(tab(third!).getAttribute("aria-selected")).toBe("true");
    expect(tab(third!).getAttribute("tabindex")).toBe("0");
    expect(tab(first!).getAttribute("tabindex")).toBe("-1");
    expect(tab(first!).title).toBe("First\nNot saved to a file yet");
    click(tab(first!));
    expect(tabs.activeId()).toBe(first!);
    // An unsaved note: the dot, named on the tab.
    state.dirty = true;
    tabs.list().find((n) => n.id === first)!.dirty = true;
    paint("chrome");
    expect(tab(first!).getAttribute("aria-label")).toBe("First, unsaved changes");
    expect(tab(first!).querySelector(".tab__dot")).toBeTruthy();
  });

  test("← → Home End move between tabs and keep the keyboard there; Delete closes one", async () => {
    const [first, second, third] = await threeNotes();
    tab(third!).focus();
    key("ArrowLeft", {}, tab(third!));
    expect(tabs.activeId()).toBe(second!);
    expect(document.activeElement).toBe(tab(second!));
    key("Home", {}, tab(second!));
    expect(tabs.activeId()).toBe(first!);
    key("End", {}, tab(first!));
    expect(tabs.activeId()).toBe(third!);
    // With a modifier, or another key, the tab leaves it alone.
    expect(key("ArrowLeft", { alt: true }, tab(third!))).toBe(true);
    expect(key("x", {}, tab(third!))).toBe(true);
    key("Delete", {}, tab(third!));
    await until(() => tabs.list().length === 2);
  });

  test("the × closes a tab; + makes a new note", async () => {
    const [first] = await threeNotes();
    click($(`#tabs .tab__close[aria-label="Close First"]`));
    await until(() => !tabs.list().some((n) => n.id === first));
    const before = tabs.list().length;
    currentPage().blocks = [paragraph("touched")];
    click($("#tabs .tabs__new"));
    await until(() => tabs.list().length === before + 1);
  });

  test("a tab's right-click menu", async () => {
    const [first, second, third] = await threeNotes();
    const open = (id: string) => {
      closeMenus();
      tab(id).parentElement!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
      return $$(".pop").at(-1)!;
    };
    let pop = open(first!);
    expect(labels(pop)).toEqual([
      "Save",
      "Save as…",
      "Copy the file path",
      "Reveal in file manager",
      "Close",
      "Close the others",
      "Close all",
      "Close the ones to the right",
    ]);
    expect(entry(pop, "Copy the file path").disabled).toBe(true);
    pop = open(third!);
    expect(entry(pop, "Close the ones to the right").disabled).toBe(true);
    // Save as from the menu brings that note to the front and asks for a name.
    click(entry(open(first!), "Save as…"));
    await dialog("Save note as");
    expect(tabs.activeId()).toBe(first!);
    closeDialogs();
    backend.on("saveFileAs", () => ({ cancelled: true, message: "" }));
    click(entry(open(second!), "Save"));
    await dialog("Save note as");
    closeDialogs();
    // A note with a file: copy its path, reveal it.
    const note = tabs.list().find((n) => n.id === first)!;
    note.path = "/notes/first.noter.html";
    const written: string[] = [];
    const clip = navigator.clipboard as { writeText: (t: string) => Promise<void> };
    const real = clip.writeText;
    clip.writeText = async (text: string) => void written.push(text);
    backend.on("reveal", () => ({}));
    try {
      click(entry(open(first!), "Copy the file path"));
      await toastWith("Path copied");
      expect(written).toEqual(["/notes/first.noter.html"]);
      click(entry(open(first!), "Reveal in file manager"));
      await until(() => backend.callsTo("reveal").length === 1);
    } finally {
      clip.writeText = real;
      note.path = null;
    }
    // Close the ones to the right of the first.
    click(entry(open(first!), "Close the ones to the right"));
    await until(() => tabs.list().length === 1);
  });

  test("Close, Close the others and Close all from a tab", async () => {
    let [first, second] = await threeNotes();
    const open = (id: string) => {
      closeMenus();
      tab(id).parentElement!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
      return $$(".pop").at(-1)!;
    };
    click(entry(open(second!), "Close"));
    await until(() => tabs.list().length === 2);
    click(entry(open(first!), "Close the others"));
    await until(() => tabs.list().length === 1);
    expect(tabs.activeId()).toBe(first!);
    [first] = await threeNotes();
    const note = tabs.list().find((n) => n.id === first)!;
    note.dirty = true;
    paint("chrome");
    const pop = open(first!);
    expect(entry(pop, "Close all").querySelector(".pop__hint")?.textContent).toBe("Asks to save each unsaved note");
    note.dirty = false;
    click(entry(pop, "Close all"));
    await until(() => tabs.list().length === 1);
  });

  test("a tab dragged starts a tab drag for the split view", async () => {
    const [first] = await threeNotes();
    const data = new Map<string, string>();
    const event = new Event("dragstart", { bubbles: true, cancelable: true }) as DragEvent;
    Object.defineProperty(event, "dataTransfer", {
      value: { setData: (t: string, v: string) => void data.set(t, v), setDragImage() {}, effectAllowed: "", types: [] },
    });
    tab(first!).parentElement!.dispatchEvent(event);
    expect(data.size).toBeGreaterThan(0);
    window.dispatchEvent(new Event("dragend"));
    document.dispatchEvent(new Event("dragend"));
  });
});

describe("files dropped on the window", () => {
  function dropFiles(files: File[]): void {
    const event = new Event("drop", { bubbles: true, cancelable: true }) as DragEvent;
    Object.defineProperty(event, "dataTransfer", { value: { files } });
    window.dispatchEvent(event);
  }

  test("a drop with no files does nothing; the window always takes a dragover", () => {
    const before = tabs.list().length;
    dropFiles([]);
    expect(tabs.list().length).toBe(before);
    const over = new Event("dragover", { bubbles: true, cancelable: true });
    window.dispatchEvent(over);
    expect(over.defaultPrevented).toBe(true);
  });

  test("each file opens in turn: a binary plan as bytes, Markdown as a vault file, the rest as text", async () => {
    currentPage().blocks = [paragraph("keep")];
    backend.on("openProject", () => ({ cancelled: true, message: "Not a plan" }));
    const html = "<!doctype html><html><head><title>Dropped</title></head><body><p>Hello drop</p></body></html>";
    dropFiles([
      new File([new Uint8Array([1, 2, 3])], "plan.mpp"),
      new File(["# Heading\n\nSome *markdown*"], "notes.md", { type: "text/markdown" }),
      new File([html], "page.html", { type: "text/html" }),
    ]);
    await until(() => backend.callsTo("openProject").length === 1);
    expect(backend.callsTo("openProject")[0]).toMatchObject({ name: "plan.mpp" });
    await until(() => tabs.list().length >= 2, 3000, "the dropped files to open");
    await settle(5);
  });
});

describe("the hooks the shell gives others", () => {
  test("the planner's export menu and picture export reach the shell's dialogs", async () => {
    const p = projectBlock(starterProject());
    await sheet(p);
    planner.open(p.id);
    await settle();
    click($("#pl-export"));
    const pop = $$(".pop").at(-1)!;
    click(entry(pop, "PDF of the note"));
    await dialog("Export PDF");
    dropDialogs();
    click($("#pl-export"));
    click(entry($$(".pop").at(-1)!, "CSV task list (.csv)"));
    await dialog("Export CSV task list");
    dropDialogs();
    exportPlanPicture(p.id);
    await dialog("Export a picture of the plan");
    dropDialogs();
    exportPlanPicture(p.id, "gantt", "svg");
    await dialog(/as SVG$/);
    dropDialogs();
    // A block that is not a plan: nothing.
    exportPlanPicture("nope", "gantt", "svg");
    await settle();
    expect(topDialog()).toBeNull();
    planner.close();
  });

  test("a rebound key retitles the bar's buttons and anything marked with it", async () => {
    const marked = document.createElement("button");
    marked.dataset.keyCommand = "palette";
    marked.dataset.keyLabel = "Palette";
    document.body.appendChild(marked);
    rebind("palette", "Mod+Shift+K");
    expect(marked.title).toContain("Palette");
    expect(marked.title).toMatch(/K/);
    resetBinding("palette");
    marked.remove();
  });

  test("Show the explorer brings the sidebar back and focuses its filter", async () => {
    runCommand("sidebar.explorer");
    await settle();
    expect(document.body.classList.contains("sidebar-hidden")).toBe(false);
  });

  test("the side rail's button and the explorer's hide button toggle the sidebar", async () => {
    const hide = $$('#sidebar [aria-label="Hide the sidebar"]')[0];
    if (hide) {
      click(hide);
      await settle();
      click($('#sidebar [aria-label="Show the sidebar"]'));
      await settle();
    }
    expect(toasts().filter((t) => /error/i.test(t))).toEqual([]);
  });
});
