import { describe, expect, test } from "bun:test";
import {
  addThousands,
  clean,
  describeStats,
  findNumbers,
  formatLike,
  numberLines,
  numberStats,
  parseNumber,
  parseSequenceSpec,
  removeThousands,
  roundNumbers,
  sequenceValue,
  shiftNumbers,
} from "./numbers";

describe("finding numbers", () => {
  test("integers, decimals, negatives, grouped", () => {
    expect(findNumbers("a 1, b -2.5, c 1,234.5 and 007")).toEqual([1, -2.5, 1234.5, 7]);
  });
  test("ranges and words with digits", () => {
    expect(findNumbers("10-5")).toEqual([10, 5]);
    expect(findNumbers("item-3 x2 v_9")).toEqual([3]);
  });
  test("version strings and IPs are not numbers", () => {
    expect(findNumbers("v 1.2.3 and 192.168.0.1")).toEqual([]);
  });
  test("ungroupable commas are lists", () => {
    expect(findNumbers("1,2,3")).toEqual([1, 2, 3]);
    expect(findNumbers("12,3456")).toEqual([12, 3456]);
    expect(parseNumber("1,000")).toBe(1000);
  });
});

describe("formatLike / shiftNumbers", () => {
  test("keeps padding, decimals and grouping", () => {
    expect(formatLike(8, "007")).toBe("008");
    expect(formatLike(1000, "999")).toBe("1000");
    expect(formatLike(1.5, "1.25")).toBe("1.50");
    expect(formatLike(1001, "1,000")).toBe("1,001");
    expect(formatLike(-3, "4")).toBe("-3");
    expect(formatLike(-0.001, "1.00")).toBe("0.00");
  });
  test("increments and decrements every number", () => {
    expect(shiftNumbers("a1 b 9 c 007 d -1 e 1.9", 1)).toBe("a1 b 10 c 008 d 0 e 2.9");
    expect(shiftNumbers("x 0", -1)).toBe("x -1");
    expect(shiftNumbers("2", 0.25)).toBe("2.25");
    expect(shiftNumbers("1.2.3", 1)).toBe("1.2.3");
    expect(shiftNumbers("1", 1e-7)).toBe("1");
  });
});

describe("sequences", () => {
  test("parse start and step", () => {
    expect(parseSequenceSpec("5")).toMatchObject({ start: 5, step: 1 });
    expect(parseSequenceSpec("10, 5")).toMatchObject({ start: 10, step: 5 });
    expect(parseSequenceSpec("10:-1")).toMatchObject({ start: 10, step: -1 });
    expect(parseSequenceSpec(" 1 2 ")).toMatchObject({ start: 1, step: 2 });
    expect(() => parseSequenceSpec("abc")).toThrow(/not a start/);
  });
  test("values keep the start's look", () => {
    const spec = parseSequenceSpec("01");
    expect([0, 1, 9].map((i) => sequenceValue(spec, i))).toEqual(["01", "02", "10"]);
    expect(sequenceValue(parseSequenceSpec("0, 0.5"), 3)).toBe("1.5");
  });
  test("numbers lines, replacing existing numbers and skipping blanks", () => {
    expect(numberLines("a\n\n  3. b\n4) c\n")).toBe("1. a\n\n  2. b\n3. c\n");
    expect(numberLines("x\ny", parseSequenceSpec("10, 10"))).toBe("10. x\n20. y");
  });
});

describe("statistics", () => {
  test("count, sum, mean, median, min, max", () => {
    expect(numberStats("1 2 3 4")).toEqual({ count: 4, sum: 10, mean: 2.5, median: 2.5, min: 1, max: 4 });
    expect(numberStats("0.1 0.2 5")!.sum).toBe(5.3);
    expect(numberStats("5 1 3")!.median).toBe(3);
    expect(numberStats("none")).toBeNull();
    expect(clean(0.1 + 0.2)).toBe(0.3);
  });
  test("described as lines", () => {
    const text = describeStats(numberStats("1000 2000")!);
    expect(text).toContain("Sum       3,000");
    expect(text).toContain("Numbers   2");
  });
});

describe("formatting", () => {
  test("thousands separators on and off", () => {
    expect(addThousands("1234567.891 and -1000 and 999 and 0012345")).toBe("1,234,567.891 and -1,000 and 999 and 0012345");
    expect(removeThousands("1,234,567.5 and 1,2")).toBe("1234567.5 and 1,2");
  });
  test("rounding", () => {
    expect(roundNumbers("3.14159 2 -1.005 1,234.567", 2)).toBe("3.14 2 -1.00 1,234.57");
    expect(roundNumbers("2.5", 0)).toBe("3");
    expect(roundNumbers("1.23456", 99)).toBe("1.2345600000");
    expect(roundNumbers("1.6", -3)).toBe("2");
  });
});
