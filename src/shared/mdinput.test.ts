import { describe, expect, test } from "bun:test";
import { documentMarkup } from "./blocks";
import { code, emptyDoc, list, newPage, paragraph } from "./document";
import { markdownToPages, pageToMarkdown } from "./markdown";
import {
  blockFromMarker,
  blockMarker,
  blocksForLine,
  hasInlineMarkdown,
  inlineMatch,
  diagramLanguage,
  isMermaid,
  lineShortcut,
  looksLikeMarkdown,
  restyleItem,
  splitList,
  tableCells,
} from "./mdinput";
import { normalizeDoc } from "./serialize";
import type { CodeBlock, ListBlock, NoterDoc, TableBlock } from "./types";

describe("block markers", () => {
  test("headings, # to ######, the deepest being level 3", () => {
    expect(blockMarker("# ")).toEqual({ kind: "heading", level: 1 });
    expect(blockMarker("## ")).toEqual({ kind: "heading", level: 2 });
    expect(blockMarker("### ")).toEqual({ kind: "heading", level: 3 });
    expect(blockMarker("#### ")).toEqual({ kind: "heading", level: 3 });
    expect(blockMarker("###### ")).toEqual({ kind: "heading", level: 3 });
    expect(blockMarker("####### ")).toBeNull();
  });

  test("lists: bullets, numbers, tasks", () => {
    for (const bullet of ["- ", "* ", "+ "]) expect(blockMarker(bullet)).toEqual({ kind: "list", style: "bullet", done: false });
    expect(blockMarker("1. ")).toEqual({ kind: "list", style: "ordered", done: false });
    expect(blockMarker("1) ")).toEqual({ kind: "list", style: "ordered", done: false });
    expect(blockMarker("12. ")).toEqual({ kind: "list", style: "ordered", done: false });
    for (const task of ["[] ", "[ ] ", "- [ ] "]) expect(blockMarker(task)).toEqual({ kind: "list", style: "todo", done: false });
    expect(blockMarker("[x] ")).toEqual({ kind: "list", style: "todo", done: true });
    expect(blockMarker("- [X] ")).toEqual({ kind: "list", style: "todo", done: true });
  });

  test("quote", () => {
    expect(blockMarker("> ")).toEqual({ kind: "quote" });
  });

  test("the non-breaking space a contenteditable types counts as a space", () => {
    expect(blockMarker("# ")).toEqual({ kind: "heading", level: 1 });
  });

  test("only a marker on its own, followed by exactly one space", () => {
    expect(blockMarker("#")).toBeNull();
    expect(blockMarker("#  ")).toBeNull();
    expect(blockMarker("a # ")).toBeNull();
    expect(blockMarker(" # ")).toBeNull();
    expect(blockMarker("#tag ")).toBeNull();
    expect(blockMarker("1.5 ")).toBeNull();
    expect(blockMarker("-- ")).toBeNull();
    expect(blockMarker(">> ")).toBeNull();
    expect(blockMarker("")).toBeNull();
  });

  test("a block remade from a marker keeps its id and words", () => {
    expect(blockFromMarker({ kind: "heading", level: 2 }, "Title <b>x</b>", "p1")).toEqual({
      kind: "heading",
      id: "p1",
      level: 2,
      html: "Title <b>x</b>",
    });
    const quote = blockFromMarker({ kind: "quote" }, "said", "p1");
    expect(quote).toMatchObject({ kind: "quote", id: "p1", html: "said" });
    const todo = blockFromMarker({ kind: "list", style: "todo", done: true }, "buy milk", "p1") as ListBlock;
    expect(todo.id).toBe("p1");
    expect(todo.style).toBe("todo");
    expect(todo.items).toHaveLength(1);
    expect(todo.items[0]).toMatchObject({ html: "buy milk", done: true, indent: 0 });
  });
});

