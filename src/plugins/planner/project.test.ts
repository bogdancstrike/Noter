import { describe, expect, test } from "bun:test";
import {
  addLink,
  blankProject,
  addWorkdays,
  chainTasks,
  clockText,
  dayNumber,
  durationLabel,
  formatWhen,
  minutesToOffset,
  offsetToMinutes,
  parseDateTime,
  defaultCalendar,
  emptyProject,
  finishOf,
  formatPredecessors,
  formatResources,
  indentTasks,
  insertTask,
  isoDate,
  linkProblem,
  makeTask,
  moveTask,
  moveTaskStart,
  moveTaskTo,
  moveTasksTo,
  insertTaskAbove,
  outdentTasks,
  outline,
  parseCsv,
  parseDate,
  parseDuration,
  parsePredecessors,
  parseResources,
  projectFromCsv,
  projectStats,
  projectToCsv,
  removeTasks,
  renameProject,
  schedule,
  setDuration,
  splitTask,
  insertRecurring,
  occurrences,
  recurrenceText,
  regenerateRecurring,
  starterProject,
  workAt,
  weekday,
  workCalendar,
  workdaysBetween,
} from "./project";
import type { Project, ProjectTask, Recurrence } from "../../shared/types";

/** Monday 5 October 2026. */
const MON = "2026-10-05";

function plan(...tasks: Partial<ProjectTask>[]): Project {
  const project = emptyProject("Test", MON);
  project.tasks = tasks.map((fields) => makeTask({ start: MON, ...fields }));
  return project;
}

function named(project: Project, name: string): ProjectTask {
  return project.tasks.find((task) => task.name === name)!;
}

describe("calendar arithmetic", () => {
  const cal = workCalendar(defaultCalendar());

  test("the epoch's weekday is right", () => {
    expect(weekday(dayNumber("2026-10-04"))).toBe(0); // a Sunday
    expect(weekday(dayNumber(MON))).toBe(1);
  });

  test("dates survive the trip through day numbers", () => {
    expect(isoDate(dayNumber("2024-02-29"))).toBe("2024-02-29");
  });

  test("adding working days skips the weekend", () => {
    // Friday + 1 working day is the Monday after.
    expect(isoDate(addWorkdays(cal, dayNumber("2026-10-09"), 1))).toBe("2026-10-12");
    expect(isoDate(addWorkdays(cal, dayNumber("2026-10-12"), -1))).toBe("2026-10-09");
  });

  test("a five-day task from Monday finishes on Friday", () => {
    expect(isoDate(finishOf(cal, dayNumber(MON), 5))).toBe("2026-10-09");
    expect(isoDate(finishOf(cal, dayNumber(MON), 6))).toBe("2026-10-12");
  });

  test("holidays are not worked", () => {
    const withHoliday = workCalendar({ ...defaultCalendar(), holidays: ["2026-10-07"] });
    expect(isoDate(finishOf(withHoliday, dayNumber(MON), 3))).toBe("2026-10-08");
    expect(workdaysBetween(withHoliday, dayNumber(MON), dayNumber("2026-10-09"))).toBe(4);
  });

  test("a calendar with no working days does not hang", () => {
    const none = workCalendar({ ...defaultCalendar(), workDays: [false, false, false, false, false, false, false] });
    expect(isoDate(finishOf(none, dayNumber(MON), 3))).toBe("2026-10-07");
  });
});

