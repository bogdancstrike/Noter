import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { areaChart, barChart, chartFigure, hbarList, legend, sparklineSvg, svg } from "./analyticscharts";

/* happy-dom's ResizeObserver never calls back and its layout is zeros:
 * a fake observer the test triggers, and a width per element. */
const observers: { callback: ResizeObserverCallback; targets: Element[] }[] = [];
class FakeResizeObserver {
  entry: { callback: ResizeObserverCallback; targets: Element[] };
  constructor(callback: ResizeObserverCallback) {
    this.entry = { callback, targets: [] };
    observers.push(this.entry);
  }
  observe(target: Element) {
    this.entry.targets.push(target);
  }
  unobserve() {}
  disconnect() {}
}
const widths = new WeakMap<Element, number>();
const realRO = globalThis.ResizeObserver;
const realWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");

beforeAll(() => {
  (globalThis as { ResizeObserver: unknown }).ResizeObserver = FakeResizeObserver;
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get(this: Element) { return widths.get(this) ?? 0; } });
});
afterAll(() => {
  (globalThis as { ResizeObserver: unknown }).ResizeObserver = realRO;
  if (realWidth) Object.defineProperty(HTMLElement.prototype, "clientWidth", realWidth);
});

/** Gives `el` a width and fires the observers watching it. */
function resize(el: Element, width: number): void {
  widths.set(el, width);
  for (const entry of observers) if (entry.targets.includes(el)) entry.callback([], {} as ResizeObserver);
}

const table = { head: ["Week", "Words"], rows: [["2026-01-05", 10], ["2026-01-12", 25]] as (string | number)[][] };

