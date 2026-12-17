import { describe, expect, test } from "bun:test";
import { embedBlock, emptyDoc, newPage, paragraph } from "./document";
import { graphData } from "./graphsvg";
import type { DocPage } from "./types";

function page(id: string, title: string): DocPage {
  return { ...newPage(title, [paragraph("")]), id };
}

describe("graph edges from embeds", () => {
  test("embedding a block links to the page that holds it; a page embed links to the page", () => {
    const doc = emptyDoc("Embeds");
    const a = page("pgA", "Alpha");
    const b = page("pgB", "Beta");
    const c = page("pgC", "Gamma");
    const target = paragraph("quoted");
    b.blocks = [target];
    a.blocks = [embedBlock(null, target.id), embedBlock("pgC", null), embedBlock("gone", null), embedBlock(null, null)];
    doc.pages = [a, b, c];
    const edges = graphData(doc, null, "links").edges.map((edge) => `${edge.from}>${edge.to}:${edge.kind}`).sort();
    expect(edges).toEqual(["pgA>pgB:link", "pgA>pgC:link"]);
  });
});
