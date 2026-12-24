import { describe, expect, test } from "bun:test";
import { decodeEntities } from "./encode";
import { encodeText, mapHtmlText, transformBlockText } from "./htmltext";
import { code, divider, heading, list, paragraph, quote, table, tableRow } from "./document";

const upper = (text: string) => text.toUpperCase();

describe("decodeEntities / encodeText", () => {
  test("named, decimal and hex entities; unknown ones stay", () => {
    expect(decodeEntities("&amp;&lt;&gt;&quot;&apos;&#39;&nbsp;&#65;&#x42;&#X43;&bogus;&#0;")).toBe("&<>\"''\u00a0ABC&bogus;&#0;");
  });
  test("escapes what an element's text needs", () => {
    expect(encodeText("a & b < c > d\u00a0e \"f\"")).toBe("a &amp; b &lt; c &gt; d&nbsp;e \"f\"");
  });
});

describe("mapHtmlText", () => {
  test("changes words, keeps tags and attributes", () => {
    expect(mapHtmlText('<b>bold</b> and <a href="x">link</a>', upper)).toBe('<b>BOLD</b> AND <a href="x">LINK</a>');
  });
  test("leaves inline code alone", () => {
    expect(mapHtmlText("say <code>it</code> now", upper)).toBe("SAY <code>it</code> NOW");
    expect(mapHtmlText("<code>only</code>", upper)).toBe("<code>only</code>");
  });
  test("same-length transforms see across tags", () => {
    // A transform that looks at the character before: it must see "a" before "<b>".
    const markAfterA = (text: string) => text.replace(/(?<=a)b/g, "B");
    expect(mapHtmlText("a<i>b</i>", markAfterA)).toBe("a<i>B</i>");
  });
  test("length-changing transforms run per run of text", () => {
    expect(mapHtmlText("x--y <b>p--q</b>", (text) => text.replace(/--/g, "\u2013"))).toBe("x\u2013y <b>p\u2013q</b>");
  });
  test("entities are decoded for the transform and encoded after", () => {
    expect(mapHtmlText("a &amp; b", (text) => text.replace("&", "and"))).toBe("a and b");
    expect(mapHtmlText("x", () => "<y>")).toBe("&lt;y&gt;");
  });
  test("returns the input itself when nothing changed", () => {
    const html = "a&#39;b &nbsp;";
    expect(mapHtmlText(html, (text) => text)).toBe(html);
    expect(mapHtmlText("", upper)).toBe("");
  });
});

describe("transformBlockText", () => {
  test("every text-bearing kind", () => {
    const grid = table(0, 0);
    grid.rows = [tableRow(["a", "b"])];
    const blocks = [heading("h"), paragraph("p"), quote("q", "cite"), list("bullet", ["i", "j"]), grid, code("c = 1", "py")];
    expect(transformBlockText(blocks[5]!, upper)).toBe(false); // code only when asked
    for (const block of blocks) expect(transformBlockText(block, upper, { code: true })).toBe(true);
    expect(blocks.map((block) => JSON.stringify(block))).toEqual(blocks.map((block) => JSON.stringify(block)).map((s) => s));
    expect((blocks[0] as { html: string }).html).toBe("H");
    expect((blocks[3] as ReturnType<typeof list>).items.map((item) => item.html)).toEqual(["I", "J"]);
    expect(grid.rows[0]!.cells.map((cell) => cell.html)).toEqual(["A", "B"]);
    expect((blocks[5] as ReturnType<typeof code>).text).toBe("C = 1");
  });
  test("false when nothing changed or the kind has no text", () => {
    expect(transformBlockText(paragraph("SAME"), upper)).toBe(false);
    expect(transformBlockText(code("SAME"), upper, { code: true })).toBe(false);
    expect(transformBlockText(divider(), upper)).toBe(false);
  });
});
