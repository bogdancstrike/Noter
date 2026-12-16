import { describe, expect, test } from "bun:test";
import { baseMarkup, documentMarkup } from "./blocks";
import { baseBlock, emptyDoc, newPage, paragraph } from "./document";
import { decisionLogPages, fieldValue, normalizeBase, passes, runBase, scopePages } from "./bases";
import { fromHtml, toHtml } from "./serialize";
import type { BaseBlock, BaseFilter, DocPage, NoterDoc, PageProperty } from "./types";

const TODAY = "2026-12-16";

function pageWith(title: string, properties: PageProperty[], level = 1, words = ""): DocPage {
  const page = newPage(title, [paragraph(words)], "content", level);
  page.properties = properties;
  return page;
}

const text = (key: string, value: string): PageProperty => ({ key, type: "text", value });
const num = (key: string, value: number | null): PageProperty => ({ key, type: "number", value });
const date = (key: string, value: string): PageProperty => ({ key, type: "date", value });
const tags = (key: string, value: string[]): PageProperty => ({ key, type: "list", value });
const box = (key: string, value: boolean): PageProperty => ({ key, type: "checkbox", value });

/** Index › ADR-1..4, Other › Loose: a note with properties of every type. */
function sample(): { doc: NoterDoc; base: BaseBlock; index: DocPage } {
  const base = baseBlock({ title: "ADRs" });
  const index = newPage("Decisions", [base], "content", 0);
  const doc = emptyDoc("Test");
  doc.pages = [
    index,
    pageWith("ADR-2 Queue", [text("status", "Accepted"), date("date", "2026-03-01"), num("cost", 20), tags("tags", ["infra", "messaging"]), box("reviewed", true)], 1, "one two three"),
    pageWith("ADR-10 Cache", [text("status", "proposed"), date("date", "2026-11-20"), num("cost", 5), tags("tags", ["infra"]), box("reviewed", false)], 1, "one"),
    pageWith("ADR-1 Database", [text("status", "superseded"), date("date", "2025-07-15"), num("cost", 100), tags("tags", ["data"])], 1),
    pageWith("ADR-3 Notes", [], 1),
    pageWith("Other", [text("status", "accepted")], 0),
    pageWith("Loose", [num("cost", 7)], 1),
  ];
  return { doc, base, index };
}

const titles = (doc: NoterDoc, base: BaseBlock, hostPageId: string | null = null) =>
  runBase(doc, base, { hostPageId, today: TODAY }).groups.flatMap((group) => group.rows.map((row) => row.title));

function filtered(filters: BaseFilter[], match: "all" | "any" = "all"): string[] {
  const { doc, base, index } = sample();
  base.filters = filters;
  base.match = match;
  return titles(doc, base, index.id);
}

describe("bases: scope", () => {
  test("a subtree base sees the pages under its own page, not the page itself", () => {
    const { doc, base, index } = sample();
    expect(titles(doc, base, index.id)).toEqual(["ADR-2 Queue", "ADR-10 Cache", "ADR-1 Database", "ADR-3 Notes"]);
  });

  test("a subtree base may name another page", () => {
    const { doc, base } = sample();
    base.source = { scope: "subtree", pageId: doc.pages[5]!.id };
    expect(titles(doc, base)).toEqual(["Loose"]);
  });

  test("a note-wide base sees every page", () => {
    const { doc, base } = sample();
    base.source = { scope: "note", pageId: null };
    expect(scopePages(doc, base)).toHaveLength(7);
  });

  test("a subtree base whose page is gone shows nothing", () => {
    const { doc, base } = sample();
    base.source = { scope: "subtree", pageId: "pg-gone" };
    expect(titles(doc, base)).toEqual([]);
  });
});