describe("reading what people type", () => {
  test("durations", () => {
    expect(parseDuration("5")).toBe(5);
    expect(parseDuration("5d")).toBe(5);
    expect(parseDuration("2 weeks")).toBe(10);
    expect(parseDuration("12h")).toBe(1.5);
    expect(parseDuration("90m")).toBe(0.1875);
    expect(parseDuration("4 ore")).toBe(0.5);
    expect(parseDuration("0")).toBe(0);
    expect(parseDuration("3 zile")).toBe(3);
    expect(parseDuration("soon")).toBeNull();
  });

  test("dates", () => {
    expect(parseDate("2026-10-05")).toBe("2026-10-05");
    expect(parseDate("5.10.2026")).toBe("2026-10-05");
    expect(parseDate("05/10/26")).toBe("2026-10-05");
    expect(parseDate("31.02.2026")).toBeNull();
  });

  test("predecessors round-trip through text", () => {
    const project = plan({ name: "A" }, { name: "B" }, { name: "C" });
    const parsed = parsePredecessors(project, "1, 2SS+2d");
    expect("links" in parsed).toBe(true);
    const c = named(project, "C");
    c.links = (parsed as { links: ProjectTask["links"] }).links;
    expect(formatPredecessors(project, c)).toBe("1, 2SS+2d");
    expect("error" in parsePredecessors(project, "9")).toBe(true);
    expect("error" in parsePredecessors(project, "after A")).toBe(true);
  });

  test("resources typed by name are created once and keep their units", () => {
    const project = plan({ name: "A" });
    const task = project.tasks[0]!;
    parseResources(project, task, "Ana, Dan[50%], ana");
    expect(project.resources.map((res) => res.name)).toEqual(["Ana", "Dan"]);
    expect(formatResources(project, task)).toBe("Ana, Dan[50%]");
  });
});

describe("the outline", () => {
  test("WBS numbers and summaries follow the levels", () => {
    const project = plan({ name: "P", level: 1 }, { name: "a", level: 2 }, { name: "b", level: 2 }, { name: "Q", level: 1 });
    const out = outline(project.tasks);
    expect(out.wbs).toEqual(["1", "1.1", "1.2", "2"]);
    expect(out.summary).toEqual([true, false, false, false]);
    expect(out.parent).toEqual([-1, 0, 0, -1]);
  });

  test("indent puts a task under the one above, children and all", () => {
    const project = plan({ name: "A" }, { name: "B" }, { name: "b1", level: 2 });
    expect(indentTasks(project, [named(project, "A").id])).toBe(false); // nothing above it
    indentTasks(project, [named(project, "B").id]);
    expect(project.tasks.map((task) => task.level)).toEqual([1, 2, 3]);
    outdentTasks(project, [named(project, "B").id]);
    expect(project.tasks.map((task) => task.level)).toEqual([1, 1, 2]);
  });

  test("moving a summary swaps whole subtrees", () => {
    const project = plan({ name: "A" }, { name: "a1", level: 2 }, { name: "B" }, { name: "b1", level: 2 });
    expect(moveTask(project, named(project, "B").id, -1)).toBe(true);
    expect(project.tasks.map((task) => task.name)).toEqual(["B", "b1", "A", "a1"]);
    expect(moveTask(project, named(project, "B").id, -1)).toBe(false);
  });

  test("a dropped row lands where it was let go, not inside itself", () => {
    const project = plan({ name: "A" }, { name: "a1", level: 2 }, { name: "B" });
    expect(moveTaskTo(project, named(project, "A").id, 1)).toBe(false);
    moveTaskTo(project, named(project, "B").id, 0);
    expect(project.tasks.map((task) => task.name)).toEqual(["B", "A", "a1"]);
  });

  test("a dragged selection moves together, in order, children and all", () => {
    const project = plan({ name: "A" }, { name: "a1", level: 2 }, { name: "B" }, { name: "C" }, { name: "D" });
    const [a, a1, b, c, d] = project.tasks.map((task) => task.id) as [string, string, string, string, string];
    expect(moveTasksTo(project, [c, a], d, 1)).toBe(true);
    expect(project.tasks.map((task) => [task.name, task.level])).toEqual([["B", 1], ["A", 1], ["a1", 2], ["C", 1], ["D", 1]]);
    // Under D: one level deeper, subtree keeping its shape.
    expect(moveTasksTo(project, [a, a1], null, 2)).toBe(true);
    expect(project.tasks.map((task) => [task.name, task.level])).toEqual([["B", 1], ["C", 1], ["D", 1], ["A", 2], ["a1", 3]]);
    expect(moveTasksTo(project, [d], a1, 1)).toBe(false);
    expect(b).toBeTruthy();
  });

  test("a task inserted above another takes its place and level", () => {
    const project = plan({ name: "A" }, { name: "a1", level: 2 });
    insertTaskAbove(project, project.tasks[1]!.id, { name: "new" });
    expect(project.tasks.map((task) => [task.name, task.level])).toEqual([["A", 1], ["new", 2], ["a1", 2]]);
  });

  test("a task inserted after a summary goes after its children", () => {
    const project = plan({ name: "A" }, { name: "a1", level: 2 }, { name: "B" });
    const fresh = insertTask(project, named(project, "A").id, { name: "new" });
    expect(project.tasks.map((task) => task.name)).toEqual(["A", "a1", "new", "B"]);
    expect(fresh.level).toBe(1);
  });

  test("removing a summary takes its subtree and the links to it", () => {
    const project = plan({ name: "A" }, { name: "a1", level: 2 }, { name: "B" });
    addLink(project, named(project, "a1").id, named(project, "B").id);
    removeTasks(project, [named(project, "A").id]);
    expect(project.tasks.map((task) => task.name)).toEqual(["B"]);
    expect(project.tasks[0]!.links).toEqual([]);
  });
});

