/**
 * Large plans in the planner (docs/adr/0002-low-resource-use.md): only
 * the rows in view are in the page, a pick touches only the rows it
 * concerns, and nothing over the sheet grows with the plan. Counted, not
 * timed.
 */
import { beforeEach, describe, expect, test } from "bun:test";
import { $, $$, click, key, settle } from "../../../../test/app";
import { openPlan } from "../../../../test/helpers/planner";
import { edit, paint } from "../../../mainview/state";
import { state as ui } from "../bridge";
import { startEdit } from "../celledit";
import { ganttStage, syncScroll } from "../ganttview";
import { LEGEND_SHOWN } from "../legend";
import { linkSelected, plan, select } from "../plannerops";
import { chainTasks, emptyProject, hasCycle, makeTask } from "../project";
import { LANES } from "../timeline";

const SIZE = 1000;

/** Fifty phases of twenty: each phase's tasks one after another. */
function phases(size = SIZE) {
  return Array.from({ length: size }, (_, i) => {
    const phase = i % 20 === 0;
    return makeTask({ id: `k${i}`, uid: i + 1, name: `T${i}`, level: phase ? 1 : 2, duration: 2, start: "2026-01-05", links: phase || i % 20 === 1 ? [] : [{ taskId: `k${i - 1}`, type: "FS", lag: 0 }] });
  });
}

async function open(tasks: ReturnType<typeof phases>): Promise<void> {
  await openPlan(false);
  edit(() => void (plan()!.tasks = tasks), "modes");
  await settle(1);
}

const rows = () => $$(".pl-row[data-task]").map((row) => row.dataset.task!);

/** The rows whose elements, or anything in them, changed while `run` ran. */
async function touched(run: () => void): Promise<string[]> {
  const ids = new Set<string>();
  const watch = new MutationObserver((list) => {
    for (const { target, addedNodes, removedNodes } of list) {
      for (const node of [target, ...addedNodes, ...removedNodes]) {
        const row = (node as Element).closest?.<HTMLElement>(".pl-row[data-task]");
        if (row) ids.add(row.dataset.task!);
      }
    }
  });
  watch.observe($("#planner"), { subtree: true, childList: true, attributes: true });
  run();
  await settle(1);
  watch.disconnect();
  return [...ids].sort();
}

function scrollTo(row: number): void {
  ganttStage()!.cbody.scrollTop = row * 26;
  syncScroll();
}

