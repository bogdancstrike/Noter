/**
 * The Markdown reader against the cases native/src/markdown/tests.rs runs
 * too, and what it must cost whatever is typed: time that follows the
 * length of the text.
 */
import { describe, expect, test } from "bun:test";
import { BY_LENGTH, costGrowth } from "../../test/helpers/work";
import cases from "../../native/tests/markdown/cases.json";
import { markdownToDoc, markdownToPages, noteToMarkdown } from "./markdown";
import { parseInline } from "./mdinline";
import { splitRow } from "./mdtable";

/** Without ids, which are random, and with every picture's address as "src": the store's reader does not keep it. */
const withoutIds = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(withoutIds);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).flatMap(([key, inner]) => (key === "id" ? [] : [[key, key === "src" ? "src" : withoutIds(inner)]])));
};

describe("both readers", () => {
  test("inline Markdown", () => {
    for (const [source, html] of cases.inline) expect([source, parseInline(source!)]).toEqual([source, html]);
  });

  test("whole pages", () => {
    for (const [source, wanted] of cases.pages) {
      const page = markdownToPages(source as string, "T")[0]!;
      expect([source, withoutIds({ properties: page.properties, blocks: page.blocks })]).toEqual([source, wanted]);
    }
  });
});

test("half a character pair in a note's name does not stop the import", () => {
  const html = JSON.stringify(markdownToPages("<div>[[a&#xD800;b]]</div>", "T")[0]!.blocks);
  expect(html).toContain("#wiki:a%26%23xD800%3Bb"); // half a pair is no character: the entity stays text
  expect(parseInline("[[a\uD800b]]")).toContain("#wiki:a%EF%BF%BDb");
});

test("a malformed address of a note does not stop the export", () => {
  const doc = markdownToDoc("x", "T");
  (doc.pages[0]!.blocks[0] as { html: string }).html = '<a href="#wiki:100%">half</a>';
  expect(noteToMarkdown(doc).markdown).toContain("[[100%|half]]");
});

test("bold that ends in a bracket survives a trip through Markdown", () => {
  const doc = markdownToDoc("x", "T");
  (doc.pages[0]!.blocks[0] as { html: string }).html = "<b>max(</b> a";
  const back = markdownToDoc(noteToMarkdown(doc).markdown ?? "", "T");
  expect(JSON.stringify(back.pages[0]!.blocks)).toContain("<b>max(</b> a");
});

describe("the time follows the length", () => {
  const units = [
    "*.ts ", "_name of x\n", "==x ", "~~x ", "**a ", "***a ", "*a **b ", "_a* ", "__m128i ", ".__b ", "self.__name = x\n", "a*b**c",
    "`a ``b ", "[", "[[", "[a](", "[a](<", "[[|", "![a](", "%%a", "<a ", "<http://a", "<span class=\"a", "#a_ ", "\\", " ", "(",
  ];
  /** `unit` over and over, `length` characters of it. */
  const full = (unit: string, length: number) => unit.repeat(Math.ceil(length / unit.length));

  test.each(units)("%j", (unit) => {
    expect(costGrowth((length) => parseInline(full(unit, length)), 25_000)).toBeLessThan(BY_LENGTH);
  });

  test("lines of C with SIMD names, not in a code block", () => {
    const line = "    __m128i __a = _mm_add_epi32(_mm_loadu_si128((__m128i*)p + 1), _mm_set1_epi32(*q));\n";
    for (const unit of [line, line.trimStart()]) expect(costGrowth((length) => markdownToPages(full(unit, length), "c"), 25_000)).toBeLessThan(BY_LENGTH);
  });

  test.each(["<b>", "<h1>", "<a href=x>", "<!--", "| `a ", "| [[a ", "> [!", "- [ ] *a\n", "a: "])("a whole file of %j", (unit) => {
    const text = (length: number) => `${unit.startsWith("<") ? "<div>" : ""}${full(unit, length)}`;
    expect(costGrowth((length) => markdownToPages(text(length), "t"), 25_000)).toBeLessThan(BY_LENGTH);
  });
});

describe("nesting is bounded", () => {
  test("links in links stop at a hundred, the rest is written as it was", () => {
    const html = parseInline(`${"[".repeat(10_000)}x${"](a.md)".repeat(10_000)}`);
    expect(html.match(/<a /g)).toHaveLength(101);
    expect(html).toContain("[x](a.md)");
  });

  test("so does emphasis", () => {
    const html = parseInline(`${"*a ".repeat(5_000)}x${" b*".repeat(5_000)}`);
    expect(html.match(/<i>/g)).toHaveLength(100);
    expect(html.match(/<\/i>/g)).toHaveLength(100);
    expect(html.match(/\*/g)).toHaveLength(9_800);
  });
});

describe("what a page holds comes back from its Markdown", () => {
  const roundTrip = (source: string) => {
    const doc = markdownToDoc(source, "T");
    const { markdown } = noteToMarkdown(doc);
    return { doc, markdown, again: markdownToDoc(markdown, "T") };
  };
  const texts = (blocks: unknown[]) => JSON.stringify(withoutIds(blocks));

  test("lines that only look like blocks", () => {
    const words = ["&gt;5 users", "---", "===", "- a", "# a", "1. a", "| a", "--- | ---", "***", "~~~"];
    const doc = markdownToDoc("x", "T");
    const first = doc.pages[0]!.blocks[0]!;
    doc.pages[0]!.blocks = [
      ...words.flatMap((html, i) => [{ ...first, id: `a${i}`, html }, { ...first, id: `b${i}`, html: `above|x<br>${html}` }]),
      { kind: "heading", id: "h", level: 2, html: "C #" },
      { kind: "heading", id: "h2", level: 2, html: "##" },
      { kind: "list", id: "l", style: "bullet", items: [...words, "[ ] a", "a &lt;br&gt;"].map((html, i) => ({ id: `i${i}`, html, indent: 0, done: false })) },
    ] as typeof doc.pages[0]["blocks"];
    const again = markdownToDoc(noteToMarkdown(doc).markdown, "T");
    // The single file nests the page's headings below its title, which the page then prints.
    const read = again.pages[0]!.blocks.map((block) => (block.kind === "heading" ? { ...block, level: 2 } : block));
    expect(texts(read)).toBe(texts(doc.pages[0]!.blocks));
  });

  test("a backtick in a table cell", () => {
    const { doc, again } = roundTrip("| a ` b | c |\n| --- | --- |\n| `d|e` | ``f`g`` |");
    expect(texts(again.pages[0]!.blocks)).toBe(texts(doc.pages[0]!.blocks));
  });

  test("the cells of a row", () => {
    expect(splitRow("| a ` b | c |")).toEqual(["a ` b", "c"]);
    expect(splitRow("| [[a | b |")).toEqual(["[[a", "b"]);
    expect(splitRow("| [[a\\|b]] | `x|y` |")).toEqual(["[[a|b]]", "`x|y`"]);
  });
});
