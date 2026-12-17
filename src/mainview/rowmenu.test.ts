/**
 * The explorer rows' right-click menu (rowmenu.ts): it hangs below the
 * row, the row is outlined while it is open, the outline survives a
 * repaint, and goes when the menu does.
 */
import { afterEach, expect, test } from "bun:test";
import { closeMenu, menuIsOpen } from "./dom";
import { markContextRow, openRowMenu } from "./rowmenu";

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function row(key: string, box: Partial<DOMRect> = {}): HTMLElement {
  const el = document.createElement("div");
  el.dataset.key = key;
  el.getBoundingClientRect = () => ({ left: 40, top: 100, bottom: 120, right: 200, width: 160, height: 20, x: 40, y: 100, toJSON: () => ({}), ...box }) as DOMRect;
  return el;
}

afterEach(() => {
  closeMenu();
  document.body.replaceChildren();
});

test("the menu hangs below the row from the pointer's x, and the row wears the context outline until it closes", async () => {
  const tree = document.createElement("div");
  const el = row("page:a");
  tree.append(el);
  document.body.append(tree);
  let ran = 0;
  openRowMenu(el, [{ label: "Rename", run: () => (ran += 1) }], 77);
  expect(menuIsOpen()).toBe(true);
  const pop = document.querySelector<HTMLElement>("body > .pop")!;
  expect(pop.style.left).toBe("77px");
  expect(pop.style.top).toBe("122px");
  expect(el.classList.contains("is-context")).toBe(true);

  // A repaint draws a new row with the same key: the mark comes back on it.
  const fresh = row("page:a");
  tree.replaceChildren(fresh);
  markContextRow(tree);
  expect(fresh.classList.contains("is-context")).toBe(true);

  (pop.querySelector('[role="menuitem"]') as HTMLElement).click();
  expect(ran).toBe(1);
  await tick();
  expect(menuIsOpen()).toBe(false);
  expect(document.querySelector(".is-context")).toBeNull();
  // Nothing open: marking does nothing.
  markContextRow(tree);
  expect(fresh.classList.contains("is-context")).toBe(false);
});

test("from the keyboard it lines up a little in from the row's left edge; a row repainted away is measured as drawn now", () => {
  const gone = row("file:/v/x.md", { left: 0 });
  const drawn = row("file:/v/x.md", { left: 10, top: 300, bottom: 320 });
  document.body.append(drawn);
  openRowMenu(gone, [{ label: "Open", run: () => {} }]);
  const pop = document.querySelector<HTMLElement>("body > .pop")!;
  expect(pop.style.left).toBe("34px");
  expect(pop.style.top).toBe("322px");
  expect(drawn.classList.contains("is-context")).toBe(true);
});

test("near the bottom of a short window it is capped to the room and scrolls", () => {
  const height = window.innerHeight;
  const tall = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight");
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get: () => 5000 });
  try {
    const el = row("page:b", { top: height / 2 - 10, bottom: height / 2 + 10 });
    document.body.append(el);
    openRowMenu(el, [{ label: "One", run: () => {} }], 5);
    const pop = document.querySelector<HTMLElement>("body > .pop")!;
    expect(pop.style.overflowY).toBe("auto");
    expect(Number.parseFloat(pop.style.maxHeight)).toBeLessThan(5000);
  } finally {
    if (tall) Object.defineProperty(HTMLElement.prototype, "offsetHeight", tall);
  }
});

test("a menu with nothing to choose does not open, and nothing is marked", () => {
  const el = row("page:c");
  document.body.append(el);
  openRowMenu(el, [{ group: "Nothing" }, { separator: true }]);
  expect(menuIsOpen()).toBe(false);
  expect(el.classList.contains("is-context")).toBe(false);
});