describe("svg", () => {
  test("builds namespaced elements, skipping undefined attributes and null children", () => {
    const el = svg("g", { class: "x", "data-n": 3, skip: undefined }, svg("rect"), null, "label");
    expect(el.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(el.getAttribute("class")).toBe("x");
    expect(el.getAttribute("data-n")).toBe("3");
    expect(el.hasAttribute("skip")).toBe(false);
    expect(el.childNodes.length).toBe(2);
    expect(el.textContent).toBe("label");
  });
});

describe("chartFigure", () => {
  test("draws the chart once it has a width, as an image with the summary, and redraws only on a real change", () => {
    const widthsSeen: number[] = [];
    const fig = chartFigure("Words", "Words per week", (width) => {
      widthsSeen.push(width);
      return svg("svg", { class: "chart" });
    }, table);
    document.body.append(fig);
    expect(fig.querySelector("h3")!.textContent).toBe("Words");
    const wrap = fig.querySelector<HTMLElement>(".an__chart")!;
    // No width yet: nothing drawn.
    resize(wrap, 0);
    expect(widthsSeen).toEqual([]);
    resize(wrap, 500);
    expect(widthsSeen).toEqual([500]);
    const chart = wrap.querySelector("svg")!;
    expect(chart.getAttribute("role")).toBe("img");
    expect(chart.getAttribute("aria-label")).toBe("Words per week");
    // A change under 24 px is not worth a redraw.
    resize(wrap, 510);
    expect(widthsSeen).toEqual([500]);
    resize(wrap, 700);
    expect(widthsSeen).toEqual([500, 700]);
    expect(wrap.querySelectorAll("svg").length).toBe(1);
  });

  test("an HTML chart keeps its own roles, and a chart already in place is not re-added", () => {
    const grid = document.createElement("div");
    grid.setAttribute("role", "grid");
    const fig = chartFigure("Heat", "Heat summary", () => grid, table, document.createElement("p"));
    const wrap = fig.querySelector<HTMLElement>(".an__chart")!;
    resize(wrap, 300);
    expect(wrap.firstElementChild).toBe(grid);
    expect(grid.getAttribute("role")).toBe("grid");
    expect(grid.hasAttribute("aria-label")).toBe(false);
    resize(wrap, 600);
    expect(wrap.children.length).toBe(1);
    // The extra element sits under the chart.
    expect(fig.lastElementChild!.tagName).toBe("P");
  });

  test("View as table swaps the chart for a table of the same numbers, and back", () => {
    const fig = chartFigure("Words", "Words per week", () => svg("svg"), table);
    const toggle = fig.querySelector<HTMLButtonElement>(".an__tabletoggle")!;
    const tableWrap = fig.querySelector<HTMLElement>(".an__tablewrap")!;
    const wrap = fig.querySelector<HTMLElement>(".an__chart")!;
    expect(tableWrap.hidden).toBe(true);
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    toggle.click();
    expect(tableWrap.hidden).toBe(false);
    expect(wrap.hidden).toBe(true);
    expect(toggle.textContent).toBe("View as chart");
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    const cells = [...tableWrap.querySelectorAll("tbody tr")].map((row) => [...row.children].map((cell) => `${cell.tagName}:${cell.textContent}`));
    expect(cells).toEqual([
      ["TH:2026-01-05", "TD:10"],
      ["TH:2026-01-12", "TD:25"],
    ]);
    expect(tableWrap.querySelector("caption")!.textContent).toBe("Words per week");
    expect([...tableWrap.querySelectorAll("thead th")].map((th) => th.textContent)).toEqual(["Week", "Words"]);
    toggle.click();
    expect(tableWrap.hidden).toBe(true);
    expect(wrap.hidden).toBe(false);
    expect(toggle.textContent).toBe("View as table");
  });
});

describe("sparklineSvg", () => {
  test("a line and an area labelled for screen readers", () => {
    const el = sparklineSvg([1, 3, 2], "Words over time");
    expect(el.getAttribute("aria-label")).toBe("Words over time");
    expect(el.getAttribute("role")).toBe("img");
    const paths = el.querySelectorAll("path");
    expect(paths.length).toBe(2);
    expect(paths[0]!.getAttribute("class")).toBe("an__area");
    expect(paths[1]!.getAttribute("d")).toStartWith("M");
  });
});

describe("areaChart", () => {
  test("axis ticks, a dot and a hover band per point, a few x labels", () => {
    const points = Array.from({ length: 12 }, (_, i) => ({ label: `W${i}`, value: i * 100, tip: `Week ${i}` }));
    const el = areaChart(points, 440);
    expect(el.getAttribute("viewBox")).toBe("0 0 440 200");
    expect(el.querySelectorAll("circle.an__dot").length).toBe(12);
    const hits = [...el.querySelectorAll("rect.an__hit")];
    expect(hits.map((hit) => hit.getAttribute("data-tip"))).toEqual(points.map((point) => point.tip));
    const ticks = [...el.querySelectorAll("text.an__tick")].map((t) => t.textContent);
    // Y ticks from 0 up, compact (1.1k), and x labels including first and last.
    expect(ticks).toContain("0");
    expect(ticks.some((t) => t?.endsWith("k"))).toBe(true);
    expect(ticks).toContain("W0");
    expect(ticks).toContain("W11");
    const xLabels = [...el.querySelectorAll("text.an__tick")].filter((t) => t.textContent?.startsWith("W"));
    expect(xLabels.length).toBeLessThan(12);
    expect(xLabels[0]!.getAttribute("text-anchor")).toBe("start");
    expect(xLabels.at(-1)!.getAttribute("text-anchor")).toBe("end");
    expect(xLabels.slice(1, -1).every((t) => t.getAttribute("text-anchor") === "middle")).toBe(true);
    // The zero line is the axis; the rest are gridlines.
    expect(el.querySelectorAll("line.an__axis").length).toBe(1);
    expect(el.querySelectorAll("line.an__gridline").length).toBeGreaterThan(0);
  });

  test("no points: just the axis", () => {
    const el = areaChart([], 300);
    expect(el.querySelectorAll("circle").length).toBe(0);
    expect(el.querySelectorAll("line.an__axis").length).toBe(1);
  });
});

describe("barChart", () => {
  const rows = [
    { label: "A", values: [3, 1], tip: "A: 3 and 1" },
    { label: "B", values: [0, 0], tip: "B: none" },
    { label: "C", values: [5, 2], tip: "C: 5 and 2" },
  ];
  const series = [
    { name: "Created", className: "an__bar--a" },
    { name: "Updated", className: "an__bar--b" },
  ];

  test("grouped bars per row, empty bars left out, without picking", () => {
    const el = barChart(rows, series, 400);
    const groups = [...el.querySelectorAll("g")];
    expect(groups.length).toBe(3);
    expect(groups.map((g) => g.getAttribute("data-tip"))).toEqual(rows.map((row) => row.tip));
    expect(groups[0]!.querySelectorAll("rect.an__bar").length).toBe(2);
    expect(groups[1]!.querySelectorAll("rect.an__bar").length).toBe(0);
    expect(groups[0]!.querySelector("rect.an__bar--a")).not.toBeNull();
    expect(groups[0]!.querySelector("rect.an__bar--b")).not.toBeNull();
    expect(groups[0]!.hasAttribute("tabindex")).toBe(false);
    expect(groups[0]!.hasAttribute("class")).toBe(false);
  });

  test("with onPick a bar group is a focusable button: click, Enter and Space pick it", () => {
    const picked: number[] = [];
    const el = barChart(rows, [series[0]!], 400, (index) => picked.push(index));
    const groups = [...el.querySelectorAll("g")];
    expect(groups[2]!.getAttribute("role")).toBe("button");
    expect(groups[2]!.getAttribute("tabindex")).toBe("0");
    expect(groups[2]!.getAttribute("aria-label")).toBe("C: 5 and 2");
    expect(groups[2]!.getAttribute("class")).toBe("an__barhit");
    groups[2]!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    groups[0]!.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);
    groups[1]!.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }));
    const other = new KeyboardEvent("keydown", { key: "a", bubbles: true, cancelable: true });
    groups[1]!.dispatchEvent(other);
    expect(other.defaultPrevented).toBe(false);
    expect(picked).toEqual([2, 0, 1]);
    // A bar with no series entry still draws (no colour class).
    expect(groups[0]!.querySelectorAll("rect.an__bar").length).toBe(2);
  });
});

