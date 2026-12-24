import { phaseColour, phaseOf } from "./gantt";
import {
  dayNumber,
  formatDate,
  isIsoDate,
  isoDate,
  outline,
  todayIso,
  weekday,
  workCalendar,
} from "./project";
import { planSchedule } from "./plancache";
import { escapeHtml } from "../../shared/richtext";
import type { Project } from "../../shared/types";

/**
 * The planner's two other ways of looking at a plan, after Project's
 * own: the Network Diagram (a box per task, laid out by the order the
 * links impose) and the Calendar (a month, with the tasks as bars across
 * its days). Both are SVG and DOM-free, like the Gantt chart, with the
 * same `interactive` hooks.
 */

const INK = "#1f2937";
const DIM = "#64748b";
const LINE = "#e2e8f0";
const CRIT = "#d1342f";
const FONT = "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif";

function fit(text: string, width: number, size = 11): string {
  const max = Math.max(1, Math.floor(width / (size * 0.56)));
  return text.length > max ? `${text.slice(0, Math.max(1, max - 1))}…` : text;
}

/* ------------------------------------------------------------------ *
 * Network diagram
 * ------------------------------------------------------------------ */

export interface NetworkOptions {
  interactive?: boolean;
  critical?: boolean;
  selected?: string | null;
}

/**
 * Columns by link depth: a task sits one column right of the furthest of
 * its predecessors, so the critical chain reads left to right. A link
 * from or to a summary stands for its tasks, as in the scheduler.
 */
