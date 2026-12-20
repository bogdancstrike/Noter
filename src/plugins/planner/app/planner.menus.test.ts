import { beforeEach, describe, expect, test } from "bun:test";
import { $, $$, contextMenu, key, settle, until } from "../../../../test/app";
import { choose, clearToasts, dialog, dialogButton, entry, id, lastToast, menuLabels, names, openPlan, pickRows, project, row, task } from "../../../../test/helpers/planner";
import { closeMenu } from "../../../mainview/dom";
import { paint, state } from "../../../mainview/state";
import { emptyMenu, linkMenu, menuForPick, taskMenu, confirmRemove } from "../plannermenus";

beforeEach(async () => {
  await openPlan(true);
  clearToasts();
  closeMenu();
  document.getElementById("modal-root")!.innerHTML = "";
});

function rowMenu(name: string): void {
  closeMenu();
  contextMenu(row(name), { clientX: 50, clientY: 50 });
}

function barMenu(name: string): void {
  closeMenu();
  const bar = $(`.pl-chart [data-task="${id(name)}"][data-part="bar"]`);
  contextMenu(bar, { clientX: 50, clientY: 50 });
}

describe("a task row's menu", () => {
  test("leads with the shared verbs, then the planner's own, then Delete", () => {
    rowMenu("Design");
    const labels = menuLabels();
    expect(labels[0]).toBe("Open details");
    for (const label of ["Rename", "Insert task above", "Insert task below", "Add subtask", "Insert other", "Indent", "Outdent", "Move up", "Move down", "Outline", "Convert to milestone", "Link to…", "Set progress", "Set priority", "Assign", "Colour", "Scheduling", "Duplicate", "Copy", "Cut", "Paste after it"]) {
      expect(labels).toContain(label);
    }
    expect(labels.at(-1)).toBe("Delete");
    expect(labels).not.toContain("Remove dependency");
    expect(entry("Paste after it").disabled).toBe(true);
    // Right-clicking a row picks it.
    expect(state.plan.selection).toEqual([id("Design")]);
  });

  test("Open details, Rename and the inserts", () => {
    rowMenu("Design");
    choose("Open details");
    expect(state.plan.details).toBe(true);
    rowMenu("Design");
    choose("Rename");
    expect(($(".pl-cell__edit") as HTMLInputElement).value).toBe("Design");
    key("Escape", {}, $(".pl-cell__edit"));
    rowMenu("Design");
    choose("Insert task above");
    expect(names().indexOf("New task")).toBe(names().indexOf("Design") - 1);
    rowMenu("Design");
    choose("Insert task below");
    expect(names()[names().indexOf("Design") + 1]).toBe("New task");
    rowMenu("Design");
    choose("Add subtask");
    expect(task("Design").level).toBe(2);
    expect(project().tasks[project().tasks.indexOf(task("Design")) + 1]!.level).toBe(3);
    rowMenu("Review");
    choose("Insert other", "Milestone below");
    expect(names()[names().indexOf("Review") + 1]).toBe("New milestone");
    rowMenu("Review");
    choose("Insert other", "Recurring task below…");
    expect(dialog().textContent).toContain("New recurring task");
    click(dialogButton("Cancel"));
  });

  test("a subtask goes into a folded summary and opens it", () => {
    project().view.collapsed = [id("Build")];
    paint("planner");
    rowMenu("Build");
    choose("Add subtask");
    expect(project().view.collapsed).toEqual([]);
    expect(names()[names().indexOf("Review") + 1]).toBe("New task");
  });

  test("indent, outdent, move and the outline", () => {
    rowMenu("Plan");
    expect(entry("Outdent").disabled).toBe(true);
    rowMenu("Design");
    choose("Outdent");
    expect(task("Design").level).toBe(1);
    rowMenu("Design");
    choose("Indent");
    expect(task("Design").level).toBe(2);
    rowMenu("Design");
    choose("Move up");
    expect(names()[1]).toBe("Design");
    rowMenu("Design");
    choose("Move down");
    expect(names()[2]).toBe("Design");
    rowMenu("Design");
    choose("Outline", "Fold all");
    expect(project().view.collapsed.length).toBe(2);
  });

  test("milestones both ways", () => {
    rowMenu("Review");
    choose("Convert to milestone");
    expect(task("Review").milestone).toBe(true);
    rowMenu("Review");
    choose("Convert to a task (1 day)");
    expect(task("Review")).toMatchObject({ milestone: false, duration: 1 });
    rowMenu("Plan");
    expect(menuLabels()).not.toContain("Convert to milestone");
    expect(menuLabels()).not.toContain("Set progress");
    expect(menuLabels()).not.toContain("Assign");
    expect(menuLabels().at(-1)).toBe("Delete with its subtasks…");
  });

  test("progress, priority, colour and scheduling", () => {
    rowMenu("Design");
    choose("Set progress", "75%");
    expect(task("Design").percent).toBe(75);
    rowMenu("Design");
    click(entry("Set progress"));
    expect(entry("75%").classList.contains("on")).toBe(true);
    closeMenu();
    rowMenu("Design");
    choose("Set priority", "Highest");
    expect(task("Design").priority).toBe(900);
    rowMenu("Plan");
    choose("Set priority", "Do not level");
    expect(task("Plan").priority).toBe(1000);
    rowMenu("Design");
    choose("Colour", "Rust");
    expect(task("Design").color).toBe("#b4532a");
    rowMenu("Design");
    choose("Colour", "Phase colour");
    expect(task("Design").color).toBe("");
    rowMenu("Design");
    choose("Scheduling", "Manually scheduled");
    expect(task("Design").mode).toBe("manual");
    rowMenu("Design");
    choose("Scheduling", "Auto scheduled");
    expect(task("Design").mode).toBe("auto");
    rowMenu("Design");
    choose("Scheduling", "Split in the middle");
    expect(task("Design").splits.length).toBe(1);
    rowMenu("Plan");
    click(entry("Scheduling"));
    expect(menuLabels()).toEqual(["Auto scheduled", "Manually scheduled"]);
    closeMenu();
    rowMenu("Done");
    click(entry("Scheduling"));
    expect(entry("Split in the middle").disabled).toBe(true);
    closeMenu();
  });

  test("assigning toggles a resource, and leads to the resource sheet", () => {
    rowMenu("Design");
    choose("Assign", "Ana");
    expect(task("Design").assignments.map((a) => a.resourceId)).toContain(project().resources[0]!.id);
    rowMenu("Design");
    click(entry("Assign"));
    expect(entry("Ana").classList.contains("on")).toBe(true);
    choose("Ana");
    expect(task("Design").assignments.map((a) => a.resourceId)).not.toContain(project().resources[0]!.id);
    rowMenu("Design");
    choose("Assign", "Resources…");
    expect(state.plan.tab).toBe("resources");
    project().resources = [];
    state.plan.tab = "gantt";
    paint("planner");
    rowMenu("Design");
    click(entry("Assign"));
    expect(entry("No resources yet").disabled).toBe(true);
    closeMenu();
  });

  test("Link to… picks the task that follows from a filtered list", async () => {
    rowMenu("Agree the scope");
    choose("Link to…", "Start to start (SS)");
    const input = await until(() => document.querySelector<HTMLInputElement>(".cmdp__input"));
    const listed = $$(".cmdp__row").map((r) => r.textContent ?? "");
    // Not itself, not a summary, not one already after it.
    expect(listed.some((text) => text.includes("Agree the scope"))).toBe(false);
    expect(listed.some((text) => text.includes("Plan"))).toBe(false);
    expect(listed.some((text) => text.includes("Design"))).toBe(false);
    input.value = "Review";
    input.dispatchEvent(new Event("input"));
    key("Enter", {}, input);
    await settle();
    expect(task("Review").links.find((l) => l.taskId === id("Agree the scope"))?.type).toBe("SS");
    expect(state.plan.link).toBe(`${id("Agree the scope")}>${id("Review")}`);
    // Dismissed: nothing changes.
    rowMenu("Agree the scope");
    choose("Link to…", "Finish to finish (FF)");
    const again = await until(() => document.querySelector<HTMLInputElement>(".cmdp__input"));
    key("Escape", {}, again);
    await settle();
    expect(task("Done").links.some((l) => l.taskId === id("Agree the scope"))).toBe(false);
  });

  test("clipboard entries and Delete", () => {
    rowMenu("Design");
    choose("Duplicate");
    expect(names().filter((n) => n === "Design").length).toBe(2);
    rowMenu("Review");
    choose("Copy");
    rowMenu("Done");
    choose("Paste after it");
    expect(names().at(-1)).toBe("Review");
    rowMenu("Done");
    choose("Cut");
    expect(names()).not.toContain("Done");
    rowMenu("Agree the scope");
    choose("Delete");
    expect(names()).not.toContain("Agree the scope");
    rowMenu("Build");
    choose("Delete with its subtasks…");
    expect(dialog().textContent).toContain("Delete “Build” with its 2 subtasks?");
  });

  test("a bar's menu adds its links to remove, one or all", () => {
    barMenu("Design");
    expect(menuLabels()).toContain("Remove dependency");
    click(entry("Remove dependency"));
    expect(menuLabels()).toEqual(["From “Agree the scope”", "To “Do the work”", "All of them"]);
    choose("From “Agree the scope”");
    expect(task("Design").links).toEqual([]);
    barMenu("Do the work");
    choose("Remove dependency", "All of them");
    expect(task("Do the work").links).toEqual([]);
    expect(task("Review").links).toEqual([]);
    barMenu("Agree the scope");
    expect(menuLabels()).not.toContain("Remove dependency");
    closeMenu();
    // A bar with one link: no "All of them".
    project().tasks.find((t) => t.name === "Design")!.links = [{ taskId: id("Agree the scope"), type: "FS", lag: 0 }];
    paint("planner");
    barMenu("Design");
    click(entry("Remove dependency"));
    expect(menuLabels()).toEqual(["From “Agree the scope”"]);
    closeMenu();
  });
});