describe("lists split around an item", () => {
  const three = (): ListBlock => {
    const block = list("bullet", ["a", "b", "c"]);
    block.id = "L";
    return block;
  };

  test("a middle item: the list, the new block, the rest as a list of its own", () => {
    const out = splitList(three(), 1, [{ ...paragraph("b"), id: "P" }]);
    expect(out.map((block) => block.kind)).toEqual(["list", "paragraph", "list"]);
    expect(out[0]!.id).toBe("L");
    expect((out[0] as ListBlock).items.map((item) => item.html)).toEqual(["a"]);
    expect((out[2] as ListBlock).items.map((item) => item.html)).toEqual(["c"]);
    expect(out[2]!.id).not.toBe("L");
  });

  test("the first item: the rest keeps the list's id", () => {
    const out = splitList(three(), 0, [paragraph("a")]);
    expect(out.map((block) => block.kind)).toEqual(["paragraph", "list"]);
    expect(out[1]!.id).toBe("L");
  });

  test("the last item", () => {
    const out = splitList(three(), 2, [paragraph("c")]);
    expect(out.map((block) => block.kind)).toEqual(["list", "paragraph"]);
  });

  test("restyling an item: a list of one changes style in place", () => {
    const one = list("bullet", ["x"]);
    const out = restyleItem(one, 0, { kind: "list", style: "todo", done: false }, "x")!;
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ id: one.id, style: "todo" });
  });

  test("restyling an item of many splits the list", () => {
    const out = restyleItem(three(), 1, { kind: "list", style: "ordered", done: false }, "b")!;
    expect(out.map((block) => (block as ListBlock).style)).toEqual(["bullet", "ordered", "bullet"]);
    expect((out[1] as ListBlock).items[0]!.html).toBe("b");
  });

  test("the style it already has is no change", () => {
    expect(restyleItem(three(), 1, { kind: "list", style: "bullet", done: false }, "b")).toBeNull();
  });
});

describe("whole lines on Enter", () => {
  test("fences, with or without a language", () => {
    expect(lineShortcut("```")).toEqual({ kind: "code", language: "" });
    expect(lineShortcut("```js")).toEqual({ kind: "code", language: "js" });
    expect(lineShortcut("```mermaid")).toEqual({ kind: "code", language: "mermaid" });
    expect(lineShortcut("``` python ")).toEqual({ kind: "code", language: "python" });
    expect(lineShortcut("~~~sh")).toEqual({ kind: "code", language: "sh" });
    expect(lineShortcut("```js x")).toBeNull();
    expect(lineShortcut("``")).toBeNull();
    expect(lineShortcut("```js```")).toBeNull();
  });

  test("rules", () => {
    for (const rule of ["---", "***", "___", "-----", "- - -"]) expect(lineShortcut(rule)).toEqual({ kind: "divider" });
    expect(lineShortcut("--")).toBeNull();
    expect(lineShortcut("-*-")).toBeNull();
  });

  test("a table's header row", () => {
    expect(lineShortcut("| a | b | c |")).toEqual({ kind: "table", cells: ["a", "b", "c"] });
    expect(lineShortcut("|Name|Age|")).toEqual({ kind: "table", cells: ["Name", "Age"] });
    expect(tableCells("| a \\| b | c |")).toEqual(["a | b", "c"]);
    expect(tableCells("| | |")).toBeNull();
    expect(tableCells("| a")).toBeNull();
    expect(tableCells("a | b")).toBeNull();
    expect(tableCells("||")).toBeNull();
  });

  test("ordinary words are not a shortcut", () => {
    expect(lineShortcut("hello")).toBeNull();
    expect(lineShortcut("")).toBeNull();
  });

  test("a code block keeps the paragraph's id and takes the caret", () => {
    const result = blocksForLine({ kind: "code", language: "mermaid" }, "p1");
    expect(result.blocks).toHaveLength(1);
    expect(result.blocks[0]).toMatchObject({ kind: "code", id: "p1", language: "mermaid", text: "" });
    expect(result.focus).toEqual({ code: "p1" });
  });

  test("a divider comes with an empty paragraph after it, for the caret", () => {
    const result = blocksForLine({ kind: "divider" }, "p1");
    expect(result.blocks.map((block) => block.kind)).toEqual(["divider", "paragraph"]);
    expect(result.blocks[0]!.id).toBe("p1");
    expect(result.focus).toEqual({ blockId: result.blocks[1]!.id });
  });

  test("a table: the header row, one empty row, the caret in its first cell", () => {
    const result = blocksForLine({ kind: "table", cells: ["**a**", "b"] }, "p1");
    const table = result.blocks[0] as TableBlock;
    expect(table).toMatchObject({ kind: "table", id: "p1", header: true });
    expect(table.rows).toHaveLength(2);
    expect(table.rows[0]!.cells.map((cell) => cell.html)).toEqual(["<b>a</b>", "b"]);
    expect(table.rows[1]!.cells.map((cell) => cell.html)).toEqual(["", ""]);
    expect(result.focus).toEqual({ blockId: "p1", itemId: table.rows[1]!.cells[0]!.id });
  });
});

