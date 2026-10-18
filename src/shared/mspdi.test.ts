import { describe, expect, test } from "bun:test";
import { looksLikeMspdi, parseIsoDuration, projectFromMspdi, toMspdi } from "./mspdi";
import { formatPredecessors, formatResources, schedule, starterProject } from "./project";
import { parseXml, textOf } from "./xml";

const MON = "2026-10-05";

describe("the XML reader", () => {
  test("elements, attributes, entities, CDATA and comments", () => {
    const root = parseXml(
      `<?xml version="1.0"?><!-- hi --><a x="1 &gt; 0"><b>Tom &amp; Jerry</b><c><![CDATA[<raw>]]></c><d/></a>`,
    );
    expect(root.name).toBe("a");
    expect(root.attrs.x).toBe("1 > 0");
    expect(textOf(root, "b")).toBe("Tom & Jerry");
    expect(textOf(root, "c")).toBe("<raw>");
    expect(root.children.map((entry) => entry.name)).toEqual(["b", "c", "d"]);
  });

  test("namespace prefixes are dropped", () => {
    expect(parseXml(`<p:Project xmlns:p="x"><p:Name>n</p:Name></p:Project>`).children[0]!.name).toBe("Name");
  });

  test("no XML at all is an error", () => {
    expect(() => parseXml("   ")).toThrow();
  });
});

describe("MS Project XML", () => {
  test("ISO durations", () => {
    expect(parseIsoDuration("PT88H0M0S")).toBe(88);
    expect(parseIsoDuration("PT0H30M0S")).toBe(0.5);
    expect(parseIsoDuration("P2DT4H")).toBe(52);
  });

  test("a plan written out reads back the same", () => {
    const project = starterProject(MON);
    project.calendar.holidays = ["2026-10-14", "2026-10-15", "2026-12-25"];
    project.tasks[2]!.notes = "Use <care> & attention";
    project.tasks[1]!.percent = 50;
    project.properties.push({ label: "Author", value: "Noter" });
    schedule(project);
    const xml = toMspdi(project);
    expect(looksLikeMspdi(xml)).toBe(true);

    const back = projectFromMspdi(xml);
    expect(back.name).toBe(project.name);
    expect(back.calendar.holidays).toEqual(project.calendar.holidays);
    expect(back.calendar.workDays).toEqual(project.calendar.workDays);
    expect(back.tasks.map((task) => [task.name, task.level, task.start, task.finish, task.duration])).toEqual(
      project.tasks.map((task) => [task.name, task.level, task.start, task.finish, task.duration]),
    );
    expect(back.tasks.map((task) => formatPredecessors(back, task))).toEqual(
      project.tasks.map((task) => formatPredecessors(project, task)),
    );
    expect(back.tasks.map((task) => formatResources(back, task))).toEqual(
      project.tasks.map((task) => formatResources(project, task)),
    );
    expect(back.tasks[2]!.notes).toBe("Use <care> & attention");
    expect(back.tasks[1]!.percent).toBe(50);
    expect(back.tasks.find((task) => task.name === "Done")!.milestone).toBe(true);
    expect(back.properties.find((entry) => entry.label === "Author")?.value).toBe("Noter");
  });

  test("what MPXJ writes for a manually scheduled .mpp", () => {
    // Trimmed from a real MPXJ conversion: a project summary row, manual
    // tasks, a Sunday start, a calendar where Saturday is not worked and
    // a 2003-style exception, and an unassigned-resource assignment.
    const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Project xmlns="http://schemas.microsoft.com/project">
  <Title>PlanProiect</Title><Author>Someone</Author>
  <StartDate>2026-10-15T08:00:00</StartDate><MinutesPerDay>480</MinutesPerDay><CalendarUID>1</CalendarUID>
  <Calendars><Calendar><UID>1</UID><Name>Standard</Name><IsBaseCalendar>1</IsBaseCalendar><WeekDays>
    <WeekDay><DayType>1</DayType><DayWorking>0</DayWorking></WeekDay>
    <WeekDay><DayType>2</DayType><DayWorking>1</DayWorking></WeekDay>
    <WeekDay><DayType>3</DayType><DayWorking>1</DayWorking></WeekDay>
    <WeekDay><DayType>4</DayType><DayWorking>1</DayWorking></WeekDay>
    <WeekDay><DayType>5</DayType><DayWorking>1</DayWorking></WeekDay>
    <WeekDay><DayType>6</DayType><DayWorking>1</DayWorking></WeekDay>
    <WeekDay><DayType>7</DayType><DayWorking>0</DayWorking></WeekDay>
    <WeekDay><DayType>0</DayType><DayWorking>0</DayWorking><TimePeriod><FromDate>2026-12-01T00:00:00</FromDate><ToDate>2026-12-01T23:59:00</ToDate></TimePeriod></WeekDay>
  </WeekDays></Calendar></Calendars>
  <Tasks>
    <Task><UID>0</UID><ID>0</ID><Name>PlanProiect</Name><OutlineLevel>0</OutlineLevel><Summary>1</Summary></Task>
    <Task><UID>5</UID><ID>1</ID><Name>CNUPEE-PKI-Prod</Name><Manual>1</Manual><OutlineLevel>1</OutlineLevel>
      <Start>2026-10-18T08:00:00</Start><Finish>2026-11-13T17:00:00</Finish><Duration>PT160H0M0S</Duration></Task>
    <Task><UID>31</UID><ID>2</ID><Name>Achizitie hardware</Name><Manual>1</Manual><OutlineLevel>2</OutlineLevel>
      <Start>2026-10-18T08:00:00</Start><Finish>2026-10-30T17:00:00</Finish><Duration>PT88H0M0S</Duration></Task>
    <Task><UID>36</UID><ID>3</ID><Name>Profil mTLS</Name><Manual>1</Manual><OutlineLevel>2</OutlineLevel>
      <Start>2026-11-06T08:00:00</Start><Finish>2026-11-11T17:00:00</Finish><Duration>PT32H0M0S</Duration></Task>
    <Task><UID>37</UID><ID>4</ID><Name>Testare PKI</Name><Manual>0</Manual><OutlineLevel>2</OutlineLevel>
      <Start>2026-11-12T08:00:00</Start><Finish>2026-11-13T17:00:00</Finish><Duration>PT16H0M0S</Duration>
      <PredecessorLink><PredecessorUID>36</PredecessorUID><Type>1</Type><LinkLag>0</LinkLag></PredecessorLink></Task>
    <Task><UID>40</UID><ID>5</ID><Name>Blank</Name><IsNull>1</IsNull><OutlineLevel>1</OutlineLevel></Task>
  </Tasks>
  <Resources><Resource><UID>0</UID><ID>0</ID><Type>1</Type></Resource></Resources>
  <Assignments><Assignment><UID>3</UID><TaskUID>31</TaskUID><ResourceUID>-65535</ResourceUID></Assignment></Assignments>
</Project>`;
    const project = projectFromMspdi(xml);
    expect(project.name).toBe("PlanProiect");
    expect(project.calendar.workDays).toEqual([false, true, true, true, true, true, false]);
    expect(project.calendar.holidays).toEqual(["2026-12-01"]);
    expect(project.tasks.map((task) => task.name)).toEqual(["CNUPEE-PKI-Prod", "Achizitie hardware", "Profil mTLS", "Testare PKI"]);
    const hardware = project.tasks[1]!;
    expect(hardware.mode).toBe("manual");
    expect(hardware.start).toBe("2026-10-18"); // a Sunday, kept as Project had it
    expect(hardware.finish).toBe("2026-10-30");
    expect(hardware.duration).toBe(11);
    expect(project.tasks[3]!.start).toBe("2026-11-12");
    expect(formatPredecessors(project, project.tasks[3]!)).toBe("3");
    expect(project.resources).toEqual([]);
    expect(project.properties.find((entry) => entry.label === "Author")?.value).toBe("Someone");
  });

  test("an auto task held later than its links allow keeps its date", () => {
    const xml = `<Project xmlns="http://schemas.microsoft.com/project"><StartDate>2026-10-05T08:00:00</StartDate><Tasks>
      <Task><UID>1</UID><Name>Late</Name><OutlineLevel>1</OutlineLevel><Start>2026-10-14T08:00:00</Start><Finish>2026-10-15T17:00:00</Finish><Duration>PT16H0M0S</Duration></Task>
    </Tasks></Project>`;
    const project = projectFromMspdi(xml);
    expect(project.tasks[0]!.start).toBe("2026-10-14");
    expect(project.tasks[0]!.constraint).toEqual({ type: "snet", date: "2026-10-14" });
  });

  test("other XML is not taken for a project", () => {
    expect(looksLikeMspdi(`<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"/>`)).toBe(false);
    expect(() => projectFromMspdi(`<svg/>`)).toThrow();
  });
});

