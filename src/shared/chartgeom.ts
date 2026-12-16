/**
 * Chart geometry for the Analytics view (mainview/analyticsview.ts): the
 * numbers behind hand-written SVG charts, with no DOM and no chart
 * library. Scales, "nice" ticks, path builders for lines, areas and
 * sparklines, bar rectangles, weekly buckets, and the calendar grid of
 * an activity heatmap (weeks as columns, Monday on top).
 *
 * Days are local `YYYY-MM-DD` strings, as the workspace index gives
 * them (shared/workspaceindex.ts `dayOf`). DOM-free and pure.
 */

export type Point = readonly [number, number];

export interface Scale {
  (value: number): number;
  domain: [number, number];
  range: [number, number];
}

/** A linear map from `domain` onto `range`; a flat domain maps to the range's middle. */
export function linearScale(domain: [number, number], range: [number, number]): Scale {
  const [d0, d1] = domain;
  const [r0, r1] = range;
  const span = d1 - d0;
  const scale = ((value: number) => (span === 0 ? (r0 + r1) / 2 : r0 + ((value - d0) / span) * (r1 - r0))) as Scale;
  scale.domain = [d0, d1];
  scale.range = [r0, r1];
  return scale;
}

/** A tick step of 1, 2 or 5 × 10ⁿ giving about `count` ticks over the span. */
export function niceStep(span: number, count = 5): number {
  if (!(span > 0)) return 1;
  const raw = span / Math.max(1, count);
  const power = 10 ** Math.floor(Math.log10(raw));
  const unit = raw / power;
  // The thresholds sit at the geometric middles (√50, √10, √2), as d3's do.
  return (unit >= 7.07 ? 10 : unit >= 3.16 ? 5 : unit >= 1.41 ? 2 : 1) * power;
}

/** Round ticks from 0 (or below `min`) to at least `max`; the last one is the axis top. */
export function niceTicks(min: number, max: number, count = 5): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, 1];
  if (max <= min) max = min + 1;
  const step = niceStep(max - min, count);
  const start = Math.floor(min / step) * step;
  const ticks: number[] = [];
  for (let value = start; value < max + step * 0.5 && ticks.length < 50; value += step) ticks.push(Number(value.toFixed(10)));
  if (ticks[ticks.length - 1]! < max) ticks.push(Number((ticks[ticks.length - 1]! + step).toFixed(10)));
  return ticks;
}

const fmt = (value: number) => (Math.round(value * 100) / 100).toString();

/** `M x y L x y …` through the points. */
export function linePath(points: readonly Point[]): string {
  return points.map(([x, y], i) => `${i ? "L" : "M"}${fmt(x)} ${fmt(y)}`).join(" ");
}

/** The line, then down to `baseline` and back: a closed area. */
export function areaPath(points: readonly Point[], baseline: number): string {
  if (!points.length) return "";
  const first = points[0]!;
  const last = points[points.length - 1]!;
  return `${linePath(points)} L${fmt(last[0])} ${fmt(baseline)} L${fmt(first[0])} ${fmt(baseline)} Z`;
}

export interface Box {
  width: number;
  height: number;
  /** Inner padding (all sides). Default 0. */
  pad?: number;
}

/** Values spread evenly across a box, 0 at the bottom; for sparklines and small area charts. */
export function seriesPoints(values: readonly number[], box: Box, max = Math.max(0, ...values)): Point[] {
  const pad = box.pad ?? 0;
  const x = linearScale([0, Math.max(1, values.length - 1)], [pad, box.width - pad]);
  const y = linearScale([0, max || 1], [box.height - pad, pad]);
  if (values.length === 1) return [
    [pad, y(values[0]!)],
    [box.width - pad, y(values[0]!)],
  ];
  return values.map((value, i) => [x(i), y(value)] as const);
}

/** A sparkline: its line and its filled area. */
export function sparkline(values: readonly number[], box: Box): { line: string; area: string } {
  if (!values.length) return { line: "", area: "" };
  const points = seriesPoints(values, box);
  return { line: linePath(points), area: areaPath(points, box.height - (box.pad ?? 0)) };
}

export interface BarRect {
  x: number;
  y: number;
  width: number;
  height: number;
  value: number;
  index: number;
}

/** Vertical bars filling `width`, with `gap` between them, 0 at the bottom of `height`. */
export function barRects(values: readonly number[], width: number, height: number, gap = 2, max = Math.max(0, ...values)): BarRect[] {
  if (!values.length) return [];
  const slot = width / values.length;
  const barWidth = Math.max(1, slot - gap);
  const y = linearScale([0, max || 1], [height, 0]);
  return values.map((value, index) => {
    const top = y(value);
    return { x: index * slot + (slot - barWidth) / 2, y: top, width: barWidth, height: height - top, value, index };
  });
}

/* ------------------------------------------------------------------ *
 * Days and weeks
 * ------------------------------------------------------------------ */

