import { beforeEach, describe, expect, test } from "bun:test";
import { state as ui } from "../bridge";
import { $, $$, click, settle, type, until } from "../../../../test/app";
import { clearToasts, dialog, dialogButton, id, lastToast, names, openPlan, pickRows, project, task } from "../../../../test/helpers/planner";
import { closeMenu } from "../../../mainview/dom";
import { edit, paint, state } from "../../../mainview/state";
import { startEdit } from "../celledit";
import { exportPlanPicture } from "../planner";
import { openDetails, revealTask, scrollToToday } from "../reveal";
import { saveBaseline, unlinkSelected } from "../plannerops";
import { closeDatePicker } from "../../../mainview/datepicker";

beforeEach(async () => {
  await openPlan(true);
  clearToasts();
  closeMenu();
  closeDatePicker();
  document.getElementById("modal-root")!.innerHTML = "";
});

function tab(name: string): void {
  click($(`#pl-tab-${name}`));
}

/** Chooses or types a value as a person does: the control has the focus first. */
function change(el: Element, value: string): void {
  (el as HTMLInputElement).focus();
  type(el as HTMLInputElement, value);
}

describe("the network diagram and the calendar", () => {
  test("the network picks a box on click and shows it in the Gantt chart on double-click", () => {
    tab("network");
    expect($(".pl-paper").getAttribute("aria-label")).toContain("Network diagram of New project");
    const box = $(`.pl-paper [data-task="${id("Design")}"]`);
    box.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(ui.plan.selection).toEqual([id("Design")]);
    $(".pl-paper").dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(ui.plan.selection).toEqual([]);
    $(".pl-paper").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(ui.plan.tab).toBe("network");
    $(`.pl-paper [data-task="${id("Review")}"]`).dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(ui.plan.tab).toBe("gantt");
    expect(ui.plan.selection).toEqual([id("Review")]);
    tab("network");
    const on = project().view.critical;
    click($("#pl-critical"));
    expect(project().view.critical).toBe(!on);
  });

  test("the calendar steps through months and picks the tasks in it", () => {
    tab("calendar");
    const title = () => $(".pl-month").textContent;
    const first = title();
    click($("#pl-month-next"));
    expect(title()).not.toBe(first);
    expect(ui.plan.month).toBeTruthy();
    click($("#pl-month-prev"));
    click($("#pl-month-prev"));
    click($("#pl-month-today"));
    const hit = $(".pl-paper [data-task]");
    hit.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(ui.plan.selection).toEqual([hit.getAttribute("data-task")!]);
    $(".pl-paper").dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(ui.plan.selection).toEqual([]);
    $(".pl-paper").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(ui.plan.tab).toBe("calendar");
    const again = $(".pl-paper [data-task]");
    again.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(ui.plan.tab).toBe("gantt");
  });
});

