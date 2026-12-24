/**
 * What a plan loses on its way through a file: nothing. Hours in links,
 * recurring days off, midnight ends, pinned dates and dates no plan can
 * hold, through a note, MS Project XML, CSV and Excel's rows.
 */
import { describe, expect, test } from "bun:test";
import { CONSTRAINT_LABEL, type Project, type ProjectTask } from "../../shared/types";
import { dateNotice, FileDates, FIRST_DATE, LAST_DATE } from "./limits";
import { projectFromMspdi, toMspdi } from "./mspdi";
import { exceptionDates } from "./mspdidays";
import { normalizeProject } from "./normalize";
import { PLAN_TEXT_OPENER } from "./formats";
import { addLink, assignUids, emptyProject, makeTask, occurrences, parseDuration, projectFromCsv, projectFromRows, projectToCsv, schedule, setDuration } from "./project";
import { parseXml } from "../../shared/xml";

const MON = "2026-10-05";

function plan(...tasks: Partial<ProjectTask>[]): Project {
  const project = emptyProject("P", MON);
  project.tasks = tasks.map((fields) => makeTask({ start: MON, ...fields }));
  assignUids(project);
  return project;
}

const dates = (project: Project) => project.tasks.map((task) => [task.name, task.start, task.startOffset, task.finish, task.finishOffset]);

describe("a note", () => {
  test("hours of lag and lead are kept, on any length of day", () => {
    for (const hoursPerDay of [8, 7.5, 24]) {
      const project = plan({ name: "A", duration: 2 }, { name: "B", duration: 1 }, { name: "C", duration: 1 });
      project.calendar.hoursPerDay = hoursPerDay;
      const [a, b, c] = project.tasks as [ProjectTask, ProjectTask, ProjectTask];
      addLink(project, a.id, b.id, "FS", parseDuration("4h", hoursPerDay)!);
      addLink(project, a.id, c.id, "FS", -parseDuration("90m", hoursPerDay)!);
      schedule(project);
      const back = normalizeProject(JSON.parse(JSON.stringify(project)));
      expect(back.tasks[1]!.links[0]!.lag).toBeCloseTo(4 / hoursPerDay, 9);
      expect(back.tasks[2]!.links[0]!.lag).toBeCloseTo(-1.5 / hoursPerDay, 9);
      expect(dates(back)).toEqual(dates(project));
    }
  });

  test("dates outside a plan come back to it, and the plan says so; the ones that mean none go", () => {
    const raw = JSON.parse(JSON.stringify(plan({ name: "A", deadline: "9999-12-31", constraint: { type: "snet", date: "2500-01-01" } }, { name: "B", mode: "manual", start: "0001-01-01", finish: "9999-12-31" })));
    raw.calendar.holidays = ["9999-12-31", "2026-12-25"];
    raw.statusDate = "9999-12-31";
    raw.tasks[1].recurrence = { every: "month", from: MON, until: "9999-12-31" };
    const from = performance.now();
    const project = normalizeProject(raw);
    expect(performance.now() - from).toBeLessThan(200);
    expect(project.tasks[0]).toMatchObject({ deadline: null, constraint: { type: "snet", date: LAST_DATE }, start: LAST_DATE });
    expect(project.tasks[1]).toMatchObject({ start: MON });
    expect(project.tasks[1]!.recurrence!.until).toBeNull();
    expect(project.calendar.holidays).toEqual(["2026-12-25"]);
    expect(project.statusDate).toBeNull();
    expect(dateNotice([project])).toContain("1 date outside");
    // Read again, it is as it was.
    // Read again, there is nothing left to change: what the first reading did stays as a fact.
    const again = normalizeProject(JSON.parse(JSON.stringify(project)));
    expect(dateNotice([again])).toBe("");
    expect({ ...again, properties: [] }).toEqual({ ...project, properties: [] });
    expect(again.properties.at(-1)!.value).toBe(project.properties.at(-1)!.value);
  });
});

