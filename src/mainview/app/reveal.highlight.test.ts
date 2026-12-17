/**
 * Reveal's marks where the engine has the CSS Custom Highlight API
 * (reveal.ts): the current occurrence and the rest go to the highlight
 * registry, and no `<mark>` is put into the text. The API is installed
 * before the app boots, as WebKitGTK has it.
 */
import { beforeAll, expect, test } from "bun:test";
import { boot, click, $, key } from "../../../test/app";
import { onlyNote } from "../../../test/helpers/explorer";
import { newPage, paragraph } from "../../../src/shared/document";

class FakeHighlight {
  ranges: Range[];
  constructor(...ranges: Range[]) {
    this.ranges = ranges;
  }
}
const registry = new Map<string, FakeHighlight>();

beforeAll(async () => {
  (globalThis as unknown as { Highlight: typeof FakeHighlight }).Highlight = FakeHighlight;
  // happy-dom's CSS has no `highlights`: the same object with one.
  const css = globalThis.CSS;
  Object.defineProperty(globalThis, "CSS", {
    configurable: true,
    value: { escape: (text: string) => css.escape(text), supports: (...args: [string, string?]) => css.supports(...(args as [string, string])), highlights: registry },
  });
  await boot();
});

test("the occurrences are painted through the highlight registry, the current one apart", async () => {
  const { state } = await import("../state");
  const { activeNoteKey } = await import("../platform");
  const { reveal, revealActive } = await import("../reveal");
  const page = newPage("Marks", [paragraph("one two one"), paragraph("one")]);
  await onlyNote({ ...state.doc, title: "Highlight test", pages: [page] });
  await reveal({ kind: "page", note: activeNoteKey(), pageId: page.id }, { highlight: "one" });
  expect(revealActive()).toBe(true);
  expect(registry.get("noter-reveal")?.ranges).toHaveLength(1);
  expect(registry.get("noter-reveal-all")?.ranges).toHaveLength(2);
  expect(document.querySelector("mark.reveal-mark")).toBeNull();
  click($('button[aria-label="Next (Enter)"]'));
  expect($(".reveal-chip__count").textContent).toBe("2 of 3");
  key("Escape", {}, document.body);
  expect(registry.has("noter-reveal")).toBe(false);
  expect(registry.has("noter-reveal-all")).toBe(false);
});