const pad2 = (value: number) => String(value).padStart(2, "0");

/** A `YYYY-MM-DD` day as a local Date at noon (safe across DST). */
export function parseDay(day: string): Date {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return new Date(y, m - 1, d, 12);
}

export function formatDay(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function addDays(day: string, by: number): string {
  const date = parseDay(day);
  date.setDate(date.getDate() + by);
  return formatDay(date);
}

/** Days from `a` to `b` (b − a). */
export function daysBetween(a: string, b: string): number {
  return Math.round((parseDay(b).getTime() - parseDay(a).getTime()) / 86_400_000);
}

/** The Monday on or before a day. */
export function weekStart(day: string): string {
  const date = parseDay(day);
  return addDays(day, -((date.getDay() + 6) % 7));
}

/**
 * Sums per week (weeks start on Monday) from `from` to `to`, every week
 * included: `[{ week, ...sums }]`. `rows` carry a `day` and numeric fields.
 */
export function weeklyBuckets<K extends string>(rows: readonly ({ day: string } & Record<K, number>)[], keys: readonly K[], from: string, to: string): ({ week: string } & Record<K, number>)[] {
  const out: ({ week: string } & Record<K, number>)[] = [];
  const at = new Map<string, number>();
  if (!from || !to || from > to) return out;
  for (let week = weekStart(from); week <= to; week = addDays(week, 7)) {
    const row = { week } as { week: string } & Record<K, number>;
    for (const key of keys) (row as Record<K, number>)[key] = 0;
    at.set(week, out.length);
    out.push(row);
  }
  for (const row of rows) {
    if (row.day < from || row.day > to) continue;
    const index = at.get(weekStart(row.day));
    if (index === undefined) continue;
    for (const key of keys) (out[index] as Record<K, number>)[key] += row[key] ?? 0;
  }
  return out;
}

/** A running total. */
export function cumulative(values: readonly number[]): number[] {
  let sum = 0;
  return values.map((value) => (sum += value));
}

/* ------------------------------------------------------------------ *
 * The activity heatmap
 * ------------------------------------------------------------------ */

export interface CalendarCell {
  day: string;
  /** Week column (0 = the first week shown) and weekday row (0 = Monday). */
  col: number;
  row: number;
  total: number;
  /** 0 (none) … levels − 1. */
  level: number;
}

export interface CalendarGrid {
  cells: CalendarCell[];
  weeks: number;
  /** Where each month starts: its column and short name. */
  months: { col: number; label: string }[];
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * A value's colour level: 0 only for 0, then 1…levels−1 in equal steps
 * of the max (a square root scale, so a few busy days do not wash out
 * the rest).
 */
export function levelOf(value: number, max: number, levels = 5): number {
  if (value <= 0 || max <= 0) return 0;
  const steps = levels - 1;
  return Math.min(steps, Math.max(1, Math.ceil(Math.sqrt(value / max) * steps)));
}

/** The calendar grid from `from` to `to` (inclusive) for a list of day totals (missing days: 0). */
export function calendarGrid(days: readonly { day: string; total: number }[], from: string, to: string, levels = 5): CalendarGrid {
  const totals = new Map(days.map((entry) => [entry.day, entry.total]));
  let max = 0;
  for (const [day, total] of totals) if (day >= from && day <= to) max = Math.max(max, total);
  const first = weekStart(from);
  const cells: CalendarCell[] = [];
  const months: { col: number; label: string }[] = [];
  let lastMonth = -1;
  for (let day = from; day <= to; day = addDays(day, 1)) {
    const offset = daysBetween(first, day);
    const col = Math.floor(offset / 7);
    const row = offset % 7;
    const total = totals.get(day) ?? 0;
    cells.push({ day, col, row, total, level: levelOf(total, max, levels) });
    const month = parseDay(day).getMonth();
    if (month !== lastMonth) {
      // A month's label sits over its first full week.
      const labelCol = row === 0 ? col : col + 1;
      const previous = months[months.length - 1];
      if (!previous || labelCol - previous.col >= 2) months.push({ col: labelCol, label: MONTHS[month]! });
      // A sliver of a month at the very start gives its place to the next one.
      else if (months.length === 1) months[0] = { col: labelCol, label: MONTHS[month]! };
      lastMonth = month;
    }
  }
  return { cells, weeks: cells.length ? cells[cells.length - 1]!.col + 1 : 0, months };
}

/** 1234 → "1.2k", 2_500_000 → "2.5M". */
export function compactNumber(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1e6) return `${(value / 1e6).toFixed(abs >= 1e7 ? 0 : 1).replace(/\.0$/, "")}M`;
  if (abs >= 1e3) return `${(value / 1e3).toFixed(abs >= 1e4 ? 0 : 1).replace(/\.0$/, "")}k`;
  return String(Math.round(value));
}
