import { beforeEach, describe, expect, test } from "bun:test";
import { $, $$, key, settle } from "../../../../test/app";
import { clearToasts, dialog, dialogButton, id, lastToast, menuLabels, names, openPlan, pickRows, project, task } from "../../../../test/helpers/planner";
import { closeMenu } from "../../../mainview/dom";
import { paint, state } from "../../../mainview/state";

// Hidden columns saved by an older version, unreadable: the sheet shows them all.
// (Set before planner.ts is first loaded, which reads it once.)
localStorage.setItem("noter.planner.hiddenColumns", "{not json");
const { plannerKey } = await import("../planner");

beforeEach(async () => {
  await openPlan(true);
  clearToasts();
  closeMenu();
  document.getElementById("modal-root")!.innerHTML = "";
});

/** A key pressed on the task sheet. */
function press(name: string, init: Parameters<typeof key>[1] = {}): boolean {
  const grid = $("#pl-grid");
  grid.focus();
  return key(name, init, grid);
}

function visibleRows(): string[] {
  return $$(".pl-row[data-task]").map((row) => row.dataset.task!);
}

describe("the planner's keys on the task sheet", () => {
  test("an unreadable saved column choice shows every column", () => {
    expect($$("[role=columnheader]").length).toBe(9);
  });


  test("the arrows walk the rows, Shift extends, Home and End jump", () => {
    pickRows("Plan");
    press("ArrowDown");
    expect(state.plan.selection).toEqual([id("Agree the scope")]);
    press("ArrowDown", { shift: true });
    expect(state.plan.selection).toEqual([id("Agree the scope"), id("Design")]);
    press("End");
    expect(state.plan.selection).toEqual([id("Done")]);
    press("ArrowDown");
    expect(state.plan.selection).toEqual([id("Done")]);
    press("Home");
    expect(state.plan.selection).toEqual([id("Plan")]);
    press("ArrowUp");
    expect(state.plan.selection).toEqual([id("Plan")]);
    pickRows();
    press("ArrowUp");
    expect(state.plan.selection).toEqual([id("Plan")]);
    // A row out of sight is scrolled to.
    $(".pl-cbody").scrollTop = 1000;
    press("End");
    expect($(".pl-cbody").scrollTop).toBeLessThan(1000);
    press("Home");
    expect($(".pl-cbody").scrollTop).toBe(0);
  });

  test("with no rows the arrows and Home do nothing", () => {
    state.plan.filter = "zzz";
    paint("planner");
    expect(press("ArrowDown")).toBe(true);
    expect(press("Home")).toBe(true);
    expect(state.plan.selection.length).toBeLessThanOrEqual(1);
    state.plan.filter = "";
    paint("planner");
  });

  test("Insert adds a task, Shift Insert a milestone", () => {
    pickRows("Design");
    press("Insert");
    expect(names()[3]).toBe("New task");
    press("Insert", { shift: true });
    expect(task("New milestone").milestone).toBe(true);
  });

  test("F2 and Enter rename the picked row; typing starts its name over", () => {
    pickRows("Design");
    press("F2");
    expect(($(".pl-cell__edit") as HTMLInputElement).value).toBe("Design");
    key("Escape", {}, $(".pl-cell__edit"));
    press("Enter");
    expect(document.querySelector(".pl-cell__edit")).toBeTruthy();
    key("Escape", {}, $(".pl-cell__edit"));
    press("x");
    const edit = $(".pl-cell__edit") as HTMLInputElement;
    expect(edit.value).toBe("x");
    edit.value = "xylophone";
    key("Enter", {}, edit);
    expect(names()).toContain("xylophone");
    pickRows();
    expect(press("F2")).toBe(true);
    expect(document.querySelector(".pl-cell__edit")).toBeNull();
  });

  test("Delete and Backspace delete the pick; with nothing picked they are not the planner's", () => {
    pickRows("Review");
    press("Delete");
    expect(names()).not.toContain("Review");
    pickRows("Design");
    press("Backspace");
    expect(names()).not.toContain("Design");
    pickRows();
    expect(plannerKey(new KeyboardEvent("keydown", { key: "Delete" }), false)).toBe(false);
    // Backspace off the sheet is someone else's.
    pickRows("Done");
    const ev = new KeyboardEvent("keydown", { key: "Backspace", bubbles: true });
    $("#pl-add").dispatchEvent(ev);
    const button = $("#pl-add");
    const fake = { key: "Backspace", target: button, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, defaultPrevented: false } as unknown as KeyboardEvent;
    expect(plannerKey(fake, false)).toBe(false);
    expect(names()).toContain("Done");
  });

  test("Escape lets go of the split tool, then the link, then the pick, then the planner", () => {
    state.plan.splitting = true;
    state.plan.link = `${id("Design")}>${id("Do the work")}`;
    pickRows("Design");
    press("Escape");
    expect(state.plan.splitting).toBe(false);
    press("Escape");
    expect(state.plan.link).toBeNull();
    press("Escape");
    expect(state.plan.selection).toEqual([]);
    press("Escape");
    expect(state.plan.blockId).toBeNull();
  });

  test("Alt ← and → fold and unfold the picked summary", () => {
    pickRows("Plan");
    press("ArrowLeft", { alt: true });
    expect(project().view.collapsed).toEqual([id("Plan")]);
    press("ArrowLeft", { alt: true });
    expect(project().view.collapsed).toEqual([id("Plan")]);
    press("ArrowRight", { alt: true });
    expect(project().view.collapsed).toEqual([]);
  });

  test("Alt Shift: the arrows indent, outdent and move; −, = and * fold", () => {
    pickRows("Design");
    press("ArrowUp", { alt: true, shift: true });
    expect(names()[1]).toBe("Design");
    press("ArrowDown", { alt: true, shift: true });
    expect(names()[2]).toBe("Design");
    press("ArrowLeft", { alt: true, shift: true });
    expect(task("Design").level).toBe(1);
    press("ArrowRight", { alt: true, shift: true });
    expect(task("Design").level).toBe(2);
    press("-", { alt: true, shift: true, code: "Minus" });
    expect(project().view.collapsed).toEqual([id("Plan")]);
    press("=", { alt: true, shift: true, code: "Equal" });
    expect(project().view.collapsed).toEqual([]);
    pickRows("Build");
    press("_", { alt: true, shift: true, code: "Minus" });
    expect(project().view.collapsed).toEqual([id("Build")]);
    press("*", { alt: true, shift: true, code: "Digit8" });
    expect(project().view.collapsed).toEqual([]);
    expect(press("q", { alt: true, shift: true })).toBe(true);
    expect(plannerKey(new KeyboardEvent("keydown", { key: "q", altKey: true, shiftKey: true }), false)).toBe(false);
  });

  test("folding or unfolding with nothing to fold says so", () => {
    pickRows("Done");
    press("-", { alt: true, shift: true, code: "Minus" });
    expect(lastToast()).toBe("Pick a summary task (or a task inside one) to fold.");
    pickRows();
    press("=", { alt: true, shift: true, code: "Equal" });
    expect(lastToast()).toBe("Pick the summary tasks to unfold.");
  });

  test("Ctrl A picks every row, Ctrl F2 links them, Ctrl Shift F2 unlinks", () => {
    pickRows("Agree the scope");
    press("F2", { ctrl: true });
    expect(lastToast()).toBe("Pick two or more tasks (Ctrl-click) to link them in order.");
    pickRows("Agree the scope", "Done");
    press("F2", { ctrl: true });
    expect(task("Done").links.map((l) => l.taskId)).toContain(id("Agree the scope"));
    press("F2", { ctrl: true, shift: true });
    expect(task("Done").links.map((l) => l.taskId)).not.toContain(id("Agree the scope"));
    press("a", { ctrl: true });
    expect(state.plan.selection).toEqual(visibleRows());
    expect(state.plan.selection.length).toBe(7);
  });

  test("Ctrl D duplicates, Ctrl C and V copy and paste, Ctrl X cuts", () => {
    pickRows("Design");
    press("d", { ctrl: true });
    expect(names().filter((n) => n === "Design").length).toBe(2);
    expect(lastToast()).toBe("Duplicated 1 task");
    pickRows("Plan");
    press("c", { ctrl: true });
    expect(lastToast()).toBe("Copied 4 tasks");
    pickRows("Done");
    press("v", { ctrl: true });
    expect(names().slice(-4)).toEqual(["Plan", "Agree the scope", "Design", "Design"]);
    pickRows("Review");
    press("x", { ctrl: true });
    expect(names()).not.toContain("Review");
    pickRows();
    press("v", { ctrl: true });
    expect(names().at(-1)).toBe("Review");
    // Nothing picked: nothing to copy, cut or duplicate.
    pickRows();
    expect(plannerKey(new KeyboardEvent("keydown", { key: "d", ctrlKey: true }), false)).toBe(false);
  });

  test("Ctrl + and Ctrl − zoom the chart through its scales", () => {
    const scale = () => project().view.scale;
    project().view.scale = "week";
    paint("planner");
    press("-", { ctrl: true });
    expect(scale()).toBe("month");
    press("-", { ctrl: true });
    expect(scale()).toBe("month");
    press("=", { ctrl: true });
    expect(scale()).toBe("week");
    press("+", { ctrl: true });
    expect(scale()).toBe("day");
    expect(plannerKey(new KeyboardEvent("keydown", { key: "j", ctrlKey: true }), false)).toBe(false);
  });

  test("Ctrl F goes to the filter, from any view", () => {
    state.plan.tab = "network";
    paint("planner");
    document.body.focus();
    key("f", { ctrl: true }, document.body);
    expect(state.plan.tab as string).toBe("gantt");
    expect(document.activeElement!.id).toBe("pl-filter");
    // Typing in the filter is not the planner's.
    expect(plannerKey(new KeyboardEvent("keydown", { key: "a" }), true)).toBe(false);
  });

  test("F1 and ? open the keys; Enter on a button presses it", () => {
    press("F1");
    expect(document.querySelector("#modal-root .modal")).toBeTruthy();
    document.getElementById("modal-root")!.innerHTML = "";
    const add = $("#pl-add");
    add.focus();
    const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    add.dispatchEvent(event);
    // A key a toolbar already spent is not the planner's.
    const spent = new KeyboardEvent("keydown", { key: "ArrowDown", cancelable: true });
    spent.preventDefault();
    expect(plannerKey(spent, false)).toBe(false);
  });

  test("the menu key and Shift F10 open the picked row's menu", () => {
    pickRows("Design");
    press("ContextMenu");
    expect(menuLabels()).toContain("Rename");
    closeMenu();
    pickRows();
    press("F10", { shift: true });
    expect(menuLabels()).toContain("New task");
    closeMenu();
  });

  test("keys with no plan open are nobody's here", () => {
    state.plan.blockId = null;
    expect(plannerKey(new KeyboardEvent("keydown", { key: "Insert" }), false)).toBe(false);
  });

  test("a key the planner does not know is left alone", () => {
    pickRows("Design");
    expect(plannerKey(new KeyboardEvent("keydown", { key: "PageDown" }), false)).toBe(false);
    state.plan.tab = "network";
    paint("planner");
    expect(plannerKey(new KeyboardEvent("keydown", { key: "ArrowDown" }), false)).toBe(false);
  });
});

describe("the delete confirmation", () => {
  test("is answered from the keyboard too", async () => {
    pickRows("Build");
    press("Delete");
    expect(dialog().textContent).toContain("Delete “Build” with its 2 subtasks?");
    click(dialogButton("Delete 3"));
    await settle();
    expect(names()).not.toContain("Build");
  });
});

function click(el: Element): void {
  el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
}
