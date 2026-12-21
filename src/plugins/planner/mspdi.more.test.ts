import { describe, expect, test } from "bun:test";
import { projectFileStem, projectFromMspdi, toMspdi } from "./mspdi";
import { emptyProject, makeTask, schedule } from "./project";

const MON = "2026-10-05";

function wrap(tasks: string): string {
  return `<Project xmlns="http://schemas.microsoft.com/project"><StartDate>2026-10-05T08:00:00</StartDate><Tasks>${tasks}</Tasks></Project>`;
}

describe("reading MS Project XML, edge cases", () => {
  test("a finish at midnight means the work ended the previous working day", () => {
    const project = projectFromMspdi(
      wrap(`<Task><UID>1</UID><Name>T</Name><OutlineLevel>1</OutlineLevel><Manual>1</Manual>
        <Start>2026-10-05T08:00:00</Start><Finish>2026-10-12T00:00:00</Finish><Duration>PT40H0M0S</Duration></Task>`),
    );
    const task = project.tasks[0]!;
    // Monday the 12th at 00:00 is the end of Friday the 9th.
    expect(task.finish).toBe("2026-10-09");
    expect(task.finishOffset).toBe(1);
  });

  test("a recurrence field with broken JSON is ignored", () => {
    const project = projectFromMspdi(
      wrap(`<Task><UID>1</UID><Name>T</Name><OutlineLevel>1</OutlineLevel>
        <Start>2026-10-05T08:00:00</Start><Finish>2026-10-05T17:00:00</Finish><Duration>PT8H0M0S</Duration>
        <ExtendedAttribute><FieldID>188744016</FieldID><Value>noter-recurrence:{not json</Value></ExtendedAttribute></Task>`),
    );
    expect(project.tasks[0]!.recurrence).toBeNull();
    expect(project.tasks[0]!.name).toBe("T");
  });
});

describe("writing MS Project XML, edge cases", () => {
  test("a manual task carries its manual start, finish and duration", () => {
    const project = emptyProject("P", MON);
    project.tasks = [makeTask({ name: "M", mode: "manual", start: MON, finish: "2026-10-06", duration: 2 })];
    schedule(project);
    const xml = toMspdi(project);
    expect(xml).toContain("<Manual>1</Manual>");
    expect(xml).toContain("<ManualStart>2026-10-05T08:00:00</ManualStart>");
    expect(xml).toMatch(/<ManualFinish>2026-10-06T17:00:00<\/ManualFinish>/);
    expect(xml).toContain("<ManualDuration>PT16H0M0S</ManualDuration>");
    const back = projectFromMspdi(xml);
    expect(back.tasks[0]!.mode).toBe("manual");
    expect(back.tasks[0]!.finish).toBe("2026-10-06");
  });

  test("a split task nobody is assigned to is written against Project's placeholder resource", () => {
    const project = emptyProject("P", MON);
    project.tasks = [makeTask({ name: "S", start: MON, duration: 3, splits: [{ at: 1, gap: 1 }] })];
    schedule(project);
    const xml = toMspdi(project);
    expect(xml).toContain("<ResourceUID>-65535</ResourceUID>");
    expect(xml).toContain("<TimephasedData>");
  });

  test("the file stem is the plan's name made safe for a file name", () => {
    expect(projectFileStem({ ...emptyProject("Q3: launch/plan?", MON) })).toBe("Q3- launch-plan-");
    expect(projectFileStem({ ...emptyProject("", MON) })).toBe("project");
    expect(projectFileStem({ ...emptyProject("   ", MON) })).toBe("project");
  });
});
