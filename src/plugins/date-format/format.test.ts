import { describe, expect, test } from "bun:test";
import { BUILTIN_FORMATS, endOfWeek, formatDate, isoWeek, ordinal, reformatIsoDates, startOfWeek } from "./format";

// Thursday 17 December 2026, 15:04:05.
const DATE = new Date(2026, 11, 17, 15, 4, 5);

describe("formatDate", () => {
  test("every token", () => {
    expect(formatDate(DATE, "YYYY YY GGGG Q")).toBe("2026 26 2026 4");
    expect(formatDate(DATE, "M MM MMM MMMM")).toBe("12 12 Dec December");
    expect(formatDate(DATE, "D DD Do")).toBe("17 17 17th");
    expect(formatDate(DATE, "d dd ddd dddd")).toBe("4 Th Thu Thursday");
    expect(formatDate(DATE, "H HH h hh A a")).toBe("15 15 3 03 PM pm");
    expect(formatDate(DATE, "m mm s ss")).toBe("4 04 5 05");
    expect(formatDate(DATE, "W WW")).toBe("51 51");
    expect(formatDate(DATE, "X")).toBe(String(Math.floor(DATE.getTime() / 1000)));
    expect(formatDate(DATE, "x")).toBe(String(DATE.getTime()));
    expect(formatDate(DATE, "Z")).toMatch(/^[+-]\d\d:\d\d$/);
  });
  test("morning, midnight and literals", () => {
    const morning = new Date(2026, 0, 5, 0, 7);
    expect(formatDate(morning, "h:mm A [at] [YYYY]")).toBe("12:07 AM at YYYY");
    expect(formatDate(morning, "[Week] W, ddd")).toBe("Week 2, Mon");
    expect(formatDate(DATE, "dddd, MMMM Do YYYY")).toBe("Thursday, December 17th 2026");
  });
  test("every built-in format writes something", () => {
    for (const format of BUILTIN_FORMATS) expect(formatDate(DATE, format).length).toBeGreaterThan(0);
  });
  test("the Z offset is the local one", () => {
    const minutes = -DATE.getTimezoneOffset();
    const sign = minutes >= 0 ? "+" : "-";
    const abs = Math.abs(minutes);
    expect(formatDate(DATE, "Z")).toBe(`${sign}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`);
  });
});

describe("helpers", () => {
  test("ordinals", () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101, 111, 112].map(ordinal)).toEqual([
      "1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "23rd", "101st", "111th", "112th",
    ]);
  });
  test("ISO weeks across year ends", () => {
    expect(isoWeek(new Date(2026, 0, 1))).toEqual({ year: 2026, week: 1 });
    expect(isoWeek(new Date(2027, 0, 1))).toEqual({ year: 2026, week: 53 });
    expect(isoWeek(new Date(2024, 11, 30))).toEqual({ year: 2025, week: 1 });
    expect(isoWeek(new Date(2021, 0, 3))).toEqual({ year: 2020, week: 53 });
    expect(formatDate(new Date(2027, 0, 1), "GGGG-[W]WW")).toBe("2026-W53");
  });
  test("start and end of the week", () => {
    expect(formatDate(startOfWeek(DATE), "YYYY-MM-DD")).toBe("2026-12-14");
    expect(formatDate(endOfWeek(DATE), "YYYY-MM-DD")).toBe("2026-12-20");
    const sunday = new Date(2026, 11, 20);
    expect(formatDate(startOfWeek(sunday), "YYYY-MM-DD")).toBe("2026-12-14");
  });
  test("reformats ISO dates, leaving impossible ones and longer runs", () => {
    expect(reformatIsoDates("from 2026-12-17 to 2026-13-40, id 12026-12-17-1", "D MMM YYYY")).toBe(
      "from 17 Dec 2026 to 2026-13-40, id 12026-12-17-1",
    );
  });
});
