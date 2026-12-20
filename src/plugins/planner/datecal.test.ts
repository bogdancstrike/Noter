import { describe, expect, test } from "bun:test";
import { dayNumber } from "../../shared/dates";
import { dayRules, workingTimes } from "./datecal";

describe("workingTimes", () => {
  test("every half hour of a working day, from its start or to its end", () => {
    const starts = workingTimes(8, false);
    expect(starts.length).toBe(17);
    expect(starts[0]).toBeLessThan(starts[1]!);
    const ends = workingTimes(8, true);
    expect(new Set(ends).size).toBe(ends.length);
  });
});

describe("dayRules", () => {
  test("a plan's calendar as the date picker asks it", () => {
    const rules = dayRules({ name: "Standard", workDays: [false, true, true, true, true, true, false], holidays: ["2026-10-14"], hoursPerDay: 8 });
    expect(rules.isWork(dayNumber("2026-10-13"))).toBe(true);
    expect(rules.isWork(dayNumber("2026-10-14"))).toBe(false);
    expect(rules.isWork(dayNumber("2026-10-17"))).toBe(false);
    expect(rules.holidays).toEqual(["2026-10-14"]);
    expect(rules.times(false)).toEqual(workingTimes(8, false));
  });
});
