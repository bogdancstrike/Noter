/**
 * The dates a plan can hold (limits.ts), and the engine at their edges:
 * a schedule that would run past the end of 2100 stops there, says so,
 * writes only real dates, and never takes long however far things reach.
 */
import { describe, expect, test } from "bun:test";
import type { Project, ProjectTask } from "../../shared/types";
import { clampDay, dateNotice, dateProblem, FileDates, FIRST_DATE, LAST_DATE, LAST_DAY, stoppedText } from "./limits";
import { addLink, assignUids, Clock, dayNumber, defaultCalendar, emptyProject, isoDate, makeTask, MAX_DURATION, schedule, scheduleByDays, workCalendar } from "./project";
import { planHtml } from "./formats";
import { nextWorkday, prevWorkday, workdaysBetween, addWorkdays } from "./workdays";

const MON = "2026-10-05";

function plan(...tasks: Partial<ProjectTask>[]): Project {
  const project = emptyProject("P", MON);
  project.tasks = tasks.map((fields) => makeTask({ start: MON, ...fields }));
  assignUids(project);
  return project;
}

function chain(count: number, duration: number): Project {
  const project = plan(...Array.from({ length: count }, (_, n) => ({ name: `T${n}`, duration })));
  project.tasks.forEach((task, n) => {
    if (n) task.links = [{ taskId: project.tasks[n - 1]!.id, type: "FS", lag: 0 }];
  });
  return project;
}

function took(run: () => void): number {
  const from = performance.now();
  run();
  return performance.now() - from;
}

const inside = (project: Project) => project.tasks.every((task) => [task.start, task.finish].every((date) => /^\d{4}-\d\d-\d\d$/.test(date) && date >= FIRST_DATE && date <= LAST_DATE));

describe("dates typed and read", () => {
  test("a typed date outside the range is explained; one inside, or no date at all, is not", () => {
    expect(dateProblem("9999-12-31")).toBe("9999-12-31 is outside the dates a plan can hold: 1900-01-01 to 2100-12-31.");
    expect(dateProblem("1.1.2101 09:00")).toContain("2101-01-01");
    expect(dateProblem("1899-12-31")).toContain("1900-01-01");
    for (const fine of ["2100-12-31", "1900-01-01", "19.10.2026 13:00", "soon", ""]) expect(dateProblem(fine)).toBeNull();
  });

  test("a file's dates come back to the range, the ones that mean none are left out, and the plan says so", () => {
    const dates = new FileDates();
    expect(["2999-01-01", "1750-05-05", "9999-12-31", "0001-01-01", "2026-10-05", "2099-12-31", "x", null].map((date) => dates.read(date))).toEqual([
      LAST_DATE, FIRST_DATE, null, null, "2026-10-05", "2099-12-31", null, null,
    ]);
    const project = plan({ name: "A" });
    expect(dateNotice([project])).toBe("");
    dates.tell(project);
    dates.tell(project);
    expect(project.properties).toHaveLength(1);
    expect(dateNotice([project])).toContain("2 dates outside 1900-01-01 to 2100-12-31 brought back to it; 2 dates that stand for “none”");
  });

  test("what a plan says about tasks that stop", () => {
    expect(stoppedText(1)).toBe("1 task runs past the dates a plan can hold (1900-01-01 to 2100-12-31) and stops there.");
    expect(stoppedText(3)).toContain("3 tasks run past");
  });
});

describe("a schedule at the edge", () => {
  test("a chain of 300 tasks of 10,000 days stops at the end of 2100, in well under 100 ms", () => {
    for (const run of [schedule, scheduleByDays]) {
      const project = chain(300, MAX_DURATION);
      let result = run(project, false);
      expect(took(() => (result = run(project)))).toBeLessThan(100);
      expect(result.stopped).toHaveLength(299);
      expect(project.tasks.at(-1)!.finish).toBe(LAST_DATE);
      expect(project.tasks[5]!.duration).toBe(MAX_DURATION);
      expect(inside(project)).toBe(true);
      // The same again, however often it runs.
      const before = JSON.stringify(project.tasks);
      run(project);
      expect(JSON.stringify(project.tasks)).toBe(before);
    }
  });

  test("a lag or a lead of any size ends at the edge, in both engines", () => {
    for (const run of [schedule, scheduleByDays]) {
      for (const lag of [1e9, 1e300, -1e9, -1e300]) {
        for (const type of ["FS", "SS", "FF", "SF"] as const) {
          const project = plan({ name: "A", duration: 1 }, { name: "B", duration: 1 });
          project.tasks[1]!.links = [{ taskId: project.tasks[0]!.id, type, lag }];
          let result = run(project, false);
          expect(took(() => (result = run(project)))).toBeLessThan(100);
          expect(inside(project)).toBe(true);
          expect(project.tasks[1]!.start).toBe(lag > 0 ? LAST_DATE : MON);
          expect(result.stopped).toEqual(lag > 0 ? [project.tasks[1]!.id] : []);
          expect(result.info.every((entry) => Number.isFinite(entry.slack))).toBe(true);
        }
      }
    }
  });

  test("the last day off, a pinned finish near the first day, manual tasks and a plan starting at the end", () => {
    for (const scheduler of ["time", "days"] as const) {
      const project = chain(3, MAX_DURATION);
      project.scheduler = scheduler;
      project.calendar.holidays = [LAST_DATE];
      schedule(project);
      expect(project.tasks[2]!.finish).toBe("2100-12-30");

      const early = plan({ name: "A", duration: 100, constraint: { type: "mfo", date: "1900-01-10" } }, { name: "M", duration: 0, constraint: { type: "mfo", date: FIRST_DATE } });
      early.scheduler = scheduler;
      expect(schedule(early).stopped).toContain(early.tasks[0]!.id);
      expect(inside(early)).toBe(true);

      const late = plan({ name: "A", duration: 3 }, { name: "B", duration: 2, mode: "manual", start: LAST_DATE, finish: LAST_DATE });
      late.scheduler = scheduler;
      late.start = LAST_DATE;
      late.calendar.holidays = [LAST_DATE];
      expect(schedule(late).stopped).toHaveLength(2);
      expect(inside(late)).toBe(true);
    }
  });

  test("a 24-hour calendar reaches the end of the last day and no further", () => {
    const project = chain(4, MAX_DURATION);
    project.calendars = [{ name: "24", workDays: Array(7).fill(true), holidays: [], hoursPerDay: 24 }];
    for (const task of project.tasks) task.calendar = "24";
    project.tasks[3]!.links[0]!.lag = 1e6;
    schedule(project);
    expect(project.tasks[3]!.finish).toBe(LAST_DATE);
    expect(inside(project)).toBe(true);
  });
});