describe("MS Project XML with hours and calendars", () => {
  test("times, hour durations, hour lags and task calendars survive the trip", () => {
    const project = starterProject(MON);
    project.calendars = [{ name: "24 Hours", workDays: [true, true, true, true, true, true, true], holidays: ["2026-12-25"], hoursPerDay: 24 }];
    const [, scope, design] = project.tasks;
    scope!.duration = 0.5;
    design!.links[0]!.lag = 0.25;
    design!.calendar = "24 Hours";
    schedule(project);
    const xml = toMspdi(project);
    expect(xml).toContain("<Name>24 Hours</Name>");
    expect(xml).toContain("<Duration>PT4H0M0S</Duration>");
    expect(xml).toContain("<FromTime>00:00:00</FromTime>");
    const back = projectFromMspdi(xml);
    expect(back.calendars.map((c) => [c.name, c.hoursPerDay, c.holidays])).toEqual([["24 Hours", 24, ["2026-12-25"]]]);
    expect(back.tasks[2]!.calendar).toBe("24 Hours");
    expect(back.tasks[1]!.duration).toBe(0.5);
    expect(back.tasks[2]!.links[0]!.lag).toBe(0.25);
    const when = (p: typeof project) => p.tasks.map((t) => [t.start, t.startOffset, t.finish, t.finishOffset]);
    expect(when(back)).toEqual(when(project));
  });
});

describe("deadlines in MS Project XML", () => {
  test("a deadline goes out and comes back", () => {
    const project = starterProject(MON);
    project.tasks[4]!.deadline = "2026-10-21";
    schedule(project);
    const xml = toMspdi(project);
    expect(xml).toContain("<Deadline>2026-10-21T17:00:00</Deadline>");
    expect(projectFromMspdi(xml).tasks[4]!.deadline).toBe("2026-10-21");
  });
});
