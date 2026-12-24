/**
 * The explorer over a big vault (docs/adr/0002-low-resource-use.md):
 * the filter's box is never drawn again, the rows wait for a pause in
 * typing, only the rows about in sight are elements, and a change of one
 * row draws that row alone.
 */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { $, $$, backend, boot, key, settle, until } from "../../../test/app";
import { callsTo } from "../../../test/helpers/work";
import { newPage, paragraph } from "../../shared/document";
import type { VaultNode } from "../../shared/types";
import { explorerFilter, explorerRows, rowElement } from "../explorertree";
import { arrange } from "../rowboxes";
import { currentPage, paint, state } from "../state";
import { refreshVault } from "../vaultview";

const FOLDERS = 30;
const EACH = 100;
const node = (path: string, kind: VaultNode["kind"], children?: VaultNode[]): VaultNode => ({ path, name: path.split("/").pop()!, kind, mtime: 1, size: 1, ...(children ? { children } : {}) }) as VaultNode;
const tree = Array.from({ length: FOLDERS }, (_, f) =>
  node(`/v/Folder ${f}`, "folder", Array.from({ length: EACH }, (_, i) => node(`/v/Folder ${f}/note ${f}-${i}.md`, "markdown"))),
);
const box = () => $(".explorer__filter") as HTMLInputElement;
const drawn = () => $$('.vault__tree [role="treeitem"]');
/** Types without leaving the field, as keys do. */
function letters(text: string, init: InputEventInit = {}): void {
  box().value = text;
  box().dispatchEvent(new InputEvent("input", { bubbles: true, ...init }));
}
const shownKeys = () => explorerRows().rows.length;

beforeAll(async () => {
  await boot();
  backend.on("listVault", () => ({ root: "/v", exists: true, tree, truncated: false, stamp: "big" }));
  await refreshVault();
  await settle();
});
afterAll(() => backend.off("listVault"));

test("typing in the filter keeps the box, and the rows follow the pause once", async () => {
  const input = box();
  input.focus();
  const before = shownKeys();
  letters("n");
  letters("no");
  letters("note");
  expect(shownKeys()).toBe(before);
  await until(() => shownKeys() >= FOLDERS * EACH, 2000, "every file listed");
  expect(box()).toBe(input);
  expect(document.activeElement).toBe(input);
  expect(input.value).toBe("note");
});

test("of 3,000 rows only some are elements, and each says where it is among all of them", () => {
  expect(drawn().length).toBeLessThan(450);
  const last = explorerRows().rows.at(-1)!;
  expect(last.el).toBeNull();
  const el = rowElement(last.key)!;
  expect(el.isConnected).toBe(true);
  expect([el.getAttribute("aria-posinset"), el.getAttribute("aria-setsize")]).toEqual([String(EACH), String(EACH)]);
  // The rows between them are space: the row is after it, at the end of the tree.
  expect(el.previousElementSibling!.classList.contains("explorer__gap")).toBe(true);
});

test("End goes to the last row, which is drawn for it, and Home back; the focused row stays drawn", async () => {
  box().focus();
  key("ArrowDown", {}, box());
  key("End");
  expect((document.activeElement as HTMLElement).dataset.key).toBe(explorerRows().rows.at(-1)!.key);
  paint("sidebar");
  await settle();
  expect((document.activeElement as HTMLElement).dataset.key).toBe(explorerRows().rows.at(-1)!.key);
  key("Home");
  expect((document.activeElement as HTMLElement).dataset.key).toBe(explorerRows().first!.key);
});

test("what an input method is putting together does not filter; the word it makes does", async () => {
  const before = shownKeys();
  box().focus();
  letters("k", { isComposing: true });
  await new Promise((done) => setTimeout(done, 250));
  expect(shownKeys()).toBe(before);
  letters("12-99");
  box().dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
  await until(() => explorerRows().byKey("file:/v/Folder 12/note 12-99.md") && shownKeys() < 10, 2000, "the one match");
  key("Escape", {}, box());
  await settle();
  expect(box().value).toBe("");
});

test("a page's new title draws its row alone, and walks none of the vault", async () => {
  state.doc.pages.push(newPage("Second", [paragraph("x")]), newPage("Third", [paragraph("x")]));
  paint("sidebar");
  await settle();
  const before = new Map(drawn().map((el) => [el.dataset.key, el]));
  currentPage().title = "Another name";
  let visited = 0;
  const watched = tree[0]!;
  const { children } = watched;
  Object.defineProperty(watched, "children", { configurable: true, get: () => (visited++, children) });
  const made = await callsTo(document as unknown as Record<"createElement", (...args: never[]) => unknown>, "createElement", () => paint("sidebar"));
  Object.defineProperty(watched, "children", { configurable: true, writable: true, value: children });
  const redrawn = drawn().filter((el) => before.get(el.dataset.key) !== el);
  expect(redrawn.map((el) => el.dataset.key)).toEqual([`page:${currentPage().id}`]);
  expect(visited).toBe(0);
  expect(made).toBeLessThan(80);
});

test("a space that changes sides is what moves: a row in place stays in the page, with its focus", async () => {
  const box = document.createElement("div");
  const make = (cls: string) => Object.assign(document.createElement("button"), { className: cls });
  const [gap, a, b, c, d] = [make("explorer__gap"), make("a"), make("b"), make("c"), make("d")] as const;
  box.append(gap, a, b, c);
  document.body.append(box);
  const moved: Node[] = [];
  const watch = new MutationObserver((changes) => changes.forEach((change) => moved.push(...change.removedNodes)));
  watch.observe(box, { childList: true });
  a.focus();
  arrange(box, [d, a, b, c, gap]);
  watch.takeRecords().forEach((change) => moved.push(...change.removedNodes));
  watch.disconnect();
  // Names, not elements: a failure would print whole elements.
  const names = (nodes: Iterable<Node>) => [...nodes].map((node) => (node as HTMLElement).className);
  expect(names(box.children)).toEqual(["d", "a", "b", "c", "explorer__gap"]);
  expect(names(moved).filter((name) => name !== "explorer__gap")).toEqual([]);
  expect(document.activeElement?.className).toBe("a");
  box.remove();
});

test("what a new filter finds is shown from its first row, however far the list was scrolled; any other redraw stays put", async () => {
  const list = $(".explorer")!;
  letters("");
  await until(() => box().value === "" && explorerFilter() === "", 2000, "no filter");
  list.scrollTop = 500;
  paint("sidebar");
  await settle();
  expect(list.scrollTop).toBe(500);
  letters("note 7");
  await until(() => explorerFilter() === "note 7", 2000, "the filter");
  await settle();
  expect(list.scrollTop).toBe(0);
  letters("");
  await until(() => explorerFilter() === "", 2000, "no filter");
});
