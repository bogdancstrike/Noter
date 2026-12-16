/**
 * The Analytics view's charts (analyticsview.ts), hand-written SVG over
 * the numbers in `shared/chartgeom.ts`; no chart library.
 *
 * - Colours are theme variables only (`--accent` for data, `--muted` for
 *   a second series, `--line` for the grid, text inks for labels), so a
 *   chart reads in light and dark and follows the person's accent.
 * - Every chart sits in a `figure` with a heading, an `aria-label`
 *   summary on the SVG (role img) and a "View as table" toggle that
 *   swaps it for a plain table of the same numbers.
 * - Marks carry `data-tip` (the view shows it as a tooltip on hover and
 *   focus) and, when they lead somewhere, are focusable buttons.
 */
import { areaPath, barRects, compactNumber, linearScale, linePath, niceTicks, seriesPoints, sparkline } from "../shared/chartgeom";
import { h } from "./dom";

const NS = "http://www.w3.org/2000/svg";

/** An SVG element with attributes and children. */
export function svg(tag: string, attrs: Record<string, string | number | undefined> = {}, ...children: (Element | string | null)[]): SVGElement {
  const el = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attrs)) if (value !== undefined) el.setAttribute(key, String(value));
  for (const child of children) if (child !== null) el.append(child);
  return el;
}

export interface TableData {
  head: string[];
  rows: (string | number)[][];
}

/**
 * A chart figure: heading, the chart, and a "View as table" toggle. The
 * chart is drawn by `render(width)` at the width it gets on screen (and
 * again when that changes), so its labels stay at their real size.
 */
export function chartFigure(title: string, summary: string, render: (width: number) => Element, table: TableData, extra: HTMLElement | null = null): HTMLElement {
  const tableEl = h(
    "div.an__tablewrap",
    { hidden: true },
    h(
      "table.an__table",
      {},
      h("caption.an__sr", { text: summary }),
      h("thead", {}, h("tr", {}, ...table.head.map((cell) => h("th", { scope: "col", text: cell })))),
      h("tbody", {}, ...table.rows.map((row) => h("tr", {}, ...row.map((cell, at) => h(at ? "td" : "th", at ? { text: String(cell) } : { scope: "row", text: String(cell) }))))),
    ),
  );
  const chartWrap = h("div.an__chart");
  let drawnAt = 0;
  const draw = () => {
    const width = Math.round(chartWrap.clientWidth);
    if (!width || Math.abs(width - drawnAt) < 24) return;
    drawnAt = width;
    const chart = render(width);
    // An SVG chart is one image with a summary; HTML (the heatmap grid) keeps its own roles.
    if (chart instanceof SVGElement) {
      chart.setAttribute("role", "img");
      chart.setAttribute("aria-label", summary);
    }
    if (chart.parentNode !== chartWrap) chartWrap.replaceChildren(chart);
  };
  // Drawn once it has a width, and again when the width changes.
  new ResizeObserver(() => draw()).observe(chartWrap);
  const toggle = h("button.btn.btn--tiny.btn--quiet.an__tabletoggle", {
    text: "View as table",
    "aria-pressed": "false",
    onClick: () => {
      const on = tableEl.hidden;
      tableEl.hidden = !on;
      chartWrap.hidden = on;
      toggle.textContent = on ? "View as chart" : "View as table";
      toggle.setAttribute("aria-pressed", String(on));
    },
  });
  return h("figure.an__card.an__figure", {}, h("figcaption.an__cardhead", {}, h("h3", { text: title }), toggle), chartWrap, tableEl, extra);
}

/** A small line + area with no axes: a KPI tile's trend. */
export function sparklineSvg(values: number[], label: string): SVGElement {
  const box = { width: 120, height: 30, pad: 2 };
  const { line, area } = sparkline(values, box);
  return svg(
    "svg",
    { class: "an__spark", viewBox: `0 0 ${box.width} ${box.height}`, preserveAspectRatio: "none", role: "img", "aria-label": label },
    svg("path", { d: area, class: "an__area" }),
    svg("path", { d: line, class: "an__line", "vector-effect": "non-scaling-stroke" }),
  );
}

const H = 200;
const M = { top: 12, right: 12, bottom: 26, left: 44 };

/** Y axis gridlines and labels for ticks; returns the scale. */
function yAxis(group: SVGElement, max: number, innerH: number, W: number) {
  const ticks = niceTicks(0, Math.max(1, max), 4);
  const top = ticks[ticks.length - 1]!;
  const y = linearScale([0, top], [M.top + innerH, M.top]);
  for (const tick of ticks) {
    group.append(svg("line", { x1: M.left, x2: W - M.right, y1: y(tick), y2: y(tick), class: tick === 0 ? "an__axis" : "an__gridline" }));
    group.append(svg("text", { x: M.left - 6, y: y(tick), class: "an__tick", "text-anchor": "end", "dominant-baseline": "middle" }, compactNumber(tick)));
  }
  return { y, top };
}

/** X labels at a few evenly spaced points (first, last and some between). */
function xLabels(group: SVGElement, labels: string[], xAt: (index: number) => number, count = 5): void {
  if (!labels.length) return;
  const step = Math.max(1, Math.ceil(labels.length / count));
  labels.forEach((label, index) => {
    if (index % step && index !== labels.length - 1) return;
    if (index !== labels.length - 1 && labels.length - 1 - index < step / 2) return;
    group.append(svg("text", { x: xAt(index), y: H - 8, class: "an__tick", "text-anchor": index === 0 ? "start" : index === labels.length - 1 ? "end" : "middle" }, label));
  });
}

