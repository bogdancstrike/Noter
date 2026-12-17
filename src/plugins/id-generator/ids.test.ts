import { describe, expect, test } from "bun:test";
import {
  cryptoBytes,
  describeRoll,
  nanoid,
  parseDice,
  parseRange,
  PASSWORD_CLASSES,
  pickLine,
  randomHex,
  randomInt,
  randomPassword,
  rollDice,
  ulid,
  uniform,
  uuidv7,
  type RandomBytes,
} from "./ids";

/** Bytes from a fixed list, round and round. */
function fixed(values: number[]): RandomBytes {
  let at = 0;
  return (count) => Uint8Array.from({ length: count }, () => values[at++ % values.length]!);
}
const zeros = fixed([0]);

describe("uniform", () => {
  test("in range, and rejection keeps it unbiased", () => {
    expect(uniform(6, zeros)).toBe(0);
    // 0xffffffff is past the last whole multiple of 6, so it is redrawn.
    expect(uniform(6, fixed([255, 255, 255, 255, 0, 0, 0, 7]))).toBe(1);
    for (let i = 0; i < 50; i++) expect(uniform(10)).toBeLessThan(10);
    expect(cryptoBytes(8)).toHaveLength(8);
  });
});

describe("identifiers", () => {
  test("ULID: time then randomness, Crockford base 32", () => {
    expect(ulid(0, zeros)).toBe("0".repeat(26));
    expect(ulid(1_469_918_176_385, zeros).slice(0, 10)).toBe("01ARYZ6S41");
    expect(ulid(0, fixed([255]))).toBe("0000000000ZZZZZZZZZZZZZZZZ");
    expect(ulid()).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(ulid(1000) < ulid(2000)).toBe(true);
  });
  test("UUID v7: version, variant and time", () => {
    const id = uuidv7(0x017f22e279b0, fixed([255]));
    expect(id).toBe("017f22e2-79b0-7fff-bfff-ffffffffffff");
    expect(uuidv7()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
  test("nanoid and hex", () => {
    expect(nanoid(5, fixed([0, 1, 63, 64]))).toBe("ustuu");
    expect(nanoid()).toMatch(/^[A-Za-z0-9_-]{21}$/);
    expect(randomHex(3, fixed([0, 15, 255]))).toBe("000fff");
  });
});

describe("passwords", () => {
  test("length and every class", () => {
    for (const length of [4, 12, 40]) {
      const password = randomPassword(length);
      expect(password).toHaveLength(length);
      for (const set of PASSWORD_CLASSES) expect([...password].some((char) => set.includes(char))).toBe(true);
    }
    expect(randomPassword(1)).toHaveLength(4);
    expect(randomPassword(999)).toHaveLength(256);
    expect(randomPassword(6, zeros)).toHaveLength(6);
  });
});

describe("numbers and dice", () => {
  test("integers in a range, either order", () => {
    expect(randomInt(5, 5, zeros)).toBe(5);
    expect(randomInt(10, 1, zeros)).toBe(1);
    expect(randomInt(-5, 5, fixed([0, 0, 0, 10]))).toBe(5);
    expect(() => randomInt(0, 2 ** 33)).toThrow(/too wide/);
  });
  test("ranges", () => {
    expect(parseRange("1-100")).toEqual([1, 100]);
    expect(parseRange("-5..5")).toEqual([-5, 5]);
    expect(parseRange("1 to 6")).toEqual([1, 6]);
    expect(parseRange(" 10 ")).toEqual([1, 10]);
    expect(() => parseRange("x")).toThrow(/not a range/);
  });
  test("dice", () => {
    expect(parseDice("2d6")).toEqual({ count: 2, sides: 6, modifier: 0 });
    expect(parseDice("d20+3")).toEqual({ count: 1, sides: 20, modifier: 3 });
    expect(parseDice("4D6 - 1")).toEqual({ count: 4, sides: 6, modifier: -1 });
    expect(() => parseDice("abc")).toThrow(/not a dice roll/);
    expect(() => parseDice("0d6")).toThrow(/1 to 100/);
    expect(() => parseDice("1d1")).toThrow(/2 to 1000/);
    const roll = rollDice(parseDice("2d6+1"), fixed([0, 0, 0, 2]));
    expect(roll).toEqual({ rolls: [3, 3], total: 7 });
    expect(describeRoll(parseDice("2d6+1"), roll)).toBe("2d6+1: 3 + 3 + 1 = 7");
    expect(describeRoll(parseDice("1d4-2"), { rolls: [1], total: -1 })).toBe("1d4-2: 1 + (-2) = -1");
    expect(describeRoll(parseDice("d8"), { rolls: [8], total: 8 })).toBe("1d8: 8 = 8");
    const real = rollDice(parseDice("10d6"));
    expect(real.rolls.every((value) => value >= 1 && value <= 6)).toBe(true);
  });
  test("pick a line", () => {
    expect(pickLine("a\n\n  b  \nc", fixed([0, 0, 0, 1]))).toBe("b");
    expect(pickLine(" \n ")).toBeNull();
    expect(["x", "y"]).toContain(pickLine("x\r\ny")!);
  });
});
