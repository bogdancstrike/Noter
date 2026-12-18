import { describe, expect, test } from "bun:test";
import { analyticsMarkup, analyticsPlaceholder, analyticsSnapshot, analyticsTitle, docFacts, overviewTotals } from "./analyticsblock";
import { blockMarkup } from "./blocks";
import { analyticsBlock, BLOCK_LABEL, blockSummary, copyBlocks, emptyDoc, newBlock, newPage, paragraph, textBlocks } from "./document";
import { noteToMarkdown, pageToMarkdown } from "./markdown";
import { fromHtml, normalizeDoc, toHtml } from "./serialize";
import type { AnalyticsBlock, NoterDoc } from "./types";

/** Three pages: Alpha links to Beta and is tagged; Gamma is empty and alone; an analytics block on Alpha. */
function sample(block: AnalyticsBlock = analyticsBlock()): NoterDoc {
  const doc = emptyDoc("Stats");
  const beta = newPage("Beta", [paragraph("two words")]);
  const alpha = newPage("Alpha", [paragraph(`one #work <a href="#${beta.id}">to beta</a>`), block]);
  const gamma = newPage("Gamma", [paragraph("")]);
  doc.pages = [alpha, beta, gamma];
  return doc;
}

describe("the model", () => {
  test("newBlock makes this note's Overview with no caption; it has a label and no text of its own", () => {
    const block = newBlock("analytics") as AnalyticsBlock;
    expect(block).toMatchObject({ kind: "analytics", scope: "note", section: "overview", caption: "" });
    expect(block.id).toStartWith("anl");
    expect(BLOCK_LABEL.analytics).toBe("Analytics");
    expect(blockSummary({ ...block, caption: "Stats" })).toBe("Stats");
    expect(textBlocks(newPage("x", [block])).length).toBe(0);
    const [copy] = copyBlocks([{ ...block, scope: "vault", section: "health" }]);
    expect(copy).toMatchObject({ kind: "analytics", scope: "vault", section: "health" });
    expect(copy!.id).not.toBe(block.id);
  });

  test("normalizing keeps a good choice and repairs a bad one", () => {
    const doc = sample(analyticsBlock("vault", "activity"));
    doc.pages[0]!.blocks.push({ kind: "analytics", id: "anlBad", scope: "galaxy", section: 7 } as never);
    const back = normalizeDoc(JSON.parse(JSON.stringify(doc)))!;
    const [good, bad] = back.pages[0]!.blocks.filter((b) => b.kind === "analytics") as AnalyticsBlock[];
    expect(good).toMatchObject({ scope: "vault", section: "activity", caption: "" });
    expect(bad).toEqual({ kind: "analytics", id: "anlBad", scope: "note", section: "overview", caption: "" });
  });

  test("save → reload keeps the block, and the file prints its snapshot", () => {
    const block = { ...analyticsBlock("note", "health"), caption: "How healthy" };
    const doc = sample(block);
    const html = toHtml(doc);
    expect(html).toContain('class="noter-figure noter-analytics"');
    expect(html).toContain("Analytics: Health of this note");
    expect(html).toContain("<figcaption>How healthy</figcaption>");
    expect(html).toContain(".noter-analytics__table");
    const back = fromHtml(html)!;
    expect(back.pages[0]!.blocks[1]).toEqual(block);
  });
});

describe("the snapshot", () => {
  test("Overview counts the note's pages, words, links, tags and orphans", () => {
    const doc = sample();
    const facts = docFacts(doc);
    expect(facts.map((f) => f.title)).toEqual(["Alpha", "Beta", "Gamma"]);
    const totals = overviewTotals(facts);
    expect(totals).toMatchObject({ notes: 1, pages: 3, links: 1, tags: 1, orphans: 1 });
    const snap = analyticsSnapshot(doc.pages[0]!.blocks[1] as AnalyticsBlock, doc, "2026-12-16")!;
    expect(snap.title).toBe("Analytics: Overview of this note");
    expect(snap.rows.map(([label]) => label)).toEqual(["Pages", "Words", "Links", "Tags", "Orphans"]);
    expect(snap.rows[0]![1]).toBe("3");
    expect(snap.rows[4]![1]).toBe("1");
    expect(snap.score).toBeNull();
    expect(snap.day).toBe("2026-12-16");
  });

  test("Activity counts pages created and updated in the last 12 months", () => {
    const doc = sample(analyticsBlock("note", "activity"));
    doc.pages[1]!.properties = [{ key: "created", type: "date", value: "2026-12-01" } as never];
    const snap = analyticsSnapshot(doc.pages[0]!.blocks[1] as AnalyticsBlock, doc)!;
    expect(snap.rows.map(([label]) => label)).toEqual(["Pages created, last 12 months", "Pages updated, last 12 months", "Active days"]);
    expect(Number(snap.rows[1]![1])).toBeGreaterThan(0);
  });

  test("Health gives the score and a count per check", () => {
    const doc = sample(analyticsBlock("note", "health"));
    const snap = analyticsSnapshot(doc.pages[0]!.blocks[1] as AnalyticsBlock, doc, "2026-12-16")!;
    expect(snap.score).toBeGreaterThanOrEqual(0);
    expect(snap.score).toBeLessThanOrEqual(100);
    expect(snap.rows[0]).toEqual(["Health score", `${snap.score} / 100`]);
    expect(snap.rows.map(([label]) => label).slice(1)).toEqual(["Orphans", "Broken links", "Untagged", "Empty", "Stale", "Duplicate titles"]);
  });

  test("a vault-wide block, or one with no note, names itself instead", () => {
    const block = analyticsBlock("vault", "overview");
    expect(analyticsSnapshot(block, sample(block))).toBeNull();
    expect(analyticsPlaceholder(block)).toBe("Analytics: Overview of the whole vault: live in Noter (Whole vault, Overview).");
    expect(analyticsMarkup(block, sample(block))).toContain("live in Noter");
    const mine = analyticsBlock();
    expect(blockMarkup(mine, "portrait")).toContain(analyticsTitle(mine));
    expect(blockMarkup(mine, "portrait")).not.toContain("<table");
  });

  test("a caption is escaped", () => {
    const block = { ...analyticsBlock(), caption: "<b>x</b>" };
    expect(analyticsMarkup(block, sample(block))).toContain("&lt;b&gt;x&lt;/b&gt;");
  });
});

describe("Markdown", () => {
  test("a note's block exports as a table with its caption and date; a vault one as a callout", () => {
    const block = { ...analyticsBlock("note", "overview"), caption: "Numbers" };
    const doc = sample(block);
    const md = pageToMarkdown(doc, doc.pages[0]!).markdown;
    expect(md).toContain("**Numbers**");
    expect(md).toContain("| Analytics: Overview of this note | Value |");
    expect(md).toContain("| Pages | 3 |");
    expect(md).toMatch(/\*Snapshot of \d{4}-\d{2}-\d{2}\.\*/);

    const vault = sample(analyticsBlock("vault", "health"));
    const out = noteToMarkdown(vault).markdown;
    expect(out).toContain("> [!info] Analytics: Health of the whole vault: live in Noter");
  });
});
