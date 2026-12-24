import { describe, expect, test } from "bun:test";
import { code, diagramBlock, divider, heading, image, list, paragraph, quote, table, tableRow } from "../../shared/document";
import type { Block, ListBlock } from "../../shared/types";
import { blockToHtml, blockToText, blocksToHtml, blocksToText } from "./convert";

function nested(style: ListBlock["style"]): ListBlock {
  const block = list(style, ["a", "b", "c", "d"]);
  block.items[1]!.indent = 1;
  block.items[2]!.indent = 2;
  block.items[1]!.done = true;
  return block;
}

describe("HTML", () => {
  test("a block of a kind this version does not know is named, and its name cannot leave the comment", () => {
    const of = (kind: string) => blockToHtml({ kind, id: "x" } as unknown as Block);
    expect(of("hologram")).toBe("<!-- Hologram -->");
    expect(of("constructor")).toBe("<!-- Constructor -->");
    expect(of("--><img src=x>")).toBe("<!-- --&gt;&lt;img src=x&gt; -->");
  });

  test("text blocks keep their markup", () => {
    expect(blockToHtml(heading("<b>H</b>", 2))).toBe("<h2><b>H</b></h2>");
    expect(blockToHtml(paragraph("p"))).toBe("<p>p</p>");
    expect(blockToHtml(quote("q", " Someone <x> "))).toBe("<blockquote>q<cite>Someone &lt;x&gt;</cite></blockquote>");
    expect(blockToHtml(quote("q"))).toBe("<blockquote>q</blockquote>");
  });
  test("lists nest by indent; to-dos get boxes", () => {
    expect(blockToHtml(nested("bullet"))).toBe("<ul><li>a<ul><li>b<ul><li>c</li></ul></li></ul></li><li>d</li></ul>");
    expect(blockToHtml(list("ordered", ["x", "y"]))).toBe("<ol><li>x</li><li>y</li></ol>");
    expect(blockToHtml(nested("todo"))).toContain('<li><input type="checkbox" disabled checked> b');
  });
  test("tables with and without a header", () => {
    const grid = table(0, 0);
    grid.rows = [tableRow(["h"]), tableRow(["v"])];
    expect(blockToHtml(grid)).toBe("<table><thead><tr><th>h</th></tr></thead><tbody><tr><td>v</td></tr></tbody></table>");
    grid.header = false;
    expect(blockToHtml(grid)).toBe("<table><tbody><tr><td>h</td></tr><tr><td>v</td></tr></tbody></table>");
  });
  test("code, divider, pictures and the rest", () => {
    expect(blockToHtml(code("a < b", "js"))).toBe('<pre><code class="language-js">a &lt; b</code></pre>');
    expect(blockToHtml(code("x"))).toBe("<pre><code>x</code></pre>");
    expect(blockToHtml(divider())).toBe("<hr>");
    expect(blockToHtml({ ...image(), src: "data:x", alt: "alt" })).toBe('<img src="data:x" alt="alt">');
    expect(blockToHtml({ ...image(), src: "data:x", alt: "alt", caption: "Cap" })).toBe('<figure><img src="data:x" alt="alt"><figcaption>Cap</figcaption></figure>');
    expect(blockToHtml(image())).toBe("");
    expect(blockToHtml(diagramBlock())).toBe("<!-- Diagram -->");
    expect(blocksToHtml([paragraph("a"), image(), divider()])).toBe("<p>a</p>\n<hr>");
  });
});

describe("plain text", () => {
  test("each kind", () => {
    expect(blockToText(heading("<i>H</i>"))).toBe("H");
    expect(blockToText(quote("q", "Me"))).toBe("q — Me");
    expect(blockToText(quote("q"))).toBe("q");
    expect(blockToText(nested("bullet"))).toBe("- a\n  - b\n    - c\n- d");
    expect(blockToText(nested("ordered"))).toBe("1. a\n  2. b\n    3. c\n4. d");
    expect(blockToText(nested("todo"))).toBe("[ ] a\n  [x] b\n    [ ] c\n[ ] d");
    expect(blockToText(list("plain", ["p"]))).toBe("p");
    const grid = table(0, 0);
    grid.rows = [tableRow(["a", "<b>b</b>"])];
    expect(blockToText(grid)).toBe("a\tb");
    expect(blockToText(code("x\ny"))).toBe("x\ny");
    expect(blockToText({ ...image(), src: "s", alt: "alt" })).toBe("alt");
    expect(blockToText(divider())).toBe("---");
    expect(blockToText(diagramBlock(undefined, "Net"))).toBe("Net");
    expect(blockToText({ kind: "embed", id: "e", pageId: null, blockId: null } as never)).toBe("");
  });
  test("blocks joined by blank lines, empty ones skipped", () => {
    expect(blocksToText([paragraph("a"), paragraph(""), paragraph("b")])).toBe("a\n\nb");
  });
});
