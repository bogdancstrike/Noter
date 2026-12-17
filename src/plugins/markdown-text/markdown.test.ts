import { describe, expect, test } from "bun:test";
import * as m from "./markdown";

describe("tables", () => {
  test("cells, with escaped pipes", () => {
    expect(m.tableCells("| a | b \\| c |")).toEqual(["a", "b \\| c"]);
    expect(m.tableCells("a|b")).toEqual(["a", "b"]);
    expect(m.tableCells("| a \\|")).toEqual(["a \\|"]);
  });
  test("formats, aligns, fills missing cells", () => {
    const input = "Name|Qty|Note\n:-|--:|:-:\nApple|3\nBanana|12|ripe";
    expect(m.formatTables(input)).toBe(
      ["| Name   | Qty | Note |", "| :----- | --: | :--: |", "| Apple  |   3 |      |", "| Banana |  12 | ripe |"].join("\n"),
    );
  });
  test("leaves text around tables, keeps indentation and CRLF", () => {
    const input = "intro\r\n  |a|b|\r\n  |-|-|\r\n  |1|2|\r\nafter\r\n";
    expect(m.formatTables(input)).toBe("intro\r\n  | a   | b   |\r\n  | --- | --- |\r\n  | 1   | 2   |\r\nafter\r\n");
  });
  test("centre padding, wide characters", () => {
    expect(m.formatTables("|x|\n|:-:|\n|héllo|")).toBe("|   x   |\n| :---: |\n| héllo |");
  });
  test("no table", () => {
    expect(() => m.formatTables("a | b\nc")).toThrow(/No Markdown table/);
    expect(() => m.formatTables("a\n---")).toThrow(/No Markdown table/);
  });
});

describe("lists", () => {
  test("sorts top-level items with their children", () => {
    const input = "Fruit:\n- pear\n  - green\n- apple\n- item 10\n- item 2\n\n";
    expect(m.sortList(input)).toBe("Fruit:\n- apple\n- item 2\n- item 10\n- pear\n  - green\n\n");
    expect(m.sortList("- a\n- b", true)).toBe("- b\n- a");
  });
  test("an ordered list is renumbered after sorting", () => {
    expect(m.sortList("1. b\n2. a\n3. c")).toBe("1. a\n2. b\n3. c");
  });
  test("sorting needs a list", () => {
    expect(() => m.sortList("plain")).toThrow(/No list items/);
  });
  test("toggle tasks", () => {
    expect(m.toggleTasks("- [ ] a\n- [x] b\n* c\n  plain\n\n1. [X] d")).toBe("- [x] a\n- [ ] b\n* [ ] c\n  - [ ] plain\n\n1. [ ] d");
  });
  test("bullets to numbers, per level", () => {
    expect(m.bulletsToNumbered("- a\n  - x\n  - y\n- b\n")).toBe("1. a\n  1. x\n  2. y\n2. b\n");
    expect(m.bulletsToNumbered("- [ ] a\n- b")).toBe("1. [ ] a\n2. b");
  });
  test("numbers to bullets", () => {
    expect(m.numberedToBullets("1. a\n   2) b\n- c")).toBe("- a\n   - b\n- c");
    expect(m.numberedToBullets("1. a", "*")).toBe("* a");
  });
  test("renumber keeps a start number, resumes outer counts, restarts after text", () => {
    expect(m.renumberList("3. a\n7. b\n   1. x\n   1. y\n9. c\n\ntext\n5. d\n6. e")).toBe("3. a\n4. b\n   1. x\n   2. y\n5. c\n\ntext\n5. d\n6. e");
    expect(m.renumberList("1. a\n- b\n1. c")).toBe("1. a\n- b\n1. c");
  });
});

describe("headings", () => {
  test("up and down, bounded, skipping code fences", () => {
    expect(m.shiftHeadings("## a\n# b\n######\ntext\n```\n# comment\n```", -1)).toBe("# a\n# b\n#####\ntext\n```\n# comment\n```");
    expect(m.shiftHeadings("# a\n###### f\n#nospace", 1)).toBe("## a\n###### f\n#nospace");
    expect(m.shiftHeadings("~~~~\n# x\n~~~\n# y\n~~~~\n# z", 1)).toBe("~~~~\n# x\n~~~\n# y\n~~~~\n## z");
  });
});

describe("stripMarkdown", () => {
  test("inline formatting, links, headings, quotes", () => {
    expect(m.stripMarkdown("# Title\n> **bold** _it_ *em* `code` ~~del~~ ==hi==\n- [link](http://x) ![alt](i.png) [[Page|label]] [[Other]]")).toBe(
      "Title\nbold it em code del hi\n- link alt label Other",
    );
  });
  test("leaves snake_case, a*b and fenced code alone", () => {
    expect(m.stripMarkdown("snake_case_name a*b*c 2 * 3 * 4\n```\n**keep**\n```")).toBe("snake_case_name a*b*c 2 * 3 * 4\n```\n**keep**\n```");
  });
});
