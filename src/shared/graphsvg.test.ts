import { describe, expect, test } from "bun:test";
import { blockMarkup } from "./blocks";
import { emptyDoc, graphBlock, newBlock, newGraphPage, newPage, paragraph } from "./document";
import { graphData, graphPages, graphSvg } from "./graphsvg";
import { pageLinkHtml } from "./links";
import { pageToMarkdown } from "./markdown";
import { normalizeDoc } from "./serialize";
import type { DocPage, GraphBlock, NoterDoc } from "./types";

function page(id: string, title: string, html = "", level = 0): DocPage {
  return { ...newPage(title, [paragraph(html)]), id, level };
}

/** Four pages: A links to B and C, C @-mentions A, D is alone; B and C carry tags. */
function sample(): NoterDoc {
  const doc = emptyDoc("Sample");
  const a = page("pgA", "Alpha");
  const b = page("pgB", "Beta", "#work/api", 1);
  const c = page("pgC", "Gamma", "#work", 1);
  const d = page("pgD", "Delta");
  a.blocks = [paragraph(`${pageLinkHtml(b)} and ${pageLinkHtml(c)}`)];
  c.blocks.push(paragraph(`<a href="#pgA" class="mention">@Alpha</a>`));
  doc.pages = [a, b, c, d];
  return doc;
}

const count = (text: string, part: string) => text.split(part).length - 1;

describe("graph block model", () => {
  test("graphBlock and newBlock make the block; repeated ids are dropped", () => {
    const block = graphBlock(["pgA", "pgB", "pgA"], "tags");
    expect(block).toMatchObject({ kind: "graph", pageIds: ["pgA", "pgB"], mode: "tags", caption: "" });
    expect(newBlock("graph")).toMatchObject({ kind: "graph", pageIds: null, mode: "links" });
  });

  test("newGraphPage is a landscape page holding one graph block", () => {
    const pageOut = newGraphPage("Map", ["pgA", "pgB"], 2);
    expect(pageOut.title).toBe("Map");
    expect(pageOut.level).toBe(2);
    expect(pageOut.orientation).toBe("landscape");
    expect(pageOut.role).toBe("content");
    expect(pageOut.blocks).toHaveLength(1);
    expect(pageOut.blocks[0]).toMatchObject({ kind: "graph", pageIds: ["pgA", "pgB"], mode: "links" });
    expect((newGraphPage("All", null).blocks[0] as GraphBlock).pageIds).toBeNull();
  });

  test("loading drops page ids that name no page, keeps null, and fixes a bad mode", () => {
    const doc = sample();
    const kept = { ...graphBlock(["pgA", "pgGone", "pgC", 7 as unknown as string]), mode: "spiral" as unknown as "links" };
    doc.pages[3]!.blocks.push(kept, graphBlock(null));
    const loaded = normalizeDoc(JSON.parse(JSON.stringify(doc)))!;
    const [first, second] = loaded.pages[3]!.blocks.filter((block) => block.kind === "graph") as GraphBlock[];
    expect(first!.pageIds).toEqual(["pgA", "pgC"]);
    expect(first!.mode).toBe("links");
    expect(second!.pageIds).toBeNull();
  });

  test("graphPages keeps note order and skips missing pages", () => {
    const doc = sample();
    expect(graphPages(doc, ["pgD", "pgMissing", "pgA"]).map((entry) => entry.id)).toEqual(["pgA", "pgD"]);
    expect(graphPages(doc, null)).toHaveLength(4);
  });
});