describe("the resource sheet and usage", () => {
  test("adds, renames, retypes and removes resources, and shows their load", () => {
    tab("resources");
    const rows = () => $$(".pl-table tbody tr");
    expect(rows().length).toBe(2);
    click($("#pl-add-resource"));
    expect(project().resources.map((r) => r.name)).toEqual(["Ana", "Dan", "Resource 3"]);
    const res = project().resources[2]!;
    change($(`#pl-res-${res.id}-name`), "Eve ");
    expect(project().resources[2]!.name).toBe("Eve");
    change($(`#pl-res-${res.id}-name`), "  ");
    expect(lastToast()).toBe("A resource needs a name.");
    change($(`#pl-res-${res.id}-initials`), "E");
    change($(`#pl-res-${res.id}-group`), "Ops");
    change($(`#pl-res-${res.id}-units`), "50");
    expect(project().resources[2]).toMatchObject({ initials: "E", group: "Ops", maxUnits: 0.5 });
    change($("select", rows()[2]!), "material");
    expect(project().resources[2]!.type).toBe("material");
    expect(rows()[2]!.textContent).toContain("Not assigned");
    expect(rows()[0]!.textContent).toContain("Peak");
    // Dan on two tasks at once is over-allocated.
    task("Do the work").links = [];
    paint("modes");
    pickRows("Do the work");
    tab("resources");
    const dan = project().resources.find((r) => r.name === "Dan")!;
    change($(`#pl-res-${dan.id}-units`), "100");
    expect(rows().some((row) => row.classList.contains("pl-res--over"))).toBe(true);
    expect($(".pl-warn").textContent).toContain("Over-allocated");
    click($("button[aria-label^='Delete Eve']"));
    expect(project().resources.length).toBe(2);
    click($("button[aria-label^='Delete Ana']"));
    expect(project().tasks.some((t) => t.assignments.some((a) => a.resourceId !== dan.id))).toBe(false);
    click($("button[aria-label^='Delete Dan']"));
    expect($(".pl-empty").textContent).toContain("No resources yet");
  });

  test("usage lists each resource's hours by period, and its tasks lead to the chart", () => {
    tab("usage");
    expect($$(".pl-usage__resource").length).toBe(2);
    expect($(".pl-hint").textContent).toContain("Hours of work per");
    // Over-allocated cells are marked once two tasks overlap.
    ui.plan.selection = [id("Do the work")];
    unlinkSelected();
    expect($$(".pl-usage--over").length).toBeGreaterThan(0);
    click($("#pl-zoom-day"));
    expect(project().view.scale).toBe("day");
    const go = $$(".pl-linkish").find((b) => b.textContent!.includes("Review"))!;
    expect(go.textContent).toContain("[50%]");
    click(go);
    expect(ui.plan.tab).toBe("gantt");
    expect(ui.plan.selection).toEqual([id("Review")]);
    edit(() => {
      project().resources = [];
      for (const t of project().tasks) t.assignments = [];
    }, "modes");
    tab("usage");
    expect($(".pl-empty").textContent).toContain("No resources yet");
    expect($(".pl-hint").textContent).toContain("4 tasks have nobody on them");
  });
});