describe("inline markers", () => {
  const match = (text: string) => inlineMatch(text);

  test("bold, both ways", () => {
    expect(match("say **hi**")).toEqual({ start: 4, tag: "b", text: "hi" });
    expect(match("__hi there__")).toEqual({ start: 0, tag: "b", text: "hi there" });
  });

  test("italic, both ways", () => {
    expect(match("say *hi*")).toEqual({ start: 4, tag: "i", text: "hi" });
    expect(match("(_hi_")).toEqual({ start: 1, tag: "i", text: "hi" });
  });

  test("code, strike, highlight", () => {
    expect(match("run `ls -la`")).toEqual({ start: 4, tag: "code", text: "ls -la" });
    expect(match("~~old~~")).toEqual({ start: 0, tag: "s", text: "old" });
    expect(match("a ==key== ")).toBeNull();
    expect(match("a ==key==")).toEqual({ start: 2, tag: "mark", text: "key" });
  });

  test("links, web and mail only", () => {
    expect(match("see [the docs](https://example.com/a?b=1)")).toEqual({
      start: 4,
      tag: "a",
      text: "the docs",
      href: "https://example.com/a?b=1",
    });
    expect(match("[me](mailto:me@example.com)")).toMatchObject({ tag: "a", href: "mailto:me@example.com" });
    expect(match("[x](javascript:alert(1))")).toBeNull();
    expect(match("[x](page)")).toBeNull();
    expect(match("![alt](https://example.com/a.png)")).toBeNull();
  });

  test("the first closing star of ** is not an italic", () => {
    expect(match("**bold*")).toBeNull();
    expect(match("**bold**")).toEqual({ start: 0, tag: "b", text: "bold" });
  });

  test("no spaces just inside the markers", () => {
    expect(match("2 * 3 *")).toBeNull();
    expect(match("** bold**")).toBeNull();
    expect(match("**bold **")).toBeNull();
    expect(match("` `")).toBeNull();
  });

  test("underscores inside words open nothing", () => {
    expect(match("snake_case_")).toBeNull();
    expect(match("my__dunder__")).toBeNull();
    expect(match("a _word_")).toEqual({ start: 2, tag: "i", text: "word" });
  });

  test("empty markers and lone ones are left alone", () => {
    expect(match("****")).toBeNull();
    expect(match("**")).toBeNull();
    expect(match("``")).toBeNull();
    expect(match("```")).toBeNull();
    expect(match("x = a == b ==")).toBeNull();
    expect(match("plain")).toBeNull();
    expect(match("a*")).toBeNull();
  });

  test("only what ends at the caret", () => {
    expect(match("**a** b")).toBeNull();
  });

  test("non-breaking spaces read as spaces", () => {
    expect(match("x **y**")).toEqual({ start: 2, tag: "b", text: "y" });
  });

  test("a line with inline Markdown somewhere in it", () => {
    expect(hasInlineMarkdown("this is **bold** text")).toBe(true);
    expect(hasInlineMarkdown("a [link](https://x.org) here")).toBe(true);
    expect(hasInlineMarkdown("snake_case_name and 2 * 3 * 4")).toBe(false);
    expect(hasInlineMarkdown("plain words")).toBe(false);
  });
});

describe("pasted text", () => {
  test("Markdown structure over several lines", () => {
    expect(looksLikeMarkdown("# Title\n\nSome text")).toBe(true);
    expect(looksLikeMarkdown("Intro\n- one\n- two")).toBe(true);
    expect(looksLikeMarkdown("Steps\n1. one\n2. two")).toBe(true);
    expect(looksLikeMarkdown("```js\nlet x = 1;\n```")).toBe(true);
    expect(looksLikeMarkdown("above\n---\nbelow")).toBe(true);
    expect(looksLikeMarkdown("> quoted\n> more")).toBe(true);
    expect(looksLikeMarkdown("| a | b |\n|---|---|\n| 1 | 2 |")).toBe(true);
    expect(looksLikeMarkdown("- [ ] task\n- [x] done")).toBe(true);
  });

  test("words are words", () => {
    expect(looksLikeMarkdown("# Title")).toBe(false);
    expect(looksLikeMarkdown("one line with **bold**")).toBe(false);
    expect(looksLikeMarkdown("Dear Ana,\nthanks for the notes.\nBest")).toBe(false);
    expect(looksLikeMarkdown("a | b\nc | d")).toBe(false);
  });
});

