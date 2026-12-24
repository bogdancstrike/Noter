/** The measure other tests trust (helpers/work.ts): it passes what follows the length, and fails what follows its square. */
import { expect, test } from "bun:test";
import { BY_LENGTH, costGrowth } from "./helpers/work";

const text = (length: number) => "a ".repeat(length / 2);

test("a reader that goes through the text once is by its length", () => {
  const once = (source: string) => {
    let spaces = 0;
    for (let i = 0; i < source.length; i++) if (source[i] === " ") spaces++;
    return spaces;
  };
  expect(costGrowth((length) => once(text(length)), 100_000)).toBeLessThan(BY_LENGTH);
});

test("one that looks for what is not there from every place is not", () => {
  const again = (source: string) => {
    let found = 0;
    for (let i = 0; i < source.length; i++) if (source[i] === "a" && source.indexOf("*", i) !== -1) found++;
    return found;
  };
  expect(costGrowth((length) => again(text(length)), 25_000)).toBeGreaterThan(BY_LENGTH);
});
