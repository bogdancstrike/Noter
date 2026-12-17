/**
 * The Find bar where the CSS Custom Highlight API exists (WebKitGTK has
 * it; happy-dom does not): a fake `Highlight` and `CSS.highlights`
 * registry are put in place before the app loads, so findbar.ts paints
 * matches as highlights instead of selecting the current one. The bar's
 * remembered settings are broken on purpose, to show it starts clean.
 */
import { afterEach, beforeAll, expect, test } from "bun:test";
import { $, $$, boot, key, settle, type } from "../../test/app";
import { openPageWith } from "../../test/helpers/blockviews";
import { paragraph } from "../shared/document";

class FakeHighlight {
  ranges: Range[];
  constructor(...ranges: Range[]) {
    this.ranges = ranges;
  }
}
const painted = new Map<string, FakeHighlight>();

beforeAll(async () => {
  (globalThis as { Highlight?: unknown }).Highlight = FakeHighlight;
  // happy-dom hands out a fresh CSS object on every read: keep one, with the registry on it.
  const css = (globalThis as unknown as { CSS: Record<string, unknown> }).CSS;
  Object.defineProperty(globalThis, "CSS", { configurable: true, writable: true, value: css });
  css.highlights = {
    set: (name: string, value: FakeHighlight) => void painted.set(name, value),
    delete: (name: string) => void painted.delete(name),
  };
  localStorage.setItem("noter.find.bar", "{broken");
  await boot();
});

afterEach(async () => {
  const { closeFindBar } = await import("./findbar");
  closeFindBar();
  window.getSelection()?.removeAllRanges();
  await settle(1);
});

const findInput = () => $('#findbar input[aria-label="Find in page"]') as HTMLInputElement;
const count = () => $("#findbar .findbar__count").textContent ?? "";

test("matches are painted as highlights, the current one apart; the selection is left alone; closing clears them", async () => {
  const { canHighlight } = await import("./findbar");
  expect(canHighlight).toBe(true);
  await openPageWith([paragraph("one fossa, two fossa, three fossa")], "Highlights");
  key("f", { ctrl: true }, document.body);
  // Broken settings: defaults, Replace folded away.
  expect($("#findbar .findbar__row--replace").hidden).toBe(true);
  expect($$('#findbar button[aria-pressed="true"]').length).toBe(0);
  type(findInput(), "fossa");
  expect(count()).toBe("1 of 3");
  expect(painted.get("noter-find")!.ranges.length).toBe(3);
  expect(painted.get("noter-find-current")!.ranges[0]!.toString()).toBe("fossa");
  expect(window.getSelection()!.toString()).toBe("");
  key("Enter", {}, findInput());
  expect(count()).toBe("2 of 3");
  expect(painted.get("noter-find-current")!.ranges[0]).toBe(painted.get("noter-find")!.ranges[1]);

  type(findInput(), "absent");
  expect(painted.get("noter-find")!.ranges.length).toBe(0);
  expect(painted.has("noter-find-current")).toBe(false);

  type(findInput(), "fossa");
  key("Escape", {}, findInput());
  expect(painted.size).toBe(0);
});
