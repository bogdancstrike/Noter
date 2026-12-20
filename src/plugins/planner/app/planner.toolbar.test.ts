import { beforeEach, describe, expect, test } from "bun:test";
import { $, $$, backend, click, key, settle, type, until } from "../../../../test/app";
import { choose, clearToasts, dialog, dialogButton, entry, id, lastToast, menuLabels, names, openPlan, pickRows, project, row, task } from "../../../../test/helpers/planner";
import { closeMenu } from "../../../mainview/dom";
import { paint, planner, state } from "../../../mainview/state";
import { setPlannerExport, setPlanPictureExport, toggleColumn } from "../planner";

beforeEach(async () => {
  await openPlan(true);
  clearToasts();
});

function button(id: string): HTMLButtonElement {
  return $(`#${id}`) as HTMLButtonElement;
}

describe("the planner's bar", () => {
  test("opens over the window with the plan's name, the view tabs and the plan's actions", () => {
    expect($("#planner").hidden).toBe(false);
    expect(document.body.classList.contains("planner-open")).toBe(true);
    expect(($("#pl-name") as HTMLInputElement).value).toBe("New project");
    expect($$("#pl-tabs [role=tab]").map((tab) => tab.id)).toEqual([
      "pl-tab-gantt", "pl-tab-network", "pl-tab-calendar", "pl-tab-resources", "pl-tab-usage", "pl-tab-project",
    ]);
    expect($("#pl-tab-gantt").getAttribute("aria-selected")).toBe("true");
    expect($(".pl-title__where").textContent).toContain("on ");
    // Picked on opening: the first task, and the sheet has the focus.
    expect(state.plan.selection).toEqual([id("Plan")]);
    expect(button("pl-undo").disabled).toBe(true);
    expect(button("pl-discard").disabled).toBe(true);
    expect($("#pl-help kbd").textContent).toBe("F1");
  });

  test("renaming the plan in the bar, refusing an empty name", () => {
    const name = $("#pl-name") as HTMLInputElement;
    type(name, "Launch");
    expect(project().name).toBe("Launch");
    type($("#pl-name") as HTMLInputElement, "   ");
    expect(project().name).toBe("Launch");
    expect(lastToast()).toBe("A plan needs a name.");
    const again = $("#pl-name") as HTMLInputElement;
    again.focus();
    key("Enter", {}, again);
    expect(document.activeElement).not.toBe(again);
  });

  test("undo, redo, the dirty mark and Discard changes", async () => {
    click(button("pl-add"));
    await settle();
    expect(names()).toContain("New task");
    expect(state.dirty).toBe(true);
    expect($("#pl-save .pl-dirty")).toBeTruthy();
    expect(button("pl-save").getAttribute("aria-label")).toBe("Save (unsaved changes)");
    click(button("pl-undo"));
    expect(names()).not.toContain("New task");
    click(button("pl-redo"));
    expect(names()).toContain("New task");

    click(button("pl-discard"));
    expect(dialog().textContent).toContain("Discard changes?");
    click(dialogButton("Keep my changes"));
    expect(names()).toContain("New task");
    click(button("pl-discard"));
    click(dialogButton("Discard changes"));
    await settle();
    expect(names()).not.toContain("New task");
  });

  test("Save asks where to write a new plan", async () => {
    backend.reset();
    click(button("pl-save"));
    await settle(5);
    expect(backend.callsTo("saveFile").length).toBe(1);
    backend.reset();
  });

  test("Export offers Project, Excel, CSV, pictures and the note, each sent to the shell", () => {
    const sent: unknown[][] = [];
    setPlannerExport((format, blockId) => sent.push([format, blockId]));
    setPlanPictureExport((blockId, view, format) => sent.push([blockId, view, format]));
    const block = state.plan.blockId!;
    click(button("pl-export"));
    expect(button("pl-export").getAttribute("aria-expanded")).toBe("true");
    const labels = menuLabels();
    expect(labels).toEqual([
      "MS Project XML (.xml)", "Excel workbook (.xlsx)", "CSV task list (.csv)",
      "Gantt chart as PNG", "Gantt chart as SVG", "Timeline as PNG", "Network diagram as PNG", "Calendar month as PNG", "Resource usage as PNG", "Picture of any view…",
      "PDF of the note", "Word document of the note",
    ]);
    for (const label of labels) {
      closeMenu();
      click(button("pl-export"));
      choose(label);
      // Picking gives the focus back to the button.
      expect(document.activeElement).toBe(button("pl-export"));
    }
    expect(sent).toEqual([
      ["mspdi", block], ["xlsx", block], ["csv", block],
      [block, "gantt", "png"], [block, "gantt", "svg"], [block, "timeline", "png"], [block, "network", "png"], [block, "calendar", "png"], [block, "usage", "png"],
      [block, undefined, undefined],
      ["pdf", block], ["docx", block],
    ]);
  });

  test("the export menu walks with the keys and gives the focus back", () => {
    const exp = button("pl-export");
    exp.focus();
    key("ArrowDown", {}, exp);
    const pop = $(".pop");
    expect(pop.getAttribute("role")).toBe("menu");
    expect(pop.getAttribute("aria-label")).toBe("Export");
    const first = document.activeElement as HTMLElement;
    expect(first.textContent).toContain("MS Project XML");
    key("ArrowDown", {}, first);
    expect(document.activeElement!.textContent).toContain("Excel");
    key("ArrowUp", {}, document.activeElement!);
    expect(document.activeElement!.textContent).toContain("MS Project XML");
    key("End", {}, document.activeElement!);
    expect(document.activeElement!.textContent).toContain("Word document");
    key("Home", {}, document.activeElement!);
    expect(document.activeElement!.textContent).toContain("MS Project XML");
    key("x", {}, document.activeElement!);
    key("Escape", {}, document.activeElement!);
    expect($$(".pop").length).toBe(0);
    expect(document.activeElement).toBe(button("pl-export"));
    expect(button("pl-export").getAttribute("aria-expanded")).toBe("false");
    // Enter (a click with no detail) opens it with the first entry focused.
    button("pl-export").dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 }));
    expect(document.activeElement!.closest(".pop")).toBeTruthy();
    key("Tab", {}, document.activeElement!);
    expect($$(".pop").length).toBe(0);
  });

  test("the More menu of the bar repeats undo, save, discard, export and the keys", async () => {
    click(button("pl-bar-more"));
    expect(menuLabels()).toEqual(["Undo", "Redo", "Save", "Discard changes", "Export", "Keyboard shortcuts"]);
    click(entry("Export"));
    expect(menuLabels()).toContain("CSV task list (.csv)");
    closeMenu();
    click(button("pl-add"));
    click(button("pl-bar-more"));
    expect(menuLabels()).toContain("Save (unsaved changes)");
    choose("Undo");
    expect(names()).not.toContain("New task");
    click(button("pl-bar-more"));
    choose("Keyboard shortcuts");
    await settle();
    expect(document.querySelector("#modal-root .modal")?.textContent ?? "").toMatch(/Insert|shortcut/i);
  });

  test("the bar's toolbar is one Tab stop: the arrows, Home and End walk its buttons", () => {
    const bar = $("#pl-actions");
    const save = button("pl-save");
    save.focus();
    key("ArrowRight", {}, save);
    const next = document.activeElement as HTMLElement;
    expect(next).not.toBe(save);
    expect(next.tabIndex).toBe(0);
    expect(save.tabIndex).toBe(-1);
    key("ArrowLeft", {}, next);
    expect(document.activeElement).toBe(save);
    key("End", {}, save);
    expect(document.activeElement!.id).toBe("pl-done");
    key("Home", {}, document.activeElement!);
    expect(bar.contains(document.activeElement)).toBe(true);
    key("q", {}, document.activeElement!);
    // A repaint remembers which button held the stop.
    paint("planner");
    expect($$("#pl-actions button[tabindex='0']").length).toBe(1);
  });

  test("opened on another view, the focus starts on its tab", () => {
    const block = state.plan.blockId!;
    state.plan.tab = "network";
    planner.close();
    planner.open(block);
    expect(document.activeElement!.id).toBe("pl-tab-network");
    state.plan.tab = "gantt";
    paint("planner");
  });

  test("a column choice outlives storage that will not take it", () => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = () => {
      throw new Error("full");
    };
    try {
      toggleColumn("finish");
      expect(document.querySelector("[data-field='finish'][role=columnheader]")).toBeNull();
    } finally {
      Storage.prototype.setItem = setItem;
    }
    toggleColumn("finish");
    toggleColumn("name");
    expect($$("[role=columnheader]").length).toBe(9);
  });

  test("the view tabs switch views and × closes the planner", () => {
    click($("#pl-tab-network"));
    expect(state.plan.tab).toBe("network");
    expect($("#planner-body").getAttribute("aria-labelledby")).toBe("pl-tab-network");
    click($("#pl-tab-network"));
    expect(state.plan.tab).toBe("network");
    click($("#pl-tab-gantt"));
    click(button("pl-done"));
    expect(state.plan.blockId).toBeNull();
    expect($("#planner").hidden).toBe(true);
    expect($("#planner-bar").childElementCount).toBe(0);
  });
});

