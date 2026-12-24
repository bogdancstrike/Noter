import { beforeEach, describe, expect, test } from "bun:test";
import { state as ui } from "./bridge";
import { clearToasts, id, lastToast, names, openPlan, pickRows, project, task } from "../../../test/helpers/planner";
import {
  addSubtask,
  change,
  dragBegin,
  dropRow,
  dropRows,
  foldAll,
  patchResource,
  patchTask,
  placeRows,
  peekOpen,
  setRecurrence,
  setSplit,
  sharedTaskPick,
  syncPlanPick,
  select as pick,
  selectRange,
  selectedTask,
  removeSelected,
  setField,
  addRecurring,
  link,
  setLink,
} from "./plannerops";
import { hasCycle, makeTask } from "./project";
import { clearSelection, select as selectShared, selection, selectionSource } from "../../mainview/selection";
import { canUndo, paint, state } from "../../mainview/state";

beforeEach(async () => {
  await openPlan(true);
  clearToasts();
});

describe("the planner's pick and the app's one Selection", () => {
  test("two picked tasks or more are the Selection; a plain pick lets it go", () => {
    pick(id("Design"));
    pick(id("Review"), true);
    expect(selectionSource()).toBe("planner");
    expect(sharedTaskPick()).toEqual([id("Design"), id("Review")]);
    expect(selection().every((ref) => ref.kind === "block" && ref.blockId === ui.plan.blockId)).toBe(true);
    // Painting again with the same pick copies nothing new.
    syncPlanPick();
    pick(id("Design"));
    expect(selection()).toEqual([]);
    expect(sharedTaskPick()).toEqual([]);
  });

  test("one task picked with Ctrl counts as a pick", () => {
    pick(null);
    pick(id("Design"), true);
    expect(sharedTaskPick()).toEqual([id("Design")]);
    // Ctrl-click again takes it out.
    pick(id("Design"), true);
    expect(ui.plan.selection).toEqual([]);
  });

  test("the Selection taken over elsewhere leaves the planner its cursor row", () => {
    pick(id("Design"));
    pick(id("Review"), true);
    pick(id("Done"), true);
    selectShared([{ kind: "page", note: { path: null, noteId: "x" }, pageId: "p" } as never], { from: "explorer" as never, mode: "replace" });
    expect(ui.plan.selection).toEqual([id("Design")]);
    // Emptied by the bar's Done, from a pick of the planner's own tasks: still let go.
    pick(id("Review"), true);
    expect(ui.plan.selection.length).toBe(2);
    clearSelection("app");
    expect(ui.plan.selection).toEqual([id("Design")]);
  });

  test("a change from elsewhere that still holds the plan's tasks keeps the pick", () => {
    pick(id("Design"));
    pick(id("Review"), true);
    const refs = [...selection()];
    selectShared(refs, { from: "explorer" as never, mode: "replace" });
    expect(ui.plan.selection).toEqual([id("Design"), id("Review")]);
  });

  test("Shift picks a run; with no anchor in sight it picks the one row", () => {
    pick(id("Agree the scope"));
    const visible = project().tasks.map((t) => t.id);
    selectRange(id("Review"), visible);
    expect(ui.plan.selection).toEqual([id("Agree the scope"), id("Design"), id("Build"), id("Do the work"), id("Review")]);
    selectRange(id("Plan"), visible);
    expect(ui.plan.selection[0]).toBe(id("Agree the scope"));
    expect(ui.plan.selection).toContain(id("Plan"));
    pick(null);
    selectRange(id("Design"), visible);
    expect(ui.plan.selection).toEqual([id("Design")]);
    expect(selectedTask()?.name).toBe("Design");
  });
});

