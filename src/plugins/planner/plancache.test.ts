/**
 * What the planner works out from a plan is worked out once a change
 * (plancache.ts): picking, filtering and folding draw again without
 * scheduling again, and a changed plan never shows the old answer.
 */
import { beforeEach, describe, expect, test } from "bun:test";
import { id, openPlan, project } from "../../../test/helpers/planner";
import { paint, redo, undo } from "../../mainview/state";
import { state as ui } from "./bridge";
import { markPicked, planChart, renderGantt, type PlanChart } from "./gantt";
import { perRevision, planSchedule } from "./plancache";
import { schedule } from "./project";
import { link, select as pick, setField, toggleCollapse } from "./plannerops";
import { overallocatedTasks, resourceUsage } from "./usage";

beforeEach(async () => {
  await openPlan(true);
});

const made = () => [planSchedule(project()), overallocatedTasks(project()), resourceUsage(project(), "week"), planChart(project(), {})];
/** Everything a chart draws, without the ids of its markers. */
const plain = (chart: PlanChart) => JSON.stringify([chart, chart.rows(0, chart.geometry.rows.length)]).replace(/ng[0-9a-z]+-/g, "");

describe("once a change", () => {
  test("a pick, a filter and a paint work nothing out again", () => {
    const before = made();
    pick(id("Design"));
    pick(id("Review"), true);
    ui.plan.filter = "Des";
    paint("modes");
    ui.plan.filter = "";
    paint();
    made().slice(0, 3).forEach((value, i) => expect(value).toBe(before[i]!));
    expect(plain(planChart(project(), {}))).toBe(plain(before[3] as PlanChart));
  });

  test("a change, an undo and a redo are worked out again", () => {
    const finish = () => planSchedule(project()).finish;
    const before = finish();
    setField(id("Design"), "duration", "30");
    const after = finish();
    expect(after).toBeGreaterThan(before);
    undo();
    expect(finish()).toBe(before);
    redo();
    expect(finish()).toBe(after);
    // The chart as it is drawn now, not the one kept.
    toggleCollapse(project().tasks[0]!.id);
    expect(planChart(project(), {}).geometry.rows).toEqual(renderGantt(project(), { part: "body" }).geometry.rows);
  });

  test("a plan that is not the open one is always worked out", () => {
    const copy = structuredClone(project());
    let count = 0;
    const count1 = () => perRevision(copy, "n", () => (count += 1));
    count1();
    count1();
    expect(count).toBe(2);
    expect(planSchedule(copy)).toEqual(schedule(copy, false));
  });
});

test("the picked task's row and links are marked on the chart", () => {
  link(id("Design"), id("Review"));
  const chart = renderGantt(project(), { interactive: true, chartOnly: true, part: "body" });
  const host = document.createElement("div");
  host.innerHTML = chart.svg;
  markPicked(host, chart.geometry, { selected: id("Design"), related: new Set([id("Review")]) }, (task) => chart.geometry.rows.indexOf(task));
  const tints = [...host.querySelectorAll(".ng-picks rect")].map((rect) => rect.getAttribute("fill"));
  expect(tints).toEqual(["#eef4ff", "#dbeafe"]);
  const line = host.querySelector(`[data-link="${CSS.escape(`${id("Design")}>${id("Review")}`)}"]`)!.previousElementSibling!;
  expect(line.getAttribute("marker-end")).toMatch(/-hot\)$/);
});