test("occurrences stay inside the plan's dates", () => {
  const calendar = plan().calendar;
  for (const every of ["day", "week", "month"] as const) {
    const days = occurrences({ every, interval: 1, weekdays: [5], monthDay: 31, from: "2100-11-01", until: null, count: 500, duration: 1 }, { ...calendar, holidays: ["2100-12-31"] });
    expect(days.length).toBeGreaterThan(0);
    expect(days.every((day) => day < LAST_DATE)).toBe(true);
  }
});

describe("durations", () => {
  test("a duration as the planner shows it reads back", () => {
    expect(parseDuration("1h30m")).toBe(0.1875);
    expect(parseDuration("1d 4h")).toBe(1.5);
    expect(parseDuration("2w 3 days")).toBe(13);
    expect(parseDuration("1,5h 30min?")).toBe(0.25);
    for (const wrong of ["1 30", "1h30", "h", "1x", "1h 2x", "", "3 4d"]) expect(parseDuration(wrong)).toBeNull();
  });

  test("an hour and a half goes through CSV with its links", () => {
    const project = plan({ name: "A" }, { name: "B", duration: 1 });
    setDuration(project, project.tasks[0]!.id, parseDuration("1h30m")!);
    addLink(project, project.tasks[0]!.id, project.tasks[1]!.id, "FS", parseDuration("1h30m")!);
    schedule(project);
    const back = projectFromCsv(projectToCsv(project));
    expect(back.tasks.map((task) => task.duration)).toEqual([0.1875, 1]);
    expect(back.tasks[1]!.links.map((link) => [link.type, link.lag])).toEqual([["FS", 0.1875]]);
    expect(dates(back)).toEqual(dates(project));
  });
});

describe("sheets keep the rules", () => {
  const made = () => {
    const project = plan(
      { name: "A", duration: 5 },
      { name: "B", duration: 1 },
      { name: "Pinned", duration: 2, constraint: { type: "mso", date: "2026-10-14" } },
      { name: "Late", duration: 1, constraint: { type: "fnlt", date: "2026-10-30" } },
      { name: "P", duration: 1 },
      { name: "Child", level: 2, duration: 1 },
    );
    addLink(project, project.tasks[0]!.id, project.tasks[1]!.id);
    addLink(project, project.tasks[0]!.id, project.tasks[4]!.id);
    schedule(project);
    return project;
  };

  test("constraints read back as they were, and linked tasks still follow their links", () => {
    const project = made();
    const back = projectFromCsv(projectToCsv(project));
    expect(back.tasks.map((task) => task.constraint)).toEqual(project.tasks.map((task) => task.constraint));
    expect(dates(back)).toEqual(dates(project));
    setDuration(back, back.tasks[0]!.id, 1);
    schedule(back);
    expect(back.tasks[1]!.start).toBe("2026-10-06");
    expect(back.tasks[5]!.start).toBe("2026-10-06");
  });

  test("the workbook's words for them read too; a start on its own still holds an unlinked task", () => {
    const back = projectFromRows([
      ["Task", "Duration", "Start", "Constraint", "Constraint Date"],
      ["A", "1 day", MON, "", ""],
      ["B", "1 day", "2026-10-12", CONSTRAINT_LABEL.fnet, "2026-10-12"],
      ["C", "1 day", "2026-10-13", CONSTRAINT_LABEL.asap, ""],
      ["D", "1 day", "2026-10-14", "Must Start On", ""],
    ]);
    expect(back.tasks.map((task) => task.constraint)).toEqual([
      { type: "asap", date: null },
      { type: "fnet", date: "2026-10-12" },
      { type: "snet", date: "2026-10-13" },
      { type: "snet", date: "2026-10-14" },
    ]);
  });

  test("a sheet's dates no plan can hold: 9999 as a deadline is none, and the plan says it", () => {
    const from = performance.now();
    const opened = PLAN_TEXT_OPENER.open(`Name,Duration,Start,Deadline\nOne,2d,${MON},9999-12-31\nTwo,2d,2999-01-04,1700-01-01\n`, "a.csv");
    expect(performance.now() - from).toBeLessThan(200);
    const project = (opened.doc.pages[0]!.blocks[0] as unknown as { project: Project }).project;
    expect(project.tasks.map((task) => [task.start, task.deadline])).toEqual([[MON, null], [LAST_DATE, FIRST_DATE]]);
    const notice = dateNotice([project]);
    expect(notice).toContain("2 dates outside");
    expect(notice).toContain("left out");
    expect(PLAN_TEXT_OPENER.open("Name\nOne\n", "a.csv").message).toBe("Read a.csv as a plan. Save to keep it.");
  });
});

