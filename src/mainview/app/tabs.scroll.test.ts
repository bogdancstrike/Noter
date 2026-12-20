/**
 * The tab bar with many notes open (index.ts paintTabs): each tab keeps a
 * minimum width (the bar scrolls sideways instead of squeezing them), the
 * mouse wheel scrolls it, and the tab in front is scrolled into view.
 * happy-dom computes no layout, so the bar's and the tabs' sizes are set
 * by hand: 10 tabs of 100 px in a 400 px bar.
 */
import { beforeAll, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { $, $$, boot, settle } from "../../../test/app";
import { file, renameDoc, tabs } from "../state";

beforeAll(boot);

const bar = () => $("#tabs");

/**
 * Gives the bar and its tabs sizes, as a browser would lay them out. On
 * the prototype, so the tabs a repaint makes have them too.
 */
function layout(): void {
  const el = bar();
  Object.defineProperty(el, "clientWidth", { configurable: true, get: () => 400 });
  Object.defineProperty(el, "scrollWidth", { configurable: true, get: () => 1030 });
  const proto = HTMLElement.prototype;
  const at = (node: HTMLElement) => [...node.parentElement!.children].filter((child) => child.classList.contains("tab")).indexOf(node);
  Object.defineProperty(proto, "offsetLeft", {
    configurable: true,
    get(this: HTMLElement) {
      return this.classList.contains("tab") ? 6 + at(this) * 102 : 0;
    },
  });
  Object.defineProperty(proto, "offsetWidth", {
    configurable: true,
    get(this: HTMLElement) {
      return this.classList.contains("tab") ? 100 : this.classList.contains("tabs__new") ? 24 : 0;
    },
  });
}

test("a tab never shrinks below a readable width, and the bar scrolls sideways", () => {
  const css = readFileSync(new URL("../index.css", import.meta.url), "utf8");
  const tabRule = css.slice(css.indexOf("\n.tab {"), css.indexOf("}", css.indexOf("\n.tab {")));
  expect(tabRule).toMatch(/min-width: var\(--tab-min, 90px\)/);
  const barRule = css.slice(css.indexOf("\n#tabs {"), css.indexOf("}", css.indexOf("\n#tabs {")));
  expect(barRule).toContain("overflow-x: auto");
});

test("the tab in front is scrolled into view, and the wheel scrolls the bar", async () => {
  // Each new note named, so the next one is a new tab rather than this empty one again.
  for (let i = 0; i < 12 && tabs.list().length < 10; i++) {
    await file.new();
    renameDoc(`Tab note ${i}`);
  }
  expect(tabs.list().length).toBeGreaterThanOrEqual(10);
  await settle();
  const ids = tabs.list().map((note) => note.id);
  tabs.select(ids[0]!);
  await settle();
  bar().scrollLeft = 0;
  // The last tab (at 924..1024) to the front: scrolled so it ends left of the + button.
  layout();
  tabs.select(ids[9]!);
  await settle();
  expect(bar().scrollLeft).toBeGreaterThanOrEqual(1024 - 400 + 24);
  // Back to the first: the bar scrolls back to its start.
  tabs.select(ids[0]!);
  await settle();
  expect(bar().scrollLeft).toBe(0);
  // The wheel, down or up, scrolls the tabs sideways.
  const wheel = new WheelEvent("wheel", { deltaY: 120, bubbles: true, cancelable: true });
  bar().dispatchEvent(wheel);
  expect(wheel.defaultPrevented).toBe(true);
  expect(bar().scrollLeft).toBe(120);
  bar().dispatchEvent(new WheelEvent("wheel", { deltaY: -50, bubbles: true, cancelable: true }));
  expect(bar().scrollLeft).toBe(70);
});

test("with room for every tab the wheel is left alone", async () => {
  const el = bar();
  Object.defineProperty(el, "clientWidth", { configurable: true, get: () => 400 });
  Object.defineProperty(el, "scrollWidth", { configurable: true, get: () => 300 });
  const wheel = new WheelEvent("wheel", { deltaY: 120, bubbles: true, cancelable: true });
  el.dispatchEvent(wheel);
  expect(wheel.defaultPrevented).toBe(false);
});