describe("links", () => {
  test("loops, self-links and links into one's own summary are refused", () => {
    const project = plan({ name: "A" }, { name: "B" }, { name: "S" }, { name: "s1", level: 2 });
    const [a, b, s, s1] = project.tasks.map((task) => task.id) as [string, string, string, string];
    expect(addLink(project, a, b)).toBeNull();
    expect(linkProblem(project, b, a)).toContain("loop");
    expect(linkProblem(project, a, a)).not.toBeNull();
    expect(linkProblem(project, s, s1)).toContain("summary");
    expect(linkProblem(project, a, b)).toContain("already");
  });

  test("chaining links each task to the next", () => {
    const project = plan({ name: "A" }, { name: "B" }, { name: "C" });
    expect(chainTasks(project, project.tasks.map((task) => task.id))).toBe(2);
  });
});

describe("scheduling", () => {
  test("finish-to-start puts the successor on the next working day", () => {
    const project = plan({ name: "A", duration: 5 }, { name: "B", duration: 2 });
    addLink(project, named(project, "A").id, named(project, "B").id);
    schedule(project);
    expect(named(project, "A").finish).toBe("2026-10-09");
    expect(named(project, "B").start).toBe("2026-10-12");
    expect(named(project, "B").finish).toBe("2026-10-13");
  });

  test("lag and lead are working days", () => {
    const project = plan({ name: "A", duration: 1 }, { name: "B", duration: 1 }, { name: "C", duration: 1 });
    addLink(project, named(project, "A").id, named(project, "B").id, "FS", 2);
    addLink(project, named(project, "B").id, named(project, "C").id, "SS", -1);
    schedule(project);
    expect(named(project, "B").start).toBe("2026-10-08"); // Mon + 1 + 2
    expect(named(project, "C").start).toBe("2026-10-07");
  });

  test("start-to-start, finish-to-finish and start-to-finish", () => {
    const project = plan(
      { name: "A", duration: 5 },
      { name: "SS", duration: 2 },
      { name: "FF", duration: 2 },
      { name: "SF", duration: 2 },
    );
    const a = named(project, "A").id;
    addLink(project, a, named(project, "SS").id, "SS", 1);
    addLink(project, a, named(project, "FF").id, "FF", 0);
    addLink(project, a, named(project, "SF").id, "SF", 3);
    schedule(project);
    expect(named(project, "SS").start).toBe("2026-10-06");
    expect(named(project, "FF").finish).toBe("2026-10-09");
    // SF: it finishes the working day before A's start + 3.
    expect(named(project, "SF").finish).toBe("2026-10-07");
  });

  test("a milestone after a task sits on the task's last day", () => {
    const project = plan({ name: "A", duration: 3 }, { name: "M", duration: 0 }, { name: "B", duration: 1 });
    addLink(project, named(project, "A").id, named(project, "M").id);
    addLink(project, named(project, "M").id, named(project, "B").id);
    schedule(project);
    expect(named(project, "M").start).toBe("2026-10-07");
    expect(named(project, "M").milestone).toBe(true);
    expect(named(project, "B").start).toBe("2026-10-08");
  });

  test("constraints hold a task back or pin it", () => {
    const project = plan(
      { name: "snet", duration: 1, constraint: { type: "snet", date: "2026-10-10" } },
      { name: "mso", duration: 1, constraint: { type: "mso", date: "2026-10-14" } },
      { name: "fnet", duration: 2, constraint: { type: "fnet", date: "2026-10-16" } },
    );
    schedule(project);
    expect(named(project, "snet").start).toBe("2026-10-12"); // a Saturday rolls on to Monday
    expect(named(project, "mso").start).toBe("2026-10-14");
    expect(named(project, "fnet").finish).toBe("2026-10-16");
  });

  test("manual tasks keep their dates but still drive their successors", () => {
    const project = plan(
      { name: "M", mode: "manual", start: "2026-10-20", finish: "2026-10-22", duration: 3 },
      { name: "B", duration: 1 },
    );
    addLink(project, named(project, "M").id, named(project, "B").id);
    schedule(project);
    expect(named(project, "M").start).toBe("2026-10-20");
    expect(named(project, "B").start).toBe("2026-10-23");
  });

  test("summaries roll up their children, and links into a summary hold them all", () => {
    const project = plan(
      { name: "First", duration: 2 },
      { name: "Phase", level: 1 },
      { name: "p1", level: 2, duration: 3 },
      { name: "p2", level: 2, duration: 1, percent: 100 },
    );
    addLink(project, named(project, "First").id, named(project, "Phase").id);
    schedule(project);
    const phase = named(project, "Phase");
    expect(named(project, "p1").start).toBe("2026-10-07");
    expect(named(project, "p2").start).toBe("2026-10-07");
    expect(phase.start).toBe("2026-10-07");
    expect(phase.finish).toBe("2026-10-09");
    expect(phase.duration).toBe(3);
    expect(phase.percent).toBe(25);
  });

  test("a manual summary keeps its own dates and drives what follows it", () => {
    const project = plan(
      { name: "Phase", mode: "manual", start: MON, finish: "2026-10-16", duration: 10 },
      { name: "p1", level: 2, duration: 2 },
      { name: "After", duration: 1 },
    );
    addLink(project, named(project, "Phase").id, named(project, "After").id);
    const { info } = schedule(project);
    expect(named(project, "Phase").finish).toBe("2026-10-16");
    expect(named(project, "Phase").duration).toBe(10);
    expect(isoDate(info[0]!.rollFinish)).toBe("2026-10-06");
    expect(named(project, "After").start).toBe("2026-10-19");
  });

  test("the critical path is the chain with no slack", () => {
    const project = plan({ name: "A", duration: 5 }, { name: "B", duration: 1 }, { name: "End", duration: 0 });
    const [a, b, end] = project.tasks.map((task) => task.id) as [string, string, string];
    addLink(project, a, end);
    addLink(project, b, end);
    const { info } = schedule(project);
    expect(info[0]!.critical).toBe(true);
    expect(info[1]!.critical).toBe(false);
    expect(info[1]!.slack).toBe(4);
    expect(info[2]!.critical).toBe(true);
  });

  test("dragging an auto task sets a start-no-earlier-than constraint", () => {
    const project = plan({ name: "A", duration: 2 });
    moveTaskStart(project, project.tasks[0]!.id, "2026-10-14");
    schedule(project);
    expect(project.tasks[0]!.constraint).toEqual({ type: "snet", date: "2026-10-14" });
    expect(project.tasks[0]!.start).toBe("2026-10-14");
  });

  test("a zero duration makes a milestone", () => {
    const project = plan({ name: "A", duration: 2 });
    setDuration(project, project.tasks[0]!.id, 0);
    schedule(project);
    expect(project.tasks[0]!.milestone).toBe(true);
    expect(project.tasks[0]!.finish).toBe(project.tasks[0]!.start);
  });

  test("the starter plan schedules and has a critical path", () => {
    const project = starterProject(MON);
    const stats = projectStats(project);
    expect(stats.tasks).toBe(5);
    expect(stats.milestones).toBe(1);
    expect(stats.critical).toBeGreaterThan(0);
    expect(named(project, "Done").start).toBe(named(project, "Do the work").finish);
  });
});

