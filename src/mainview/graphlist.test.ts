import { beforeAll, expect, test } from "bun:test";
import { $$, boot, click } from "../../test/app";
import type { GraphData, SimNode } from "../shared/graphinput";
import { h } from "./dom";
import { drawGraphList } from "./graphlist";

beforeAll(boot);

/** `count` pages, each linked to the five after it, and a tag on every one. */
function graph(count: number): GraphData {
  const node = (id: string, kind: "page" | "tag") => ({ id, kind, title: id, tagName: kind === "tag" ? "#all" : "", degree: 5, color: "#000", pages: [] as string[] }) as unknown as SimNode;
  const pages = Array.from({ length: count }, (_, i) => node(`p${i}`, "page"));
  const tag = node("tag:all", "tag");
  tag.pages = pages.map((page) => page.id);
  const link = (from: string, to: string, kind: string) => ({ from, to, kind });
  const edges = pages.flatMap((page, i) => [1, 2, 3, 4, 5].map((step) => link(page.id, `p${(i + step) % count}`, "link")));
  edges.push(...pages.map((page) => link(tag.id, page.id, "tag")));
  return { nodes: [tag, ...pages], edges, centre: null, projects: [], pageCount: count, tagCount: 1 } as unknown as GraphData;
}

const button = (id: string) => h("button.graph__pagebtn", { text: id });

test("ten thousand pages: the first rows at once, the same work as for a thousand", () => {
  const data = graph(10_000);
  const list = h("div");
  const started = performance.now();
  drawGraphList(list, data, button);
  const took = performance.now() - started;
  expect($$(".graph__item", list)).toHaveLength(200);
  expect($$("button", list).length).toBeLessThan(200 * 12 + 60);
  expect(list.textContent).toContain("200 of 10001 shown");
  // 25 s before; the time allows for a busy machine.
  expect(took).toBeLessThan(1500);
});

test("Show more adds rows and goes to the first of them; a long line of pages names more on its button", () => {
  const list = h("div");
  document.body.append(list);
  drawGraphList(list, graph(250), button);
  expect($$(".graph__item", list)[0]!.textContent).toContain("Pages: p0, p1, ");
  const row = $$(".graph__item", list)[1]!;
  expect(row.textContent).toContain("Tags: #all");
  expect(row.textContent).toContain("Links to: p1, p2, p3, p4, p5");
  expect(row.textContent).toContain("Linked from: p245, p246, p247, p248, p249");

  const named = () => $$(".graph__item:first-child .graph__pagebtn", list);
  expect(named()).toHaveLength(30);
  click($$(".graph__item:first-child .graph__more", list)[0]!);
  expect(named()).toHaveLength(250);
  expect(document.activeElement).toBe(named()[30]!);
  expect($$(".graph__item:first-child .graph__more", list)).toHaveLength(0);
  expect(named().map((el) => el.textContent)).toEqual(Array.from({ length: 250 }, (_, i) => `p${i}`));

  const more = $$(".graph__morerows button", list)[0]!;
  click(more);
  expect($$(".graph__item", list)).toHaveLength(251);
  expect(document.activeElement).toBe($$(".graph__item", list)[200]!.querySelector("button"));
  expect(more.parentElement!.hidden).toBe(true);
  list.remove();
});
