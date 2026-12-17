import { describe, expect, test } from "bun:test";
import { code, emptyDoc, heading, list, newFolder, newPage, paragraph } from "../../shared/document";
import { pageLinkHtml } from "../../shared/links";
import { readingTimeLabel, statsHtml, statsOf, todoLabel } from "./stats";

function note() {
  const doc = emptyDoc("N");
  const b = newPage("B", [paragraph("two words")]);
  const todo = list("todo", ["a", "b", "c"]);
  todo.items[0]!.done = true;
  const a = newPage("A", [heading("Title"), paragraph(`see ${pageLinkHtml(b)} #work #Work #home`), todo, code("x", "py"), code("y", ""), code("z", "py")]);
  doc.pages = [newFolder("Dir", "Area"), a, b];
  return { doc, a, b };
}

describe("statsOf", () => {
  test("the whole note", () => {
    const { doc } = note();
    const stats = statsOf(doc);
    expect(stats.pages).toBe(2);
    expect(stats.directories).toBe(1);
    expect(stats.blocks).toBe(8);
    expect(stats.links).toBe(1);
    expect(stats.tags).toBe(2);
    expect(stats.todosDone).toBe(1);
    expect(stats.todosTotal).toBe(3);
    expect(stats.languages).toEqual([["py", 2], ["plain", 1]]);
    expect(stats.kinds[0]).toEqual(["Code", 3]);
    expect(stats.words).toBeGreaterThan(5);
    expect(stats.readingMinutes).toBe(1);
  });
  test("some pages; an empty one", () => {
    const { doc, b } = note();
    expect(statsOf(doc, [b]).words).toBe(2);
    const empty = statsOf(emptyDoc(), [newPage("x", [])]);
    expect(empty.words).toBe(0);
    expect(empty.readingMinutes).toBe(0);
  });
});

describe("labels", () => {
  test("reading time and to-dos", () => {
    const { a, b } = note();
    expect(readingTimeLabel(a)).toBe("1 min read");
    expect(readingTimeLabel(newPage("x", [paragraph("")]))).toBeNull();
    expect(todoLabel(a)).toBe("1/3 done");
    expect(todoLabel(b)).toBeNull();
  });
});

describe("statsHtml", () => {
  test("a report with every part, escaped", () => {
    const { doc } = note();
    const html = statsHtml(statsOf(doc));
    expect(html).toContain("2 (and 1 directories)");
    expect(html).toContain("1 of 3 done (33%)");
    expect(html).toContain("Code by language");
    const bare = statsHtml({ ...statsOf(emptyDoc()), kinds: [["<b>", 1]] });
    expect(bare).toContain("&lt;b&gt;");
    expect(bare).not.toContain("Code by language");
    expect(bare).toContain("—");
  });
});