/** An area chart of one series over labelled points (weeks, days). */
export function areaChart(points: { label: string; value: number; tip: string }[], W: number): SVGElement {
  const root = svg("svg", { class: "an__svg", viewBox: `0 0 ${W} ${H}` });
  const innerW = W - M.left - M.right;
  const innerH = H - M.top - M.bottom;
  const { top } = yAxis(root, Math.max(0, ...points.map((point) => point.value)), innerH, W);
  const xy = seriesPoints(
    points.map((point) => point.value),
    { width: innerW, height: innerH },
    top,
  ).map(([x, y]) => [x + M.left, y + M.top] as const);
  root.append(svg("path", { d: areaPath(xy, M.top + innerH), class: "an__area" }));
  root.append(svg("path", { d: linePath(xy), class: "an__line" }));
  // Hover targets wider than the line: one band per point.
  const band = innerW / Math.max(1, points.length);
  points.forEach((point, index) => {
    const [x, y] = xy[Math.min(index, xy.length - 1)]!;
    root.append(svg("circle", { cx: x, cy: y, r: 3, class: "an__dot" }));
    root.append(svg("rect", { x: x - band / 2, y: M.top, width: band, height: innerH, class: "an__hit", "data-tip": point.tip }));
  });
  xLabels(root, points.map((point) => point.label), (index) => xy[Math.min(index, xy.length - 1)]![0], Math.max(2, Math.floor(W / 110)));
  return root;
}

export interface BarSeries {
  name: string;
  /** "an__bar--a" (accent) or "an__bar--b" (muted). */
  className: string;
}

/**
 * Grouped vertical bars: one group per row, one bar per series. A bar
 * with `onPick` is focusable and opens what is behind it.
 */
export function barChart(rows: { label: string; values: number[]; tip: string }[], series: BarSeries[], W: number, onPick?: (index: number) => void): SVGElement {
  const root = svg("svg", { class: "an__svg", viewBox: `0 0 ${W} ${H}` });
  const innerW = W - M.left - M.right;
  const innerH = H - M.top - M.bottom;
  const max = Math.max(0, ...rows.flatMap((row) => row.values));
  const { top } = yAxis(root, max, innerH, W);
  const slot = innerW / Math.max(1, rows.length);
  rows.forEach((row, index) => {
    const bars = barRects(row.values, Math.max(2, slot - 2), innerH, 1, top);
    const group = svg("g", { "data-tip": row.tip, class: onPick ? "an__barhit" : undefined });
    if (onPick) {
      group.setAttribute("tabindex", "0");
      group.setAttribute("role", "button");
      group.setAttribute("aria-label", row.tip);
      group.addEventListener("click", () => onPick(index));
      group.addEventListener("keydown", (event) => {
        if ((event as KeyboardEvent).key === "Enter" || (event as KeyboardEvent).key === " ") {
          event.preventDefault();
          onPick(index);
        }
      });
    }
    group.append(svg("rect", { x: M.left + index * slot, y: M.top, width: slot, height: innerH, class: "an__hit" }));
    bars.forEach((bar, at) => {
      if (bar.height <= 0) return;
      group.append(svg("rect", { x: M.left + index * slot + 1 + bar.x, y: M.top + bar.y, width: bar.width, height: Math.max(1, bar.height), rx: Math.min(2, bar.width / 2), class: `an__bar ${series[at]?.className ?? ""}` }));
    });
    root.append(group);
  });
  xLabels(root, rows.map((row) => row.label), (index) => M.left + index * slot + slot / 2, Math.max(2, Math.floor(W / 110)));
  return root;
}

/** A legend for two or more series. */
export function legend(series: BarSeries[]): HTMLElement {
  return h("ul.an__legend", {}, ...series.map((entry) => h("li", {}, h(`span.an__key.${entry.className.replace(/\s+/g, ".")}`, { "aria-hidden": "true" }), entry.name)));
}

/**
 * Horizontal bars as a list of buttons: a label, a bar to scale, the
 * value. Readable as text, so it needs no table toggle.
 */
export function hbarList(items: { label: string; value: number; hint?: string; pressed?: boolean; onClick?: () => void }[], ariaLabel: string): HTMLElement {
  const max = Math.max(1, ...items.map((item) => item.value));
  return h(
    "ul.an__hbars",
    { "aria-label": ariaLabel },
    ...items.map((item) => {
      const inner = [
        h("span.an__hlabel", { text: item.label }),
        h("span.an__htrack", { "aria-hidden": "true" }, h("span.an__hfill", { style: { width: `${(100 * item.value) / max}%` } })),
        h("span.an__hvalue", { text: compactNumber(item.value) }),
      ];
      return h(
        "li",
        {},
        item.onClick
          ? h("button.an__hrow", { title: item.hint ?? "", "aria-pressed": item.pressed === undefined ? undefined : String(item.pressed), onClick: item.onClick }, ...inner)
          : h("div.an__hrow", {}, ...inner),
      );
    }),
  );
}
