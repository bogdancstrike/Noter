import { describe, expect, test } from "bun:test";
import { defaultPrint, newPage, paragraph } from "./document";
import type { NoteKey } from "./itemref";
import { docUnits } from "./search";
import { DOC_VERSION, type DocPage, type NoterDoc } from "./types";
import { activityStreaks, kpiSeries, vaultHealth } from "./vaulthealth";
import { buildWorkspace, indexNote, pageNodeId } from "./workspaceindex";
import { blockSnippet, pageFacts, textSearch, type PageFact } from "./workspacequery";

function doc(title: string, pages: DocPage[]): NoterDoc {
  return { version: DOC_VERSION, title, print: defaultPrint(), pages };
}
const key = (path: string): NoteKey => ({ path, noteId: "" });
const MTIME = new Date(2026, 11, 1, 9).getTime(); // 2026-12-01

/*
 * /v/a.noter.html  A: Hub (#topic, links to Leaf and [[Nowhere]]), Leaf (#topic), Empty
 * /v/b.noter.html  B: Leaf (duplicate title, old, untagged, links to A's Hub by file)
 */
function vault() {
  const hub = newPage("Hub");
  const leaf = newPage("Leaf");
  const empty = newPage("Empty");
  const leafB = newPage("Leaf");
  hub.properties = [{ key: "tags", type: "list", value: ["topic"] }];
  hub.blocks = [paragraph(`Go to <a href="#${leaf.id}">the leaf</a> or [[Nowhere]]. Gardening notes here.`)];
  leaf.properties = [
    { key: "tags", type: "list", value: ["topic"] },
    { key: "created", type: "date", value: "2026-11-20" },
  ];
  leaf.blocks = [paragraph("A small leaf about gardening and soil.")];
  leafB.properties = [{ key: "updated", type: "date", value: "2025-01-01" }, { key: "created", type: "date", value: "2025-01-01" }];
  leafB.blocks = [paragraph(`Back to <a href="a.noter.html#${hub.id}">the hub</a>.`)];
  const docA = doc("A", [hub, leaf, empty]);
  const docB = doc("B", [leafB]);
  const entries = [indexNote(docA, key("/v/a.noter.html"), { mtime: MTIME, size: 1 }), indexNote(docB, key("/v/b.noter.html"), { mtime: MTIME, size: 1 })];
  return { ws: buildWorkspace(entries), entries, docA, docB, ids: { hub, leaf, empty, leafB } };
}

describe("page facts", () => {
  test("one record per page with links, orphans and broken links", () => {
    const { ws, ids } = vault();
    const facts = pageFacts(ws, []);
    expect(facts.map((fact) => fact.title)).toEqual(["Hub", "Leaf", "Empty", "Leaf"]);
    const hub = facts[0]!;
    expect(hub.linksOut).toBe(1);
    expect(hub.inbound).toBe(1);
    expect(hub.broken).toEqual([{ blockId: ids.hub.blocks[0]!.id, text: "[[Nowhere]]" }]);
    expect(facts[2]!.orphan).toBe(true);
    expect(facts[2]!.words).toBe(0);
    expect(hub.words).toBeGreaterThan(5);
  });

  test("scoped by refs", () => {
    const { ws } = vault();
    expect(pageFacts(ws, [{ kind: "note", note: key("/v/b.noter.html") }]).length).toBe(1);
  });
});

describe("text search", () => {
  test("pages holding every word, with a snippet", () => {
    const { entries, docA, docB, ids } = vault();
    const notes = [
      { entry: entries[0]!, units: docUnits(docA) },
      { entry: entries[1]!, units: docUnits(docB) },
    ];
    const { hits } = textSearch(notes, "GARDENING soil");
    expect(hits.map((hit) => hit.title)).toEqual(["Leaf"]);
    expect(hits[0]!.snippet.match).toBe("gardening");
    expect(textSearch(notes, "gardening").hits.length).toBe(2);
    const scope = new Set([pageNodeId(key("/v/a.noter.html"), ids.hub.id)]);
    expect(textSearch(notes, "gardening", { scope }).hits.map((hit) => hit.title)).toEqual(["Hub"]);
    expect(textSearch(notes, "  ").hits).toEqual([]);
  });

  test("block snippets mark the text", () => {
    const { docA, ids } = vault();
    const snippet = blockSnippet(docUnits(docA), ids.leaf.blocks[0]!.id, "soil");
    expect(snippet?.match).toBe("soil");
    expect(snippet?.before).toContain("gardening");
  });
});

describe("vault health", () => {
  test("each check, and the score", () => {
    const { ws } = vault();
    const health = vaultHealth(pageFacts(ws, []), { today: "2026-12-16", staleDays: 180 });
    expect(health.orphans.map((fact) => fact.title)).toEqual(["Empty"]);
    expect(health.broken.length).toBe(1);
    expect(health.untagged.map((fact) => fact.title)).toEqual(["Empty", "Leaf"]);
    expect(health.empty.map((fact) => fact.title)).toEqual(["Empty"]);
    expect(health.stale.map((fact) => fact.title)).toEqual(["Leaf"]);
    expect(health.stale[0]!.idleDays).toBeGreaterThan(600);
    expect(health.duplicates).toHaveLength(1);
    expect(health.duplicates[0]!.pages).toHaveLength(2);
    // orphans 1/4·25, broken 1/4·25, untagged 2/4·15, empty 1/4·15, stale 1/4·10, duplicates 2/4·10
    expect(health.score).toBe(Math.round(100 - (6.25 + 6.25 + 7.5 + 3.75 + 2.5 + 5)));
    expect(health.breakdown.find((item) => item.id === "broken")!.count).toBe(1);
  });

  test("a clean vault scores 100, an empty one too", () => {
    expect(vaultHealth([], { today: "2026-12-16" }).score).toBe(100);
  });
});

describe("KPI series and streaks", () => {
  test("running totals per week by created day", () => {
    const { ws } = vault();
    const facts: PageFact[] = pageFacts(ws, []);
    const series = kpiSeries(facts, "2026-12-16", 4);
    expect(series.weeks).toEqual(["2026-11-23", "2026-11-30", "2026-12-07", "2026-12-14"]);
    // Leaf B (2025) and Leaf A (2026-11-20) are before the window: first week. Hub and Empty: 2026-12-01.
    expect(series.pages).toEqual([2, 4, 4, 4]);
    expect(series.notes).toEqual([2, 2, 2, 2]);
    expect(series.tags).toEqual([1, 1, 1, 1]);
    expect(series.orphans[3]).toBe(1);
  });

  test("streaks", () => {
    const days = [
      { day: "2026-12-10", total: 1 },
      { day: "2026-12-11", total: 2 },
      { day: "2026-12-12", total: 1 },
      { day: "2026-12-14", total: 0 },
      { day: "2026-12-15", total: 3 },
    ];
    expect(activityStreaks(days, "2026-12-16")).toEqual({ current: 1, longest: 3, activeDays: 4 });
    expect(activityStreaks(days, "2026-12-15").current).toBe(1);
    expect(activityStreaks(days, "2026-12-20").current).toBe(0);
  });
});
