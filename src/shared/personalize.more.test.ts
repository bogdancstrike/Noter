import { describe, expect, test } from "bun:test";
import { DEFAULT_LOOK, lookVars, pageIsDark } from "./personalize";

describe("pageIsDark", () => {
  test("a dark theme with the dark page sets page tokens; paper keeps the page white", () => {
    expect(pageIsDark(lookVars(DEFAULT_LOOK, "dark"))).toBe(true);
    expect(pageIsDark(lookVars({ ...DEFAULT_LOOK, darkPage: "paper" }, "dark"))).toBe(false);
    expect(pageIsDark(lookVars(DEFAULT_LOOK, "light"))).toBe(false);
  });
});