describe("operations refused, or with nothing to do", () => {
  test("a refused change shows why and leaves no undo step", () => {
    const before = canUndo();
    expect(change(() => "Not today.")).toBe(false);
    expect(lastToast()).toBe("Not today.");
    expect(canUndo()).toBe(before);
    expect(patchTask("missing", () => {})).toBe(false);
    expect(lastToast()).toBe("That task is gone.");
    expect(setField("missing", "name", "x")).toBe(false);
    patchResource("missing", { name: "x" });
    expect(lastToast()).toBe("That resource is gone.");
    expect(addSubtask("missing")).toBeNull();
    setRecurrence("missing", "x", { every: "day", interval: 1, weekdays: [], monthDay: 1, from: "2031-01-06", until: null, count: 2, duration: 1 });
    expect(lastToast()).toBe("That task is gone.");
    setSplit("missing", 0, null);
    setSplit(id("Design"), 3, { gap: 1 });
    expect(lastToast()).toBe("That split is gone.");
    dragBegin("missing", "2031-01-01");
    dragBegin(id("Design"), "2999-01-01");
    expect(lastToast()).toBe("A task cannot start after it finishes.");
  });

  test("an invalid recurring rule is refused", () => {
    addRecurring("Never", { every: "week", interval: 1, weekdays: [6], monthDay: 1, from: "2031-01-06", until: null, count: 2, duration: 1 });
    expect(names()).not.toContain("Never");
  });

  test("nothing is done with no plan open", () => {
    ui.plan.blockId = null;
    expect(change(() => {})).toBe(false);
    expect(placeRows(["a"], "b", "inside")).toBe(false);
    peekOpen("a");
    foldAll(true);
    removeSelected();
    expect(selectedTask()).toBeNull();
  });

  test("peekOpen only opens what is folded", () => {
    peekOpen(id("Plan"));
    expect(project().view.collapsed).toEqual([]);
    project().view.collapsed = [id("Plan")];
    peekOpen(id("Plan"));
    expect(project().view.collapsed).toEqual([]);
  });

  test("placing rows into themselves is refused", () => {
    expect(placeRows([id("Plan")], id("Design"), "inside")).toBe(false);
    expect(lastToast()).toBe("A task cannot go inside itself.");
    expect(placeRows([id("Plan")], id("Plan"), "after")).toBe(false);
  });
});

describe("moving rows by index", () => {
  test("dropRows puts the tasks before another at a level", () => {
    dropRows([id("Review")], id("Agree the scope"), 2);
    expect(names().slice(0, 3)).toEqual(["Plan", "Review", "Agree the scope"]);
    dropRows([id("Plan")], id("Design"), 2);
    expect(lastToast()).toBe("Tasks cannot go inside themselves.");
    dropRows([id("Review")], null, 1);
    expect(names().at(-1)).toBe("Review");
  });

  test("dropRow puts one task before a row index", () => {
    dropRow(id("Done"), 0);
    expect(names()[0]).toBe("Done");
    dropRow(id("Plan"), 2, 2);
    expect(lastToast()).toBe("A task cannot go inside itself.");
  });

  test("foldAll folds the phases, or opens everything", () => {
    foldAll(true);
    expect(project().view.collapsed.sort()).toEqual([id("Plan"), id("Build")].sort());
    foldAll(false);
    expect(project().view.collapsed).toEqual([]);
    pickRows();
    paint("modes");
    expect(task("Plan")).toBeTruthy();
  });
});

describe("links never go round in a circle", () => {
  const free = () => {
    change((p) => {
      p.tasks = [];
      for (const name of ["A", "B", "C"]) p.tasks.push(makeTask({ name, duration: 1 }));
    });
    clearToasts();
  };

  test("a link pointed at another task, an indent and a drop into a summary are refused when they would close one", () => {
    free();
    link(id("A"), id("B"));
    link(id("B"), id("C"));
    link(id("C"), id("A"));
    expect(lastToast()).toContain("loop");

    // C waits for B, which waits for A: A's own link cannot be pointed at C.
    change((p) => void p.tasks.push(makeTask({ name: "D", duration: 1 })));
    link(id("D"), id("A"));
    clearToasts();
    setLink(id("A"), id("D"), { taskId: id("C") });
    expect(lastToast()).toContain("loop");
    expect(task("A").links[0]!.taskId).toBe(id("D"));
    expect(hasCycle(project())).toBe(false);
  });

  test("putting a task inside the summary it leads to is refused", () => {
    free();
    change((p) => {
      p.tasks.push(makeTask({ name: "S" }), makeTask({ name: "S1", level: 2, duration: 1 }));
    });
    link(id("A"), id("S"));
    link(id("S1"), id("B"));
    link(id("B"), id("C"));
    clearToasts();
    // C follows S; inside S, S would wait for itself.
    link(id("S"), id("C"));
    clearToasts();
    const before = names();
    placeRows([id("C")], id("S"), "inside");
    expect(lastToast()).toContain("loop");
    expect(names()).toEqual(before);
    expect(hasCycle(project())).toBe(false);
  });

  test("a plan that came with one can still be changed", () => {
    free();
    const [a, b] = [task("A"), task("B")];
    a.links = [{ taskId: b.id, type: "FS", lag: 0 }];
    b.links = [{ taskId: a.id, type: "FS", lag: 0 }];
    expect(setField(a.id, "name", "Still here")).toBe(true);
  });
});

test("the left end dragged keeps the finish to the minute", () => {
  change((p) => {
    p.tasks = [makeTask({ name: "Half", duration: 2.5, start: "2026-10-05" })];
    p.start = "2026-10-05";
  });
  expect([task("Half").finish, task("Half").finishOffset]).toEqual(["2026-10-07", 0.5]);
  dragBegin(id("Half"), "2026-10-06");
  expect([task("Half").start, task("Half").finish, task("Half").finishOffset, task("Half").duration]).toEqual(["2026-10-06", "2026-10-07", 0.5, 1.5]);
});