describe("counting working days", () => {
  test("agrees with walking the days, around holidays and before 1970 too", () => {
    const holidays = ["1969-12-25", "1970-01-01", "1970-01-02", "1970-01-03", "2026-10-07", "2026-10-12", "2026-10-13", "9999-12-31", "0001-01-01", "soon"];
    for (const workDays of [defaultCalendar().workDays, [true, false, false, true, false, false, true], Array(7).fill(false)]) {
      const calendar = { ...defaultCalendar(), workDays, holidays };
      const cal = workCalendar(calendar);
      for (const from of [dayNumber("1969-12-15"), dayNumber("2026-09-28")]) {
        for (let day = from; day < from + 40; day += 1) {
          let next = day;
          while (!cal.isWork(next)) next += 1;
          let previous = day;
          while (!cal.isWork(previous)) previous -= 1;
          expect([nextWorkday(cal, day), prevWorkday(cal, day)]).toEqual([next, previous]);
          let count = 0;
          for (let at = from; at <= day; at += 1) if (cal.isWork(at)) count += 1;
          expect(workdaysBetween(cal, from, day)).toBe(count);
          if (count > 1) expect(addWorkdays(cal, from, count - 1)).toBe(prevWorkday(cal, day));
        }
      }
    }
  });

  test("a clock is made without walking its days, however far it is asked", () => {
    const calendar = { ...defaultCalendar(), holidays: ["2026-12-25"] };
    const ms = took(() => {
      for (let n = 0; n < 2_000; n += 1) {
        const clock = new Clock(calendar, dayNumber(MON));
        clock.endAt(clock.toWork(LAST_DAY) - n);
      }
    });
    expect(ms).toBeLessThan(200);
    expect(isoDate(clampDay(1e12))).toBe(LAST_DATE);
  });
});

test("a milestone that follows a milestone is on its day, not the day before", () => {
  for (const scheduler of ["time", "days"] as const) {
    const project = plan(
      { name: "Kickoff", duration: 0 },
      { name: "Signed", duration: 0 },
      { name: "Work", duration: 2 },
      { name: "Done", duration: 0 },
      { name: "Told", duration: 0 },
      { name: "Go", duration: 0, constraint: { type: "snet", date: "2026-10-19" } },
      { name: "Phase" },
      { name: "Gate", level: 2, duration: 0, constraint: { type: "snet", date: "2026-10-20" } },
      { name: "After", duration: 0 },
      { name: "Later", duration: 0 },
    );
    project.scheduler = scheduler;
    const id = (name: string) => project.tasks.find((task) => task.name === name)!.id;
    for (const [from, to] of [["Kickoff", "Signed"], ["Signed", "Work"], ["Work", "Done"], ["Done", "Told"], ["Phase", "After"]] as const) expect(addLink(project, id(from), id(to))).toBeNull();
    addLink(project, id("Go"), id("Later"), "FF");
    const result = schedule(project);
    const on = Object.fromEntries(project.tasks.map((task) => [task.name, task.start]));
    // By days a milestone marks the end of its day, so the work after it starts the next; by time it starts with it.
    const done = scheduler === "time" ? "2026-10-06" : "2026-10-07";
    expect(on).toMatchObject({ Kickoff: MON, Signed: MON, Done: done, Told: done, Go: "2026-10-19", After: "2026-10-20", Later: "2026-10-19" });
    expect(isoDate(result.start)).toBe(MON);
  }
});

test("what is printed of such a plan says so", () => {
  const project = chain(4, MAX_DURATION);
  expect(planHtml({ kind: "project", id: 'b"1', caption: "", project }, "landscape")).toMatch(/<figure[^>]* id="b&quot;1">.*tasks run past the dates a plan can hold/);
});