describe("a plan of 1,000 tasks", () => {
  beforeEach(() => open(phases()));

  test("has only the rows in view in the page, and tells a screen reader of all of them", () => {
    expect(rows().length).toBeLessThan(80);
    expect($("#pl-grid").getAttribute("aria-rowcount")).toBe(String(SIZE + 1));
    expect($("#planner").querySelectorAll("*").length).toBeLessThan(3500);
    expect(parseInt($(".pl-sheet").style.height)).toBeGreaterThanOrEqual(SIZE * 26);
    scrollTo(500);
    expect(rows()).toContain("k500");
    expect(rows()).not.toContain("k3");
    expect($("#pl-row-k500").getAttribute("aria-rowindex")).toBe("502");
    expect($("#pl-row-k500").style.top).toBe(`${500 * 26}px`);
    expect($$('.ng-bar[data-task="k501"]').length).toBe(1);
    expect($$('.ng-bar[data-task="k3"]').length).toBe(0);
  });

  test("the picked row stays, wherever the sheet is scrolled, and so does the cell typed into, with its text", () => {
    select("k2");
    scrollTo(500);
    expect(rows()[0]).toBe("k2");
    expect($("#pl-grid").getAttribute("aria-activedescendant")).toBe("pl-row-k2");
    startEdit("k3", "name");
    const box = $(".pl-cell__edit") as HTMLInputElement;
    box.value = "half";
    scrollTo(900);
    expect($(".pl-cell__edit") === box && document.activeElement === box && box.value === "half").toBe(true);
    // In the order of the plan, for a screen reader.
    const order = $$(".pl-row[data-task]").map((row) => Number(row.getAttribute("aria-rowindex")));
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  test("a sheet the browser scrolled by itself takes the chart along", () => {
    const { gbody, cbody } = ganttStage()!;
    gbody.scrollTop = 520;
    gbody.dispatchEvent(new Event("scroll"));
    expect(cbody.scrollTop).toBe(520);
  });

  test("two quick presses on different rows, the sheet scrolled between them, pick the second and open no cell", () => {
    const press = (id: string, detail: number) => {
      const cell = $("[data-field='name']", $(`#pl-row-${id}`));
      for (const type of ["pointerdown", "pointerup"]) cell.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, detail }));
      return cell;
    };
    press("k5", 1);
    press("k12", 2).dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect([ui.plan.selection, document.querySelector(".pl-cell__edit") === null]).toEqual([["k12"], true]);
    press("k12", 2).dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(document.querySelector(".pl-cell__edit") === null).toBe(false);
  });

  test("a pick touches the rows whose look changed and no other", async () => {
    select("k5");
    // k6: its neighbours are k5 and k7; k4 was k5's.
    expect(await touched(() => void key("ArrowDown", {}, $("#pl-grid")))).toEqual(["k4", "k5", "k6", "k7"]);
    expect(ui.plan.selection).toEqual(["k6"]);
    const [grid, bar] = [$("#pl-grid"), $('.ng-bar[data-task="k6"]')];
    key("ArrowDown", {}, $("#pl-grid"));
    paint("modes");
    expect([$("#pl-grid") === grid, $('.ng-bar[data-task="k6"]') === bar]).toEqual([true, true]);
  });

  test("typing into a cell builds its row again, no other", async () => {
    select("k5");
    expect(await touched(() => startEdit("k5", "name"))).toEqual(["k5"]);
  });

  test("keys walk past what is drawn", () => {
    select("k2");
    key("End", {}, $("#pl-grid"));
    expect(ui.plan.selection).toEqual([`k${SIZE - 1}`]);
    expect($(`#pl-row-k${SIZE - 1}`).classList.contains("pl-row--on")).toBe(true);
  });

  test("links that cross the view are drawn, the picked task's in the accent, and put back after", () => {
    edit(() => void plan()!.tasks[900]!.links.push({ taskId: "k1", type: "FS", lag: 0 }), "modes");
    scrollTo(500);
    const line = () => $('[data-link="k1>k900"]').previousElementSibling!.getAttribute("stroke");
    const plain = line();
    select("k900");
    expect(line()).toBe("#0b6e8a");
    select("k500");
    expect(line()).toBe(plain);
  });

  test("the task form's lists of tasks are filled when they are opened", () => {
    ui.plan.details = true;
    select("k5");
    expect($("#pl-d-addpred").querySelectorAll("option").length).toBe(1);
    $("#pl-d-addpred").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    window.dispatchEvent(new PointerEvent("pointerup"));
    // Every task but itself and the one it follows, and "+ Add a predecessor…".
    expect($("#pl-d-addpred").querySelectorAll("option").length).toBe(SIZE - 1);
    ui.plan.details = false;
  });
});

describe("over the sheet", () => {
  test("a flat plan's phases end in “+N more”, which shows them all", async () => {
    await open(phases(300).map((task) => ({ ...task, level: 1, links: [] })));
    expect($$(".pl-legend__item").length).toBe(LEGEND_SHOWN + 1);
    expect($("#pl-legend-more").textContent).toBe(`+${300 - LEGEND_SHOWN} more`);
    click($("#pl-legend-more"));
    expect($$(".pl-legend__item").length).toBe(300);
  });

  test("phases that overlap take a few lanes, and the rest are counted", async () => {
    await open(phases());
    expect($$(".pl-timeline__phase").length).toBe(LANES);
    expect(parseInt($(".pl-timeline__track").style.height)).toBeLessThan(60);
    expect($(".pl-timeline__more").textContent).toBe(`+${SIZE / 20 - LANES} more`);
  });
});

describe("linking a chain", () => {
  test("a thousand picked tasks are linked at once, summaries among them", async () => {
    await open(phases(3000).map((task) => ({ ...task, links: [] })));
    select("k0");
    const started = performance.now();
    key("a", { ctrl: true }, $("#pl-grid"));
    linkSelected();
    // Under a second alone; minutes when each picked task meant reading them all.
    expect(performance.now() - started).toBeLessThan(10_000);
    // Every task but the first, and but the first of each phase, which cannot follow its own summary.
    expect(plan()!.tasks.filter((task) => task.links.length).length).toBe(3000 - 1 - 150);
  });

  test("links that would close a loop are left out, the others made", () => {
    const project = emptyProject("p");
    project.tasks = ["a", "b", "c", "d"].map((id, i) => makeTask({ id, uid: i + 1, name: id, links: id === "a" ? [{ taskId: "c", type: "FS", lag: 0 }] : [] }));
    // c is before a: a › b and b › c would come round again, the second is left out.
    expect(chainTasks(project, ["a", "b", "c", "d"])).toBe(2);
    expect(project.tasks.map((task) => task.links.map((link) => link.taskId))).toEqual([["c"], ["a"], [], ["c"]]);
    expect(hasCycle(project)).toBe(false);
  });
});
