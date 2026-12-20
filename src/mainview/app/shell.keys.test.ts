/**
 * index.ts, the window's keyboard: the rebindable commands (keymap.ts)
 * wherever the caret is, Ctrl Tab and Ctrl 1–9 for notes, undo and redo,
 * the interface zoom, whole blocks and picked rows by Ctrl C / X / V / D,
 * the diagram studio's keys, the planner's, and the plain keys out of text
 * (?, Delete and Escape on a pick, Shift ↑↓ to grow a run of blocks).
 */
import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { state as ui, planner } from "../../plugins/planner/bridge";
import { projectBlock } from "../../plugins/planner/planblock";
import { $, $$, backend, boot, key, settle, until } from "../../../test/app";
import { dialogs } from "../../../test/fakes/electrobun-bun";
import { closeDialogs, closeMenus, dialog, resetShell, topDialog } from "../../../test/helpers/shell";
import { selectText } from "../../../test/helpers/editor";
import { diagramBlock, paragraph, table } from "../../shared/document";import { starterProject } from "../../plugins/planner/project";
import { settings } from "../settings";
import { blockRange, blocks, clipboard, currentPage, file, paint, state, studio, tablePick, tabs } from "../state";
import type { Block, DiagramBlock } from "../../shared/types";

beforeAll(boot);