describe("CSV", () => {
  test("a plan written to CSV reads back with its outline and links", () => {
    const project = starterProject(MON);
    const back = projectFromCsv(projectToCsv(project), "Back");
    expect(back.tasks.map((task) => task.name)).toEqual(project.tasks.map((task) => task.name));
    expect(back.tasks.map((task) => task.level)).toEqual(project.tasks.map((task) => task.level));
    expect(back.tasks.map((task) => task.finish)).toEqual(project.tasks.map((task) => task.finish));
    expect(formatPredecessors(back, named(back, "Done"))).toBe(formatPredecessors(project, named(project, "Done")));
    expect(back.resources.map((res) => res.name).sort()).toEqual(["Ana", "Dan"]);
  });

  test("quotes, commas and semicolon-separated sheets", () => {
    expect(parseCsv('a,"b, c","say ""hi"""\r\n1,2,3\r\n')).toEqual([
      ["a", "b, c", 'say "hi"'],
      ["1", "2", "3"],
    ]);
    expect(parseCsv("Name;Duration\nWrite;3\n")).toEqual([["Name", "Duration"], ["Write", "3"]]);
  });

  test("a hand-made sheet with only names and durations", () => {
    const project = projectFromCsv("Task,Duration\nOne,2\nTwo,3d\n");
    expect(project.tasks.map((task) => task.duration)).toEqual([2, 3]);
  });
});