describe("the menu of several picked rows", () => {
  test("acts on all of them", () => {
    pickRows("Agree the scope", "Design", "Review");
    rowMenu("Design");
    const labels = menuLabels();
    for (const label of ["Indent", "Outdent", "Set progress", "Set priority", "Assign", "Colour", "Milestones", "Link in a chain", "Unlink them", "Duplicate", "Copy", "Cut", "Paste after it", "Delete 3 tasks…"]) {
      expect(labels).toContain(label);
    }
    choose("Set progress", "50%");
    expect([task("Agree the scope"), task("Design"), task("Review")].map((t) => t.percent)).toEqual([50, 50, 50]);
    rowMenu("Design");
    click(entry("Set progress"));
    expect(entry("50%").classList.contains("on")).toBe(true);
    closeMenu();
    rowMenu("Design");
    choose("Set priority", "Low");
    rowMenu("Design");
    click(entry("Set priority"));
    expect(entry("Low").classList.contains("on")).toBe(true);
    closeMenu();
    rowMenu("Design");
    choose("Colour", "Leaf");
    rowMenu("Design");
    choose("Assign", "Dan");
    expect(task("Agree the scope").assignments.some((a) => a.resourceId === project().resources[1]!.id)).toBe(true);
    rowMenu("Design");
    choose("Milestones", "Make them milestones");
    expect(task("Design").milestone).toBe(true);
    rowMenu("Design");
    choose("Milestones", "Make them tasks (1 day)");
    expect(task("Design").milestone).toBe(false);
    rowMenu("Design");
    choose("Unlink them");
    rowMenu("Design");
    choose("Link in a chain");
    expect(task("Design").links.map((l) => l.taskId)).toEqual([id("Agree the scope")]);
    rowMenu("Design");
    choose("Outdent");
    rowMenu("Design");
    choose("Indent");
    rowMenu("Design");
    choose("Delete 3 tasks…");
    expect(names()).not.toContain("Review");
  });

  test("of summaries only: no progress, no assigning; and refusals are said", () => {
    pickRows("Plan", "Build");
    rowMenu("Plan");
    expect(menuLabels()).not.toContain("Set progress");
    expect(menuLabels()).not.toContain("Assign");
    choose("Milestones", "Make them milestones");
    expect(lastToast()).toBe("A summary's progress comes from its tasks.");
  });
});

