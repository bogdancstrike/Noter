import { describe, expect, test } from "bun:test";
import { docFromHtml } from "./import";
import type { Block, CoverBlock, ParagraphBlock, QuoteBlock, TableBlock, TimelineBlock } from "./types";

function blocksOf(html: string): Block[] {
  return docFromHtml(`<html><body>${html}</body></html>`).pages[0]!.blocks;
}

describe("importing HTML: inline markup", () => {
  test("a classed span keeps its class, a link its href", () => {
    const [para] = blocksOf('<p>see <span class="c-red">this</span> and <a href="https://x.org">x</a></p>') as ParagraphBlock[];
    expect(para!.html).toContain('<span class="c-red">this</span>');
    expect(para!.html).toContain('href="https://x.org"');
  });
});

describe("importing HTML: tables keep their style", () => {
  test.each([
    ["records", "records"],
    ["noter-table--flat", "flat"],
    ["userflow", "rows"],
    ["noter-table--rows", "rows"],
    ["", "grid"],
  ])("class %p reads as %p", (cls, style) => {
    const [block] = blocksOf(`<table class="${cls}"><tr><td>a</td><td>b</td></tr><tr><td>c</td></tr></table>`) as TableBlock[];
    expect(block!.style as string).toBe(style);
    // A short row is padded out to the widest.
    expect(block!.rows[1]!.cells.length).toBe(2);
  });
});

describe("importing HTML: headings, quotes and rules", () => {
  test("the first h1 titles the page, a later one becomes a heading", () => {
    const page = docFromHtml("<body><h1>Title</h1><p>x</p><h1>Second</h1></body>").pages[0]!;
    expect(page.title).toBe("Title");
    expect(page.blocks.map((block) => block.kind)).toEqual(["paragraph", "heading"]);
  });

  test("a blockquote with a cite becomes a quote; an empty one is skipped; hr a divider", () => {
    const blocks = blocksOf("<blockquote>Be brief<cite> Ann </cite></blockquote><blockquote></blockquote><hr>");
    expect(blocks.map((block) => block.kind)).toEqual(["quote", "divider"]);
    expect((blocks[0] as QuoteBlock).cite).toBe("Ann");
    expect((blocks[0] as QuoteBlock).html).toContain("Be brief");
  });
});

describe("importing HTML: covers and charts", () => {
  test("a cover without meta gets the default fields and no stripe; a styled stripe gives its colour", () => {
    const [plain] = blocksOf('<div class="cover"><h1>Report</h1></div>') as CoverBlock[];
    expect(plain!.kind).toBe("cover");
    expect(plain!.title).toBe("Report");
    expect(plain!.fields.map((field) => field.label)).toEqual(["Date", "Version"]);
    expect(plain!.stripe).toBe("");
    const [styled] = blocksOf('<div class="noter-cover"><h1>R</h1><div class="cover-stripe" style="background: #f00"></div></div>') as CoverBlock[];
    expect(styled!.stripe).toBe("#f00");
  });

  test("a chart without a months row falls back to the months", () => {
    const [chart] = blocksOf('<div class="gantt"><div class="gantt__row"><span class="noter-gantt__label">Build</span></div></div>') as TimelineBlock[];
    expect(chart!.kind).toBe("timeline");
    expect(chart!.columns[0]).toBe("Jan");
    expect(chart!.columns.length).toBe(12);
    expect(chart!.rows.map((row) => row.label)).toEqual(["Build"]);
  });
});