describe("MS Project XML", () => {
  // The rules and dates MPXJ 14 gives for the same exceptions.
  const exception = (fields: string, from = MON, to = "2030-01-01") =>
    exceptionDates(parseXml(`<Exception><TimePeriod><FromDate>${from}T00:00:00</FromDate><ToDate>${to}T23:59:00</ToDate></TimePeriod>${fields}</Exception>`), new FileDates());

  test("recurring days off are only the days of the rule", () => {
    expect(exception("<Occurrences>10</Occurrences><Type>2</Type><Month>11</Month><MonthDay>25</MonthDay>", "2025-12-25", "2034-12-25")).toEqual(
      Array.from({ length: 10 }, (_, n) => `${2025 + n}-12-25`),
    );
    const six = "<EnteredByOccurrences>1</EnteredByOccurrences><Occurrences>6</Occurrences>";
    expect(exception(`${six}<Type>3</Type><MonthItem>4</MonthItem><MonthPosition>4</MonthPosition><Month>4</Month>`, "2026-01-05", "2026-01-05")).toEqual(["2026-05-25", "2027-05-31", "2028-05-29", "2029-05-28", "2030-05-27", "2031-05-26"]);
    expect(exception(`${six}<Type>4</Type><Period>2</Period><MonthDay>31</MonthDay>`, "2026-01-31")).toEqual(["2026-01-31", "2026-03-31", "2026-05-31", "2026-07-31", "2026-09-30", "2026-11-30"]);
    expect(exception(`${six}<Type>5</Type><Period>1</Period><MonthItem>8</MonthItem><MonthPosition>1</MonthPosition>`, "2026-01-09")).toEqual(["2026-01-09", "2026-02-13", "2026-03-13", "2026-04-10", "2026-05-08", "2026-06-12"]);
    expect(exception(`${six}<Type>6</Type><Period>2</Period><DaysOfWeek>10</DaysOfWeek>`, "2026-01-05")).toEqual(["2026-01-05", "2026-01-07", "2026-01-19", "2026-01-21", "2026-02-02", "2026-02-04"]);
    expect(exception(`${six}<Type>7</Type><Period>3</Period>`, "2026-01-05")).toEqual(["2026-01-05", "2026-01-08", "2026-01-11", "2026-01-14", "2026-01-17", "2026-01-20"]);
    // A run of days, with a type or none.
    expect(exception("<Occurrences>1</Occurrences><Type>1</Type>", "2026-12-24", "2026-12-26")).toEqual(["2026-12-24", "2026-12-25", "2026-12-26"]);
    expect(exception("", "2026-12-24", "2026-12-24")).toEqual(["2026-12-24"]);
    // Any weekend day, the last of the month.
    expect(exception("<Type>5</Type><MonthItem>2</MonthItem><MonthPosition>4</MonthPosition>", "2026-10-01", "2026-11-30")).toEqual(["2026-10-31", "2026-11-29"]);
  });

  test("a rule that never ends, or cannot happen, takes no time", () => {
    const from = performance.now();
    expect(exception("<Type>2</Type><Month>11</Month><MonthDay>25</MonthDay>", "0001-01-01", "9999-12-31").at(-1)).toBe("2100-12-25");
    expect(exception("<Type>6</Type><DaysOfWeek>0</DaysOfWeek>", MON, "9999-12-31")).toEqual([]);
    expect(exception("<Type>7</Type><Period>0</Period>", MON, "9999-12-31").length).toBeLessThanOrEqual(5_000);
    expect(performance.now() - from).toBeLessThan(200);
  });

  test("work around the clock ends at midnight and comes back whole", () => {
    const project = plan({ name: "Night", duration: 6, calendar: "24" }, { name: "Next", duration: 1 }, { name: "Gate", duration: 0 }, { name: "Shift", duration: 1, calendar: "24" });
    project.calendars = [{ name: "24", workDays: Array(7).fill(true), holidays: [], hoursPerDay: 24 }];
    addLink(project, project.tasks[0]!.id, project.tasks[1]!.id);
    addLink(project, project.tasks[1]!.id, project.tasks[2]!.id);
    project.tasks[3]!.deadline = "2026-10-30";
    schedule(project);
    const back = projectFromMspdi(toMspdi(project));
    expect(dates(back)).toEqual(dates(project));
    expect(back.tasks.map((task) => task.constraint.type)).toEqual(["asap", "asap", "asap", "asap"]);
    expect(back.tasks[3]!.deadline).toBe("2026-10-30");

    // A plan that is itself around the clock.
    const always = plan({ name: "A", duration: 2, deadline: "2026-10-30", baseline: { start: MON, finish: "2026-10-06" } }, { name: "B", duration: 1, constraint: { type: "fnlt", date: "2026-10-20" } });
    always.calendar = { name: "24", workDays: Array(7).fill(true), holidays: [], hoursPerDay: 24 };
    always.statusDate = "2026-10-06";
    schedule(always);
    const xml = toMspdi(always);
    expect(xml).toContain("<Start>2026-10-05T00:00:00</Start><Finish>2026-10-07T00:00:00</Finish><Duration>");
    const again = projectFromMspdi(xml);
    expect(dates(again)).toEqual(dates(always));
    expect(again.statusDate).toBe("2026-10-06");
    expect(again.tasks.map((task) => [task.deadline, task.constraint, task.baseline])).toEqual(always.tasks.map((task) => [task.deadline, task.constraint, task.baseline]));
  });

  test("dates outside a plan come back to it, and the plan says so", () => {
    const xml = toMspdi(plan({ name: "A", deadline: "2026-10-30" })).replace("2026-10-30T17:00:00", "9999-12-31T00:00:00").replace("<StartDate>2026", "<StartDate>1026");
    const project = projectFromMspdi(xml);
    expect(project.tasks[0]!.deadline).toBeNull();
    expect(project.start).toBe(FIRST_DATE);
    expect(dateNotice([project])).toContain("1 date outside");
  });
});

