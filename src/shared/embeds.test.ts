import { describe, expect, test } from "bun:test";
import { blockMarkup, documentMarkup } from "./blocks";
import { copyBlocks, embedBlock, emptyDoc, heading, newPage, paragraph } from "./document";
import { embedPlainLines, embedTitle, embedsOf, normalizeEmbed, pageTrail, resolveEmbed } from "./embeds";
import { fromHtml, toHtml } from "./serialize";
import type { NoterDoc } from "./types";

function sample(): NoterDoc {
  const doc = emptyDoc("Embeds");
  doc.pages = [
    newPage("Source", [heading("Overview", 2), paragraph("The <b>quick</b> brown fox")]),
    newPage("Host", [paragraph("Before")]),
  ];
  return doc;
}

describe("embeds", () => {
  test("a whole page resolves to its blocks", () => {
    const doc = sample();
    const [source, host] = doc.pages;
    const embed = embedBlock(source!.id);
    host!.blocks.push(embed);
    const found = resolveEmbed(doc, embed, pageTrail(host!));
    expect(found.status).toBe("ok");
    if (found.status === "ok") expect(found.blocks).toBe(source!.blocks);
    expect(embedTitle(doc, embed)).toBe("Source");
  });

  test("one block resolves to that block, wherever it has moved", () => {
    const doc = sample();
    const [source, host] = doc.pages;
    const target = source!.blocks[1]!;
    const embed = embedBlock(source!.id, target.id);
    host!.blocks.push(embed);
    // Moved to the host page itself: still found.
    source!.blocks.splice(1, 1);
    host!.blocks.unshift(target);
    const found = resolveEmbed(doc, embed, pageTrail(host!));
    expect(found.status).toBe("ok");
    if (found.status === "ok") expect(found.blocks).toEqual([target]);
    expect(embedTitle(doc, embed)).toBe("Host › The quick brown fox");
  });

  test("broken references say which part is gone", () => {
    const doc = sample();
    expect(resolveEmbed(doc, embedBlock()).status).toBe("unset");
    expect(resolveEmbed(doc, embedBlock("pg-gone")).status).toBe("missing-page");
    expect(resolveEmbed(doc, embedBlock(doc.pages[0]!.id, "p-gone")).status).toBe("missing-block");
  });

  test("a page embedding itself is a loop", () => {
    const doc = sample();
    const host = doc.pages[1]!;
    const embed = embedBlock(host.id);
    host.blocks.push(embed);
    expect(resolveEmbed(doc, embed, pageTrail(host)).status).toBe("loop");
    expect(documentMarkup(doc)).toContain("would show itself");
  });

  test("an embed of itself, and two pages embedding each other, are loops", () => {
    const doc = sample();
    const [a, b] = doc.pages;
    const self = embedBlock(a!.id);
    self.blockId = self.id;
    a!.blocks.push(self);
    expect(resolveEmbed(doc, self, pageTrail(a!)).status).toBe("loop");

    a!.blocks.pop();
    a!.blocks.push(embedBlock(b!.id));
    b!.blocks.push(embedBlock(a!.id));
    const markup = documentMarkup(doc);
    // Each page shows the other once, and inside that, the loop is caught.
    expect(markup).toContain("would show itself");
    expect(markup.match(/The <b>quick<\/b> brown fox/g)?.length).toBe(2);
  });

  test("the printed embed shows the target's content without stealing its anchors", () => {
    const doc = sample();
    const [source, host] = doc.pages;
    host!.blocks.push(embedBlock(source!.id));
    const html = documentMarkup(doc);
    const headingId = source!.blocks[0]!.id;
    expect(html.match(new RegExp(`id="${headingId}"`, "g"))?.length).toBe(1);
    expect(html).toContain(`data-embed-of="${headingId}"`);
    expect(html).toContain(`<a href="#${source!.id}">↪ Source</a>`);
  });

  test("without the note, the markup is a line", () => {
    expect(blockMarkup(embedBlock("pg1"))).toContain("Embedded content");
  });

  test("plain lines stand in where nothing can be drawn", () => {
    const doc = sample();
    expect(embedPlainLines(doc, embedBlock(doc.pages[0]!.id))).toEqual(["Overview", "The quick brown fox"]);
    expect(embedPlainLines(doc, embedBlock("pg-gone"))).toEqual(["↪ A page that no longer exists"]);
  });

  test("copying an embed keeps what it points at", () => {
    const doc = sample();
    const embed = embedBlock(doc.pages[0]!.id, doc.pages[0]!.blocks[0]!.id);
    const [copy] = copyBlocks([embed]);
    expect(copy!.id).not.toBe(embed.id);
    expect(copy).toMatchObject({ kind: "embed", pageId: embed.pageId, blockId: embed.blockId });
  });

  test("embedsOf finds embeds of a page and of its blocks", () => {
    const doc = sample();
    const [source, host] = doc.pages;
    host!.blocks.push(embedBlock(source!.id), embedBlock(source!.id, source!.blocks[0]!.id));
    expect(embedsOf(doc, source!.id)).toHaveLength(2);
  });

  test("an embed survives the round trip, broken or not", () => {
    const doc = sample();
    const [source, host] = doc.pages;
    host!.blocks.push(embedBlock(source!.id, source!.blocks[0]!.id), embedBlock("pg-gone"));
    const back = fromHtml(toHtml(doc))!;
    expect(back.pages[1]!.blocks.slice(1)).toEqual(host!.blocks.slice(1));
    expect(normalizeEmbed({ pageId: " ", blockId: 4 }, "em1")).toEqual({ kind: "embed", id: "em1", pageId: null, blockId: null });
  });
});