describe("the project and calendar sheet", () => {
  test("name, start and status date, and the statistics", () => {
    tab("project");
    change($("#pl-p-name"), "Moon");
    expect(project().name).toBe("Moon");
    change($("#pl-p-name"), " ");
    expect(lastToast()).toBe("A plan needs a name.");
    change($("#pl-p-start"), "2031-03-03");
    expect(project().start).toBe("2031-03-03");
    change($("#pl-p-start"), "nope");
    expect(lastToast()).toBe("Pick a start date.");
    change($("#pl-p-status"), "2031-03-10");
    expect(project().statusDate).toBe("2031-03-10");
    change($("#pl-p-status"), "");
    expect(project().statusDate).toBeNull();
    const stats = () => $$(".pl-stat").map((el) => el.textContent);
    expect(stats().some((s) => s!.startsWith("Tasks"))).toBe(true);
    // With a baseline: on time, then late.
    saveBaseline();
    tab("project");
    expect(stats()).toContain("VarianceOn time");
    edit(() => void (project().properties = [{ label: "Owner", value: "Ana" }]));
    click($("#pl-tab-gantt"));
    pickRows("Do the work");
    $("[data-field='duration']", $(`#pl-row-${id("Do the work")}`)).dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    const box = $(".pl-cell__edit") as HTMLInputElement;
    box.value = "15d";
    box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    tab("project");
    expect(stats().some((s) => /working days late/.test(s!))).toBe(true);
    expect(stats()).toContain("OwnerAna");
    task("Do the work").duration = 2;
    $("#pl-p-name").dispatchEvent(new Event("change"));
    change($("#pl-p-name"), "Moon 2");
    expect(stats().some((s) => /working days early/.test(s!))).toBe(true);
  });

  test("the status date's picker clears it", async () => {
    tab("project");
    change($("#pl-p-status"), "2031-03-10");
    click($("#pl-p-status").parentElement!.querySelector("button")!);
    await until(() => document.querySelector(".dp"));
    click($$(".dp button").find((b) => b.textContent === "Clear")!);
    expect(project().statusDate).toBeNull();
  });

  test("the scheduler, working days, hours and holidays of the plan's calendar", () => {
    tab("project");
    change($("#pl-p-engine"), "days");
    expect(project().scheduler).toBe("days");
    expect($(".pl-card:last-child .pl-muted").textContent).toContain("Whole days");
    change($("#pl-p-engine"), "time");
    const boxes = () => $$(".pl-days input") as HTMLInputElement[];
    const sat = boxes()[5]!;
    sat.checked = true;
    sat.dispatchEvent(new Event("change", { bubbles: true }));
    expect(project().calendar.workDays[6]).toBe(true);
    for (let i = 0; i < 7; i += 1) {
      const live = boxes()[i]!;
      live.checked = false;
      live.dispatchEvent(new Event("change", { bubbles: true }));
    }
    expect(lastToast()).toBe("At least one day of the week has to be worked.");
    change($("#pl-c-hours"), "30");
    expect(lastToast()).toBe("A working day is between 1 and 24 hours.");
    change($("#pl-c-hours"), "7");
    expect(project().calendar.hoursPerDay).toBe(7);
    change($("#pl-holiday"), "2031-12-25");
    expect(project().calendar.holidays).toEqual(["2031-12-25"]);
    change($("#pl-holiday"), "2031-12-25");
    expect(lastToast()).toBe("That day is already off.");
    change($("#pl-holiday"), "bad");
    expect(lastToast()).toBe("Pick a date first.");
    click($$(".pl-chip").find((b) => b.textContent!.includes("×"))!);
    expect(project().calendar.holidays).toEqual([]);
  });

  test("more calendars: copy, 24 hours, rename, give to a task, remove", () => {
    tab("project");
    const button = (text: string) => $$(".pl-card button").find((b) => b.textContent === text)!;
    click(button("+ Copy of this"));
    expect(project().calendars.map((c) => c.name)).toEqual(["Standard copy"]);
    expect(ui.plan.calendar).toBe("Standard copy");
    click(button("+ 24 hours"));
    click(button("+ 24 hours"));
    expect(project().calendars.map((c) => c.name)).toEqual(["Standard copy", "24 Hours", "24 Hours 2"]);
    click($$(".pl-chip").find((b) => b.textContent!.startsWith("Standard copy"))!);
    click(button("+ Copy of this"));
    expect(project().calendars.at(-1)!.name).toBe("Standard copy copy");
    click($$(".pl-chip").find((b) => b.textContent!.startsWith("Standard copy ·"))!);
    expect(($("#pl-c-name") as HTMLInputElement).value).toBe("Standard copy");
    task("Design").calendar = "Standard copy";
    change($("#pl-c-name"), "");
    expect(lastToast()).toBe("A calendar needs a name.");
    change($("#pl-c-name"), "24 Hours");
    expect(lastToast()).toBe("There is a calendar of that name already.");
    change($("#pl-c-name"), "Night shift");
    expect(task("Design").calendar).toBe("Night shift");
    expect(ui.plan.calendar).toBe("Night shift");
    // Its days off and hours are its own.
    change($("#pl-holiday"), "2031-01-01");
    expect(project().calendars.find((c) => c.name === "Night shift")!.holidays).toEqual(["2031-01-01"]);
    expect(project().calendar.holidays).toEqual([]);
    change($("#pl-c-hours"), "6");
    expect(project().calendars.find((c) => c.name === "Night shift")!.hoursPerDay).toBe(6);
    click(button("Remove"));
    expect(project().calendars.map((c) => c.name)).not.toContain("Night shift");
    expect(task("Design").calendar).toBe("");
    click($$(".pl-chip").find((b) => b.textContent!.includes("(the plan's)"))!);
    expect(ui.plan.calendar).toBe("");
    change($("#pl-c-name"), "Office");
    expect(project().calendar.name).toBe("Office");
  });
});