describe("copying", () => {
  test("renaming keeps links and assignments pointing inside the copy", () => {
    const project = starterProject(MON);
    const before = formatPredecessors(project, named(project, "Done"));
    const res = formatResources(project, named(project, "Review"));
    renameProject(project);
    expect(formatPredecessors(project, named(project, "Done"))).toBe(before);
    expect(formatResources(project, named(project, "Review"))).toBe(res);
  });
});

describe("working time: hours, times of day, task calendars", () => {
  const hours = (project: Project, name: string) => {
    const task = named(project, name);
    return `${task.start} ${clockText(offsetToMinutes(task.startOffset, 8, false))} → ${task.finish} ${clockText(offsetToMinutes(task.finishOffset, 8, true))}`;
  };

  test("times of day follow the standard 8-12, 13-17 day", () => {
    expect(offsetToMinutes(0, 8, false)).toBe(480);
    expect(offsetToMinutes(0.5, 8, true)).toBe(720);
    expect(offsetToMinutes(0.5, 8, false)).toBe(780);
    expect(offsetToMinutes(1, 8, true)).toBe(1020);
    expect(minutesToOffset(780, 8)).toBe(0.5);
    expect(minutesToOffset(900, 8)).toBe(0.75);
    expect(offsetToMinutes(0.25, 24, false)).toBe(360);
  });

  test("two four-hour tasks share a day, the second after lunch", () => {
    const project = plan({ name: "A", duration: 0.5 }, { name: "B", duration: 0.5 });
    addLink(project, named(project, "A").id, named(project, "B").id);
    schedule(project);
    expect(hours(project, "A")).toBe("2026-10-05 08:00 → 2026-10-05 12:00");
    expect(hours(project, "B")).toBe("2026-10-05 13:00 → 2026-10-05 17:00");
  });

  test("a day and a half finishes at noon on the second day; lags can be hours", () => {
    const project = plan({ name: "A", duration: 1.5 }, { name: "B", duration: 1 });
    addLink(project, named(project, "A").id, named(project, "B").id, "FS", 0.25);
    schedule(project);
    expect(hours(project, "A")).toBe("2026-10-05 08:00 → 2026-10-06 12:00");
    expect(hours(project, "B")).toBe("2026-10-06 15:00 → 2026-10-07 15:00");
    expect(formatPredecessors(project, named(project, "B"))).toBe("1FS+2h");
    const parsed = parsePredecessors(project, "1SS-4h");
    expect("links" in parsed && parsed.links[0]!.lag).toBe(-0.5);
  });

  test("a task on a 24-hour calendar hands over to a standard one at the right hour", () => {
    const project = plan({ name: "Night", duration: 1, calendar: "24 Hours" }, { name: "Day", duration: 1 });
    project.calendars = [{ name: "24 Hours", workDays: [true, true, true, true, true, true, true], holidays: [], hoursPerDay: 24 }];
    addLink(project, named(project, "Night").id, named(project, "Day").id);
    schedule(project);
    // Eight hours of work from 08:00 round the clock ends at 16:00 …
    const night = named(project, "Night");
    expect(night.finish).toBe("2026-10-05");
    expect(clockText(offsetToMinutes(night.finishOffset, 24, true))).toBe("16:00");
    // … and the day shift picks up at 16:00, an hour before it stops.
    expect(hours(project, "Day")).toBe("2026-10-05 16:00 → 2026-10-06 16:00");
  });

  test("a 24-hour task works through the weekend", () => {
    const project = plan({ name: "Burn-in", duration: 6, calendar: "24 Hours", constraint: { type: "snet", date: "2026-10-09" } });
    project.calendars = [{ name: "24 Hours", workDays: [true, true, true, true, true, true, true], holidays: [], hoursPerDay: 24 }];
    schedule(project);
    // 48 hours from Friday 08:00 (its constraint day's start on the standard clock is midnight here).
    expect(named(project, "Burn-in").start).toBe("2026-10-09");
    expect(named(project, "Burn-in").finish).toBe("2026-10-10");
  });

  test("the classic engine rounds hours up to whole days", () => {
    const project = plan({ name: "A", duration: 0.5 }, { name: "B", duration: 0.5 });
    project.scheduler = "days";
    addLink(project, named(project, "A").id, named(project, "B").id);
    schedule(project);
    expect(named(project, "A").finish).toBe("2026-10-05");
    expect(named(project, "B").start).toBe("2026-10-06");
  });

  test("both engines agree on a whole-day plan", () => {
    for (const make of [() => starterProject(MON), () => projectFromCsv(projectToCsv(starterProject(MON)))]) {
      const a = make();
      const b = make();
      b.scheduler = "days";
      const ra = schedule(a);
      const rb = schedule(b);
      expect(a.tasks.map((task) => [task.start, task.finish])).toEqual(b.tasks.map((task) => [task.start, task.finish]));
      expect(ra.info.map((entry) => entry.critical)).toEqual(rb.info.map((entry) => entry.critical));
      expect(ra.info.map((entry) => entry.slack)).toEqual(rb.info.map((entry) => entry.slack));
    }
  });

  test("a time typed into a start moves a manual task to that hour", () => {
    const project = plan({ name: "M", mode: "manual", start: MON, finish: MON, duration: 0.5 });
    const when = parseDateTime("2026-10-06 13:00")!;
    moveTaskStart(project, named(project, "M").id, when.date, when.minutes);
    expect(hours(project, "M")).toBe("2026-10-06 13:00 → 2026-10-06 17:00");
    setDuration(project, named(project, "M").id, parseDuration("6h")!);
    expect(hours(project, "M")).toBe("2026-10-06 13:00 → 2026-10-07 10:00");
  });

  test("labels", () => {
    expect(durationLabel(3)).toBe("3d");
    expect(durationLabel(0.5)).toBe("4h");
    expect(durationLabel(1.5)).toBe("1.5d");
    expect(durationLabel(0.1875)).toBe("1h30m");
    expect(formatWhen("2026-10-05", 0.5, 8, true)).toBe("5 Oct 26 12:00");
    expect(formatWhen("2026-10-05", 1, 8, true)).toBe("5 Oct 26");
  });
});

