import { describe, expect, test } from "bun:test";
import { emptyDoc } from "../shared/document";
import { pageBadgeLabels, pageBadgeText, registerPageBadge, setPageBadgeRefresh } from "./pagebadges";

describe("page badges", () => {
  test("labels in order, empty and failing ones skipped, refresh on change", () => {
    const doc = emptyDoc();
    const page = doc.pages[0]!;
    let refreshed = 0;
    setPageBadgeRefresh(() => (refreshed += 1));
    const a = registerPageBadge((p) => `${p.title} a`);
    const b = registerPageBadge(() => null);
    const c = registerPageBadge(() => {
      throw new Error("boom");
    });
    const d = registerPageBadge(() => "d");
    const error = console.error;
    console.error = () => {};
    try {
      expect(pageBadgeLabels(page, doc)).toEqual(["Page 1 a", "d"]);
      expect(pageBadgeText(page, doc)).toBe(" · Page 1 a · d");
    } finally {
      console.error = error;
    }
    for (const dispose of [a, b, c, d]) dispose();
    expect(pageBadgeText(page, doc)).toBe("");
    expect(refreshed).toBe(8);
  });
});
