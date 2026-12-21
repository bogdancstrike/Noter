import { describe, expect, test } from "bun:test";
import { dayNumber, emptyProject, makeResource, makeTask, schedule, splitTask } from "./project";
import { overallocatedTasks, resourceUsage, taskHoursByDay } from "./usage";
import type { Project, ProjectTask } from "../../shared/types";

const MON = "2026-10-05";

function plan(...tasks: Partial<ProjectTask>[]): Project {
  const project = emptyProject("Usage", MON);
  project.resources = [makeResource({ id: "ana", name: "Ana" }), makeResource({ id: "dan", name: "Dan", maxUnits: 0.5 })];
  project.tasks = tasks.map((fields) => makeTask({ start: MON, ...fields }));
  schedule(project);
  return project;
}

describe("resource usage", () => {
  test("a task's hours, day by day, around a weekend and a split", () => {
    const project = plan({ name: "A", duration: 4 });
    splitTask(project, project.tasks[0]!.id, 1, 1);
    schedule(project);
    const hours = taskHoursByDay(project, project.tasks[0]!);
    expect([...hours.entries()]).toEqual([
      [dayNumber("2026-10-05"), 8],
      [dayNumber("2026-10-07"), 8],
      [dayNumber("2026-10-08"), 8],
      [dayNumber("2026-10-09"), 8],
    ]);
  });

  test("a half-day task books four hours", () => {
    const project = plan({ name: "A", duration: 0.5 });
    expect([...taskHoursByDay(project, project.tasks[0]!).values()]).toEqual([4]);
  });

  test("work per week, and two full-time tasks at once over-allocate", () => {
    const project = plan(
      { name: "A", duration: 5, assignments: [{ resourceId: "ana", units: 1 }] },
      { name: "B", duration: 2, assignments: [{ resourceId: "ana", units: 1 }] },
      { name: "C", duration: 2, assignments: [{ resourceId: "dan", units: 0.5 }] },
    );
    const usage = resourceUsage(project, "week");
    const ana = usage.rows.find((row) => row.resource.name === "Ana")!;
    expect(ana.total).toBe(56);
    expect(ana.hours.filter(Boolean)).toEqual([56]);
    expect(ana.overDays.size).toBe(2);
    expect(ana.over.some(Boolean)).toBe(true);
    const dan = usage.rows.find((row) => row.resource.name === "Dan")!;
    expect(dan.total).toBe(8);
    expect(dan.overDays.size).toBe(0);
    const flagged = overallocatedTasks(project);
    expect([...flagged.keys()].sort()).toEqual([project.tasks[0]!.id, project.tasks[1]!.id].sort());
    expect(flagged.get(project.tasks[1]!.id)).toEqual(["Ana"]);
  });

  test("half-time work fits a half-time resource; more does not", () => {
    const project = plan(
      { name: "A", duration: 2, assignments: [{ resourceId: "dan", units: 0.5 }] },
      { name: "B", duration: 2, assignments: [{ resourceId: "dan", units: 0.25 }] },
    );
    expect(resourceUsage(project).rows[1]!.overDays.size).toBe(2);
  });

  test("days, weeks and months as columns", () => {
    const project = plan({ name: "A", duration: 25, assignments: [{ resourceId: "ana", units: 1 }] });
    expect(resourceUsage(project, "day").periods.length).toBeGreaterThan(30);
    expect(resourceUsage(project, "week").periods[0]!.label).toBe("5 Oct");
    expect(resourceUsage(project, "month").periods.map((p) => p.label)).toEqual(["Oct 26", "Nov 26"]);
    expect(resourceUsage(project, "month").rows[0]!.hours).toEqual([160, 40]);
  });
});