describe("Mermaid", () => {
  const source = "graph TD\n  A-->B";
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><g><text>A</text></g></svg>';

  test("the language, whatever its case", () => {
    expect(isMermaid("mermaid")).toBe(true);
    expect(isMermaid(" Mermaid ")).toBe(true);
    expect(isMermaid("js")).toBe(false);
  });

  test("a ```mermaid fence round-trips through Markdown", () => {
    const [page] = markdownToPages("```mermaid\n" + source + "\n```\n", "");
    const block = page!.blocks[0] as CodeBlock;
    expect(block).toMatchObject({ kind: "code", language: "mermaid", text: source });
    const doc: NoterDoc = { ...emptyDoc(), pages: [page!] };
    expect(pageToMarkdown(doc, page!).markdown).toContain("```mermaid\n" + source + "\n```");
  });

  const docWith = (block: CodeBlock): NoterDoc => ({ ...emptyDoc(), pages: [newPage("P", [block])] });

  test("the cached picture and the source toggle survive loading, for Mermaid only", () => {
    const block = { ...code(source, "mermaid"), svg, hideSource: true };
    const loaded = normalizeDoc(JSON.parse(JSON.stringify(docWith(block))))!;
    expect(loaded.pages[0]!.blocks[0]).toMatchObject({ svg, hideSource: true });

    const other = { ...code("x", "js"), svg, hideSource: true };
    const plain = normalizeDoc(JSON.parse(JSON.stringify(docWith(other))))!.pages[0]!.blocks[0] as CodeBlock;
    expect(plain.svg).toBeUndefined();
    expect(plain.hideSource).toBeUndefined();
  });

  test("a cached picture with a script in it is cleaned on the way in", () => {
    const bad = svg.replace("<g>", '<g onclick="x()"><script>alert(1)</script>');
    const block = { ...code(source, "mermaid"), svg: bad };
    const loaded = normalizeDoc(JSON.parse(JSON.stringify(docWith(block))))!.pages[0]!.blocks[0] as CodeBlock;
    expect(loaded.svg).not.toContain("script");
    expect(loaded.svg).not.toContain("onclick");
    const notSvg = { ...code(source, "mermaid"), svg: "<div>hi</div>" };
    expect((normalizeDoc(JSON.parse(JSON.stringify(docWith(notSvg))))!.pages[0]!.blocks[0] as CodeBlock).svg).toBeUndefined();
  });

  test("the saved file shows the cached picture, or the code when there is none", () => {
    const withPicture = documentMarkup(docWith({ ...code(source, "mermaid"), svg }));
    expect(withPicture).toContain('alt="Mermaid diagram"');
    expect(withPicture).toContain("data:image/svg+xml");
    const without = documentMarkup(docWith(code(source, "mermaid")));
    expect(without).toContain("<pre");
    expect(without).not.toContain("Mermaid diagram");
  });
});

describe("PlantUML and C4 code blocks", () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><g><text>A</text></g></svg>';
  const docWith = (block: CodeBlock): NoterDoc => ({ ...emptyDoc(), pages: [newPage("P", [block])] });

  test("the languages that draw, by any of their names", () => {
    expect(diagramLanguage("Mermaid")).toBe("mermaid");
    expect(["plantuml", "PUML", " uml "].map(diagramLanguage)).toEqual(["plantuml", "plantuml", "plantuml"]);
    expect(["structurizr", "C4"].map(diagramLanguage)).toEqual(["structurizr", "structurizr"]);
    expect(diagramLanguage("python")).toBeNull();
  });

  test("their cached picture and source toggle survive loading, and print as a picture", () => {
    for (const [language, alt] of [["puml", "PlantUML diagram"], ["c4", "C4 (Structurizr) diagram"]] as const) {
      const block = { ...code("A -> B", language), svg, hideSource: true };
      const loaded = normalizeDoc(JSON.parse(JSON.stringify(docWith(block))))!;
      expect(loaded.pages[0]!.blocks[0]).toMatchObject({ svg, hideSource: true });
      expect(documentMarkup(loaded)).toContain(`alt="${alt}"`);
    }
  });
});
