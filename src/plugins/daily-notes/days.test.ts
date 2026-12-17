import { describe, expect, test } from "bun:test";
import { newFolder, newPage } from "../../shared/document";
import { adjacentDaily, dailyPages, dayOfTitle, findDaily, parseDay, shiftDay } from "./days";

const NOW = new Date(2026, 11, 17, 10, 30);
const day = (date: Date | null) => (date ? `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}` : null);

describe("dayOfTitle", () => {
  test("real days only", () => {
    expect(day(dayOfTitle("2026-12-17"))).toBe("2026-12-17");
    expect(day(dayOfTitle(" 2024-02-29 "))).toBe("2024-2-29");
    expect(dayOfTitle("2026-02-30")).toBeNull();
    expect(dayOfTitle("Meeting 2026-12-17")).toBeNull();
    expect(dayOfTitle("")).toBeNull();
  });
});

describe("dailyPages and adjacentDaily", () => {
  const pages = [newPage("2026-12-10"), newPage("Notes"), newPage("2026-12-01"), newPage("2026-12-17"), newFolder("2026-12-05", "Folder")];
  test("day pages sorted, directories and other titles left out", () => {
    expect(dailyPages(pages).map((page) => page.title)).toEqual(["2026-12-01", "2026-12-10", "2026-12-17"]);
  });
  test("previous and next skip missing days", () => {
    expect(adjacentDaily(pages, "2026-12-10", -1)?.title).toBe("2026-12-01");
    expect(adjacentDaily(pages, "2026-12-10", 1)?.title).toBe("2026-12-17");
    expect(adjacentDaily(pages, "2026-12-12", -1)?.title).toBe("2026-12-10");
    expect(adjacentDaily(pages, "2026-12-01", -1)).toBeNull();
    expect(adjacentDaily(pages, "2026-12-17", 1)).toBeNull();
  });
});

describe("parseDay", () => {
  test.each([
    ["", "2026-12-17"],
    ["today", "2026-12-17"],
    ["@Today", "2026-12-17"],
    ["yesterday", "2026-12-16"],
    ["tomorrow", "2026-12-18"],
    ["+20", "2027-1-6"],
    ["- 17", "2026-11-30"],
    ["3 days ago", "2026-12-14"],
    ["1 day ago", "2026-12-16"],
    ["in 2 days", "2026-12-19"],
    ["2025-03-01", "2025-3-1"],
  ])("%p", (input, expected) => {
    expect(day(parseDay(input, NOW))).toBe(expected);
  });
  test("anything else is null", () => {
    expect(parseDay("someday", NOW)).toBeNull();
    expect(parseDay("2025-13-01", NOW)).toBeNull();
  });
  test("shiftDay works in calendar days", () => {
    expect(day(shiftDay(new Date(2026, 2, 28), 2))).toBe("2026-3-30");
  });
});

describe("findDaily", () => {
  test("inside the Journal directory when there is one", () => {
    const journal = newFolder("Journal", "Journal");
    const inside = { ...newPage("2026-12-17"), level: 1 };
    const outside = newPage("2026-12-17");
    expect(findDaily([outside, journal, inside], NOW)).toEqual({ page: inside, journal });
    expect(findDaily([journal], NOW)).toEqual({ page: null, journal });
  });
  test("anywhere when there is none", () => {
    const page = newPage("2026-12-17");
    expect(findDaily([page], NOW)).toEqual({ page, journal: null });
    expect(findDaily([], NOW)).toEqual({ page: null, journal: null });
  });
});