describe("the task form", () => {
  function open(name: string): void {
    openDetails(id(name));
  }

  test("shows a task's facts and edits its schedule", () => {
    open("Design");
    expect(document.activeElement!.id).toBe("pl-d-name");
    expect($(".pl-details__name").textContent).toBe("3Design");
    const facts = $$(".pl-fact").map((el) => el.textContent);
    expect(facts[0]).toMatch(/^WBS 1\.2$/);
    expect(facts).toContain("5 working days");
    change($("#pl-d-name"), "Draw");
    expect(task("Draw")).toBeTruthy();
    change($("#pl-d-mode"), "manual");
    expect(task("Draw").mode).toBe("manual");
    change($("#pl-d-mode"), "auto");
    expect(task("Draw").mode).toBe("auto");
    change($("#pl-d-duration"), "2w");
    expect(task("Draw").duration).toBe(10);
    change($("#pl-d-percent"), "30");
    expect(task("Draw").percent).toBe(30);
    change($("#pl-d-start"), "2031-05-05");
    expect(task("Draw").constraint).toMatchObject({ type: "snet", date: "2031-05-05" });
    change($("#pl-d-finish"), "2031-05-30");
    const milestone = $("#pl-d-milestone") as HTMLInputElement;
    milestone.checked = true;
    milestone.dispatchEvent(new Event("change", { bubbles: true }));
    expect(task("Draw")).toMatchObject({ milestone: true, duration: 0 });
    const back = $("#pl-d-milestone") as HTMLInputElement;
    back.checked = false;
    back.dispatchEvent(new Event("change", { bubbles: true }));
    expect(task("Draw")).toMatchObject({ milestone: false, duration: 1 });
    change($("#pl-d-notes"), "Ask Ana first");
    expect(task("Draw").notes).toBe("Ask Ana first");
    click($$(".pl-swatch").find((b) => b.getAttribute("aria-label") === "Teal")!);
    expect(task("Draw").color).toBe("#0b6e8a");
    expect($(".pl-swatch--on").getAttribute("aria-label")).toBe("Teal");
    click($(".pl-swatch--auto"));
    expect(task("Draw").color).toBe("");
  });

  test("a summary's dates and progress come from its tasks", () => {
    open("Plan");
    expect(($("#pl-d-duration") as HTMLInputElement).disabled).toBe(true);
    expect(($("#pl-d-percent") as HTMLInputElement).disabled).toBe(true);
    expect($$(".pl-fact").map((f) => f.textContent)).toContain("Summary");
    expect(document.querySelector("#pl-d-split")).toBeNull();
    open("Done");
    expect($$(".pl-fact").map((f) => f.textContent)).toContain("Milestone");
    expect($(".pl-details").textContent).toContain("Nothing waits on this task.");
  });

  test("predecessors: change which, the kind, the lag; add and remove", () => {
    open("Review");
    const row = $(".pl-linkrow");
    const [which, kind] = $$("select", row) as HTMLSelectElement[];
    expect(kind!.value).toBe("SS");
    change(kind!, "FS");
    expect(task("Review").links[0]!.type).toBe("FS");
    change($(".pl-lag"), "-1d");
    expect(task("Review").links[0]!.lag).toBe(-1);
    expect(($(".pl-lag") as HTMLInputElement).value).toBe("-1d");
    change($(".pl-lag"), "whenever");
    expect(lastToast()).toBe('"whenever" is not a lag. Try 2d, 4h or -1d.');
    change($("select", $(".pl-linkrow")), id("Design"));
    expect(task("Review").links[0]!.taskId).toBe(id("Design"));
    // Already linked to that one, or its own summary: refused.
    change($("#pl-d-addpred"), id("Agree the scope"));
    expect(task("Review").links.map((l) => l.taskId)).toEqual([id("Design"), id("Agree the scope")]);
    change($("select", $(".pl-linkrow")), id("Agree the scope"));
    expect(lastToast()).toBe("Those two are already linked.");
    change($("select", $(".pl-linkrow")), id("Build"));
    expect(lastToast()).toBe("A task cannot follow itself or its own summary.");
    change($("#pl-d-addpred"), "");
    click($("button[aria-label='Remove this link']"));
    expect(task("Review").links.length).toBe(1);
  });

  test("successors lead to their task", () => {
    open("Design");
    const chip = $$(".pl-chip").find((b) => b.textContent!.includes("Do the work"))!;
    click(chip);
    expect(ui.plan.selection).toEqual([id("Do the work")]);
  });

  test("resources: units, take off, assign by name", () => {
    open("Review");
    const units = $("input[aria-label='Ana: units, % of full time']");
    change(units, "75");
    expect(task("Review").assignments[0]!.units).toBe(0.75);
    change($("#pl-d-addres"), "");
    change($("#pl-d-addres"), "Dan");
    expect(task("Review").assignments.length).toBe(2);
    click($("button[aria-label='Take Ana off the task']"));
    expect(task("Review").assignments.length).toBe(1);
    click($("button[aria-label='Take Dan off the task']"));
    change($("#pl-d-addres"), "Zed");
    expect(project().resources.map((r) => r.name)).toContain("Zed");
  });

  test("constraint, its date, and a deadline", async () => {
    open("Design");
    change($("#pl-d-constraint"), "mso");
    expect(task("Design").constraint.type).toBe("mso");
    expect(task("Design").constraint.date).toBe(task("Design").start);
    change($("#pl-d-cdate"), "2031-02-03");
    expect(task("Design").constraint.date).toBe("2031-02-03");
    change($("#pl-d-cdate"), "nah");
    expect(lastToast()).toBe("Pick a date for the constraint.");
    change($("#pl-d-constraint"), "alap");
    expect(task("Design").constraint).toEqual({ type: "alap", date: null });
    expect(document.querySelector("#pl-d-cdate")).toBeNull();
    change($("#pl-d-deadline"), project().start);
    expect(task("Design").deadline).toBe(project().start);
    expect($$(".pl-fact").map((f) => f.textContent)).toContain("Deadline missed");
    expect($(".pl-details").textContent).toContain("Deadline (missed)");
    change($("#pl-d-deadline"), "later");
    expect(lastToast()).toBe("Pick a date for the deadline, or clear it.");
    click($("#pl-d-deadline").parentElement!.querySelector("button")!);
    await until(() => document.querySelector(".dp"));
    click($$(".dp button").find((b) => b.textContent === "Clear")!);
    expect(task("Design").deadline).toBeNull();
    change($("#pl-d-deadline"), "2040-01-02");
    change($("#pl-d-deadline"), "");
    expect(task("Design").deadline).toBeNull();
  });

  test("splits: one in the middle, then edited and joined up again", () => {
    open("Do the work");
    click($("#pl-d-split"));
    expect(task("Do the work").splits).toEqual([{ at: 5, gap: 1 }]);
    const [after, pause] = $$("input[aria-label^='Split 1']") as HTMLInputElement[];
    expect(after!.value).toBe("5d");
    change(after!, "3d");
    expect(task("Do the work").splits[0]!.at).toBe(3);
    change($("input[aria-label='Split 1: after this much work']"), "30d");
    expect(lastToast()).toBe("A split has to fall inside the task's work.");
    change($("input[aria-label='Split 1: after this much work']"), "x");
    expect(lastToast()).toBe('"x" is not a duration.');
    change($("input[aria-label='Split 1: paused for']"), "2d");
    expect(task("Do the work").splits[0]!.gap).toBe(2);
    change($("input[aria-label='Split 1: paused for']"), "y");
    change($("input[aria-label='Split 1: paused for']"), "0");
    expect(task("Do the work").splits).toEqual([]);
    click($("#pl-d-split"));
    click($("button[aria-label='Join the task up again here']"));
    expect(task("Do the work").splits).toEqual([]);
    void pause;
  });

  test("a task calendar, with time scheduling and more than one calendar", () => {
    project().calendars = [{ name: "Night", workDays: [true, true, true, true, true, true, true], holidays: [], hoursPerDay: 8 }];
    open("Design");
    change($("#pl-d-calendar"), "Night");
    expect(task("Design").calendar).toBe("Night");
  });

  test("the baseline and slack show among the facts", () => {
    saveBaseline();
    open("Review");
    expect($$(".pl-fact").some((f) => f.textContent!.startsWith("Baseline "))).toBe(true);
    expect($$(".pl-fact").some((f) => /^(Slack |Critical)/.test(f.textContent!))).toBe(true);
  });
});