describe("CSV in working time", () => {
  test("hours and times go out and come back", () => {
    const project = plan({ name: "A", duration: 0.5 }, { name: "B", duration: 0.5 });
    addLink(project, named(project, "A").id, named(project, "B").id);
    schedule(project);
    const csv = projectToCsv(project);
    expect(csv).toContain("4 hrs");
    expect(csv).toContain("2026-10-05 13:00");
    const back = projectFromCsv(csv);
    expect(back.tasks.map((t) => [t.duration, t.start, t.startOffset, t.finishOffset])).toEqual(
      project.tasks.map((t) => [t.duration, t.start, t.startOffset, t.finishOffset]),
    );
  });
});

describe("deadlines", () => {
  test("a deadline met leaves the task where it is, with less slack", () => {
    const project = plan({ name: "A", duration: 3 }, { name: "B", duration: 10 });
    named(project, "A").deadline = "2026-10-08";
    const { info } = schedule(project);
    expect(named(project, "A").finish).toBe("2026-10-07");
    expect(info[0]!.late).toBe(false);
    expect(info[0]!.slack).toBe(1);
  });

  test("a deadline missed is late, with negative slack, and critical", () => {
    for (const scheduler of ["time", "days"] as const) {
      const project = plan({ name: "A", duration: 5, deadline: "2026-10-07" }, { name: "B", duration: 10 });
      project.scheduler = scheduler;
      const { info } = schedule(project);
      expect(info[0]!.late).toBe(true);
      expect(info[0]!.slack).toBe(-2);
      expect(info[0]!.critical).toBe(true);
      expect(projectStats(project).late).toBe(1);
    }
  });

  test("a summary is late when one of its tasks is", () => {
    const project = plan({ name: "P" }, { name: "a", level: 2, duration: 5, deadline: "2026-10-06" });
    expect(schedule(project).info[0]!.late).toBe(true);
  });

  test("deadlines travel through CSV", () => {
    const project = plan({ name: "A", duration: 2, deadline: "2026-10-30" });
    schedule(project);
    expect(projectFromCsv(projectToCsv(project)).tasks[0]!.deadline).toBe("2026-10-30");
  });
});

