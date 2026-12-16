import { describe, expect, test } from "bun:test";
import {
  addDays,
  areaPath,
  barRects,
  calendarGrid,
  compactNumber,
  cumulative,
  daysBetween,
  levelOf,
  linearScale,
  linePath,
  niceStep,
  niceTicks,
  sparkline,
  weeklyBuckets,
  weekStart,
} from "./chartgeom";

describe("scales and ticks", () => {
  test("linear scale maps and inverts direction", () => {
    const y = linearScale([0, 10], [100, 0]);
    expect(y(0)).toBe(100);
    expect(y(5)).toBe(50);
    expect(linearScale([3, 3], [0, 10])(3)).toBe(5);
  });

  test("nice steps are 1, 2 or 5 × 10ⁿ", () => {
    expect(niceStep(100, 5)).toBe(20);
    expect(niceStep(7, 5)).toBe(1);
    expect(niceStep(9, 5)).toBe(2);
    expect(niceStep(0.9, 5)).toBe(0.2);
  });

  test("ticks cover the range with round values", () => {
    expect(niceTicks(0, 87, 5)).toEqual([0, 20, 40, 60, 80, 100]);
    expect(niceTicks(0, 0)).toEqual([0, 0.2, 0.4, 0.6, 0.8, 1]);
  });
});

describe("paths and bars", () => {
  test("line and area", () => {
    expect(linePath([[0, 10], [5, 0]])).toBe("M0 10 L5 0");
    expect(areaPath([[0, 10], [5, 0]], 20)).toBe("M0 10 L5 0 L5 20 L0 20 Z");
    expect(areaPath([], 0)).toBe("");
  });

  test("sparkline spans the box, max at the top", () => {
    const { line } = sparkline([0, 5, 10], { width: 100, height: 20 });
    expect(line).toBe("M0 20 L50 10 L100 0");
    expect(sparkline([], { width: 1, height: 1 }).line).toBe("");
    expect(sparkline([3], { width: 10, height: 10 }).line).toBe("M0 0 L10 0");
  });

  test("bars share the width and stand on the baseline", () => {
    const bars = barRects([1, 2, 4], 30, 40, 2);
    expect(bars.map((bar) => bar.width)).toEqual([8, 8, 8]);
    expect(bars[2]!.y).toBe(0);
    expect(bars[0]!.height).toBe(10);
    expect(bars[1]!.x).toBe(11);
  });
});

describe("days and weeks", () => {
  test("weeks start on Monday", () => {
    expect(weekStart("2026-12-16")).toBe("2026-12-14"); // a Wednesday
    expect(weekStart("2026-12-14")).toBe("2026-12-14");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(daysBetween("2026-03-28", "2026-03-30")).toBe(2);
  });

  test("weekly buckets include empty weeks", () => {
    const rows = [
      { day: "2026-12-01", created: 1, updated: 0 },
      { day: "2026-12-02", created: 2, updated: 1 },
      { day: "2026-12-16", created: 0, updated: 3 },
    ];
    const weeks = weeklyBuckets(rows, ["created", "updated"], "2026-12-01", "2026-12-16");
    expect(weeks.map((week) => week.week)).toEqual(["2026-11-30", "2026-12-07", "2026-12-14"]);
    expect(weeks.map((week) => week.created)).toEqual([3, 0, 0]);
    expect(weeks[2]!.updated).toBe(3);
  });

  test("cumulative", () => {
    expect(cumulative([1, 2, 3])).toEqual([1, 3, 6]);
  });
});

describe("heatmap", () => {
  test("levels: 0 only for nothing, the max at the top", () => {
    expect(levelOf(0, 10)).toBe(0);
    expect(levelOf(1, 100)).toBe(1);
    expect(levelOf(10, 10)).toBe(4);
    expect(levelOf(5, 0)).toBe(0);
  });

  test("calendar: weeks as columns, Monday as row 0", () => {
    const grid = calendarGrid([{ day: "2026-12-16", total: 4 }], "2026-11-30", "2026-12-20");
    expect(grid.weeks).toBe(3);
    const cell = grid.cells.find((entry) => entry.day === "2026-12-16")!;
    expect(cell).toMatchObject({ col: 2, row: 2, total: 4, level: 4 });
    expect(grid.cells[0]).toMatchObject({ day: "2026-11-30", col: 0, row: 0, level: 0 });
    expect(grid.months.map((month) => month.label)).toEqual(["Dec"]);
  });
});

test("compact numbers", () => {
  expect(compactNumber(950)).toBe("950");
  expect(compactNumber(1234)).toBe("1.2k");
  expect(compactNumber(25_000)).toBe("25k");
  expect(compactNumber(2_500_000)).toBe("2.5M");
});
