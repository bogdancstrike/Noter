import { describe, expect, test } from "bun:test";
import { newPage } from "./document";
import { hasChildren } from "./pagetree";

describe("hasChildren", () => {
  test("true only when the next page sits deeper", () => {
    const pages = [newPage("A", [], "content", 0), newPage("A1", [], "content", 1), newPage("B", [], "content", 0)];
    expect(hasChildren(pages, 0)).toBe(true);
    expect(hasChildren(pages, 1)).toBe(false);
    expect(hasChildren(pages, 2)).toBe(false);
  });
});