describe("split tasks", () => {
  test("a pause moves the finish out by its length, and what follows with it", () => {
    for (const scheduler of ["time", "days"] as const) {
      const project = plan({ name: "A", duration: 5 }, { name: "B", duration: 1 });
      project.scheduler = scheduler;
      addLink(project, named(project, "A").id, named(project, "B").id);
      expect(splitTask(project, named(project, "A").id, 2, 1)).toBeNull();
      const { info } = schedule(project);
      expect(named(project, "A").duration).toBe(5);
      expect(named(project, "A").finish).toBe("2026-10-12");
      expect(named(project, "B").start).toBe("2026-10-13");
      expect(info[0]!.segments.length).toBe(2);
      // Mon–Tue worked, Wed paused, Thu–Mon worked.
      expect(isoDate(Math.floor(info[0]!.segments[0]!.to - 1e-9))).toBe("2026-10-06");
      expect(isoDate(Math.floor(info[0]!.segments[1]!.from))).toBe("2026-10-08");
    }
  });

  test("hours: a four-hour pause after half a day", () => {
    const project = plan({ name: "A", duration: 1 });
    splitTask(project, named(project, "A").id, 0.5, 0.5);
    schedule(project);
    expect(named(project, "A").finish).toBe("2026-10-06");
    expect(clockText(offsetToMinutes(named(project, "A").finishOffset, 8, true))).toBe("12:00");
  });

  test("clicking a bar finds the work done there, pauses not counted", () => {
    const project = plan({ name: "A", duration: 5 });
    splitTask(project, named(project, "A").id, 2, 1);
    schedule(project);
    const id = named(project, "A").id;
    expect(workAt(project, id, dayNumber("2026-10-06") + 0.5)).toBe(1.5);
    expect(workAt(project, id, dayNumber("2026-10-07") + 0.5)).toBe(2);
    expect(workAt(project, id, dayNumber("2026-10-08") + 0.5)).toBe(2.5);
  });

  test("splits that make no sense are refused or dropped", () => {
    const project = plan({ name: "A", duration: 2 }, { name: "M", duration: 0 });
    expect(splitTask(project, named(project, "A").id, 2, 1)).not.toBeNull();
    expect(splitTask(project, named(project, "M").id, 1, 1)).not.toBeNull();
    named(project, "A").splits = [{ at: 5, gap: 1 }];
    schedule(project);
    expect(named(project, "A").finish).toBe("2026-10-06");
  });

  test("a second split in the same place makes the pause longer", () => {
    const project = plan({ name: "A", duration: 4 });
    splitTask(project, named(project, "A").id, 2, 1);
    splitTask(project, named(project, "A").id, 2, 1);
    expect(named(project, "A").splits).toEqual([{ at: 2, gap: 2 }]);
  });
});