export function renderNetwork(project: Project, options: NetworkOptions = {}): { svg: string; width: number; height: number } {
  const { info } = planSchedule(project);
  const out = outline(project.tasks);
  const phases = phaseOf(project);
  const index = new Map(project.tasks.map((task, i) => [task.id, i]));
  const leavesOf = (i: number): number[] => {
    if (!out.summary[i]) return [i];
    const found: number[] = [];
    for (let j = i + 1; j < out.end[i]!; j += 1) if (!out.summary[j]) found.push(j);
    return found;
  };
  const leaves = project.tasks.map((_, i) => i).filter((i) => !out.summary[i]);
  const preds = new Map<number, Set<number>>(leaves.map((i) => [i, new Set()]));
  project.tasks.forEach((task, i) => {
    for (const link of task.links) {
      const p = index.get(link.taskId);
      if (p === undefined) continue;
      for (const succ of leavesOf(i)) for (const pred of leavesOf(p)) if (pred !== succ) preds.get(succ)?.add(pred);
    }
  });
  const rank = new Map<number, number>();
  const visit = (i: number, seen: Set<number>): number => {
    if (rank.has(i)) return rank.get(i)!;
    if (seen.has(i)) return 0;
    seen.add(i);
    let r = 0;
    for (const p of preds.get(i) ?? []) r = Math.max(r, visit(p, seen) + 1);
    rank.set(i, r);
    return r;
  };
  for (const i of leaves) visit(i, new Set());

  // A loop, which has no first task, can leave a column with nothing in it.
  const columns: number[][] = Array.from({ length: Math.max(0, ...rank.values()) + 1 }, () => []);
  for (const i of leaves) columns[rank.get(i)!]!.push(i);
  const boxW = 176;
  const boxH = 74;
  const gapX = 56;
  const gapY = 18;
  const pad = 20;
  const pos = new Map<number, { x: number; y: number }>();
  columns.forEach((column, c) => column.forEach((i, r) => pos.set(i, { x: pad + c * (boxW + gapX), y: pad + r * (boxH + gapY) })));
  const width = pad * 2 + Math.max(1, columns.length) * (boxW + gapX) - gapX;
  const height = pad * 2 + Math.max(1, ...columns.map((column) => column.length)) * (boxH + gapY) - gapY;
  const showCritical = options.critical ?? true;

  const arrows: string[] = [];
  for (const [succ, set] of preds) {
    for (const pred of set) {
      const a = pos.get(pred);
      const b = pos.get(succ);
      if (!a || !b) continue;
      const x1 = a.x + boxW;
      const y1 = a.y + boxH / 2;
      const x2 = b.x;
      const y2 = b.y + boxH / 2;
      const xm = x1 + gapX / 2;
      const critical = showCritical && info[pred]!.critical && info[succ]!.critical;
      arrows.push(
        `<path d="M${x1} ${y1}H${xm}V${y2}H${x2 - 2}" fill="none" stroke="${critical ? CRIT : "#94a3b8"}" stroke-width="${critical ? 1.6 : 1.1}" marker-end="url(#nd-${critical ? "crit" : "ah"})"/>`,
      );
    }
  }

  const boxes = leaves.map((i) => {
    const task = project.tasks[i]!;
    const { x, y } = pos.get(i)!;
    const critical = showCritical && info[i]!.critical;
    const colour = task.color || phaseColour(phases[i]!);
    const milestone = task.milestone || task.duration === 0;
    const selected = options.selected === task.id;
    const hook = options.interactive ? ` data-task="${escapeHtml(task.id)}" class="nd-box"` : "";
    const stroke = selected ? "#0b6e8a" : critical ? CRIT : "#cbd5e1";
    const t = (tx: number, ty: number, value: string, attrs = "") => `<text x="${tx}" y="${ty}"${attrs}>${escapeHtml(value)}</text>`;
    return (
      `<g${hook}>` +
      `<rect x="${x}" y="${y}" width="${boxW}" height="${boxH}" rx="${milestone ? 18 : 4}" fill="#ffffff" stroke="${stroke}" stroke-width="${selected || critical ? 2 : 1}"/>` +
      `<rect x="${x + 1}" y="${y + 1}" width="${boxW - 2}" height="5" rx="2" fill="${critical ? CRIT : colour}"/>` +
      t(x + 8, y + 21, fit(task.name || "(unnamed)", boxW - 16, 11.5), ` font-weight="600" fill="${INK}" font-size="11.5"`) +
      t(x + 8, y + 38, `ID ${i + 1}`, ` fill="${DIM}" font-size="10"`) +
      t(x + boxW - 8, y + 38, milestone ? "Milestone" : `${task.duration}d`, ` fill="${DIM}" font-size="10" text-anchor="end"`) +
      t(x + 8, y + 54, `Start ${formatDate(isoDate(info[i]!.start))}`, ` fill="${INK}" font-size="10"`) +
      t(x + 8, y + 67, `Finish ${formatDate(isoDate(info[i]!.finish))}`, ` fill="${INK}" font-size="10"`) +
      t(x + boxW - 8, y + 67, `${task.percent}%`, ` fill="${DIM}" font-size="10" text-anchor="end"`) +
      `</g>`
    );
  });

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" class="noter-network-svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" font-family="${FONT}" font-size="11">` +
    `<defs>${[["ah", "#94a3b8"], ["crit", CRIT]]
      .map(([id, colour]) => `<marker id="nd-${id}" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L8 4L0 8z" fill="${colour}"/></marker>`)
      .join("")}</defs>` +
    `<rect width="${width}" height="${height}" fill="#ffffff"/>` +
    arrows.join("") +
    boxes.join("") +
    `</svg>`;
  return { svg, width, height };
}

/* ------------------------------------------------------------------ *
 * Calendar
 * ------------------------------------------------------------------ */

export interface CalendarOptions {
  interactive?: boolean;
  selected?: string | null;
  /** Lanes of bars a week shows before it says "+ n more". */
  lanes?: number;
  today?: string | null;
}

const MONTH_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAY_HEAD = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** The month a calendar opens on: the one with today in it if the plan runs through it, else the plan's first. */
export function calendarMonth(project: Project, today = todayIso()): string {
  const { start, finish } = planSchedule(project);
  const now = dayNumber(today);
  const day = now >= start && now <= finish ? now : start;
  return isoDate(day).slice(0, 7);
}

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const date = new Date(Date.UTC(y, m - 1 + delta, 1));
  return date.toISOString().slice(0, 7);
}

/** A month as Project's Calendar view draws it: weeks down, bars across the days. */
export function renderCalendar(project: Project, month: string, options: CalendarOptions = {}): { svg: string; width: number; height: number } {
  const { info } = planSchedule(project);
  const phases = phaseOf(project);
  const cal = workCalendar(project.calendar);
  const lanesMax = options.lanes ?? 5;
  const [year, mon] = month.split("-").map(Number) as [number, number];
  const first = Math.round(Date.UTC(year, mon - 1, 1) / 86_400_000);
  const last = Math.round(Date.UTC(year, mon, 1) / 86_400_000) - 1;
  const gridStart = first - ((weekday(first) + 6) % 7);
  const weeks = Math.ceil((last - gridStart + 1) / 7);
  const cellW = 132;
  const headH = 26;
  const dayH = 18;
  const laneH = 17;
  const weekH = dayH + lanesMax * laneH + 18;
  const width = cellW * 7 + 1;
  const height = headH + weeks * weekH + 1;
  const todayDay = dayNumber(options.today && isIsoDate(options.today) ? options.today : todayIso());

  const parts: string[] = [`<rect width="${width}" height="${height}" fill="#ffffff"/>`];
  DAY_HEAD.forEach((name, d) => {
    parts.push(`<rect x="${d * cellW}" y="0" width="${cellW}" height="${headH}" fill="#f1f5f9"/>`);
    parts.push(`<text x="${d * cellW + cellW / 2}" y="17" text-anchor="middle" font-size="10.5" font-weight="600" fill="${DIM}">${name}</text>`);
  });

  const leaves = project.tasks
    .map((task, i) => ({ task, i, s: info[i]!.start, f: info[i]!.finish }))
    .filter((entry) => !info[entry.i]!.summary);

  for (let w = 0; w < weeks; w += 1) {
    const weekStart = gridStart + w * 7;
    const y = headH + w * weekH;
    for (let d = 0; d < 7; d += 1) {
      const day = weekStart + d;
      const inMonth = day >= first && day <= last;
      const fill = !inMonth ? "#fafbfc" : !cal.isWork(day) ? "#f4f6f8" : "#ffffff";
      parts.push(`<rect x="${d * cellW}" y="${y}" width="${cellW}" height="${weekH}" fill="${fill}" stroke="${LINE}"/>`);
      const isToday = day === todayDay;
      if (isToday) parts.push(`<rect x="${d * cellW + 4}" y="${y + 3}" width="22" height="14" rx="7" fill="#0b6e8a"/>`);
      parts.push(
        `<text x="${d * cellW + 15}" y="${y + 13.5}" text-anchor="middle" font-size="10.5" fill="${isToday ? "#ffffff" : inMonth ? INK : "#a0aab4"}">${new Date(day * 86_400_000).getUTCDate()}</text>`,
      );
    }
    // Bars for this week, packed into lanes as they fit.
    const inWeek = leaves.filter((entry) => entry.f >= weekStart && entry.s <= weekStart + 6).sort((a, b) => a.s - b.s || a.i - b.i);
    const laneEnds: number[] = [];
    let hidden = 0;
    for (const entry of inWeek) {
      const from = Math.max(entry.s, weekStart);
      const to = Math.min(entry.f, weekStart + 6);
      let lane = laneEnds.findIndex((end) => end < from);
      if (lane < 0) lane = laneEnds.length;
      if (lane >= lanesMax) {
        hidden += 1;
        continue;
      }
      laneEnds[lane] = to;
      const x = (from - weekStart) * cellW + 3;
      const barW = (to - from + 1) * cellW - 6;
      const by = y + dayH + 2 + lane * laneH;
      const milestone = entry.task.milestone || entry.task.duration === 0;
      const colour = info[entry.i]!.critical && project.view.critical ? CRIT : entry.task.color || phaseColour(phases[entry.i]!);
      const selected = options.selected === entry.task.id;
      const hook = options.interactive ? ` data-task="${escapeHtml(entry.task.id)}" class="cv-bar"` : "";
      parts.push(
        `<g${hook}><rect x="${x}" y="${by}" width="${barW}" height="${laneH - 3}" rx="3" fill="${milestone ? INK : colour}"${selected ? ` stroke="#0b6e8a" stroke-width="2"` : ""}/>` +
          `<text x="${x + 5}" y="${by + 10.5}" font-size="10" fill="#ffffff">${escapeHtml(fit((milestone ? "◆ " : "") + entry.task.name, barW - 8, 10))}</text></g>`,
      );
    }
    if (hidden) parts.push(`<text x="${width - 8}" y="${y + weekH - 5}" text-anchor="end" font-size="10" fill="${DIM}">+ ${hidden} more</text>`);
  }

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" class="noter-calendar-svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" font-family="${FONT}" font-size="11">` +
    parts.join("") +
    `</svg>`;
  return { svg, width, height };
}

