import { describe, expect, test } from "bun:test";
import { vaultHealth } from "./vaulthealth";
import type { PageFact } from "./workspacequery";

let made = 0;
function fact(title: string, patch: Partial<PageFact> = {}): PageFact {
  made += 1;
  return {
    id: `p${made}`,
    ref: { kind: "page", note: { path: "/v/a.noter.html", noteId: "" }, pageId: `p${made}` } as PageFact["ref"],
    title,
    noteTitle: "A",
    path: "/v/a.noter.html",
    trail: [],
    folder: false,
    words: 10,
    blocks: 1,
    tags: ["t"],
    linksOut: 0,
    inbound: 1,
    orphan: false,
    broken: [],
    threads: { open: 0, resolved: 0 },
    ...patch,
  };
}

describe("vault health ordering", () => {
  test("broken pages most links first, stale pages oldest first, duplicate groups biggest first then by title", () => {
    const one = { blockId: "b", text: "x" };
    const facts = [
      fact("Few", { broken: [one] }),
      fact("Many", { broken: [one, one, one] }),
      fact("Old", { updated: "2025-01-01" }),
      fact("Older", { updated: "2024-01-01" }),
      fact("Zed"),
      fact("zed"),
      fact("Alpha"),
      fact("alpha"),
      fact("Trio"),
      fact("trio"),
      fact("TRIO"),
      fact("Untitled page"),
      fact("untitled page"),
    ];
    const health = vaultHealth(facts, { today: "2026-12-16", staleDays: 30 });
    expect(health.broken.map((entry) => entry.page.title)).toEqual(["Many", "Few"]);
    expect(health.breakdown.find((entry) => entry.id === "broken")!.count).toBe(4);
    expect(health.stale.map((entry) => entry.title)).toEqual(["Older", "Old"]);
    expect(health.stale[0]!.idleDays).toBeGreaterThan(health.stale[1]!.idleDays);
    expect(health.duplicates.map((group) => group.title)).toEqual(["Trio", "Alpha", "Zed"]);
    expect(health.breakdown.find((entry) => entry.id === "duplicates")!.count).toBe(7);
  });
});
