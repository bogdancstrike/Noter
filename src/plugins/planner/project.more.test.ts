import { describe, expect, test } from "bun:test";
import {
  addLink,
  clearBaseline,
  Clock,
  dayNumber,
  defaultCalendar,
  emptyProject,
  endDay,
  isoDate,
  makeTask,
  moveTask,
  moveTaskStart,
  nextWorkday,
  parseCsv,
  parseDuration,
  prevWorkday,
  projectFromRows,
  recurrenceText,
  removeLink,
  schedule,
  setBaseline,
  setDuration,
  setFinish,
  startDay,
  workCalendar,
  normalizeRecurrence,
  workStretches,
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

describe("calendars with no working days", () => {
  test("a week with nothing worked counts every day; sixty years of holidays still have a next working day", () => {
    const day = dayNumber(MON);
    const none = workCalendar({ ...defaultCalendar(), workDays: [false, false, false, false, false, false, false] });
    expect(nextWorkday(none, day)).toBe(day);
    expect(prevWorkday(none, day)).toBe(day);
    const holidays = Array.from({ length: 366 * 60 }, (_, n) => isoDate(day + n));
    const off = workCalendar({ ...defaultCalendar(), holidays });
    expect(off.isWork(nextWorkday(off, day))).toBe(true);
    expect(nextWorkday(off, day)).toBeGreaterThanOrEqual(day + holidays.length);
    expect(prevWorkday(off, day + holidays.length - 1)).toBe(day - 3);
  });
});

describe("moving tasks down", () => {
  test("a task swaps with its next sibling, taking its subtree along", () => {
    const project = plan({ name: "A" }, { name: "A1", level: 2 }, { name: "B" });
    expect(moveTask(project, named(project, "A").id, 1)).toBe(true);
    expect(project.tasks.map((t) => t.name)).toEqual(["B", "A", "A1"]);
  });

  test("the last sibling cannot move down", () => {
    const project = plan({ name: "A" }, { name: "B" });
    expect(moveTask(project, named(project, "B").id, 1)).toBe(false);
  });
});

describe("removeLink", () => {
  test("drops a predecessor and reports whether anything changed", () => {
    const project = plan({ name: "A" }, { name: "B" });
    const a = named(project, "A");
    const b = named(project, "B");
    expect(addLink(project, a.id, b.id)).toBeNull();
    expect(removeLink(project, a.id, b.id)).toBe(true);
    expect(b.links).toEqual([]);
    expect(removeLink(project, a.id, b.id)).toBe(false);
    expect(removeLink(project, a.id, "missing")).toBe(false);
  });
});

describe("Clock far from its anchor", () => {
  const anchor = dayNumber(MON);
  test("positions far before and after the anchor still map back to their days", () => {
    const clock = new Clock(defaultCalendar(), anchor);
    // Far past: the clock grows backwards.
    const past = anchor - 3000;
    const pastDay = nextWorkday(workCalendar(defaultCalendar()), past);
    const work = clock.toWork(clock.moment(pastDay, 0, false));
    expect(startDay(clock.startAt(work))).toBe(pastDay);
    // Far future: forwards.
    const future = nextWorkday(workCalendar(defaultCalendar()), anchor + 3000);
    const later = clock.toWork(clock.moment(future, 0, false));
    expect(startDay(clock.startAt(later))).toBe(future);
    expect(endDay(clock.endAt(later + 1))).toBe(future);
  });

  test("a position beyond everything built extends the clock", () => {
    const clock = new Clock(defaultCalendar(), anchor);
    const at = clock.startAt(-2000);
    expect(at).toBeLessThan(anchor - 2000);
    const end = clock.endAt(5000);
    expect(end).toBeGreaterThan(anchor + 5000);
  });

  test("a day past the built range whose tail has no work extends further", () => {
    // A calendar that works only on Mondays: the clock's tail can end on days off.
    const cal = { ...defaultCalendar(), workDays: [false, true, false, false, false, false, false] };
    const clock = new Clock(cal, anchor);
    // The first build ends 800 days on, a Wednesday; the Tuesday before it
    // has no working day left in the build, so the clock grows to the next Monday.
    const tuesday = anchor + 799;
    const pos = clock.toWork(tuesday);
    const nextMonday = anchor + 805;
    expect(pos).toBe(clock.toWork(clock.moment(nextMonday, 0, false)));
  });

  test("startDay and endDay read a moment's day; the end of a day stays on it", () => {
    expect(startDay(10)).toBe(10);
    expect(startDay(10.5)).toBe(10);
    expect(endDay(11)).toBe(10);
    expect(endDay(10.5)).toBe(10);
  });
});

describe("hourly scheduler edge cases", () => {
  test("tasks in a loop stay where they are and are reported", () => {
    const project = plan({ name: "A", start: "2026-10-07" }, { name: "B" });
    const a = named(project, "A");
    const b = named(project, "B");
    a.links.push({ taskId: b.id, type: "FS", lag: 0 });
    b.links.push({ taskId: a.id, type: "FS", lag: 0 });
    const result = schedule(project);
    expect(result.looped.sort()).toEqual([a.id, b.id].sort());
    expect(a.start).toBe("2026-10-07");
  });

  test("must-finish-on holds the task's end to that day", () => {
    const project = plan({ name: "A", duration: 2, constraint: { type: "mfo", date: "2026-10-09" } });
    schedule(project);
    const a = named(project, "A");
    expect(a.finish).toBe("2026-10-09");
    expect(a.start).toBe("2026-10-08");
  });
});

describe("day scheduler", () => {
  function days(...tasks: Partial<ProjectTask>[]): Project {
    const project = plan(...tasks);
    project.scheduler = "days";
    return project;
  }

  test("a manual summary keeps its own dates and its children roll up separately", () => {
    const project = days(
      { name: "S", mode: "manual", start: "2026-10-05", finish: "2026-10-20" },
      { name: "C", level: 2, duration: 2 },
      { name: "D", duration: 1 },
    );
    named(project, "D").links.push({ taskId: named(project, "S").id, type: "FS", lag: 0 });
    const result = schedule(project);
    const s = result.info[0]!;
    expect(isoDate(s.start)).toBe("2026-10-05");
    expect(isoDate(s.finish)).toBe("2026-10-20");
    expect(isoDate(s.rollFinish)).toBe("2026-10-06");
    // D waits for the manual summary's own finish.
    expect(named(project, "D").start).toBe("2026-10-21");
  });

  test("looped tasks keep their dates", () => {
    const project = days({ name: "A", start: "2026-10-06", finish: "2026-10-06" }, { name: "B" });
    const a = named(project, "A");
    const b = named(project, "B");
    a.links.push({ taskId: b.id, type: "FS", lag: 0 });
    b.links.push({ taskId: a.id, type: "FS", lag: 0 });
    const result = schedule(project);
    expect(result.looped).toHaveLength(2);
    expect(a.start).toBe("2026-10-06");
  });

  test("manual tasks stay put; a finish before the start is worked out from the duration", () => {
    const project = days(
      { name: "M", mode: "manual", start: "2026-10-07", finish: "2026-10-08", duration: 2 },
      { name: "N", mode: "manual", start: "2026-10-07", duration: 3 },
    );
    named(project, "N").finish = "2026-10-01";
    schedule(project);
    expect(named(project, "M").start).toBe("2026-10-07");
    expect(named(project, "M").finish).toBe("2026-10-08");
    expect(named(project, "N").finish).toBe("2026-10-09");
  });

  test("finish-to-finish and start-to-finish links", () => {
    const project = days({ name: "A", duration: 5 }, { name: "FF", duration: 2 }, { name: "SF", duration: 2 });
    const a = named(project, "A");
    named(project, "FF").links.push({ taskId: a.id, type: "FF", lag: 0 });
    named(project, "SF").links.push({ taskId: a.id, type: "SF", lag: 3 });
    const result = schedule(project);
    expect(named(project, "FF").finish).toBe("2026-10-09");
    expect(named(project, "FF").start).toBe("2026-10-08");
    // SF: finishes on the day before A's start plus the lag.
    expect(named(project, "SF").finish).toBe("2026-10-07");
    expect(result.info.every((info) => Number.isFinite(info.slack))).toBe(true);
  });

  test("must-start-on, finish-no-earlier-than and must-finish-on constraints", () => {
    const project = days(
      { name: "MSO", duration: 2, constraint: { type: "mso", date: "2026-10-10" } },
      { name: "FNET", duration: 2, constraint: { type: "fnet", date: "2026-10-14" } },
      { name: "MFO", duration: 3, constraint: { type: "mfo", date: "2026-10-16" } },
    );
    schedule(project);
    // Saturday moves to Monday.
    expect(named(project, "MSO").start).toBe("2026-10-12");
    expect(named(project, "FNET").finish).toBe("2026-10-14");
    expect(named(project, "MFO").finish).toBe("2026-10-16");
    expect(named(project, "MFO").start).toBe("2026-10-14");
  });

  test("a link out of a summary holds its successor after all its tasks, both passes", () => {
    const project = days(
      { name: "S" },
      { name: "C1", level: 2, duration: 2 },
      { name: "C2", level: 2, duration: 4 },
      { name: "Next", duration: 1 },
    );
    named(project, "Next").links.push({ taskId: named(project, "S").id, type: "FS", lag: 0 });
    const result = schedule(project);
    expect(named(project, "Next").start).toBe("2026-10-09");
    const c2 = result.info[2]!;
    expect(c2.critical).toBe(true);
    expect(result.info[1]!.slack).toBe(2);
  });

  test("start-to-finish successors pull in their predecessor's late finish", () => {
    const project = days({ name: "A", duration: 1 }, { name: "B", duration: 2 });
    named(project, "B").links.push({ taskId: named(project, "A").id, type: "SF", lag: 0 });
    const result = schedule(project);
    expect(result.info[0]!.slack).toBeGreaterThanOrEqual(0);
  });
});

describe("editing manual tasks", () => {
  test("moving a manual milestone moves both its ends", () => {
    const project = plan({ name: "M", mode: "manual", duration: 0, milestone: true });
    const m = named(project, "M");
    moveTaskStart(project, m.id, "2026-10-08", 600);
    expect(m.start).toBe("2026-10-08");
    expect(m.finish).toBe("2026-10-08");
    expect(m.finishOffset).toBe(m.startOffset);
  });

  test("a manual task set to zero days becomes a milestone at its start", () => {
    const project = plan({ name: "M", mode: "manual", duration: 3, finish: "2026-10-07" });
    const m = named(project, "M");
    setDuration(project, m.id, 0);
    expect(m.milestone).toBe(true);
    expect(m.finish).toBe(m.start);
  });

  test("setFinish turns a new finish into a duration", () => {
    const project = plan({ name: "M", mode: "manual", duration: 1 });
    const m = named(project, "M");
    setFinish(project, m.id, "2026-10-09");
    expect(m.duration).toBe(5);
    expect(m.finish).toBe("2026-10-09");
    setFinish(project, m.id, "2026-10-07", 13 * 60);
    expect(m.duration).toBeCloseTo(2 + 4 / 8, 5);
    // Unknown task or a bad date changes nothing.
    setFinish(project, "nope", "2026-10-09");
    setFinish(project, m.id, "not a date");
    expect(m.finish).toBe("2026-10-07");
  });

  test("setFinish on a weekend counts back to Friday", () => {
    const project = plan({ name: "A", duration: 1 });
    const a = named(project, "A");
    setFinish(project, a.id, "2026-10-10");
    expect(a.duration).toBe(5);
  });

  test("clearBaseline drops every task's baseline", () => {
    const project = plan({ name: "A" }, { name: "B" });
    setBaseline(project);
    expect(project.view.baseline).toBe(true);
    clearBaseline(project);
    expect(project.view.baseline).toBe(false);
    expect(project.tasks.every((t) => t.baseline === null)).toBe(true);
  });
});

describe("typed values and CSV", () => {
  test("months are twenty working days", () => {
    expect(parseDuration("1mo")).toBe(20);
    expect(parseDuration("2 months")).toBe(40);
  });

  test("a last row with no newline is kept", () => {
    expect(parseCsv("a,b\n1,2")).toEqual([["a", "b"], ["1", "2"]]);
  });

  test("levels come from a WBS column; a finish with no duration sets the length", () => {
    const project = projectFromRows([
      ["WBS", "Name", "Start", "Finish"],
      ["1", "Phase", "2026-10-05", "2026-10-09"],
      ["1.1", "Work", "2026-10-05", "2026-10-07"],
    ]);
    expect(project.tasks.map((t) => t.level)).toEqual([1, 2]);
    expect(project.tasks[1]!.duration).toBe(3);
  });

  test("recurrence text for every N working days and every month", () => {
    const base: Recurrence = { every: "day", interval: 3, weekdays: [], monthDay: 1, from: MON, until: null, count: 4, duration: 1 };
    expect(recurrenceText(base)).toMatch(/^Every 3 working days, from .*, 4 times$/);
    expect(recurrenceText({ ...base, every: "month", interval: 1, monthDay: 15 })).toMatch(/^Every month on day 15/);
    expect(recurrenceText({ ...base, every: "week", interval: 1, weekdays: [] })).toMatch(/^Every week on Mon/);
  });
});

describe("normalizeRecurrence", () => {
  test("rejects what cannot be a rule", () => {
    expect(normalizeRecurrence(null)).toBeNull();
    expect(normalizeRecurrence("weekly")).toBeNull();
    expect(normalizeRecurrence({ every: "week" })).toBeNull();
  });

  test("clamps each field and fills defaults", () => {
    const rule = normalizeRecurrence({
      every: "fortnight",
      interval: "99",
      weekdays: [1, "3", 9, "x"],
      monthDay: 40,
      from: MON,
      count: 2.6,
      duration: "0.5",
    })!;
    expect(rule).toEqual({
      every: "week", interval: 52, weekdays: [1, 3], monthDay: 31, from: MON,
      until: null, count: 3, duration: 0.5,
    });
  });

  test("an until date wins over a count; no count means ten", () => {
    expect(normalizeRecurrence({ every: "day", from: MON, until: "2026-11-01", count: 4 })!.count).toBeNull();
    const plain = normalizeRecurrence({ every: "month", from: MON, interval: "x", duration: "x" })!;
    expect(plain.count).toBe(10);
    expect(plain.interval).toBe(1);
    expect(plain.duration).toBe(1);
    expect(plain.weekdays).toEqual([]);
  });
});

describe("workStretches", () => {
  test("a split task works in two stretches with their hours", () => {
    const project = plan({ name: "A", duration: 3, splits: [{ at: 1, gap: 2 }] });
    schedule(project);
    const stretches = workStretches(project, named(project, "A"));
    expect(stretches.map((s) => s.hours)).toEqual([8, 16]);
    expect(endDay(stretches[0]!.to)).toBe(dayNumber(MON));
    expect(startDay(stretches[1]!.from)).toBe(dayNumber("2026-10-08"));
  });

  test("a milestone has no work", () => {
    const project = plan({ name: "M", duration: 0 });
    const stretches = workStretches(project, named(project, "M"));
    expect(stretches.reduce((t, s) => t + s.hours, 0)).toBe(0);
  });
});

test("a duration too long to walk day by day is refused, and one in a file is cut", async () => {
  const { MAX_DURATION, parseDuration, setDuration, starterProject } = await import("./project");
  const { normalizeProject } = await import("./normalize");
  const { renderGantt } = await import("./gantt");
  expect([parseDuration("99999"), parseDuration("10000d"), parseDuration("2001w")]).toEqual([null, MAX_DURATION, null]);
  const project = starterProject("2026-10-05");
  const id = project.tasks[1]!.id;
  setDuration(project, id, 1e9);
  expect(project.tasks[1]!.duration).toBe(MAX_DURATION);
  project.tasks[1]!.duration = 1e9;
  const read = normalizeProject(project)!;
  expect(read.tasks[1]!.duration).toBe(MAX_DURATION);
  const { projectFromCsv } = await import("./project");
  expect(projectFromCsv("Name,Duration\nLong,99999d\nShort,3d\n").tasks.map((task) => task.duration)).toEqual([MAX_DURATION, 3]);
  // Three in a row are over a century: drawn by the week, whatever was asked.
  for (const [at, task] of read.tasks.slice(1, 4).entries()) {
    task.duration = MAX_DURATION;
    task.links = at ? [{ taskId: read.tasks[at]!.id, type: "FS", lag: 0 }] : [];
  }
  const day = renderGantt(read, { scale: "day" });
  expect(day.geometry.ppd).toBe(renderGantt(read, { scale: "week" }).geometry.ppd);
  expect(day.geometry.ppd).not.toBe(renderGantt(starterProject("2026-10-05"), { scale: "day" }).geometry.ppd);
});