describe("graphData", () => {
  test("links mode: only the edges among the chosen pages, one per pair, mentions marked", () => {
    const doc = sample();
    const all = graphData(doc, null, "links");
    expect(all.edges.map((edge) => [edge.from, edge.to, edge.kind])).toEqual([
      ["pgA", "pgB", "link"],
      ["pgA", "pgC", "link"],
    ]);
    const some = graphData(doc, ["pgB", "pgC", "pgD"], "links");
    expect(some.nodes.map((node) => node.id)).toEqual(["pgB", "pgC", "pgD"]);
    expect(some.edges).toEqual([]);
  });

  test("tag modes add the tags the chosen pages carry, and their parents", () => {
    const doc = sample();
    const tags = graphData(doc, ["pgB"], "tags");
    expect(tags.nodes.filter((node) => node.kind === "tag").map((node) => node.title)).toEqual(["#work", "#work/api"]);
    const tree = graphData(doc, null, "tagtree");
    expect(tree.tree).not.toBeNull();
    expect(tree.nodes.some((node) => node.title === "Untagged")).toBe(true);
  });

  test("dirtree hangs a page from its nearest chosen ancestor", () => {
    const doc = sample();
    const tree = graphData(doc, ["pgA", "pgB", "pgC"], "dirtree");
    expect(tree.tree).toEqual([
      { id: "pgA", parent: null },
      { id: "pgB", parent: "pgA" },
      { id: "pgC", parent: "pgA" },
    ]);
  });
});

describe("graphSvg", () => {
  test("is deterministic in every mode", () => {
    for (const mode of ["links", "tags", "tagtree", "dirtree"] as const) {
      expect(graphSvg(sample(), null, mode)).toBe(graphSvg(sample(), null, mode));
    }
  });

  test("has one linked node per chosen page, and a line per edge", () => {
    const svg = graphSvg(sample(), null, "links");
    expect(svg.startsWith("<svg")).toBe(true);
    expect(count(svg, "data-page=")).toBe(4);
    for (const id of ["pgA", "pgB", "pgC", "pgD"]) expect(svg).toContain(`href="#${id}"`);
    expect(count(svg, 'class="ngraph__edge ')).toBe(2);
    expect(count(graphSvg(sample(), ["pgA", "pgD"], "links"), "data-page=")).toBe(2);
  });

  test("escapes titles and the caption", () => {
    const doc = sample();
    doc.pages[0]!.title = `<script>alert("x")</script> & co`;
    const svg = graphSvg(doc, null, "links", { title: `<b>"Map"</b>` });
    expect(svg).not.toContain("<script>");
    expect(svg).not.toContain("<b>");
    expect(svg).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; co");
    expect(svg).toContain('aria-label="&lt;b&gt;&quot;Map&quot;&lt;/b&gt;"');
  });

  test("says so when no page is chosen", () => {
    const svg = graphSvg(sample(), [], "links");
    expect(svg).toContain("No pages chosen");
    expect(count(svg, "data-page=")).toBe(0);
  });

  test("lays out nodes apart and inside the picture", () => {
    const svg = graphSvg(sample(), null, "links");
    const [, width, height] = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg)!.map(Number);
    const dots = [...svg.matchAll(/<circle cx="([-\d.]+)" cy="([-\d.]+)"/g)].map((match) => [Number(match[1]), Number(match[2])]);
    expect(dots).toHaveLength(4);
    for (const [x, y] of dots) {
      expect(x! >= 0 && x! <= width! && y! >= 0 && y! <= height!).toBe(true);
    }
    expect(new Set(dots.map((dot) => dot.join(","))).size).toBe(4);
  });
});

describe("graph block in print and Markdown", () => {
  test("blockMarkup inlines the same SVG, given the note", () => {
    const doc = sample();
    const block = graphBlock(["pgA", "pgB"]);
    block.caption = "Core";
    doc.pages[3]!.blocks.push(block);
    const html = blockMarkup(block, "landscape", { doc, host: doc.pages[3]!, trail: [] });
    expect(html).toContain(graphSvg(doc, ["pgA", "pgB"], "links", { title: "Core" }));
    expect(html).toContain("<figcaption>Core</figcaption>");
    // Without the note there is nothing to draw from.
    expect(blockMarkup(block)).not.toContain("<svg");
  });

  test("Markdown gets the picture and a [[link]] per page", () => {
    const doc = sample();
    doc.pages[3]!.blocks.push(graphBlock(["pgA", "pgC"]));
    const text = pageToMarkdown(doc, doc.pages[3]!, { attachments: "inline" }).markdown;
    expect(text).toContain("data:image/svg+xml;base64,");
    expect(text).toContain("- [[Alpha]]");
    expect(text).toContain("- [[Gamma]]");
  });
});
