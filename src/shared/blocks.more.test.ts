import { describe, expect, test } from "bun:test";
import { baseMarkup, blockMarkup, embedMarkup } from "./blocks";
import { baseBlock, contents, contentsEntry, cover, embedBlock, emptyDoc, newPage, paragraph } from "./document";

describe("front matter markup", () => {
  test("a cover without a stripe draws none", () => {
    const block = cover("Report", "Q3");
    block.stripe = "";
    expect(blockMarkup(block)).not.toContain("noter-cover__stripe");
    block.stripe = "#123456";
    expect(blockMarkup(block)).toContain('style="background:#123456"');
  });

  test("a contents entry without a target is a plain span, with or without a page number", () => {
    const block = contents("Contents", false);
    block.entries = [contentsEntry("Intro", 0, "1", "", "3"), contentsEntry("Linked", 9, "2", "pg1")];
    const html = blockMarkup(block);
    expect(html).toContain('<span class="noter-toc__entry">');
    expect(html).toContain('<span class="noter-toc__page">3</span>');
    expect(html).toContain('<li class="lvl3"><a class="noter-toc__entry noter-toc__entry--auto" href="#pg1">');
  });
});

describe("embed markup that cannot show its content", () => {
  test("no page picked", () => {
    const doc = emptyDoc("N");
    const embed = embedBlock(null);
    const html = embedMarkup(embed, "portrait", { doc, host: doc.pages[0]!, trail: [] });
    expect(html).toContain("noter-embed--broken");
    expect(html).toContain("No page picked to embed.");
  });

  test("embedded too deeply", () => {
    const doc = emptyDoc("N");
    const target = newPage("Target", [paragraph("deep")]);
    doc.pages.push(target);
    const embed = embedBlock(target.id);
    const trail = ["embed:a", "embed:b", "embed:c", "embed:d"];
    const html = embedMarkup(embed, "portrait", { doc, host: doc.pages[0]!, trail });
    expect(html).toContain("Embedded too deeply to show here.");
    expect(html).toContain('<p class="noter-embed__head">↪ Target</p>');
    // One level less and it shows, headed by a link to the page.
    const shown = embedMarkup(embed, "portrait", { doc, host: doc.pages[0]!, trail: trail.slice(1) });
    expect(shown).toContain(`<a href="#${target.id}">↪ Target</a>`);
    expect(shown).toContain("deep");
  });

  test("without a note to look in it says what it is", () => {
    expect(embedMarkup(embedBlock("x"), "portrait")).toContain("noter-embed--plain");
  });
});

describe("base markup with nothing to list", () => {
  test("says no pages match", () => {
    const doc = emptyDoc("N");
    const base = baseBlock({ title: "Children" });
    doc.pages[0]!.blocks = [base];
    const html = baseMarkup(base, { doc, host: doc.pages[0]!, trail: [] });
    expect(html).toContain('<p class="noter-base__title">Children</p>');
    expect(html).toContain("No pages match.");
  });
});