describe("calendar exceptions no file should hold", () => {
  const read = (rule: string, from = "2026-12-25", to = "2090-12-31") =>
    projectFromMspdi(
      `<?xml version="1.0"?><Project xmlns="http://schemas.microsoft.com/project"><StartDate>2026-10-05T08:00:00</StartDate><CalendarUID>1</CalendarUID><Calendars><Calendar><UID>1</UID><Name>S</Name><IsBaseCalendar>1</IsBaseCalendar><Exceptions><Exception><TimePeriod><FromDate>${from}T00:00:00</FromDate><ToDate>${to}T23:59:00</ToDate></TimePeriod>${rule}<DayWorking>0</DayWorking></Exception></Exceptions></Calendar></Calendars></Project>`,
    );

  test("a period, a month or a weekday out of all bounds ends, with the days it does mean", () => {
    const begun = performance.now();
    for (const period of ["300000", "1e300", "-5", "x"]) {
      for (const type of [2, 3, 4, 5, 6, 7]) {
        const { holidays } = read(`<Occurrences>10</Occurrences><EnteredByOccurrences>1</EnteredByOccurrences><Type>${type}</Type><Period>${period}</Period><Month>11</Month><MonthDay>25</MonthDay><DaysOfWeek>32</DaysOfWeek>`).calendar;
        expect(holidays.length).toBeLessThanOrEqual(10);
        for (const day of holidays) expect(day <= LAST_DATE && day >= FIRST_DATE).toBe(true);
      }
    }
    // A month's "item" that names no day: no comparison with it is ever true.
    for (const type of [3, 5]) expect(read(`<Type>${type}</Type><MonthItem>12</MonthItem><MonthPosition>-1</MonthPosition>`).calendar.holidays).toEqual([]);
    expect(performance.now() - begun).toBeLessThan(2_000);
  });

  test("one past the last date is left out and counted, not put on the last date", () => {
    const project = read("<Type>1</Type>", "2150-12-25", "2150-12-26");
    expect(project.calendar.holidays).toEqual([]);
    expect(dateNotice([project])).toContain("1 day off outside");
  });
});