describe("legend and hbarList", () => {
  test("legend: one key per series, its class split into dotted classes", () => {
    const el = legend([
      { name: "Created", className: "an__bar--a" },
      { name: "Updated", className: "an__bar--b extra" },
    ]);
    const items = [...el.querySelectorAll("li")];
    expect(items.map((li) => li.textContent)).toEqual(["Created", "Updated"]);
    expect(items[1]!.querySelector(".an__key.an__bar--b.extra")).not.toBeNull();
  });

  test("hbarList: rows to scale, buttons when clickable with pressed state", () => {
    let clicked = 0;
    const el = hbarList(
      [
        { label: "#work", value: 1500, hint: "Only #work", pressed: true, onClick: () => clicked++ },
        { label: "#home", value: 750, onClick: () => clicked++ },
        { label: "plain", value: 0 },
      ],
      "Top tags",
    );
    expect(el.getAttribute("aria-label")).toBe("Top tags");
    const rows = [...el.querySelectorAll(".an__hrow")];
    expect(rows[0]!.tagName).toBe("BUTTON");
    expect(rows[0]!.getAttribute("aria-pressed")).toBe("true");
    expect(rows[0]!.getAttribute("title")).toBe("Only #work");
    expect(rows[1]!.hasAttribute("aria-pressed")).toBe(false);
    expect(rows[1]!.getAttribute("title")).toBe("");
    expect(rows[2]!.tagName).toBe("DIV");
    expect([...el.querySelectorAll<HTMLElement>(".an__hfill")].map((fill) => fill.style.width)).toEqual(["100%", "50%", "0%"]);
    expect(rows[0]!.querySelector(".an__hvalue")!.textContent).toBe("1.5k");
    (rows[0] as HTMLButtonElement).click();
    (rows[1] as HTMLButtonElement).click();
    expect(clicked).toBe(2);
  });

  test("hbarList with every value zero still scales against 1", () => {
    const el = hbarList([{ label: "a", value: 0 }], "Empty");
    expect(el.querySelector<HTMLElement>(".an__hfill")!.style.width).toBe("0%");
  });
});