describe("a link's menu", () => {
  const key = () => `${id("Do the work")}>${id("Review")}`;

  test("changes its type, opens its lag, or removes it", () => {
    linkMenu(10, 10, key());
    expect(state.plan.link).toBe(key());
    expect($(".pop__group").textContent).toBe("“Do the work” → “Review”");
    expect(entry("Lag or lead…").textContent).toContain("+5d");
    choose("Type", "Finish to start (FS)");
    expect(task("Review").links[0]!.type).toBe("FS");
    linkMenu(10, 10, key());
    choose("Lag or lead…");
    expect(dialog().textContent).toContain("Task dependency");
    click(dialogButton("Cancel"));
    linkMenu(10, 10, key());
    choose("Remove dependency");
    expect(task("Review").links).toEqual([]);
    linkMenu(10, 10, key());
    expect($$(".pop").length).toBe(0);
    linkMenu(10, 10, `${id("Agree the scope")}>${id("Design")}`);
    expect(entry("Lag or lead…").textContent).toContain("None");
    closeMenu();
  });
});

describe("the empty sheet's menu", () => {
  test("new things at the end, paste, select all", () => {
    pickRows("Design");
    emptyMenu(10, 10);
    choose("New task");
    expect(names().at(-1)).toBe("New task");
    emptyMenu(10, 10);
    choose("New milestone");
    expect(task("New milestone").milestone).toBe(true);
    pickRows("Design");
    key("c", { ctrl: true }, $("#pl-grid"));
    emptyMenu(10, 10);
    choose("Paste at the end");
    expect(names().at(-1)).toBe("Design");
    emptyMenu(10, 10);
    choose("Select every task");
    expect(state.plan.selection.length).toBe(project().tasks.length);
  });

  test("zoom, today, the view switches and the views", () => {
    project().view.scale = "day";
    paint("planner");
    emptyMenu(10, 10);
    click(entry("Zoom"));
    expect(entry("Zoom in").disabled).toBe(true);
    choose("Zoom out");
    expect(project().view.scale).toBe("week");
    emptyMenu(10, 10);
    choose("Zoom", "Zoom in");
    expect(project().view.scale).toBe("day");
    emptyMenu(10, 10);
    choose("Zoom", "Month");
    emptyMenu(10, 10);
    click(entry("Zoom"));
    expect(entry("Zoom out").disabled).toBe(true);
    expect(entry("Month").classList.contains("on")).toBe(true);
    closeMenu();
    emptyMenu(10, 10);
    choose("Scroll to today");
    const critical = project().view.critical;
    emptyMenu(10, 10);
    choose("View", "Critical path");
    expect(project().view.critical).toBe(!critical);
    const links = project().view.links;
    emptyMenu(10, 10);
    choose("View", "Links");
    expect(project().view.links).toBe(!links);
    emptyMenu(10, 10);
    click(entry("View"));
    expect(entry("Baseline bars").disabled).toBe(true);
    closeMenu();
    key("Escape", {}, document.body);
    const details = state.plan.details;
    emptyMenu(10, 10);
    choose("View", "Details panel");
    expect(state.plan.details).toBe(!details);
    emptyMenu(10, 10);
    choose("View", "Fold all");
    expect(project().view.collapsed.length).toBe(2);
    emptyMenu(10, 10);
    choose("View", "Unfold all");
    expect(project().view.collapsed.length).toBe(0);
    emptyMenu(10, 10);
    choose("View", "Usage");
    expect(state.plan.tab).toBe("usage");
    state.plan.tab = "gantt";
    paint("planner");
    project().tasks.find((t) => t.name === "Design")!.baseline = { start: "2030-01-01", finish: "2030-01-02", duration: 1 } as never;
    const baseline = project().view.baseline;
    emptyMenu(10, 10);
    choose("View", "Baseline bars");
    expect(project().view.baseline).toBe(!baseline);
  });

  test("an empty plan cannot select all", () => {
    project().tasks = [];
    paint("planner");
    emptyMenu(10, 10);
    expect(entry("Select every task").disabled).toBe(true);
    closeMenu();
  });
});

describe("menus with no plan, and from the keyboard", () => {
  test("nothing opens with the planner shut", () => {
    const block = state.plan.blockId;
    state.plan.blockId = null;
    taskMenu(1, 1, "x");
    linkMenu(1, 1, "a>b");
    emptyMenu(1, 1);
    menuForPick();
    confirmRemove();
    expect($$(".pop").length).toBe(0);
    state.plan.blockId = block;
    taskMenu(1, 1, "missing");
    expect($$(".pop").length).toBe(0);
    pickRows();
    confirmRemove();
    expect($$("#modal-root .modal").length).toBe(0);
  });

  test("the picked row's menu opens beside it; a hidden pick gives the empty menu", () => {
    pickRows("Design");
    menuForPick();
    expect(menuLabels()[0]).toBe("Open details");
    closeMenu();
    project().view.collapsed = [id("Plan")];
    paint("planner");
    state.plan.selection = [id("Design")];
    menuForPick();
    expect(menuLabels()).toContain("New task");
    closeMenu();
  });
});

function click(el: Element): void {
  el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
}