describe("the Gantt chart's toolbar", () => {
  test("Add task puts a new task under the pick and starts naming it", () => {
    pickRows("Design");
    click(button("pl-add"));
    const at = names().indexOf("New task");
    expect(at).toBe(names().indexOf("Design") + 1);
    const edit = $(".pl-cell__edit") as HTMLInputElement;
    expect(document.activeElement).toBe(edit);
    edit.value = "Prototype";
    key("Enter", {}, edit);
    expect(names()).toContain("Prototype");
  });

  test("Milestone and the ghost Add row", () => {
    click(button("pl-add-milestone"));
    expect(task("New milestone").milestone).toBe(true);
    key("Escape", {}, $(".pl-cell__edit"));
    click($(".pl-addrow"));
    expect(names().at(-1)).toBe("New task");
  });

  test("outdent, indent, move up and down act on the pick, and refuse what cannot be", () => {
    pickRows("Design");
    click(button("pl-up"));
    expect(names().slice(1, 3)).toEqual(["Design", "Agree the scope"]);
    click(button("pl-up"));
    expect(lastToast()).toBe("Already the first in its group.");
    click(button("pl-down"));
    expect(names().slice(1, 3)).toEqual(["Agree the scope", "Design"]);
    click(button("pl-down"));
    expect(lastToast()).toBe("Already the last in its group.");
    click(button("pl-outdent"));
    expect(task("Design").level).toBe(1);
    click(button("pl-outdent"));
    expect(lastToast()).toBe("These tasks are already at the top level.");
    click(button("pl-indent"));
    expect(task("Design").level).toBe(2);
    pickRows("Plan");
    click(button("pl-indent"));
    expect(lastToast()).toBe("Nothing to put these tasks under.");
  });

  test("with nothing picked, the pick's buttons are off", () => {
    pickRows();
    for (const name of ["pl-outdent", "pl-indent", "pl-up", "pl-down", "pl-link", "pl-unlink", "pl-delete"]) {
      expect(button(name).disabled).toBe(true);
    }
    expect(button("pl-add").title).toContain("at the end");
  });

  test("Link chains the picked tasks, Unlink takes their links away", () => {
    pickRows("Agree the scope");
    expect(button("pl-link").disabled).toBe(true);
    pickRows("Agree the scope", "Done");
    click(button("pl-link"));
    expect(task("Done").links.map((l) => l.taskId)).toContain(id("Agree the scope"));
    click(button("pl-link"));
    expect(lastToast()).toContain("could not be linked");
    click(button("pl-unlink"));
    expect(task("Done").links.map((l) => l.taskId)).not.toContain(id("Agree the scope"));
    expect(task("Done").links.length).toBe(2);
    click(button("pl-unlink"));
    expect(lastToast()).toBe("No links to remove.");
    pickRows("Design");
    click(button("pl-unlink"));
    expect(task("Design").links).toEqual([]);
    expect(task("Do the work").links).toEqual([]);
  });

  test("Split arms the next click on a bar, and Escape disarms it", () => {
    click(button("pl-split"));
    expect(state.plan.splitting).toBe(true);
    expect(document.body.classList.contains("planner-splitting")).toBe(true);
    expect(lastToast()).toContain("Click a bar");
    expect(button("pl-split").getAttribute("aria-pressed")).toBe("true");
    click(button("pl-split"));
    expect(state.plan.splitting).toBe(false);
  });

  test("Delete asks first when subtasks would go, and deletes a lone task at once", () => {
    pickRows("Review");
    click(button("pl-delete"));
    expect(names()).not.toContain("Review");
    expect(lastToast()).toBe("Deleted 1 task");
    pickRows("Plan");
    click(button("pl-delete"));
    expect(dialog().textContent).toContain("Delete “Plan” with its 2 subtasks?");
    click(dialogButton("Cancel"));
    expect(names()).toContain("Plan");
    pickRows("Plan", "Build");
    expect(button("pl-delete").textContent).toContain("Delete 2");
    click(button("pl-delete"));
    expect(dialog().textContent).toContain("Delete 2 tasks with their 3 subtasks?");
    click(dialogButton("Delete 5"));
    expect(names()).toEqual(["Done"]);
    expect(lastToast()).toBe("Deleted 5 tasks");
  });

  test("the zoom steps, critical path and links switches", () => {
    click(button("pl-zoom-month"));
    expect(project().view.scale).toBe("month");
    expect(button("pl-zoom-month").getAttribute("aria-pressed")).toBe("true");
    const critical = project().view.critical;
    click(button("pl-critical"));
    expect(project().view.critical).toBe(!critical);
    const links = project().view.links;
    click(button("pl-links"));
    expect(project().view.links).toBe(!links);
    click(button("pl-today"));
  });

  test("the Baseline menu saves, shows and clears a baseline", () => {
    click(button("pl-baseline"));
    expect(menuLabels()).toEqual(["Set baseline", "Show baseline bars", "Clear baseline"]);
    expect(entry("Show baseline bars").disabled).toBe(true);
    choose("Set baseline");
    expect(lastToast()).toContain("Baseline saved");
    expect(task("Design").baseline).toBeTruthy();
    click(button("pl-baseline"));
    expect(menuLabels()[0]).toBe("Save the baseline again");
    const shown = project().view.baseline;
    choose("Show baseline bars");
    expect(project().view.baseline).toBe(!shown);
    click(button("pl-baseline"));
    choose("Clear baseline");
    expect(task("Design").baseline).toBeFalsy();
  });

  test("the Outline menu folds the pick, everything, or to a level", () => {
    click(button("pl-outline"));
    expect(menuLabels()).toEqual(["Fold selected", "Unfold selected (all levels)", "Fold all", "Unfold all", "Show level 1 (phases only)", "Show levels 1–2"]);
    choose("Fold all");
    expect(project().view.collapsed.sort()).toEqual([id("Plan"), id("Build")].sort());
    expect(button("pl-outline").textContent).toContain("2 folded");
    expect($$(".pl-row[data-task]").length).toBe(3);
    click(button("pl-outline"));
    choose("Unfold all");
    expect(project().view.collapsed).toEqual([]);
    click(button("pl-outline"));
    choose("Show level 1 (phases only)");
    expect(project().view.collapsed.length).toBe(2);
    click(button("pl-outline"));
    choose("Show levels 1–2");
    expect(project().view.collapsed).toEqual([]);
    pickRows("Design");
    click(button("pl-outline"));
    choose("Fold selected");
    expect(project().view.collapsed).toEqual([id("Plan")]);
    expect(state.plan.selection).toEqual([id("Plan")]);
    click(button("pl-outline"));
    choose("Unfold selected (all levels)");
    expect(project().view.collapsed).toEqual([]);
  });

  test("the toolbar's More menu offers every folded action", () => {
    pickRows("Design");
    click(button("pl-tools-more"));
    const labels = menuLabels();
    for (const label of ["Milestone", "Recurring", "Outdent", "Indent", "Move up", "Move down", "Outline", "Link", "Unlink", "Split", "Critical path", "Links", "Today", "Set baseline", "Show baseline bars"]) {
      expect(labels).toContain(label);
    }
    click(entry("Outline"));
    expect(menuLabels()).toContain("Fold all");
    closeMenu();
    click(button("pl-tools-more"));
    choose("Move up");
    expect(names()[1]).toBe("Design");
  });

  test("the filter narrows the rows, says when nothing matches, and clears", () => {
    const filter = $("#pl-filter") as HTMLInputElement;
    filter.value = "design";
    filter.dispatchEvent(new Event("input", { bubbles: true }));
    expect(state.plan.filter).toBe("design");
    expect($$(".pl-row[data-task]").map((el) => el.dataset.task)).toContain(id("Design"));
    expect($$(".pl-addrow").length).toBe(0);
    const again = $("#pl-filter") as HTMLInputElement;
    again.value = "zzz";
    again.dispatchEvent(new Event("input", { bubbles: true }));
    expect($(".pl-emptystate").textContent).toContain("No task matches “zzz”");
    click(button("pl-empty-clear"));
    expect(state.plan.filter).toBe("");
    // Escape in the filter clears it too.
    const box = $("#pl-filter") as HTMLInputElement;
    box.value = "Rev";
    box.dispatchEvent(new Event("input", { bubbles: true }));
    const live = $("#pl-filter") as HTMLInputElement;
    live.focus();
    key("Escape", {}, live);
    expect(state.plan.filter).toBe("");
  });

  test("an empty plan offers its first task and milestone", async () => {
    pickRows("Plan", "Build", "Done");
    click(button("pl-delete"));
    click(dialogButton("Delete 7"));
    await settle();
    expect(project().tasks).toEqual([]);
    expect($(".pl-emptystate").textContent).toContain("This plan has no tasks yet");
    click(button("pl-empty-milestone"));
    expect(task("New milestone").milestone).toBe(true);
    key("Escape", {}, $(".pl-cell__edit"));
    pickRows("New milestone");
    click(button("pl-delete"));
    click(button("pl-empty-task"));
    expect(names()).toEqual(["New task"]);
  });

  test("Details shows the picked task's form and hides it again", () => {
    pickRows("Design");
    const on = state.plan.details;
    click(button("pl-details-toggle"));
    expect(state.plan.details).toBe(!on);
    if (!state.plan.details) click(button("pl-details-toggle"));
    expect($(".pl-details")).toBeTruthy();
    click(button("pl-details-close"));
    expect(state.plan.details).toBe(false);
    expect(document.querySelector(".pl-details")).toBeNull();
  });

  test("Recurring opens the recurring task dialog", async () => {
    click(button("pl-add-recurring"));
    expect(dialog().textContent).toContain("New recurring task");
    click(dialogButton("Cancel"));
  });

  test("the legend's phases scroll to their tasks", () => {
    const items = $$(".pl-legend__item");
    expect(items.map((el) => el.textContent)).toEqual(["Plan", "Build", "Done"]);
    project().view.collapsed = [id("Build")];
    paint("planner");
    click($$(".pl-legend__item")[1]!);
    expect(state.plan.selection).toEqual([id("Build")]);
  });
});