describe("bases: filters per type", () => {
  test("text: is, is not, contains ignore case; is not keeps pages without the property", () => {
    expect(filtered([{ key: "status", op: "is", value: "accepted" }])).toEqual(["ADR-2 Queue"]);
    expect(filtered([{ key: "Status", op: "is-not", value: "ACCEPTED" }])).toEqual(["ADR-10 Cache", "ADR-1 Database", "ADR-3 Notes"]);
    expect(filtered([{ key: "status", op: "contains", value: "pos" }])).toEqual(["ADR-10 Cache"]);
  });

  test("empty and not empty", () => {
    expect(filtered([{ key: "status", op: "empty", value: "" }])).toEqual(["ADR-3 Notes"]);
    expect(filtered([{ key: "tags", op: "not-empty", value: "" }])).toEqual(["ADR-2 Queue", "ADR-10 Cache", "ADR-1 Database"]);
  });

  test("numbers: equal, greater, less, and a text that is no number never passes", () => {
    expect(filtered([{ key: "cost", op: "is", value: "20.0" }])).toEqual(["ADR-2 Queue"]);
    expect(filtered([{ key: "cost", op: "gt", value: "10" }])).toEqual(["ADR-2 Queue", "ADR-1 Database"]);
    expect(filtered([{ key: "cost", op: "lt", value: "10" }])).toEqual(["ADR-10 Cache"]);
    expect(filtered([{ key: "cost", op: "gt", value: "lots" }])).toEqual([]);
  });

  test("dates: is, before, after, and today", () => {
    expect(filtered([{ key: "date", op: "is", value: "2026-03-01" }])).toEqual(["ADR-2 Queue"]);
    expect(filtered([{ key: "date", op: "before", value: "2026-01-01" }])).toEqual(["ADR-1 Database"]);
    expect(filtered([{ key: "date", op: "after", value: "2026-01-01" }])).toEqual(["ADR-2 Queue", "ADR-10 Cache"]);
    expect(filtered([{ key: "date", op: "before", value: "today" }])).toEqual(["ADR-2 Queue", "ADR-10 Cache", "ADR-1 Database"]);
  });

  test("lists: is matches an item, contains a part of one", () => {
    expect(filtered([{ key: "tags", op: "is", value: "infra" }])).toEqual(["ADR-2 Queue", "ADR-10 Cache"]);
    expect(filtered([{ key: "tags", op: "contains", value: "mess" }])).toEqual(["ADR-2 Queue"]);
    expect(filtered([{ key: "tags", op: "is-not", value: "infra" }])).toEqual(["ADR-1 Database", "ADR-3 Notes"]);
  });

  test("checkboxes: a missing box is unchecked", () => {
    expect(filtered([{ key: "reviewed", op: "checked", value: "" }])).toEqual(["ADR-2 Queue"]);
    expect(filtered([{ key: "reviewed", op: "unchecked", value: "" }])).toEqual(["ADR-10 Cache", "ADR-1 Database", "ADR-3 Notes"]);
    expect(filtered([{ key: "reviewed", op: "is", value: "yes" }])).toEqual(["ADR-2 Queue"]);
  });

  test("built-in fields filter too", () => {
    expect(filtered([{ key: "title", op: "contains", value: "cache" }])).toEqual(["ADR-10 Cache"]);
    expect(filtered([{ key: "words", op: "gt", value: "1" }])).toEqual(["ADR-2 Queue"]);
    expect(filtered([{ key: "path", op: "contains", value: "decisions ›" }])).toHaveLength(4);
  });

  test("all and any; a filter with no field is ignored", () => {
    const both: BaseFilter[] = [
      { key: "tags", op: "is", value: "infra" },
      { key: "cost", op: "lt", value: "10" },
    ];
    expect(filtered(both, "all")).toEqual(["ADR-10 Cache"]);
    expect(filtered([...both, { key: "", op: "is", value: "x" }], "any")).toEqual(["ADR-2 Queue", "ADR-10 Cache"]);
  });

  test("passes reads a value directly", () => {
    expect(passes({ type: "number", value: null }, { key: "x", op: "empty", value: "" }, TODAY)).toBe(true);
  });
});

describe("bases: search", () => {
  test("every word must appear in the title, path or a property value", () => {
    const { doc, base, index } = sample();
    base.search = "infra cache";
    expect(titles(doc, base, index.id)).toEqual(["ADR-10 Cache"]);
    base.search = "SUPERSEDED";
    expect(titles(doc, base, index.id)).toEqual(["ADR-1 Database"]);
    base.search = "decisions";
    expect(titles(doc, base, index.id)).toHaveLength(4);
  });
});

describe("bases: sorting", () => {
  const sorted = (key: string, dir: "asc" | "desc") => {
    const { doc, base, index } = sample();
    base.sort = [{ key, dir }];
    return titles(doc, base, index.id);
  };

  test("text sorts naturally, empty last both ways", () => {
    expect(sorted("title", "asc")).toEqual(["ADR-1 Database", "ADR-2 Queue", "ADR-3 Notes", "ADR-10 Cache"]);
    expect(sorted("status", "desc")).toEqual(["ADR-1 Database", "ADR-10 Cache", "ADR-2 Queue", "ADR-3 Notes"]);
  });

  test("numbers sort as numbers", () => {
    expect(sorted("cost", "asc")).toEqual(["ADR-10 Cache", "ADR-2 Queue", "ADR-1 Database", "ADR-3 Notes"]);
    expect(sorted("cost", "desc")).toEqual(["ADR-1 Database", "ADR-2 Queue", "ADR-10 Cache", "ADR-3 Notes"]);
  });

  test("dates sort as dates", () => {
    expect(sorted("date", "desc")).toEqual(["ADR-10 Cache", "ADR-2 Queue", "ADR-1 Database", "ADR-3 Notes"]);
  });

  test("a second key breaks ties; outline order breaks the rest", () => {
    const { doc, base, index } = sample();
    base.sort = [{ key: "level", dir: "asc" }, { key: "words", dir: "desc" }];
    expect(titles(doc, base, index.id)).toEqual(["ADR-2 Queue", "ADR-10 Cache", "ADR-1 Database", "ADR-3 Notes"]);
  });
});

