import { describe, expect, test } from "bun:test";
import { baseText, compareFields, fieldValue, passes } from "./bases";
import { baseBlock, divider, emptyDoc, newPage, paragraph } from "./document";
import type { DocPage } from "./types";

const TODAY = "2026-12-16";

describe("bases, more", () => {
  test("the blocks field counts a page's blocks", () => {
    const doc = emptyDoc();
    const page = newPage("P", [paragraph("a"), divider(), paragraph("b")]);
    doc.pages = [page];
    expect(fieldValue(doc, page, "blocks")).toEqual({ type: "number", value: 3 });
  });

  test("dates written in words are read as dates", () => {
    const field = { type: "date" as const, value: "March 1, 2026" };
    expect(passes(field, { key: "d", op: "before", value: "2026-03-02" }, TODAY)).toBe(true);
    expect(passes(field, { key: "d", op: "after", value: "2026-03-02" }, TODAY)).toBe(false);
    expect(passes({ type: "date", value: "not a date" }, { key: "d", op: "before", value: "today" }, TODAY)).toBe(false);
  });

  test("checkboxes sort unchecked first, ascending", () => {
    const on = { type: "checkbox" as const, value: true };
    const off = { type: "checkbox" as const, value: false };
    expect(compareFields(off, on, "asc", TODAY)).toBeLessThan(0);
    expect(compareFields(off, on, "desc", TODAY)).toBeGreaterThan(0);
    expect(compareFields(on, on, "asc", TODAY)).toBe(0);
  });

  test("baseText: the base's name and how many pages it finds", () => {
    const base = baseBlock({ title: "" });
    expect(baseText(null, base)).toBe("Base (a table of pages)");
    const host = newPage("Host", [base], "content", 0);
    const kids: DocPage[] = [newPage("One", [], "content", 1), newPage("Two", [], "content", 1)];
    const doc = emptyDoc();
    doc.pages = [host, ...kids];
    expect(baseText(doc, base, host.id)).toBe("Base: 2 pages");
    base.title = "Kids";
    doc.pages = [host, kids[0]!];
    expect(baseText(doc, base, host.id)).toBe("Kids: 1 page");
  });
});