describe("recurring tasks", () => {
  const rule = (fields: Partial<Recurrence>): Recurrence => ({
    every: "week",
    interval: 1,
    weekdays: [1],
    monthDay: 1,
    from: MON,
    until: null,
    count: 4,
    duration: 0.25,
    ...fields,
  });
  const cal = defaultCalendar();

  test("weekly on two days, every other week", () => {
    expect(occurrences(rule({ weekdays: [1, 4], interval: 2, count: 4 }), cal)).toEqual(["2026-10-05", "2026-10-08", "2026-10-19", "2026-10-22"]);
  });

  test("daily is working days, and stops at its end date", () => {
    expect(occurrences(rule({ every: "day", count: null, until: "2026-10-13" }), cal)).toEqual([
      "2026-10-05", "2026-10-06", "2026-10-07", "2026-10-08", "2026-10-09", "2026-10-12", "2026-10-13",
    ]);
  });

  test("monthly on the 31st falls on each month's last day, moved on past a weekend", () => {
    expect(occurrences(rule({ every: "month", monthDay: 31, count: 3 }), cal)).toEqual(["2026-11-02", "2026-11-30", "2026-12-31"]);
  });

  test("holidays are skipped", () => {
    expect(occurrences(rule({ count: 2 }), { ...cal, holidays: ["2026-10-12"] })).toEqual(["2026-10-05", "2026-10-19"]);
  });

  test("a recurring task is a summary over its occurrences, each held to its day", () => {
    const project = plan({ name: "Kick-off", duration: 1 });
    const made = insertRecurring(project, project.tasks[0]!.id, "Stand-up", rule({ every: "day", count: 5, duration: 0.25 }));
    expect(typeof made).not.toBe("string");
    schedule(project);
    expect(project.tasks.map((task) => task.name)).toEqual(["Kick-off", "Stand-up", "Stand-up 1", "Stand-up 2", "Stand-up 3", "Stand-up 4", "Stand-up 5"]);
    expect(project.tasks[1]!.recurrence?.count).toBe(5);
    expect(project.tasks.slice(2).map((task) => task.start)).toEqual(["2026-10-05", "2026-10-06", "2026-10-07", "2026-10-08", "2026-10-09"]);
    expect(project.tasks[2]!.constraint).toEqual({ type: "snet", date: "2026-10-05" });
    expect(project.tasks[1]!.start).toBe("2026-10-05");
    expect(project.tasks[1]!.finish).toBe("2026-10-09");
  });

  test("a new rule makes the occurrences again, keeping progress on the ones that stay", () => {
    const project = plan({ name: "x", duration: 1 });
    const summary = insertRecurring(project, null, "Review", rule({ count: 3 })) as ProjectTask;
    project.tasks[project.tasks.indexOf(summary) + 1]!.percent = 100;
    summary.recurrence = rule({ count: 2, weekdays: [3] });
    expect(regenerateRecurring(project, summary.id)).toBeNull();
    schedule(project);
    const kids = project.tasks.slice(project.tasks.indexOf(summary) + 1);
    expect(kids.map((task) => task.start)).toEqual(["2026-10-07", "2026-10-14"]);
    expect(kids[0]!.percent).toBe(100);
    expect(recurrenceText(summary.recurrence)).toBe("Every week on Wed, from 5 Oct 26, 2 times");
  });

  test("a rule that never lands is refused", () => {
    const project = plan({ name: "x" });
    expect(insertRecurring(project, null, "Never", rule({ weekdays: [0, 6] }))).toBe("That rule never falls on a working day.");
  });
});

describe("a new plan", () => {
  test("starts today (or the next working day) with one task to type over", () => {
    const project = blankProject("Mine", "2026-10-17");
    expect(project.name).toBe("Mine");
    expect(project.start).toBe("2026-10-19");
    expect(project.tasks.map((task) => [task.name, task.start, task.duration])).toEqual([["Task 1", "2026-10-19", 1]]);
  });
});