/** How many tasks are inside a summary. */
function children(name: string): number {
  const tasks = project().tasks;
  const at = tasks.findIndex((t) => t.name === name);
  let n = 0;
  for (let i = at + 1; i < tasks.length && tasks[i]!.level > tasks[at]!.level; i += 1) n += 1;
  return n;
}

describe("recurring tasks", () => {
  test("a new recurring task, weekly, then monthly, by count and by date", async () => {
    click($("#pl-add-recurring"));
    const d = dialog();
    expect(d.textContent).toContain("New recurring task");
    await settle();
    const preview = () => $("p.pl-muted", d).textContent!;
    expect(preview()).toMatch(/10 occurrences/);
    const [every, endKind] = $$("select", d) as HTMLSelectElement[];
    change($("#pl-r-duration"), "soon");
    $("#pl-r-duration").dispatchEvent(new Event("input"));
    expect(preview()).toBe('"soon" is not a duration.');
    click(dialogButton("Insert"));
    expect(lastToast()).toBe('"soon" is not a duration.');
    change($("#pl-r-duration"), "2h");
    // Weekly on no day: never.
    const monday = $$(".pl-days input", d)[0] as HTMLInputElement;
    monday.checked = false;
    monday.dispatchEvent(new Event("change"));
    const saturday = $$(".pl-days input", d)[5] as HTMLInputElement;
    saturday.checked = true;
    saturday.dispatchEvent(new Event("change"));
    expect(preview()).toBe("That never falls on a working day.");
    click(dialogButton("Insert"));
    expect(lastToast()).toBe("That never falls on a working day.");
    monday.checked = true;
    monday.dispatchEvent(new Event("change"));
    saturday.checked = false;
    saturday.dispatchEvent(new Event("change"));
    change(every!, "month");
    expect(($("#pl-r-monthday").closest(".field") as HTMLElement).hidden).toBe(false);
    change(every!, "day");
    change(endKind!, "until");
    expect(($("#pl-r-until").closest(".field") as HTMLElement).hidden).toBe(false);
    change($("#pl-r-from"), "2031-03-03");
    change($("#pl-r-until"), "2031-03-14");
    $("#pl-r-until").dispatchEvent(new Event("input"));
    expect(preview()).toMatch(/10 occurrences/);
    change(endKind!, "count");
    change($("#pl-r-count"), "3");
    $("#pl-r-count").dispatchEvent(new Event("input"));
    expect(preview()).toMatch(/3 occurrences/);
    change($("#pl-r-count"), "1");
    $("#pl-r-count").dispatchEvent(new Event("input"));
    expect(preview()).toMatch(/1 occurrence,/);
    change($("#pl-r-name"), "Stand-up");
    change($("#pl-r-count"), "4");
    click(dialogButton("Insert"));
    const summary = task("Stand-up");
    expect(summary.recurrence).toBeTruthy();
    expect(ui.plan.selection).toEqual([summary.id]);
    expect(children("Stand-up")).toBe(4);
    // The indicator says it repeats.
    expect($(`#pl-row-${summary.id} [data-field='mode']`).title).toMatch(/^Recurring: /);
  });

  test("editing the rule makes the occurrences again", async () => {
    click($("#pl-add-recurring"));
    change($("#pl-r-name"), "Review call");
    click(dialogButton("Insert"));
    openDetails(id("Review call"));
    expect($(".pl-details").textContent).toContain("Recurrence");
    click($("#pl-d-recurrence"));
    expect(dialog().textContent).toContain("Recurring task");
    change($("#pl-r-count"), "2");
    click(dialogButton("Update"));
    expect(children("Review call")).toBe(2);
    // Until a date, from an existing rule.
    click($("#pl-d-recurrence"));
    const [, endKind] = $$("select", dialog()) as HTMLSelectElement[];
    change(endKind!, "until");
    // A Monday, and an end that is not a date: it ends on its first day.
    change($("#pl-r-from"), "2031-03-03");
    change($("#pl-r-until"), "bad");
    click(dialogButton("Update"));
    expect(task("Review call").recurrence!.until).toBe("2031-03-03");
    expect(children("Review call")).toBe(1);
    click($("#pl-d-recurrence"));
    expect(($$("select", dialog())[1] as HTMLSelectElement).value).toBe("until");
    click(dialogButton("Cancel"));
  });
});

