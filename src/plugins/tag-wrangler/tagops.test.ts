import { describe, expect, test } from "bun:test";
import { escapeRegex } from "../../shared/encode";
import { addCard, boardBlock } from "../../shared/kanban";
import { emptyDoc, code, list, newPage, paragraph, quote, table, tableRow } from "../../shared/document";
import { compilePattern } from "../../shared/search";
import { expandReplacement } from "../../shared/replace";
import type { DocPage } from "../../shared/types";
import {
  addTagToPage,
  hashtagSource,
  removeTagFromPage,
  renamedTag,
  renameInHtml,
  renameInProperties,
  renameInText,
  renameTagInDoc,
} from "./tagops";

describe("renamedTag", () => {
  test("the tag itself and nested ones, case-insensitively", () => {
    expect(renamedTag("Work", "work", "job")).toBe("job");
    expect(renamedTag("#work/Deep", "work", "job")).toBe("job/Deep");
    expect(renamedTag("workshop", "work", "job")).toBeNull();
    expect(renamedTag("home", "work", "job")).toBeNull();
  });
});

describe("renameInText", () => {
  test("hashtags only, whole tags only, nested followers", () => {
    const { text, count } = renameInText("#work and #Work/deep, not #workshop, x#work, (#work) #work.", "work", "job");
    expect(text).toBe("#job and #job/deep, not #workshop, x#work, (#job) #job.");
    expect(count).toBe(4);
  });
  test("a tag with regex characters", () => {
    expect(escapeRegex("a.b+c")).toBe("a\\.b\\+c");
    expect(renameInText("#c++ #c", "c++", "cpp").text).toBe("#cpp #c");
    expect(renameInText("#v1.0", "v1", "v2").text).toBe("#v2.0");
  });
  test("the source works in Replace across notes (u and i flags, $1 kept)", () => {
    const pattern = compilePattern(hashtagSource("work"), { regex: true, caseSensitive: false, wholeWord: false });
    if ("error" in pattern) throw new Error(pattern.error);
    const out = "see #Work/x and #work".replace(pattern, (...args) => {
      const match = Object.assign([...args.slice(0, -2)] as unknown as RegExpExecArray, { index: 0, input: "" });
      return expandReplacement("#job$1", match);
    });
    expect(out).toBe("see #job/x and #job");
  });
});

describe("renameInHtml", () => {
  test("chips with and without #, and prose hashtags, once each", () => {
    const html = '<span class="tag c-red">work/a</span> <span class="tag">#Work</span> <span class="tag">home</span> #work <b>#work/b</b>';
    const { html: out, count } = renameInHtml(html, "work", "work/x");
    expect(out).toBe('<span class="tag c-red">work/x/a</span> <span class="tag">#work/x</span> <span class="tag">home</span> #work/x <b>#work/x/b</b>');
    expect(count).toBe(4);
  });
  test("unchanged markup is returned as it was", () => {
    const html = "a&#39;b #home";
    expect(renameInHtml(html, "work", "job")).toEqual({ html, count: 0 });
  });
});

describe("properties", () => {
  const page = (value: DocPage["properties"][number]["value"]): DocPage => ({ ...newPage("P"), properties: [{ key: "Tags", type: "list", value }] });
  test("lists, without making repeats", () => {
    const p = page(["work", "Job", "work/deep", "home"]);
    expect(renameInProperties(p, "work", "job")).toBe(2);
    expect(p.properties[0]!.value).toEqual(["job", "job/deep", "home"]);
  });
  test("text, keeping its #", () => {
    const p = page("#work, home work/x");
    expect(renameInProperties(p, "work", "job")).toBe(2);
    expect(p.properties[0]!.value).toBe("#job, home job/x");
  });
  test("other keys and kinds are left alone", () => {
    const p: DocPage = { ...newPage("P"), properties: [{ key: "status", type: "text", value: "work" }, { key: "tags", type: "number", value: 3 }] };
    expect(renameInProperties(p, "work", "job")).toBe(0);
    const bare = newPage("Q");
    (bare as { properties?: unknown }).properties = undefined;
    expect(renameInProperties(bare, "work", "job")).toBe(0);
  });
  test("add and remove", () => {
    const p = newPage("P");
    expect(addTagToPage(p, "#Work")).toBe(true);
    expect(p.properties).toEqual([{ key: "tags", type: "list", value: ["Work"] }]);
    expect(addTagToPage(p, "work")).toBe(false);
    expect(addTagToPage(p, "home")).toBe(true);
    expect(p.properties[0]!.value).toEqual(["Work", "home"]);
    expect(removeTagFromPage(p, "WORK")).toBe(true);
    expect(removeTagFromPage(p, "work")).toBe(false);
    const text = page("a, b");
    expect(addTagToPage(text, "c")).toBe(true);
    expect(text.properties[0]!.value).toEqual(["a", "b", "c"]);
    const textRemove = page("a b");
    expect(removeTagFromPage(textRemove, "a")).toBe(true);
    expect(textRemove.properties[0]!.value).toEqual(["b"]);
    const odd = page(null);
    expect(addTagToPage(odd, "x")).toBe(true);
    expect(removeTagFromPage(page(null), "x")).toBe(false);
    expect(removeTagFromPage(newPage("none"), "x")).toBe(false);
    const missing = newPage("M");
    (missing as { properties?: unknown }).properties = undefined;
    expect(addTagToPage(missing, "x")).toBe(true);
  });
});

describe("renameTagInDoc", () => {
  test("every page, every prose field; code left alone", () => {
    const doc = emptyDoc();
    const grid = table(0, 0);
    grid.rows = [tableRow(["#work", "x"])];
    doc.pages = [
      { ...newPage("A", [paragraph("#work"), list("bullet", ["#work/y"]), grid, code("#work")]), properties: [{ key: "tags", type: "list", value: ["work"] }] },
      newPage("B", [paragraph("nothing")]),
    ];
    expect(renameTagInDoc(doc, "work", "job")).toBe(4);
    const [a] = doc.pages;
    expect((a!.blocks[0] as { html: string }).html).toBe("#job");
    expect((a!.blocks[1] as ReturnType<typeof list>).items[0]!.html).toBe("#job/y");
    expect(grid.rows[0]!.cells[0]!.html).toBe("#job");
    expect((a!.blocks[3] as ReturnType<typeof code>).text).toBe("#work");
    expect(a!.properties[0]!.value).toEqual(["job"]);
  });

  test("plain fields stay plain: an & or a < in a card, a caption or a citation is not made an entity", () => {
    const doc = emptyDoc("n");
    const board = boardBlock("Q&A #old", ["To do"]);
    addCard(board, board.columns[0]!.id, "R&D #old, a < b");
    const cover = { kind: "cover", id: "c", title: "R&amp;D #old", subtitle: "", stripe: "#222222", fields: [] } as unknown as (typeof doc.pages)[0]["blocks"][0];
    doc.pages = [newPage("A", [board, quote("Q &amp; A #old", "Ann & Bob #old"), cover])];
    expect(renameTagInDoc(doc, "old", "new")).toBe(5);
    expect([board.title, board.cards[0]!.title]).toEqual(["Q&A #new", "R&D #new, a < b"]);
    expect(doc.pages[0]!.blocks[1]).toMatchObject({ html: "Q &amp; A #new", cite: "Ann & Bob #new" });
    expect(cover).toMatchObject({ title: "R&amp;D #new" });
  });
});
