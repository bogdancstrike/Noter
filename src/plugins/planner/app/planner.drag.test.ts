import { beforeEach, describe, expect, jest, test } from "bun:test";
import { state as ui, planner, announce } from "../bridge";
import { $, $$, settle, until } from "../../../../test/app";
import { clearToasts, id, names, openPlan, pickRows, project, row, task } from "../../../../test/helpers/planner";
import { closeMenu } from "../../../mainview/dom";
import { edit, paint, state } from "../../../mainview/state";
import { unlinkSelected } from "../plannerops";


/**
 * Rows have no layout in happy-dom: every row's box starts at 0 and its
 * height falls back to the 26px the drag assumes, so a pointer at
 * y = n × 26 + f × 26 is over the n-th visible row, a fraction f down it.
 */
const H = 26;

beforeEach(async () => {
  await openPlan(true);
  clearToasts();
  closeMenu();
});

function visible(): string[] {
  return $$(".pl-row[data-task]").map((el) => el.dataset.task!);
}

/** Where to point to be over a row, `fraction` of the way down it. */
function yOver(name: string, fraction: number): number {
  return visible().indexOf(id(name)) * H + fraction * H;
}

function pointer(type: string, target: EventTarget, x: number, y: number, init: PointerEventInit = {}): void {
  target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y, ...init }));
}

function press(name: string, init: PointerEventInit = {}, on = "[data-field='name']"): void {
  pointer("pointerdown", $(on, row(name)), 100, yOver(name, 0.5), init);
}

function moveTo(y: number, x = 100): void {
  pointer("pointermove", window, x, y);
}

function release(y: number, init: PointerEventInit = {}): void {
  pointer("pointerup", window, 100, y, init);
}

function pill(): string {
  return $(".pl-drop .tree-drop__label").textContent ?? "";
}

async function said(text: string): Promise<void> {
  await until(() => document.getElementById("pl-live")?.textContent === text, 1000, `“${text}” said`);
}

describe("pressing a row", () => {
  test("a click picks it; Ctrl adds to the pick; Shift picks a run", () => {
    press("Design");
    release(yOver("Design", 0.5));
    expect(ui.plan.selection).toEqual([id("Design")]);
    press("Review");
    release(yOver("Review", 0.5), { ctrlKey: true });
    expect(ui.plan.selection).toEqual([id("Design"), id("Review")]);
    press("Agree the scope");
    release(yOver("Agree the scope", 0.5), { shiftKey: true });
    expect(ui.plan.selection).toEqual([id("Design"), id("Agree the scope")]);
  });

  test("only the main button, not a double press, not on the caret or while editing", () => {
    pickRows();
    press("Design", { button: 2 });
    release(0);
    press("Design", { detail: 2 } as PointerEventInit);
    release(0);
    pointer("pointerdown", $(".pl-caret", row("Plan")), 100, 0);
    release(0);
    expect(ui.plan.selection).toEqual([]);
  });

  test("a small wobble is still a click", () => {
    press("Design");
    moveTo(yOver("Design", 0.5) + 2);
    expect(document.body.classList.contains("pl-dragging")).toBe(false);
    release(yOver("Design", 0.5) + 2);
    expect(ui.plan.selection).toEqual([id("Design")]);
  });
});