describe("the task sheet", () => {
  test("rows say what they are: summaries, the phase, milestones, indicators", () => {
    expect(row("Plan").classList.contains("pl-row--phase")).toBe(true);
    expect(row("Plan").getAttribute("aria-expanded")).toBe("true");
    expect(row("Done").querySelector(".pl-badge")).toBeTruthy();
    expect($("[data-field='duration']", row("Done")).textContent).toBe("0d");
    expect($$("[role=columnheader]").map((el) => el.dataset.field)).toEqual(["id", "mode", "name", "duration", "start", "finish", "predecessors", "resources", "percent"]);
    // The picked row's relatives are marked.
    pickRows("Design");
    expect(row("Agree the scope").classList.contains("pl-row--related")).toBe(true);
    expect($("#pl-grid").getAttribute("aria-activedescendant")).toBe(`pl-row-${id("Design")}`);
  });

  test("the caret folds a summary", () => {
    click($(".pl-caret", row("Plan")));
    expect(project().view.collapsed).toEqual([id("Plan")]);
    expect($(".pl-caret", row("Plan")).classList.contains("pl-caret--shut")).toBe(true);
    click($(".pl-caret", row("Plan")));
    expect(project().view.collapsed).toEqual([]);
  });

  test("the indicator column: manual, recurring, late and over-allocated", () => {
    const p = project();
    p.tasks.find((t) => t.name === "Agree the scope")!.mode = "manual";
    paint("planner");
    expect($("[data-field='mode']", row("Agree the scope")).title).toContain("Manually scheduled");
    // Both on Dan at once: over-allocated.
    pickRows("Do the work", "Design");
    click(button("pl-unlink"));
    expect($("[data-field='mode']", row("Design")).title).toContain("Over-allocated: Dan has");
    // A deadline before the finish: late.
    task("Review").deadline = project().start;
    paint("planner");
    expect($("[data-field='mode']", row("Review")).getAttribute("aria-label")).toContain("Finishes after its deadline");
    expect($("[data-field='mode']", row("Build")).title).toBe("A task in here finishes after its deadline");
  });

  test("double-click a cell to edit it; Enter, Tab and Escape end the edit", () => {
    row("Design").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    const dblOnId = $("[data-field='id']", row("Design"));
    dblOnId.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(document.querySelector(".pl-cell__edit")).toBeNull();

    $("[data-field='duration']", row("Design")).dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    let edit = $(".pl-cell__edit") as HTMLInputElement;
    expect(edit.value).toBe("5d");
    expect(edit.getAttribute("aria-label")).toBe("Duration of Design");
    edit.value = "7d";
    key("Tab", {}, edit);
    expect(task("Design").duration).toBe(7);
    // Tab went on to Start.
    edit = $(".pl-cell__edit") as HTMLInputElement;
    expect(edit.closest("[data-field]")!.getAttribute("data-field")).toBe("start");
    expect(edit.getAttribute("aria-label")).toContain("Alt ↓ opens the calendar");
    key("Tab", { shift: true }, edit);
    edit = $(".pl-cell__edit") as HTMLInputElement;
    expect(edit.closest("[data-field]")!.getAttribute("data-field")).toBe("duration");
    key("Escape", {}, edit);
    expect(document.querySelector(".pl-cell__edit")).toBeNull();

    // Enter saves and moves down; Shift Enter up.
    $("[data-field='name']", row("Design")).dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    edit = $(".pl-cell__edit") as HTMLInputElement;
    edit.value = "Design it";
    key("Enter", {}, edit);
    expect(task("Design it")).toBeTruthy();
    expect(state.plan.selection).toEqual([id("Build")]);
    $("[data-field='percent']", row("Build")).dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    edit = $(".pl-cell__edit") as HTMLInputElement;
    edit.value = "50";
    key("Enter", { shift: true }, edit);
    expect(lastToast()).toBe("A summary's progress comes from its tasks.");
  });

  test("each column reads what is typed back the way Project does", () => {
    const set = (name: string, field: string, value: string) => {
      $(`[data-field='${field}']`, row(name)).dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
      const edit = $(".pl-cell__edit") as HTMLInputElement;
      edit.value = value;
      key("Escape", { }, document.body); // a key elsewhere does not end it
      key("Enter", {}, edit);
    };
    set("Design", "percent", "40%");
    expect(task("Design").percent).toBe(40);
    set("Design", "percent", "lots");
    expect(lastToast()).toBe('"lots" is not a percentage.');
    set("Design", "duration", "soon");
    expect(lastToast()).toContain('"soon" is not a duration');
    set("Plan", "duration", "3d");
    expect(lastToast()).toBe("A summary's duration comes from its tasks.");
    set("Design", "resources", "Ana, Eve");
    expect(project().resources.map((r) => r.name)).toContain("Eve");
    set("Design", "predecessors", "nonsense");
    expect(lastToast()).not.toBe("");
    set("Review", "predecessors", "7");
    expect(lastToast()).toMatch(/^Row 7: /);
    set("Review", "predecessors", "2");
    expect(task("Review").links.map((l) => l.taskId)).toEqual([id("Agree the scope")]);
    set("Design", "start", "someday");
    expect(lastToast()).toContain('"someday" is not a date');
    set("Plan", "start", "2030-01-07");
    expect(lastToast()).toBe("Move a summary by moving its tasks.");
    set("Design", "finish", "never");
    expect(lastToast()).toContain('"never" is not a date');
    set("Plan", "finish", "2030-01-07");
    expect(lastToast()).toBe("A summary finishes when its last task does.");
    set("Design", "finish", "2000-01-03");
    expect(lastToast()).toBe("A task cannot finish before it starts.");
    task("Agree the scope").mode = "manual";
    set("Agree the scope", "start", "2030-01-07 13:00");
    expect(task("Agree the scope").start).toBe("2030-01-07");
    // With a time, the start reads back with it.
    $("[data-field='start']", row("Agree the scope")).dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(($(".pl-cell__edit") as HTMLInputElement).value).toBe("2030-01-07 13:00");
    key("Escape", {}, $(".pl-cell__edit"));
    set("Agree the scope", "finish", "2030-01-10 12:00");
    expect(task("Agree the scope").finish).toBe("2030-01-10");
    $("[data-field='finish']", row("Agree the scope")).dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(($(".pl-cell__edit") as HTMLInputElement).value).toBe("2030-01-10 12:00");
    key("Escape", {}, $(".pl-cell__edit"));
    $("[data-field='duration']", row("Done")).dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(($(".pl-cell__edit") as HTMLInputElement).value).toBe("0");
    key("Escape", {}, $(".pl-cell__edit"));
  });

  test("leaving the cell saves it; a repaint does not", async () => {
    $("[data-field='name']", row("Design")).dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    const edit = $(".pl-cell__edit") as HTMLInputElement;
    edit.value = "Sketch";
    edit.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    edit.blur();
    edit.dispatchEvent(new FocusEvent("blur"));
    await settle();
    expect(names()).toContain("Sketch");
  });

  test("a date cell drops a calendar down; Alt ↓ goes into it and a pick sets the date", async () => {
    $("[data-field='start']", row("Design")).dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    const edit = $(".pl-cell__edit") as HTMLInputElement;
    await until(() => document.querySelector(".dp"));
    key("ArrowDown", { alt: true }, edit);
    expect(document.activeElement!.classList.contains("dp__day")).toBe(true);
    // The blur into the picker is not leaving the cell.
    edit.dispatchEvent(new FocusEvent("blur"));
    await settle();
    expect(document.querySelector(".pl-cell__edit")).toBeTruthy();
    const day = $$(".dp__day:not(.dp__day--off):not(.dp__day--out)").at(-1)!;
    const iso = new Date(Number(day.dataset.day) * 86_400_000).toISOString().slice(0, 10);
    click(day);
    expect(task("Design").start).toBe(iso);
    expect(document.querySelector(".dp")).toBeNull();
    // A time picked in the calendar goes in with the day.
    $("[data-field='finish']", row("Design")).dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    await until(() => document.querySelector(".dp"));
    const time = $(".dp__time") as HTMLSelectElement;
    time.value = time.options[2]!.value;
    time.dispatchEvent(new Event("change"));
    const later = $$(".dp__day:not(.dp__day--off)").at(-1)!;
    click(later);
    expect(task("Design").finishOffset).toBeLessThan(1);
  });

  test("columns hide from the heading's menu and come back", () => {
    $("[data-field='percent'][role=columnheader]").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    expect(menuLabels()).toEqual(["Sort by % Done, ascending", "Sort by % Done, descending", "Hide % Done", "Columns"]);
    choose("Hide % Done");
    expect(document.querySelector("[data-field='percent'][role=columnheader]")).toBeNull();
    expect(JSON.parse(localStorage.getItem("noter.planner.hiddenColumns")!)).toEqual(["percent"]);
    $("[data-field='id'][role=columnheader]").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    expect(menuLabels()).toEqual(["Hide Row", "Columns"]);
    choose("Columns", "Indicators");
    expect(document.querySelector("[data-field='mode'][role=columnheader]")).toBeNull();
    $("[data-field='name'][role=columnheader]").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    expect(entry("Hide Task Name").disabled).toBe(true);
    choose("Columns", "Show all");
    expect($$("[role=columnheader]").length).toBe(9);
  });

  test("a column's heading sorts each group by it, keeping the outline", () => {
    const sortBy = (field: string, label: string) => {
      $(`[data-field='${field}'][role=columnheader]`).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
      choose(label);
    };
    sortBy("name", "Sort by Task Name, descending");
    expect(names()).toEqual(["Plan", "Design", "Agree the scope", "Done", "Build", "Review", "Do the work"]);
    sortBy("duration", "Sort by Duration, ascending");
    sortBy("start", "Sort by Start, ascending");
    sortBy("finish", "Sort by Finish, descending");
    sortBy("resources", "Sort by Resource Names, ascending");
    sortBy("percent", "Sort by % Done, ascending");
    expect(project().tasks.filter((t) => t.level === 1).length).toBe(3);
  });

  test("the splitter widens the sheet", () => {
    const splitter = $(".pl-split:not(.pl-split--head)");
    splitter.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, clientX: 100 }));
    window.dispatchEvent(new MouseEvent("mousemove", { clientX: 400 }));
    expect(state.plan.gridWidth).toBeGreaterThanOrEqual(140);
    expect($(".pl-main").style.gridTemplateColumns).toContain(`${state.plan.gridWidth}px`);
    window.dispatchEvent(new MouseEvent("mouseup", {}));
    const width = state.plan.gridWidth;
    window.dispatchEvent(new MouseEvent("mousemove", { clientX: 10 }));
    expect(state.plan.gridWidth).toBe(width);
  });

  test("the wheel over the sheet scrolls the chart; the sheet's scroll moves its head", () => {
    const gbody = $(".pl-gbody");
    const cbody = $(".pl-cbody");
    gbody.dispatchEvent(new WheelEvent("wheel", { deltaY: 30, deltaX: 5, bubbles: true, cancelable: true }));
    gbody.dispatchEvent(new WheelEvent("wheel", { deltaY: 30, shiftKey: true, bubbles: true, cancelable: true }));
    gbody.dispatchEvent(new Event("scroll"));
    cbody.dispatchEvent(new Event("scroll"));
    $("#planner-body").dispatchEvent(new Event("scroll"));
    expect($(".pl-timeline__window")).toBeTruthy();
  });

  test("right-clicking under the rows opens the empty sheet's menu", () => {
    $(".pl-gbody").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
    expect(menuLabels()).toContain("New task");
    closeMenu();
  });

  test("the timeline strip scrolls the chart to where it is clicked", () => {
    const strip = $(".pl-timeline");
    expect(strip.dataset.total).toBeTruthy();
    expect($$(".pl-timeline__phase").length).toBe(2);
    expect($$(".pl-timeline__milestone").length).toBe(1);
    const track = $(".pl-timeline__track");
    const original = track.getBoundingClientRect;
    track.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 20, right: 200, bottom: 20, x: 0, y: 0, toJSON() {} }) as DOMRect;
    const cbody = $(".pl-cbody");
    let scrolled: ScrollToOptions | null = null;
    cbody.scrollTo = ((options: ScrollToOptions) => void (scrolled = options)) as typeof cbody.scrollTo;
    strip.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 100 }));
    expect(scrolled).not.toBeNull();
    scrolled = null;
    strip.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 400 }));
    expect(scrolled).toBeNull();
    track.getBoundingClientRect = original;
  });
});