describe("helpers the shell calls", () => {
  test("scrollToToday, revealTask, startEdit, exportPlanPicture", () => {
    const cbody = $(".pl-cbody");
    let to: ScrollToOptions | null = null;
    HTMLElement.prototype.scrollTo = function (this: HTMLElement, options: ScrollToOptions) {
      to = options;
    } as typeof HTMLElement.prototype.scrollTo;
    scrollToToday();
    expect(to).not.toBeNull();
    void cbody;
    project().view.collapsed = [id("Build")];
    to = null;
    revealTask(id("Review"));
    expect(project().view.collapsed).toEqual([]);
    expect(ui.plan.selection).toEqual([id("Review")]);
    expect(to).not.toBeNull();
    revealTask("missing");
    startEdit(id("Design"), "notes");
    expect(document.querySelector(".pl-cell__edit")).toBeNull();
    exportPlanPicture(ui.plan.blockId!);
    expect(dialog()).toBeTruthy();
    expect(names().length).toBe(7);
  });
});

describe("the task sheet's cells", () => {
  test("a value is in a span that can end in an ellipsis, and the whole value shows on hover", () => {
    const cell = $(`.pl-row[data-task="${id("Design")}"] .pl-cell[data-field="start"]`);
    const text = cell.querySelector(".pl-cell__text")!;
    expect(text.textContent).toBe(cell.textContent);
    expect(text.textContent!.length).toBeGreaterThan(0);
    expect(cell.title).toBe(text.textContent);
  });
});