describe("dragging rows", () => {
  test("before a row: the line, the pill, the ghost; the drop is one undo step", async () => {
    press("Review");
    moveTo(yOver("Agree the scope", 0.1));
    expect(document.body.classList.contains("pl-dragging")).toBe(true);
    expect($(".pl-ghost").textContent).toBe("↕ Review");
    expect(row("Review").classList.contains("pl-row--dragged")).toBe(true);
    expect($(".pl-drop").className).toContain("tree-drop--line");
    expect(pill()).toBe("Before “Agree the scope”");
    release(yOver("Agree the scope", 0.1));
    expect(names().slice(0, 3)).toEqual(["Plan", "Review", "Agree the scope"]);
    expect(document.querySelector(".pl-ghost")).toBeNull();
    expect(document.querySelector(".pl-drop")).toBeNull();
    expect(document.body.classList.contains("pl-dragging")).toBe(false);
    await said("Moved “Review” before “Agree the scope”.");
  });

  test("into a task it does not wait for: the box; it becomes the task's last subtask", async () => {
    pickRows("Done");
    unlinkSelected();
    press("Done", {}, ".pl-grip");
    moveTo(yOver("Review", 0.5));
    expect($(".pl-drop").className).toContain("tree-drop--box");
    expect(pill()).toBe("Into “Review”");
    release(yOver("Review", 0.5));
    expect(task("Done").level).toBe(3);
    await said("Moved “Done” into “Review”.");
  });

  test("after an open summary goes first inside it; below the rows goes to the end", async () => {
    press("Done");
    moveTo(yOver("Build", 0.9));
    expect(pill()).toBe("Before “Do the work”");
    // Below the rows is after the last top-level task: Done itself, so nowhere.
    moveTo(visible().length * H + 40);
    expect(document.querySelector(".pl-drop")).toBeNull();
    release(visible().length * H + 40);
    expect(names().at(-1)).toBe("Done");
    // Just before the next row is where it already is: nothing moves.
    press("Agree the scope");
    moveTo(yOver("Design", 0.1));
    expect(pill()).toBe("Before “Design”");
    release(yOver("Design", 0.1));
    expect(names().slice(1, 3)).toEqual(["Agree the scope", "Design"]);
    press("Plan");
    moveTo(visible().length * H + 40);
    expect(pill()).toBe("After “Done”");
    release(visible().length * H + 40);
    expect(names()).toEqual(["Build", "Do the work", "Review", "Done", "Plan", "Agree the scope", "Design"]);
    await said("Moved “Plan” and its 2 subtasks after “Done”.");
  });

  test("after a summary with its subtree, the line goes under its last row", () => {
    pickRows("Done");
    edit(() => void (project().tasks = project().tasks.filter((t) => t.name !== "Done")), "modes");
    press("Agree the scope");
    moveTo(visible().length * H + 40);
    expect(pill()).toBe("After “Build”");
    release(visible().length * H + 40);
    expect(names().at(-1)).toBe("Agree the scope");
    expect(task("Agree the scope").level).toBe(1);
  });

  test("no text is left selected by a drag, refused or not", () => {
    press("Plan");
    window.getSelection()!.selectAllChildren($(".pl-sheet"));
    moveTo(yOver("Design", 0.5));
    window.getSelection()!.selectAllChildren($(".pl-sheet"));
    release(yOver("Design", 0.5));
    expect(window.getSelection()!.toString()).toBe("");
  });

  test("into its own subtask is refused, in red", async () => {
    press("Plan");
    moveTo(yOver("Design", 0.5));
    expect($(".pl-drop").className).toContain("tree-drop--no");
    expect(pill()).toBe("Can't go here");
    release(yOver("Design", 0.5));
    expect(names()[0]).toBe("Plan");
    await said("Can't go there: a task cannot go inside itself.");
  });

  test("over itself there is nowhere to go", () => {
    press("Design");
    moveTo(yOver("Design", 0.5) + 8);
    expect(document.querySelector(".pl-drop")).toBeNull();
    release(yOver("Design", 0.5) + 8);
    expect(names()[2]).toBe("Design");
  });

  test("several picked rows move together", async () => {
    pickRows("Agree the scope", "Design");
    press("Design");
    moveTo(yOver("Review", 0.9));
    expect($(".pl-ghost").textContent).toBe("↕ Agree the scope  + 1 more");
    release(yOver("Review", 0.9));
    expect(names().slice(-3)).toEqual(["Agree the scope", "Design", "Done"]);
    await said("Moved 2 tasks after “Review”.");
  });

  test("Escape gives the drag up; so does a cancelled pointer", async () => {
    press("Review");
    moveTo(yOver("Agree the scope", 0.1));
    const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    window.dispatchEvent(esc);
    expect(esc.defaultPrevented).toBe(true);
    expect(document.querySelector(".pl-ghost")).toBeNull();
    await said("Move cancelled.");
    release(yOver("Agree the scope", 0.1));
    expect(names()[5]).toBe("Review");
    // Another key, or Escape before the drag is live, is not the drag's.
    press("Review");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    moveTo(yOver("Agree the scope", 0.1));
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
    pointer("pointercancel", window, 0, 0);
    expect(document.querySelector(".pl-ghost")).toBeNull();
    release(yOver("Agree the scope", 0.1));
    expect(names()[5]).toBe("Review");
  });

  test("holding over a folded summary unfolds it", () => {
    jest.useFakeTimers();
    try {
      project().view.collapsed = [id("Build")];
      paint("modes");
      press("Agree the scope");
      moveTo(yOver("Build", 0.5));
      expect(pill()).toBe("Into “Build”");
      moveTo(yOver("Build", 0.5) + 1);
      jest.advanceTimersByTime(700);
      expect(project().view.collapsed).toEqual([]);
      // The sheet was drawn again: the marker follows into the new one.
      expect($(".pl-sheet .pl-drop")).toBeTruthy();
      // Moving off before it opens forgets the wait.
      project().view.collapsed = [id("Build")];
      paint("modes");
      moveTo(yOver("Build", 0.5));
      moveTo(yOver("Done", 0.1));
      jest.advanceTimersByTime(700);
      expect(project().view.collapsed).toEqual([id("Build")]);
      release(yOver("Done", 0.1));
    } finally {
      jest.useRealTimers();
    }
    expect(names().indexOf("Agree the scope")).toBe(names().indexOf("Done") - 1);
  });

  test("near the sheet's edges the chart scrolls by itself", async () => {
    press("Review");
    moveTo(10);
    await settle(3);
    moveTo(400);
    await settle(3);
    release(400);
    expect(document.querySelector(".pl-ghost")).toBeNull();
  });

  test("a drag that outlives the sheet lets go quietly", () => {
    press("Review");
    planner.close();
    moveTo(30);
    release(30);
    expect(document.body.classList.contains("pl-dragging")).toBe(false);
  });

  test("a press with no plan open does nothing", () => {
    const before = ui.plan.selection;
    const r = row("Design");
    ui.plan.blockId = null;
    pointer("pointerdown", $("[data-field='name']", r), 100, 0);
    release(0);
    expect(ui.plan.selection).toBe(before);
  });
});

describe("announcements", () => {
  test("are read out through one live region", async () => {
    announce("Hello");
    announce("Hello");
    expect($$("#pl-live").length).toBe(1);
    expect($("#pl-live").getAttribute("aria-live")).toBe("polite");
    await said("Hello");
  });
});