export function monthTitle(month: string): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return `${MONTH_LONG[m - 1]} ${y}`;
}

/* ------------------------------------------------------------------ *
 * Timeline
 * ------------------------------------------------------------------ */

export interface TimelineOptions {
  width?: number;
  today?: string | null;
}

/**
 * Project's Timeline view as a picture: the whole plan across one line,
 * its phases as blocks (in lanes where they overlap), its milestones as
 * labelled diamonds, the months marked off, and today.
 */
export function renderTimeline(project: Project, options: TimelineOptions = {}): { svg: string; width: number; height: number } {
  const { info, start, finish } = planSchedule(project);
  const phases = phaseOf(project);
  const width = options.width ?? 1200;
  const pad = 24;
  const inner = width - pad * 2;
  const total = Math.max(1, finish - start + 1);
  const x = (day: number) => pad + ((day - start) / total) * inner;
  // Room above the bars for milestone labels, only when there are milestones.
  const hasMilestones = project.tasks.some((task, i) => !info[i]!.summary && (task.milestone || task.duration === 0));
  const lanesTop = hasMilestones ? 64 : 16;
  const laneH = 24;

  const laneEnds: number[] = [];
  const bars: string[] = [];
  project.tasks.forEach((task, i) => {
    if (task.level !== 1) return;
    const entry = info[i]!;
    if (!entry.summary && (task.milestone || task.duration === 0)) return;
    let lane = laneEnds.findIndex((end) => end < entry.start);
    if (lane < 0) lane = laneEnds.length;
    laneEnds[lane] = entry.finish;
    const left = x(entry.start);
    const w = Math.max(3, x(entry.finish + 1) - left);
    const y = lanesTop + lane * laneH;
    const colour = task.color || phaseColour(phases[i]!);
    bars.push(
      `<rect x="${left.toFixed(1)}" y="${y}" width="${w.toFixed(1)}" height="${laneH - 4}" rx="3" fill="${colour}"/>` +
        `<text x="${(left + 6).toFixed(1)}" y="${y + 14}" font-size="11" fill="#ffffff">${escapeHtml(fit(task.name, w - 10, 11))}</text>`,
    );
  });
  const lanesH = Math.max(1, laneEnds.length) * laneH;
  const axisY = lanesTop + lanesH + 10;

  // Milestones above the bars, staggered so their labels do not collide.
  const marks: string[] = [];
  let lastLabelEnd = -Infinity;
  let row = 0;
  project.tasks.forEach((task, i) => {
    if (info[i]!.summary || !(task.milestone || task.duration === 0)) return;
    const cx = x(info[i]!.start + 1);
    const label = `${task.name} · ${formatDate(isoDate(info[i]!.start))}`;
    row = cx < lastLabelEnd + 8 ? (row + 1) % 2 : 0;
    const ly = 22 + row * 16;
    lastLabelEnd = cx + label.length * 6;
    marks.push(
      `<line x1="${cx.toFixed(1)}" x2="${cx.toFixed(1)}" y1="${ly + 4}" y2="${axisY}" stroke="#cbd5e1" stroke-dasharray="2 2"/>` +
        `<path d="M${cx.toFixed(1)} ${ly - 6}l6 6l-6 6l-6 -6z" fill="${INK}"/>` +
        `<text x="${(cx + 9).toFixed(1)}" y="${ly + 4}" font-size="10.5" fill="${INK}">${escapeHtml(label)}</text>`,
    );
  });

  const ticks: string[] = [];
  for (let day = start; day <= finish + 1; day += 1) {
    const date = new Date(day * 86_400_000);
    if (date.getUTCDate() !== 1 && day !== start) continue;
    const tx = x(day);
    ticks.push(
      `<line x1="${tx.toFixed(1)}" x2="${tx.toFixed(1)}" y1="${axisY}" y2="${axisY + 6}" stroke="${DIM}"/>` +
        `<text x="${(tx + 3).toFixed(1)}" y="${axisY + 18}" font-size="10" fill="${DIM}">${MONTH_LONG[date.getUTCMonth()]!.slice(0, 3)} ${date.getUTCFullYear()}</text>`,
    );
  }
  const todayDay = dayNumber(options.today && isIsoDate(options.today) ? options.today : project.statusDate && isIsoDate(project.statusDate) ? project.statusDate : todayIso());
  const today =
    todayDay >= start && todayDay <= finish
      ? `<line x1="${x(todayDay + 0.5).toFixed(1)}" x2="${x(todayDay + 0.5).toFixed(1)}" y1="${lanesTop - 6}" y2="${axisY}" stroke="#0b6e8a" stroke-width="2"/>` +
        `<text x="${(x(todayDay + 0.5) + 4).toFixed(1)}" y="${axisY - 4}" font-size="9.5" font-weight="700" fill="#0b6e8a">Today</text>`
      : "";
  const height = axisY + 30;
  const ends =
    `<text x="${pad}" y="${height - 2}" font-size="10.5" font-weight="600" fill="${INK}">Start ${escapeHtml(formatDate(isoDate(start), true))}</text>` +
    `<text x="${width - pad}" y="${height - 2}" text-anchor="end" font-size="10.5" font-weight="600" fill="${INK}">Finish ${escapeHtml(formatDate(isoDate(finish), true))}</text>`;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" class="noter-timeline-svg" viewBox="0 0 ${width} ${height + 6}" width="${width}" height="${height + 6}" font-family="${FONT}" font-size="11">` +
    `<rect width="${width}" height="${height + 6}" fill="#ffffff"/>` +
    `<line x1="${pad}" x2="${width - pad}" y1="${axisY}" y2="${axisY}" stroke="${DIM}"/>` +
    ticks.join("") +
    bars.join("") +
    marks.join("") +
    today +
    ends +
    `</svg>`;
  return { svg, width, height: height + 6 };
}