describe("bases: grouping", () => {
  test("groups by value, ignoring case, with No value last", () => {
    const { doc, base } = sample();
    base.source = { scope: "note", pageId: null };
    base.groupBy = "status";
    const result = runBase(doc, base, { today: TODAY });
    expect(result.groups.map((group) => [group.label, group.rows.length])).toEqual([
      ["Accepted", 2],
      ["proposed", 1],
      ["superseded", 1],
      ["No value", 3],
    ]);
  });

  test("a page with tags [a, b] appears in both groups", () => {
    const { doc, base, index } = sample();
    base.groupBy = "tags";
    const result = runBase(doc, base, { hostPageId: index.id, today: TODAY });
    const map = Object.fromEntries(result.groups.map((group) => [group.label, group.rows.map((row) => row.title)]));
    expect(map).toEqual({
      data: ["ADR-1 Database"],
      infra: ["ADR-2 Queue", "ADR-10 Cache"],
      messaging: ["ADR-2 Queue"],
      "No value": ["ADR-3 Notes"],
    });
    expect(result.matched).toBe(4);
  });

  test("groups follow a descending sort on the same field", () => {
    const { doc, base, index } = sample();
    base.groupBy = "cost";
    base.sort = [{ key: "cost", dir: "desc" }];
    const result = runBase(doc, base, { hostPageId: index.id, today: TODAY });
    expect(result.groups.map((group) => group.label)).toEqual(["100", "20", "5", "No value"]);
  });
});

describe("bases: columns and cells", () => {
  test("no columns means the title and every property in scope", () => {
    const { doc, base, index } = sample();
    const result = runBase(doc, base, { hostPageId: index.id, today: TODAY });
    expect(result.columns.map((column) => column.key)).toEqual(["title", "status", "date", "cost", "tags", "reviewed"]);
    expect(result.columns.find((column) => column.key === "cost")?.type).toBe("number");
  });

  test("cells are display text", () => {
    const { doc, base, index } = sample();
    base.columns = ["title", "tags", "reviewed", "level", "path"];
    const row = runBase(doc, base, { hostPageId: index.id, today: TODAY }).groups[0]!.rows[0]!;
    expect(row.cells).toEqual(["ADR-2 Queue", "infra, messaging", "Yes", "1", "Decisions › ADR-2 Queue"]);
  });

  test("fieldValue reads a missing property as empty", () => {
    const { doc } = sample();
    expect(fieldValue(doc, doc.pages[4]!, "status").value).toBeNull();
  });
});

describe("bases: file format", () => {
  test("a base survives the round trip", () => {
    const { doc, base } = sample();
    Object.assign(base, {
      source: { scope: "subtree", pageId: doc.pages[0]!.id },
      filters: [{ key: "status", op: "is-not", value: "superseded" }],
      match: "any",
      sort: [{ key: "date", dir: "desc" }],
      groupBy: "status",
      columns: ["title", "status", "date"],
      view: "cards",
      search: "queue",
    });
    const back = fromHtml(toHtml(doc))!;
    expect(back.pages[0]!.blocks[0]).toEqual(base);
  });

  test("the normaliser repairs what it can", () => {
    const base = normalizeBase(
      { title: 3, source: { scope: "galaxy" }, filters: [{ key: " cost ", op: "nope", value: 4 }], sort: [{ key: "" }, { key: "x", dir: "up" }], columns: ["a", "a", "", "b"], view: "map" },
      "bs1",
    );
    expect(base).toEqual({
      kind: "base",
      id: "bs1",
      title: "",
      source: { scope: "note", pageId: null },
      filters: [{ key: "cost", op: "is", value: "4" }],
      match: "all",
      sort: [{ key: "x", dir: "asc" }],
      groupBy: null,
      columns: ["a", "b"],
      view: "table",
      search: "",
      boardColumns: [],
    });
  });

  test("the saved file prints a table per group with links to the pages", () => {
    const { doc, base } = sample();
    base.groupBy = "status";
    base.columns = ["title", "status"];
    const html = documentMarkup(doc);
    expect(html).toContain('<p class="noter-base__group">status: <strong>Accepted</strong> <span>1</span></p>');
    expect(html).toContain(`<a href="#${doc.pages[1]!.id}">ADR-2 Queue</a>`);
    expect(baseMarkup(base)).toContain("ADRs");
  });
});

describe("bases: the decision log", () => {
  test("files the records under the index with status, date and deciders", () => {
    const pages = decisionLogPages([newPage("ADR-001"), newPage("ADR-002")], TODAY);
    expect(pages.map((page) => page.level)).toEqual([0, 1, 1]);
    expect(pages[1]!.properties.map((property) => property.key)).toEqual(["status", "date", "deciders"]);
    const doc = emptyDoc("Log");
    doc.pages = pages;
    const base = pages[0]!.blocks.find((block) => block.kind === "base") as BaseBlock;
    const result = runBase(doc, base, { hostPageId: pages[0]!.id, today: TODAY });
    expect(result.groups.map((group) => group.label)).toEqual(["accepted", "proposed"]);
  });
});
