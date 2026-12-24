import { describe, expect, test } from "bun:test";
import { convertAtDates, convertPhrase, formatNatural, isoDay, parseNatural, parseNaturalDate } from "./parse";

// Thursday 17 December 2026, 10:00 local time.
const NOW = new Date(2026, 11, 17, 10, 0, 0);
const on = (text: string) => {
  const date = parseNaturalDate(text, NOW);
  return date ? isoDay(date) : null;
};

describe("parseNaturalDate", () => {
  test("fixed words", () => {
    expect(on("today")).toBe("2026-12-17");
    expect(on("@Today")).toBe("2026-12-17");
    expect(on("tomorrow")).toBe("2026-12-18");
    expect(on("tmrw")).toBe("2026-12-18");
    expect(on("yesterday")).toBe("2026-12-16");
    expect(on("the day after tomorrow")).toBe("2026-12-19");
    expect(on("day before yesterday")).toBe("2026-12-15");
    expect(on("Today.")).toBe("2026-12-17");
    expect(on("")).toBeNull();
  });
  test("weekdays", () => {
    expect(on("friday")).toBe("2026-12-18");
    expect(on("this fri")).toBe("2026-12-18");
    expect(on("thursday")).toBe("2026-12-17");
    expect(on("next thursday")).toBe("2026-12-24");
    expect(on("next-friday")).toBe("2026-12-18");
    expect(on("last monday")).toBe("2026-12-14");
    expect(on("last thursday")).toBe("2026-12-10");
    expect(on("previous sun")).toBe("2026-12-13");
    expect(on("coming tue")).toBe("2026-12-22");
    expect(on("saturday")).toBe("2026-12-19");
  });
  test("weekends", () => {
    expect(on("weekend")).toBe("2026-12-19");
    expect(on("this weekend")).toBe("2026-12-19");
    expect(on("next weekend")).toBe("2026-12-26");
    const sunday = new Date(2026, 11, 20);
    expect(isoDay(parseNaturalDate("this weekend", sunday)!)).toBe("2026-12-20");
    expect(isoDay(parseNaturalDate("next weekend", sunday)!)).toBe("2026-12-26");
  });
  test("relative amounts", () => {
    expect(on("in 3 days")).toBe("2026-12-20");
    expect(on("in-3-days")).toBe("2026-12-20");
    expect(on("in a week")).toBe("2026-12-24");
    expect(on("in 2 weeks")).toBe("2026-12-31");
    expect(on("in two months")).toBe("2027-02-17");
    expect(on("3 months ago")).toBe("2026-09-17");
    expect(on("2 years from now")).toBe("2028-12-17");
    expect(on("a week later")).toBe("2026-12-24");
    expect(on("5 days before")).toBe("2026-12-12");
    expect(on("+3d")).toBe("2026-12-20");
    expect(on("-2w")).toBe("2026-12-03");
    expect(on("+1y")).toBe("2027-12-17");
    expect(on("+1mo")).toBe("2027-01-17");
    expect(on("in 3 lightyears")).toBeNull();
    expect(on("+3q")).toBeNull();
    expect(on("many days ago")).toBeNull();
  });
  test("months clamp to their last day", () => {
    expect(isoDay(parseNaturalDate("in 1 month", new Date(2027, 0, 31))!)).toBe("2027-02-28");
  });
  test("next/last unit, start and end of", () => {
    expect(on("next week")).toBe("2026-12-24");
    expect(on("last month")).toBe("2026-11-17");
    expect(on("this year")).toBe("2026-12-17");
    expect(on("next day")).toBe("2026-12-18");
    expect(on("end of month")).toBe("2026-12-31");
    expect(on("start of next week")).toBe("2026-12-21");
    expect(on("beginning of this week")).toBe("2026-12-14");
    expect(on("end of week")).toBe("2026-12-20");
    expect(on("start of last month")).toBe("2026-11-01");
    expect(on("end of next year")).toBe("2027-12-31");
    expect(on("start of previous year")).toBe("2025-01-01");
  });
  test("month and day", () => {
    expect(on("dec 25")).toBe("2026-12-25");
    expect(on("December 25th, 2027")).toBe("2027-12-25");
    expect(on("25 december 2027")).toBe("2027-12-25");
    expect(on("1st of jan")).toBe("2026-01-01");
    expect(on("sept 3")).toBe("2026-09-03");
    expect(on("feb 30")).toBeNull();
    expect(on("foo 3")).toBeNull();
    expect(on("2027-03-04")).toBe("2027-03-04");
    expect(on("2027-02-30")).toBeNull();
    expect(on("gibberish")).toBeNull();
  });
  test("times", () => {
    const at = (text: string) => {
      const result = parseNatural(text, NOW);
      return result ? formatNatural(result) : null;
    };
    expect(at("tomorrow at 3pm")).toBe("2026-12-18 15:00");
    expect(at("at 3pm")).toBe("2026-12-17 15:00");
    expect(at("15:30")).toBe("2026-12-17 15:30");
    expect(at("dec 25 at 9")).toBe("2026-12-25 09:00");
    expect(at("friday 12am")).toBe("2026-12-18 00:00");
    expect(at("friday 12:15 pm")).toBe("2026-12-18 12:15");
    expect(at("today 3 p.m.")).toBe("2026-12-17 15:00");
    expect(at("tomorrow noon")).toBe("2026-12-18 12:00");
    expect(at("midnight")).toBe("2026-12-17 00:00");
    expect(at("today 25:00")).toBeNull();
    expect(at("today 13pm")).toBeNull();
    expect(at("today")).toBe("2026-12-17");
  });
});

describe("conversion", () => {
  test("a phrase, or an error", () => {
    expect(convertPhrase(" next friday ", NOW)).toBe("2026-12-18");
    expect(() => convertPhrase("someday", NOW)).toThrow("Could not read “someday” as a date");
  });
  test("@phrases in a text", () => {
    expect(convertAtDates("Call @tomorrow, ship @next-friday. Mail bob@example.com about @nope", NOW)).toBe(
      "Call 2026-12-18, ship 2026-12-18. Mail bob@example.com about @nope",
    );
    // Words every object has are not dates.
    expect(convertAtDates("@constructor @in-constructor-days", NOW)).toBe("@constructor @in-constructor-days");
    expect(convertAtDates("due @in-3-days- ok", NOW)).toBe("due 2026-12-20- ok");
  });
});
