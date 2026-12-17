import { describe, expect, test } from "bun:test";
import { code, emptyDoc, heading, image, list, newPage, paragraph, quote, table, tableRow } from "./document";
import {
  applyChanges,
  applyField,
  countLine,
  planDocReplace,
  readField,
  replaceableFields,
  type PlannedField,
  type ReplaceSpec,
} from "./replaceplan";
import { DEFAULT_OPTIONS, type SearchOptions } from "./search";
import type { ListBlock, NoterDoc, QuoteBlock, TableBlock } from "./types";

function spec(query: string, replacement: string, extra: Partial<ReplaceSpec> = {}, options: Partial<SearchOptions> = {}): ReplaceSpec {
  return { query, replacement, options: { ...DEFAULT_OPTIONS, ...options }, ...extra };
}

function plan(doc: NoterDoc, s: ReplaceSpec): PlannedField[] {
  const out = planDocReplace(doc, s);
  if ("error" in out) throw new Error(out.error);
  return out;
}

describe("replaceable fields", () => {
  test("headings, quotes and their cites, list items, table cells and code; pictures are skipped", () => {
    const page = newPage("Cat page");
    const grid = table(0, 0);
    grid.rows = [tableRow(["cat", "dog"])];
    page.blocks = [heading("Cat"), quote("a cat", "Cat Stevens"), list("bullet", ["cat", "cow"]), grid, code("cat()"), image("cat.png")];
    const fields = replaceableFields(page);
    expect(fields.map((field) => field.loc.path.join("."))).toEqual([
      "title",
      "html",
      "html",
      "cite",
      "items.0.html",
      "items.1.html",
      "rows.0.cells.0.html",
      "rows.0.cells.1.html",
      "text",
    ]);
    expect(fields.find((field) => field.loc.path[0] === "cite")!.kind).toBe("text");
  });

  test("a replace over quotes, lists and tables changes each field", () => {
    const doc = emptyDoc("N");
    const grid = table(0, 0);
    grid.rows = [tableRow(["cat"])];
    doc.pages = [newPage("P", [quote("cat", "a cat"), list("bullet", ["cat"]), grid])];
    const s = spec("cat", "dog");
    const fields = plan(doc, s);
    expect(fields.length).toBe(4);
    const changes = fields.map((field) => ({
      loc: field.loc,
      before: field.source,
      after: applyField(field, new Set(field.matches.map((match) => match.id)), s),
    }));
    expect(applyChanges(doc, changes).ok).toBe(true);
    const [q, l, t] = doc.pages[0]!.blocks as [QuoteBlock, ListBlock, TableBlock];
    expect([q.html, q.cite, l.items[0]!.html, t.rows[0]!.cells[0]!.html]).toEqual(["dog", "a dog", "dog", "dog"]);
  });
});

describe("applying a field planned elsewhere (as sent over RPC)", () => {
  test("a plain-text field splices its matches", () => {
    const doc = emptyDoc("N");
    doc.pages = [newPage("cat facts", [])];
    const [field] = plan(doc, spec("cat", "dog"));
    const copy: PlannedField = JSON.parse(JSON.stringify(field));
    expect(applyField(copy, new Set([copy.matches[0]!.id]))).toBe("dog facts");
  });

  test("a rich-text field is planned again from its source with the spec", () => {
    const doc = emptyDoc("N");
    doc.pages = [newPage("P", [paragraph("<b>cat</b> and cat")])];
    const s = spec("cat", "dog");
    const [field] = plan(doc, s);
    const copy: PlannedField = JSON.parse(JSON.stringify(field));
    expect(applyField(copy, new Set(copy.matches.map((match) => match.id)), s)).toBe("<b>dog</b> and dog");
    expect(() => applyField(copy, new Set())).toThrow("A spec is needed");
    // A spec that no longer compiles leaves the field as it is.
    expect(applyField(copy, new Set(["0.0"]), spec("(", "x", {}, { regex: true }))).toBe(copy.source);
  });
});

describe("links", () => {
  test("an href with a broken escape is read as it is", () => {
    const doc = emptyDoc("N");
    doc.pages = [newPage("P", [paragraph('<a href="https://x.org/cat%41%zz">site</a>')])];
    const s = spec("cat", "dog", { includeLinks: true });
    const [field] = plan(doc, s);
    expect(field!.matches.length).toBe(1);
    expect(field!.matches[0]!.inLink).toBe(true);
  });
});

describe("reading fields", () => {
  test("a block that moved to another page is still found; a missing one is undefined", () => {
    const doc = emptyDoc("N");
    const block = paragraph("moved");
    doc.pages = [newPage("A", []), newPage("B", [block])];
    expect(readField(doc, { pageId: doc.pages[0]!.id, blockId: block.id, path: ["html"] })).toBe("moved");
    expect(readField(doc, { pageId: doc.pages[0]!.id, blockId: "gone", path: ["html"] })).toBeUndefined();
    expect(readField(doc, { pageId: doc.pages[1]!.id, blockId: block.id, path: ["html", "deeper"] })).toBeUndefined();
  });
});

describe("count line", () => {
  test("singular and plural", () => {
    expect(countLine(1, 1)).toBe("1 replacement in 1 note");
    expect(countLine(42, 7)).toBe("42 replacements in 7 notes");
    expect(countLine(3, 1, "link")).toBe("3 links in 1 note");
  });
});