beforeEach(async () => {
  // A quick picker left open (Ctrl P) would keep the focus.
  for (const input of $$(".cmdp__input")) key("Escape", {}, input);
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

/** A key on the page, out of any text field. */
function press(name: string, init: Parameters<typeof key>[1] = {}): boolean {
  (document.activeElement as HTMLElement | null)?.blur?.();
  return key(name, init, document.body);
}

async function twoNotes(): Promise<string[]> {
  currentPage().blocks = [paragraph("first")];
  await file.new();
  currentPage().blocks = [paragraph("second")];
  return tabs.list().map((note) => note.id);
}

describe("notes", () => {
  test("Ctrl Tab and Ctrl Shift Tab walk the open notes; Ctrl 1–9 pick one", async () => {
    const [first, second] = await twoNotes();
    expect(tabs.activeId()).toBe(second!);
    expect(press("Tab", { ctrl: true })).toBe(false);
    expect(tabs.activeId()).toBe(first!);
    press("Tab", { ctrl: true, shift: true });
    expect(tabs.activeId()).toBe(second!);
    // WebKitGTK names GTK's ISO_Left_Tab (Shift Tab) "Unidentified"; the key is still Tab.
    press("Tab", { ctrl: true });
    expect(tabs.activeId()).toBe(first!);
    press("Unidentified", { ctrl: true, shift: true, code: "Tab" });
    expect(tabs.activeId()).toBe(second!);
    press("1", { ctrl: true });
    expect(tabs.activeId()).toBe(first!);
    press("2", { ctrl: true });
    expect(tabs.activeId()).toBe(second!);
  });

  test("Ctrl N, Ctrl S, Ctrl Shift S, Ctrl O and Ctrl W", async () => {
    currentPage().blocks = [paragraph("words")];
    const before = tabs.list().length;
    press("n", { ctrl: true });
    await until(() => tabs.list().length === before + 1);
    press("s", { ctrl: true, shift: true });
    await dialog("Save note as");
    closeDialogs();
    press("s", { ctrl: true });
    await dialog("Save note as");
    closeDialogs();
    press("o", { ctrl: true });
    await until(() => dialogs.calls.length > 0);
    state.dirty = false;
    press("w", { ctrl: true });
    await until(() => tabs.list().length === before);
  });

  test("F2 renames the note out of text; in a field it is the field's", async () => {
    press("F2");
    await dialog("Rename note");
    closeDialogs();
    const [p] = await sheet(paragraph("x"));
    const el = $(`#doc [data-block="${p!.id}"] .rt`);
    el.focus();
    key("F2", {}, el);
    await settle();
    expect(topDialog()).toBeNull();
  });

  test("the other note commands: template, add, daily, plan", async () => {
    currentPage().blocks = [paragraph("x")];
    press("t", { ctrl: true, shift: true });
    await until(() => topDialog());
    closeDialogs();
    press("n", { ctrl: true, alt: true });
    expect($$(".pop").length).toBeGreaterThan(0);
    closeMenus();
    const pagesBefore = state.doc.pages.length;
    press("d", { ctrl: true, alt: true });
    await until(() => state.doc.pages.length > pagesBefore || tabs.list().length > 1);
    press("n", { ctrl: true, shift: true });
    await until(() => !!ui.plan.blockId);
    planner.close();
  });
});

describe("anywhere", () => {
  test("the palette and the pickers answer even from inside a field", async () => {
    const [p] = await sheet(paragraph("x"));
    const el = $(`#doc [data-block="${p!.id}"] .rt`);
    el.focus();
    expect(key("P", { ctrl: true, shift: true, code: "KeyP" }, el)).toBe(false);
    await settle();
    expect(document.querySelector(".cmdp__input")).toBeTruthy();
    key("Escape", {}, document.querySelector(".cmdp__input")!);
    closeDialogs();
    press("p", { ctrl: true });
    await settle();
    closeDialogs();
    press("p", { ctrl: true, alt: true });
    await settle();
    closeDialogs();
    press("r", { ctrl: true });
    await settle();
    closeDialogs();
  });

  test("settings, documentation and the sidebar toggle", async () => {
    press(",", { ctrl: true, code: "Comma" });
    expect(document.body.classList.contains("settings-open")).toBe(true);
    press(",", { ctrl: true, code: "Comma" });
    expect(document.body.classList.contains("settings-open")).toBe(false);
    press("F1", { shift: true });
    expect(document.body.classList.contains("docs-open")).toBe(true);
    press("F1", { shift: true });
    expect(document.body.classList.contains("docs-open")).toBe(false);
    const before = document.body.className;
    press("\\", { ctrl: true, code: "Backslash" });
    expect(document.body.className).not.toBe(before);
    press("\\", { ctrl: true, code: "Backslash" });
  });

  test("F1 opens the sheet; ? does too out of text", async () => {
    press("F1");
    await dialog("Keyboard shortcuts");
    closeDialogs();
    press("?", { shift: true });
    await dialog("Keyboard shortcuts");
    closeDialogs();
  });

  test("find, replace, next, previous, across notes, and the graphs", async () => {
    press("f", { ctrl: true });
    await settle();
    expect(document.querySelector(".findbar")).toBeTruthy();
    press("h", { ctrl: true });
    press("F3");
    press("F3", { shift: true });
    press("f", { ctrl: true, shift: true });
    await settle();
    closeDialogs();
    press("h", { ctrl: true, shift: true });
    await settle();
    closeDialogs();
    press("g", { ctrl: true });
    await settle();
    press("Escape");
    press("g", { ctrl: true, shift: true });
    await settle();
    press("Escape");
    closeDialogs();
  });

  test("Ctrl = − 0 size the interface", async () => {
    const { changeSettings } = await import("../settings");
    await changeSettings({ uiZoom: 1 });
    press("=", { ctrl: true, code: "Equal" });
    await until(() => settings().uiZoom === 1.1);
    press("-", { ctrl: true, code: "Minus" });
    await until(() => settings().uiZoom === 1);
    press("-", { ctrl: true, code: "Minus" });
    await until(() => settings().uiZoom === 0.9);
    press("0", { ctrl: true });
    await until(() => settings().uiZoom === 1);
  });
});

describe("undo and blocks", () => {
  test("Ctrl Z, Ctrl Shift Z and Ctrl Y out of text", async () => {
    const [a] = await sheet(paragraph("A"));
    blocks.duplicate(a!.id);
    expect(currentPage().blocks.length).toBe(2);
    press("z", { ctrl: true });
    expect(currentPage().blocks.length).toBe(1);
    press("z", { ctrl: true, shift: true });
    expect(currentPage().blocks.length).toBe(2);
    press("z", { ctrl: true });
    press("y", { ctrl: true });
    expect(currentPage().blocks.length).toBe(2);
  });

  test("Ctrl C, X, V and D on the block in hand", async () => {
    const [a, b] = await sheet(paragraph("A"), paragraph("B"));
    state.blockId = a!.id;
    press("c", { ctrl: true });
    expect(clipboard.held()?.kind).toBe("blocks");
    press("v", { ctrl: true });
    expect(currentPage().blocks.length).toBe(3);
    state.blockId = b!.id;
    press("d", { ctrl: true });
    expect(currentPage().blocks.length).toBe(4);
    state.blockId = b!.id;
    press("x", { ctrl: true });
    expect(currentPage().blocks.some((x) => x.id === b!.id)).toBe(false);
    // No block in hand: nothing to take.
    state.blockId = null;
    expect(press("c", { ctrl: true })).toBe(true);
    expect(press("x", { ctrl: true })).toBe(true);
    expect(press("d", { ctrl: true })).toBe(true);
    // An unknown key with Ctrl is left alone.
    expect(press("k", { ctrl: true })).toBe(true);
  });

  test("in a field: a copy with words picked is the field's; Shift Ctrl V is left to the engine's paste", async () => {
    const [a] = await sheet(paragraph("Hello there"), paragraph("B"));
    const el = $(`#doc [data-block="${a!.id}"] .rt`);
    el.focus();
    state.blockId = a!.id;
    selectText(el, 0, 5);
    expect(key("c", { ctrl: true }, el)).toBe(true);
    // With nothing picked, the block is copied.
    selectText(el, 0, 0);
    expect(key("c", { ctrl: true }, el)).toBe(false);
    expect(clipboard.held()?.kind).toBe("blocks");
    const count = currentPage().blocks.length;
    expect(key("v", { ctrl: true }, el)).toBe(true);
    expect(currentPage().blocks.length).toBe(count);
    // The engine pastes on Ctrl Shift V; the paste event puts our blocks in (markdowninput.test.ts).
    expect(key("v", { ctrl: true, shift: true }, el)).toBe(true);
    expect(currentPage().blocks.length).toBe(count);
    // Ctrl A with the whole field picked picks every block.
    const again = $(`#doc [data-block="${a!.id}"] .rt`);
    again.focus();
    selectText(again);
    key("a", { ctrl: true }, again);
    expect(blockRange.ids().length).toBe(currentPage().blocks.length);
    blockRange.clear();
    // With part of it picked, Ctrl A is the field's.
    const third = $(`#doc [data-block="${a!.id}"] .rt`);
    third.focus();
    selectText(third, 0, 2);
    key("a", { ctrl: true }, third);
    expect(blockRange.active()).toBe(false);
    // Ctrl Z in a line of the page is the note's history (lines split, joined, moved are undone too).
    expect(key("z", { ctrl: true }, third)).toBe(false);
  });

  test("Ctrl A out of text picks every block; then C, X, V, D and the plain keys act on the run", async () => {
    await sheet(paragraph("A"), paragraph("B"), paragraph("C"));
    press("a", { ctrl: true });
    expect(blockRange.ids().length).toBe(3);
    press("c", { ctrl: true });
    expect(clipboard.held()?.kind).toBe("blocks");
    press("d", { ctrl: true });
    expect(currentPage().blocks.length).toBe(6);
    const ids = currentPage().blocks.map((x) => x.id);
    blockRange.set(ids[0]!, ids[1]!);
    press("v", { ctrl: true });
    blockRange.set(currentPage().blocks[0]!.id, currentPage().blocks[1]!.id);
    const before = currentPage().blocks.length;
    press("x", { ctrl: true });
    expect(currentPage().blocks.length).toBe(before - 2);
    // Shift ↓ grows the run, Shift ↑ shrinks it.
    const now = currentPage().blocks.map((x) => x.id);
    blockRange.set(now[0]!, now[0]!);
    state.blockId = now[0]!;
    press("ArrowDown", { shift: true });
    expect(blockRange.ids()).toEqual([now[0], now[1]]);
    press("ArrowUp", { shift: true });
    press("Escape");
    expect(blockRange.active()).toBe(false);
    blockRange.set(now[0]!, now[1]!);
    press("Delete");
    expect(currentPage().blocks.length).toBe(now.length - 2);
  });

  test("with nothing held, Ctrl V on a run is left alone", async () => {
    await sheet(paragraph("A"), paragraph("B"));
    const mod = await import("../state");
    if (!mod.clipboard.has()) {
      press("a", { ctrl: true });
      expect(press("v", { ctrl: true })).toBe(true);
    }
  });

  test("rows picked in a table: Ctrl C, X, V, D, Delete and Escape", async () => {
    const t = table(3, 2);
    t.header = false;
    t.rows.forEach((row, i) => row.cells.forEach((cell) => (cell.html = `r${i}`)));
    await sheet(t);
    const pick = () => tablePick.set({ blockId: t.id, axis: "row", from: 0, to: 0 });
    const rows = () => (currentPage().blocks[0] as typeof t).rows.length;
    pick();
    press("c", { ctrl: true });
    expect(clipboard.held()?.kind).toBe("rows");
    pick();
    press("v", { ctrl: true });
    expect(rows()).toBe(4);
    pick();
    press("d", { ctrl: true });
    expect(rows()).toBe(5);
    pick();
    press("x", { ctrl: true });
    expect(rows()).toBe(4);
    pick();
    press("Delete");
    expect(rows()).toBe(3);
    pick();
    press("Escape");
    expect(tablePick.current()).toBeNull();
  });

  test("Escape lets go of the block in hand", async () => {
    const [a] = await sheet(paragraph("A"));
    state.blockId = a!.id;
    press("Escape");
    expect(state.blockId).toBeNull();
  });
});

describe("the diagram studio", () => {
  async function studioWith(): Promise<DiagramBlock> {
    const { template } = await import("../templates");
    const d = diagramBlock();
    d.diagram.elements.push(...template("flow"));
    await sheet(d);
    studio.open(d.id);
    await settle();
    return d;
  }

  test("tools by letter, the grid, and C for the link tool", async () => {
    const d = await studioWith();
    for (const [letter, tool] of [
      ["n", "node"],
      ["e", "entity"],
      ["r", "rack"],
      ["t", "text"],
      ["z", "zone"],
      ["l", "link"],
      ["h", "pan"],
      ["v", "select"],
    ] as const) {
      press(letter);
      expect(state.dia.tool).toBe(tool);
    }
    state.dia.cable = null as never;
    press("c");
    expect(state.dia.tool).toBe("link");
    expect(state.dia.cable as string).toBe("auto");
    const grid = d.diagram.canvas.showGrid;
    press("g");
    expect(d.diagram.canvas.showGrid).toBe(!grid);
    // A key the studio does not know is left alone.
    expect(press("q")).toBe(true);
    studio.close();
  });

  test("selection keys: Ctrl A, C, V, Shift V, D, X, G, Shift G, arrows, [ ], Enter, F2, Delete, Escape", async () => {
    const d = await studioWith();
    const count = () => d.diagram.elements.length;
    press("a", { ctrl: true });
    expect(state.dia.selection.size).toBeGreaterThan(0);
    const start = count();
    press("c", { ctrl: true });
    press("v", { ctrl: true });
    expect(count()).toBeGreaterThan(start);
    press("v", { ctrl: true, shift: true });
    press("d", { ctrl: true });
    press("g", { ctrl: true });
    press("g", { ctrl: true, shift: true });
    press("ArrowRight");
    press("ArrowDown", { shift: true });
    press("ArrowLeft", { alt: true });
    press("]");
    press("[");
    press("F2");
    press("Escape");
    press("a", { ctrl: true });
    press("Enter");
    await settle();
    press("a", { ctrl: true });
    press("x", { ctrl: true });
    press("a", { ctrl: true });
    press("Delete");
    expect(count()).toBe(0);
    // With nothing picked: Enter, [ and arrows do nothing; Escape closes the studio.
    expect(press("Enter")).toBe(true);
    expect(press("[")).toBe(true);
    press("F2");
    press("Escape");
    expect(state.dia.blockId).toBeNull();
  });

  test("zoom keys, ? for the sheet, and digits are zoom, not notes", async () => {
    await studioWith();
    press("0", { ctrl: true });
    expect(state.dia.zoom).toBe(1);
    press("=", { ctrl: true, code: "Equal" });
    expect(state.dia.zoom).toBeGreaterThan(1);
    press("+", { ctrl: true, code: "Equal" });
    press("-", { ctrl: true, code: "Minus" });
    press("1", { ctrl: true });
    expect(press("k", { ctrl: true })).toBe(true);
    press("?", { shift: true });
    await dialog("Keyboard shortcuts");
    closeDialogs();
    // In a text field inside the studio the keys are the field's.
    const input = document.createElement("input");
    document.body.appendChild(input);
    input.focus();
    expect(key("Delete", {}, input)).toBe(true);
    expect(key("a", { ctrl: true }, input)).toBe(true);
    input.remove();
    // The graph and find keys belong to the studio.
    expect(press("g", { ctrl: true })).toBe(false);
    press("Escape");
    studio.close();
  });
});

describe("the planner", () => {
  test("its keys go to it, with and without Ctrl", async () => {
    const p = projectBlock(starterProject());
    await sheet(p);
    planner.open(p.id);
    await settle();
    press("Insert");
    press("ArrowDown");
    press("f", { ctrl: true });
    press("=", { ctrl: true, code: "Equal" });
    // F1 in the planner is its own sheet.
    press("F1");
    await settle();
    closeDialogs();
    expect(press("r", { ctrl: true })).toBe(false);
    press("F2");
    planner.close();
  });
});
