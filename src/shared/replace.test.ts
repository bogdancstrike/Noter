import { describe, expect, test } from "bun:test";
import { code, emptyDoc, list, paragraph, table } from "./document";
import { compileReplacer, expandReplacement, replaceInBlock, replaceInDoc, replaceInHtml, replaceInText, type Replacer } from "./replace";
import { DEFAULT_OPTIONS, type SearchOptions } from "./search";

function replacer(query: string, extra: Partial<SearchOptions> = {}): Replacer {
  const result = compileReplacer(query, { ...DEFAULT_OPTIONS, ...extra });
  if ("error" in result) throw new Error(result.error);
  return result;
}

describe("replace", () => {
  test("plain text, all or one", () => {
    expect(replaceInText("a cat, a Cat", replacer("cat"), "dog")).toEqual({ value: "a dog, a dog", count: 2 });
    expect(replaceInText("a cat, a Cat", replacer("cat"), "dog", 1).value).toBe("a cat, a dog");
    expect(replaceInText("a cat, a Cat", replacer("cat", { caseSensitive: true }), "dog").count).toBe(1);
    expect(replaceInText("cats cat", replacer("cat", { wholeWord: true }), "dog").value).toBe("cats dog");
  });

  test("a literal replacement keeps its dollar signs", () => {
    expect(replaceInText("price", replacer("price"), "$1 $&").value).toBe("$1 $&");
  });

  test("regex groups: $1, $<name>, $& and $$", () => {
    const swap = replacer("(\\w+)@(\\w+)", { regex: true });
    expect(replaceInText("ana@acme bob@corp", swap, "$2:$1").value).toBe("acme:ana corp:bob");
    expect(replaceInText("v1", replacer("v(?<n>\\d)", { regex: true }), "version $<n> ($&) $$").value).toBe("version 1 (v1) $");
    const match = /(a)/.exec("a")!;
    expect(expandReplacement("$1$12$9", match)).toBe("aa2$9");
  });

  test("rich text: only text is replaced, never tags or attributes", () => {
    const html = '<b class="badge">b</b> and <a href="b.html">b</a>';
    expect(replaceInHtml(html, replacer("b"), "X").value).toBe('<b class="badge">X</b> and <a href="b.html">X</a>');
  });

  test("rich text: a match across formatting keeps the tags", () => {
    const result = replaceInHtml("hello wor<b>ld</b>!", replacer("world"), "there");
    expect(result).toEqual({ value: "hello there<b></b>!", count: 1 });
  });

  test("rich text: entities are read as characters and written back escaped", () => {
    expect(replaceInHtml("Tom &amp; Jerry", replacer("& J"), "<&> J").value).toBe("Tom &lt;&amp;&gt; Jerry");
    expect(replaceInHtml("a&nbsp;b", replacer("a b"), "ok").value).toBe("ok");
    expect(replaceInHtml("&#65;BC", replacer("abc"), "x").value).toBe("x");
  });

  test("rich text: `which` counts matches as the rendered text shows them", () => {
    const html = "one <i>two</i> one <b>one</b>";
    expect(replaceInHtml(html, replacer("one"), "1", 2).value).toBe("one <i>two</i> one <b>1</b>");
    expect(replaceInHtml(html, replacer("one"), "1", 5).count).toBe(0);
  });

  test("rich text with regex groups", () => {
    const result = replaceInHtml("<p>2026-12-16</p>", replacer("(\\d+)-(\\d+)-(\\d+)", { regex: true }), "$3.$2.$1");
    expect(result.value).toBe("<p>16.12.2026</p>");
  });

  test("blocks: paragraphs, list items, cells and code change in the model", () => {
    const t = table(1, 2);
    t.rows[0]!.cells[0]!.html = "foo <b>foo</b>";
    const blocks = [paragraph("foo bar"), list("bullet", ["foo", "baz"]), t, code("let foo = 1;")];
    const counts = blocks.map((block) => replaceInBlock(block, replacer("foo"), "qux"));
    expect(counts).toEqual([1, 1, 2, 1]);
    expect(blocks[0]!.kind === "paragraph" && blocks[0]!.html).toBe("qux bar");
    expect(t.rows[0]!.cells[0]!.html).toBe("qux <b>qux</b>");
    expect(blocks[3]!.kind === "code" && blocks[3]!.text).toBe("let qux = 1;");
  });

  test("a note: titles too, limited to the pages given", () => {
    const note = emptyDoc("Replace");
    note.pages[0]!.title = "Alpha";
    note.pages[0]!.blocks = [paragraph("alpha")];
    const second = { ...note.pages[0]!, id: "p2", title: "alpha two", blocks: [paragraph("alpha")] };
    note.pages.push(second);
    expect(replaceInDoc(note, replacer("alpha"), "beta", new Set(["p2"]))).toBe(2);
    expect(note.pages[0]!.title).toBe("Alpha");
    expect(second.title).toBe("beta two");
  });

  test("a broken regex or an empty query is an error, not a throw", () => {
    expect("error" in compileReplacer("(", { ...DEFAULT_OPTIONS, regex: true })).toBe(true);
    expect("error" in compileReplacer("", DEFAULT_OPTIONS)).toBe(true);
  });
});
