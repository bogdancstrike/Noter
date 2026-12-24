import {
  calendarOf,
  dayNumber,
  durationLabel,
  formatDate,
  formatWhen,
  formatPredecessors,
  formatResources,
  isIsoDate,
  isoDate,
  outline,
  todayIso,
  weekday,
  workCalendar,
  type TaskInfo,
} from "./project";
import { perRevision, planSchedule } from "./plancache";
import { escapeHtml } from "../../shared/richtext";
import {
  GANTT_COLUMN_LABEL,
  type GanttColumn,
  type GanttScale,
  type Project,
  type ProjectTask,
} from "../../shared/types";

/**
 * A project plan as a Gantt chart, in SVG.
 *
 * One renderer for every place a plan is seen: the block on the page,
 * the planner, the saved file and the PDF. `interactive` only adds the
 * `data-*` hooks and invisible hit targets the planner's pointer work
 * needs; the drawing itself is the same, the rule `render.ts` keeps for
 * diagrams. It is paper, like the sheet it sits on, so its colours are
 * fixed rather than themed.
 */

/** One colour per top-level phase, in order; tasks wear their phase's. */
export const PHASE_COLOURS = ["#3b6ea8", "#b4532a", "#2b8a6c", "#8a4fb0", "#a7801a", "#be4470", "#4d8a2c", "#56616d"];

const INK = "#1f2937";
const DIM = "#64748b";
const LINE = "#e2e8f0";
const BAND = "#f8fafc";
const WEEKEND = "#f1f4f7";
const CRIT = "#d1342f";
const TODAY = "#0b6e8a";
const SUMMARY = "#334155";
const SELECT = "#dbeafe";
const RELATED = "#eef4ff";
const FONT = "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif";

/** Pixels per day at each zoom. */
export const DAY_WIDTH: Record<GanttScale, number> = { day: 24, week: 9, month: 3.2 };

const COLUMN_WIDTH: Record<GanttColumn | "id", number> = {
  id: 28,
  wbs: 46,
  name: 230,
  duration: 62,
  start: 96,
  finish: 96,
  predecessors: 84,
  resources: 110,
  percent: 50,
};

export interface GanttOptions {
  scale?: GanttScale;
  columns?: GanttColumn[];
  /** A slice of the visible rows, for printing a long plan a page at a time. */
  rows?: [number, number];
  interactive?: boolean;
  /** The status line; defaults to the plan's status date, else today. */
  today?: string | null;
  critical?: boolean;
  links?: boolean;
  baseline?: boolean;
  /** Only tasks whose name or WBS holds this, with their summaries. */
  filter?: string;
  /** Hide the children of collapsed summaries. On by default. */
  folding?: boolean;
  rowHeight?: number;
  /** Width of the name column. */
  nameWidth?: number;
  /** Draw only the chart, no table at the left. */
  chartOnly?: boolean;
  /**
   * The date header alone, the rows alone, or both. The planner draws
   * them apart so the header stays put while the rows scroll under it.
   */
  part?: "all" | "header" | "body";
}

/** Where everything is, for the code that turns a pointer into a date or a row. */
export interface GanttGeometry {
  /** Left edge of the timeline. */
  x0: number;
  /** Pixels per day. */
  ppd: number;
  /** The day number at x0. */
  d0: number;
  days: number;
  rowHeight: number;
  headerHeight: number;
  /** Task ids, top to bottom. */
  rows: string[];
  width: number;
  height: number;
  tableWidth: number;
}

export interface GanttRender {
  svg: string;
  geometry: GanttGeometry;
}

/** The tasks a chart shows, in order: folding and filter applied. */
export function visibleTasks(project: Project, options: Pick<GanttOptions, "filter" | "folding"> = {}): number[] {
  const out = outline(project.tasks);
  const query = (options.filter ?? "").trim().toLowerCase();
  if (query) {
    const keep = new Set<number>();
    project.tasks.forEach((task, i) => {
      if (!task.name.toLowerCase().includes(query) && !out.wbs[i]!.startsWith(query)) return;
      for (let at = i; at >= 0; at = out.parent[at]!) keep.add(at);
    });
    return [...keep].sort((a, b) => a - b);
  }
  if (options.folding === false) return project.tasks.map((_, i) => i);
  const closed = new Set(project.view.collapsed);
  const shown: number[] = [];
  project.tasks.forEach((task, i) => {
    for (let at = out.parent[i]!; at >= 0; at = out.parent[at]!) if (closed.has(project.tasks[at]!.id)) return;
    shown.push(i);
  });
  return shown;
}

/** The phase each task belongs to: the index of its top-level ancestor. */
export function phaseOf(project: Project): number[] {
  const out = outline(project.tasks);
  let phase = -1;
  return project.tasks.map((task, i) => {
    if (out.parent[i] === -1) phase += 1;
    return Math.max(0, phase);
  });
}

export function phaseColour(index: number): string {
  return PHASE_COLOURS[index % PHASE_COLOURS.length]!;
}

/** Trims text to roughly fit a width, the way a narrow column shows it. */
function fit(text: string, width: number, size = 11): string {
  const max = Math.max(1, Math.floor(width / (size * 0.56)));
  return text.length > max ? `${text.slice(0, Math.max(1, max - 1))}…` : text;
}

function darker(hex: string, amount = 0.28): string {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!match) return hex;
  const value = parseInt(match[1]!, 16);
  const channel = (shift: number) => Math.round(((value >> shift) & 255) * (1 - amount));
  return `#${[16, 8, 0].map((shift) => channel(shift).toString(16).padStart(2, "0")).join("")}`;
}

/**
 * The span of days the chart covers: the plan with a little room either
 * side, starting on a Monday (or the 1st, by the month).
 */
/** The least a chart on screen spans, so a new plan does not sit in a sliver of the chart. */
const MIN_SPAN: Record<GanttScale, number> = { day: 42, week: 112, month: 365 };

function range(project: Project, info: TaskInfo[], scale: GanttScale, today: number, fill = false): { d0: number; d1: number } {
  const days = info.flatMap((entry) => [entry.start, entry.finish, entry.rollStart, entry.rollFinish]);
  for (const task of project.tasks) {
    if (task.baseline && isIsoDate(task.baseline.start)) days.push(dayNumber(task.baseline.start), dayNumber(task.baseline.finish));
    if (task.deadline && isIsoDate(task.deadline)) days.push(dayNumber(task.deadline));
  }
  let lo = days.length ? Math.min(...days) : dayNumber(project.start);
  let hi = days.length ? Math.max(...days) : lo + 30;
  if (fill) hi = Math.max(hi, lo + MIN_SPAN[scale]);
  if (Math.abs(today - lo) < 120 || Math.abs(today - hi) < 120) {
    lo = Math.min(lo, today);
    hi = Math.max(hi, today);
  }
  if (scale === "month") {
    const first = new Date(lo * 86_400_000);
    const d0 = Math.round(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), 1) / 86_400_000);
    const last = new Date((hi + 20) * 86_400_000);
    const d1 = Math.round(Date.UTC(last.getUTCFullYear(), last.getUTCMonth() + 1, 1) / 86_400_000);
    return { d0, d1 };
  }
  const pad = scale === "day" ? 2 : 4;
  const start = lo - pad;
  const d0 = start - ((weekday(start) + 6) % 7);
  return { d0, d1: hi + (scale === "day" ? 5 : 10) };
}

/** The most days a chart draws at a scale; a longer plan is drawn at the next one, as its picture would stop the window. */
const MAX_SPAN = { day: 20_000, week: 100_000 };

function drawnScale(project: Project, info: TaskInfo[], asked: GanttScale, today: number): GanttScale {
  if (asked === "month") return asked;
  const { d0, d1 } = range(project, info, "week", today);
  return d1 - d0 > MAX_SPAN.week ? "month" : d1 - d0 > MAX_SPAN.day ? "week" : asked;
}

/** Every chart gets its own marker ids: several share a page when a plan prints in runs. */
let charts = 0;

const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** The chart as the planner shows it: the same one while neither the plan nor what is shown of it changes. */
export function planChart(project: Project, options: GanttOptions & { part: "header" | "body" }): GanttRender {
  const stamp = JSON.stringify([options, project.view, todayIso()]);
  return perRevision(project, `chart ${options.part}`, () => renderGantt(project, options), stamp);
}

/**
 * Shows what is picked on a drawn chart: its row tinted, the rows it is
 * linked to fainter, and its links in the accent. Drawn over the chart
 * rather than into it, so a pick does not draw the plan again.
 */
export function markPicked(svg: Element, geometry: GanttGeometry, selected: string | null, related: ReadonlySet<string>): void {
  const picks = svg.querySelector(".ng-picks");
  if (!picks || !selected) return;
  picks.innerHTML = geometry.rows
    .map((id, at) => {
      const fill = id === selected ? SELECT : related.has(id) ? RELATED : "";
      return fill && `<rect x="0" y="${geometry.headerHeight + at * geometry.rowHeight}" width="${geometry.width}" height="${geometry.rowHeight}" fill="${fill}"/>`;
    })
    .join("");
  for (const other of related) {
    for (const key of [`${other}>${selected}`, `${selected}>${other}`]) {
      const line = svg.querySelector(`[data-link="${CSS.escape(key)}"]`)?.previousElementSibling;
      line?.setAttribute("stroke", TODAY);
      line?.setAttribute("stroke-width", "1.8");
      line?.setAttribute("marker-end", line.getAttribute("marker-end")!.replace(/-(ah|crit)\)$/, "-hot)"));
    }
  }
}

export function renderGantt(project: Project, options: GanttOptions = {}): GanttRender {
  const showCritical = options.critical ?? project.view.critical;
  const showLinks = options.links ?? project.view.links;
  const showBaseline = options.baseline ?? project.view.baseline;
  const interactive = options.interactive ?? false;
  const rowH = options.rowHeight ?? 24;
  const part = options.part ?? "all";
  const headH = part === "body" ? 0 : 42;
  const columns: ("id" | GanttColumn)[] = options.chartOnly
    ? []
    : ["id", ...(options.columns ?? project.view.columns)];
  const widthOf = (column: "id" | GanttColumn) =>
    column === "name" ? options.nameWidth ?? COLUMN_WIDTH.name : COLUMN_WIDTH[column];
  const tableW = columns.reduce((total, column) => total + widthOf(column), 0);

  const result = planSchedule(project);
  const info = result.info;
  const out = outline(project.tasks);
  const phases = phaseOf(project);
  const cal = workCalendar(project.calendar);
  const todayIsoText = options.today !== undefined ? options.today : project.statusDate;
  const today = dayNumber(todayIsoText && isIsoDate(todayIsoText) ? todayIsoText : todayIso());
  const scale = drawnScale(project, info, options.scale ?? project.view.scale, today);
  // On screen a short plan still fills the chart; in print it is as wide as it is.
  const { d0, d1 } = range(project, info, scale, today, interactive);
  const ppd = DAY_WIDTH[scale];
  const chartW = Math.ceil((d1 - d0) * ppd);
  const x0 = tableW;
  const xOf = (day: number) => x0 + (day - d0) * ppd;

  const allRows = visibleTasks(project, { filter: options.filter, folding: options.folding });
  const [from, to] = options.rows ?? [0, allRows.length];
  const hoursOf = (task: ProjectTask) => calendarOf(project, task).hoursPerDay;
  const rows = part === "header" ? [] : allRows.slice(Math.max(0, from), Math.min(allRows.length, to));
  const width = x0 + chartW;
  const height = headH + rows.length * rowH + 1;
  const rowOf = new Map(rows.map((i, at) => [i, at]));
  const yOf = (at: number) => headH + at * rowH;

  charts += 1;
  const tag = `ng${charts.toString(36)}`;
  const parts: string[] = [];
  const text = (x: number, y: number, value: string, attrs = "") =>
    `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}"${attrs}>${escapeHtml(value)}</text>`;

  /* -------------------------- background -------------------------- */
  parts.push(`<rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff"/>`);
  rows.forEach((_, at) => {
    if (at % 2) parts.push(`<rect x="0" y="${yOf(at)}" width="${width}" height="${rowH}" fill="${BAND}"/>`);
  });
  // The picked rows go here, over the stripes and under the rest (`markPicked`).
  if (interactive) parts.push(`<g class="ng-picks"></g>`);

  // Days off, as shaded columns. Too thin to see by the month.
  if (scale !== "month") {
    for (let day = d0; day < d1; day += 1) {
      if (cal.isWork(day)) continue;
      let run = 1;
      while (day + run < d1 && !cal.isWork(day + run)) run += 1;
      parts.push(
        `<rect x="${xOf(day).toFixed(1)}" y="${headH}" width="${(run * ppd).toFixed(1)}" height="${height - headH}" fill="${WEEKEND}"/>`,
      );
      day += run - 1;
    }
  }

  /* ----------------------------- grid ----------------------------- */
  const top: string[] = [];
  const bottom: string[] = [];
  for (let day = d0; day <= d1; day += 1) {
    const date = new Date(day * 86_400_000);
    const x = xOf(day);
    const first = date.getUTCDate() === 1;
    if (scale === "month") {
      if (date.getUTCMonth() === 0 && first || day === d0) {
        top.push(`<line x1="${x}" x2="${x}" y1="0" y2="${headH / 2}" stroke="${LINE}"/>`);
        top.push(text(x + 4, 14, String(date.getUTCFullYear()), ` font-weight="600" fill="${INK}"`));
      }
      if (first) {
        bottom.push(`<line x1="${x}" x2="${x}" y1="${headH / 2}" y2="${height}" stroke="${LINE}"/>`);
        bottom.push(text(x + 3, 35, MONTH[date.getUTCMonth()]!.slice(0, ppd * 30 > 40 ? 3 : 1), ` fill="${DIM}"`));
      }
      continue;
    }
    if (first || day === d0) {
      top.push(`<line x1="${x}" x2="${x}" y1="0" y2="${headH / 2}" stroke="${LINE}"/>`);
      const long = `${MONTH_LONG[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
      const short = `${MONTH[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
      // A month that only shows a few days gets a label that fits them, or none.
      const room = (Math.round(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1) / 86_400_000) - day) * ppd - 8;
      const label = scale === "day" && long.length * 6.6 <= room ? long : short.length * 6.6 <= room ? short : "";
      if (label) top.push(text(x + 4, 14, label, ` font-weight="600" fill="${INK}"`));
    }
    if (scale === "day") {
      bottom.push(`<line x1="${x}" x2="${x}" y1="${headH / 2}" y2="${headH}" stroke="${LINE}"/>`);
      const off = !cal.isWork(day);
      bottom.push(text(x + ppd / 2, 35, String(date.getUTCDate()), ` text-anchor="middle" fill="${off ? "#a0aab4" : DIM}"`));
      if (weekday(day) === 1) bottom.push(`<line x1="${x}" x2="${x}" y1="${headH}" y2="${height}" stroke="${LINE}"/>`);
    } else if (weekday(day) === 1) {
      bottom.push(`<line x1="${x}" x2="${x}" y1="${headH / 2}" y2="${height}" stroke="${LINE}"/>`);
      bottom.push(text(x + 3, 35, `${date.getUTCDate()} ${MONTH[date.getUTCMonth()]}`, ` fill="${DIM}"`));
    }
  }
  // Labels belong to the header; the lines run on down through the rows.
  parts.push(...bottom.filter((entry) => part !== "body" || !entry.startsWith("<text")));

  /* ---------------------------- status line ---------------------------- */
  if (today >= d0 && today <= d1) {
    const x = xOf(today) + ppd / 2;
    parts.push(
      `<line class="ng-today" x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${headH}" y2="${height}" stroke="${TODAY}" stroke-width="1.5" stroke-dasharray="4 3"/>`,
    );
  }

  /* -------------------------------- bars -------------------------------- */
  const barTop = (at: number) => yOf(at) + rowH * 0.28;
  const barH = rowH * 0.44;
  const anchors = new Map<number, { start: number; finish: number; y: number; milestone: boolean }>();
  const bars: string[] = [];

  rows.forEach((i, at) => {
    const task = project.tasks[i]!;
    const entry = info[i]!;
    const colour = task.color || phaseColour(phases[i]!);
    const critical = showCritical && entry.critical;
    const y = barTop(at);
    const mid = yOf(at) + rowH / 2;
    // Exact moments: a task of a few hours is that share of its day.
    const xs = x0 + (entry.startAt - d0) * ppd;
    const xf = Math.max(xs, x0 + (entry.endAt - d0) * ppd);
    const hook = interactive ? ` data-task="${escapeHtml(task.id)}"` : "";
    const milestone = !entry.summary && (task.milestone || task.duration === 0);
    anchors.set(i, { start: xs, finish: xf, y: mid, milestone });

    if (showBaseline && task.baseline && isIsoDate(task.baseline.start) && isIsoDate(task.baseline.finish)) {
      const bs = xOf(dayNumber(task.baseline.start));
      const bf = xOf(dayNumber(task.baseline.finish) + 1);
      bars.push(`<rect x="${bs.toFixed(1)}" y="${(y + barH + 1.5).toFixed(1)}" width="${Math.max(2, bf - bs).toFixed(1)}" height="3" fill="#9aa5b1" rx="1"/>`);
    }

    if (entry.summary) {
      const ink = critical ? CRIT : task.mode === "manual" ? darker(colour, 0.1) : SUMMARY;
      const h = Math.max(4, barH * 0.5);
      const w = Math.max(2, xf - xs);
      bars.push(
        `<g class="ng-summary"${hook}>` +
          `<rect x="${xs.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" fill="${ink}"/>` +
          `<path d="M${xs.toFixed(1)} ${y.toFixed(1)}h6l-6 ${(h + 5).toFixed(1)}z" fill="${ink}"/>` +
          `<path d="M${xf.toFixed(1)} ${y.toFixed(1)}h-6l6 ${(h + 5).toFixed(1)}z" fill="${ink}"/>` +
          `</g>`,
      );
      // A manual summary that does not cover its children shows their span too.
      if (entry.rollStart !== entry.start || entry.rollFinish !== entry.finish) {
        const rs = xOf(entry.rollStart);
        const rf = xOf(entry.rollFinish + 1);
        bars.push(`<rect x="${rs.toFixed(1)}" y="${(y + h + 3).toFixed(1)}" width="${Math.max(2, rf - rs).toFixed(1)}" height="2" fill="${DIM}" opacity="0.7"/>`);
      }
      if (interactive) {
        bars.push(`<rect class="ng-hit" x="${xs.toFixed(1)}" y="${yOf(at)}" width="${w.toFixed(1)}" height="${rowH}" fill="transparent" data-task="${escapeHtml(task.id)}" data-part="summary"/>`);
      }
    } else if (milestone) {
      const cx = xs;
      const r = Math.min(7, rowH * 0.3);
      const fill = critical ? CRIT : INK;
      bars.push(
        `<path class="ng-milestone"${hook} d="M${cx.toFixed(1)} ${(mid - r).toFixed(1)}l${r} ${r}l${-r} ${r}l${-r} ${-r}z" fill="${fill}"/>`,
      );
      if (interactive) {
        bars.push(`<rect class="ng-hit" x="${(cx - r - 2).toFixed(1)}" y="${yOf(at)}" width="${(2 * r + 4).toFixed(1)}" height="${rowH}" fill="transparent" data-task="${escapeHtml(task.id)}" data-part="bar"/>`);
      }
    } else {
      const w = Math.max(3, xf - xs);
      const fill = critical ? CRIT : colour;
      const manual = task.mode === "manual";
      const paint = manual ? `fill="${fill}" fill-opacity="0.55" stroke="${darker(fill)}" stroke-width="1"` : `fill="${fill}"`;
      // A split task works in stretches, joined by a dotted line over its pauses.
      const pieces = entry.segments.map((piece) => ({
        x: x0 + (piece.from - d0) * ppd,
        w: Math.max(2, (piece.to - piece.from) * ppd),
      }));
      const split = pieces.length > 1;
      if (split) {
        bars.push(
          `<line x1="${xs.toFixed(1)}" x2="${xf.toFixed(1)}" y1="${(y + barH / 2).toFixed(1)}" y2="${(y + barH / 2).toFixed(1)}" stroke="${darker(fill)}" stroke-width="1.2" stroke-dasharray="2 2"/>`,
        );
      }
      const worked = pieces.reduce((total, piece) => total + piece.w, 0);
      let progress = (worked * Math.min(100, task.percent)) / 100;
      pieces.forEach((piece, n) => {
        bars.push(
          `<rect class="ng-bar"${hook}${split ? ` data-piece="${n}"` : ""} x="${piece.x.toFixed(1)}" y="${y.toFixed(1)}" width="${(split ? piece.w : w).toFixed(1)}" height="${barH.toFixed(1)}" rx="2" ${paint}/>`,
        );
        const fillWidth = Math.min(piece.w, progress);
        if (fillWidth > 0) {
          bars.push(`<rect x="${piece.x.toFixed(1)}" y="${(y + barH * 0.35).toFixed(1)}" width="${fillWidth.toFixed(1)}" height="${(barH * 0.3).toFixed(1)}" fill="${darker(fill, 0.45)}"/>`);
          progress -= fillWidth;
        }
        if (critical) {
          bars.push(`<rect x="${piece.x.toFixed(1)}" y="${y.toFixed(1)}" width="${(split ? piece.w : w).toFixed(1)}" height="${barH.toFixed(1)}" rx="2" fill="none" stroke="${darker(CRIT)}" stroke-width="1"/>`);
        }
        if (interactive) {
          bars.push(`<rect class="ng-hit" x="${piece.x.toFixed(1)}" y="${y.toFixed(1)}" width="${(split ? piece.w : w).toFixed(1)}" height="${barH.toFixed(1)}" fill="transparent" data-task="${escapeHtml(task.id)}" data-part="bar"/>`);
        }
      });
      if (interactive) {
        bars.push(
            `<rect class="ng-handle ng-handle--end" x="${(xf - 4).toFixed(1)}" y="${y.toFixed(1)}" width="7" height="${barH.toFixed(1)}" fill="transparent" data-task="${escapeHtml(task.id)}" data-part="end"/>` +
            `<rect class="ng-handle ng-handle--progress" x="${(xs + (w * task.percent) / 100 - 3).toFixed(1)}" y="${(y + barH - 3).toFixed(1)}" width="6" height="6" fill="transparent" data-task="${escapeHtml(task.id)}" data-part="progress"/>`,
        );
      }
    }
    if (interactive && !entry.summary) {
      const lx = milestone ? xs + 10 : xf + 5;
      bars.push(`<circle class="ng-handle ng-handle--link" cx="${lx.toFixed(1)}" cy="${mid.toFixed(1)}" r="4.5" fill="#ffffff" stroke="${DIM}" data-task="${escapeHtml(task.id)}" data-part="link"><title>Drag onto another task to link them</title></circle>`);
    }

    // A deadline: Project's green arrow on its day, red once it is missed.
    if (task.deadline && isIsoDate(task.deadline)) {
      const dx = xOf(dayNumber(task.deadline) + 1);
      const top = yOf(at) + 2;
      const colour = entry.late ? CRIT : "#16a34a";
      bars.push(
        `<path class="ng-deadline" d="M${(dx - 4).toFixed(1)} ${top}h8l-4 6z M${(dx - 0.6).toFixed(1)} ${top + 5}h1.2v${(rowH * 0.6).toFixed(1)}h-1.2z" fill="${colour}">` +
          `<title>Deadline ${escapeHtml(formatDate(task.deadline))}${entry.late ? " \u2014 missed" : ""}</title></path>`,
      );
    }

    // The label right of the bar: resources, as Project puts them, else the name.
    const resources = formatResources(project, task);
    const label = entry.summary || milestone ? task.name : resources || (columns.length ? "" : task.name);
    if (label) {
      const lx = (milestone ? xs + 10 : xf + 6) + (interactive && !entry.summary ? 10 : 0);
      bars.push(text(lx, mid + 4, fit(label, 260), ` fill="${DIM}" font-size="10.5"`));
    }
  });

  /* -------------------------------- links -------------------------------- */
  const links: string[] = [];
  if (showLinks) {
    const index = new Map(project.tasks.map((task, i) => [task.id, i]));
    rows.forEach((i) => {
      const task = project.tasks[i]!;
      for (const link of task.links) {
        const p = index.get(link.taskId) ?? -1;
        const a = anchors.get(p);
        const b = anchors.get(i);
        if (!a || !b) continue;
        const fromEnd = link.type === "FS" || link.type === "FF";
        const toStart = link.type === "FS" || link.type === "SS";
        const x1 = fromEnd ? a.finish : a.start;
        const x2 = toStart ? b.start : b.finish;
        const y1 = a.y;
        const y2 = b.y + (b.y > y1 ? -rowH * 0.22 : rowH * 0.22);
        const critical = showCritical && info[p]!.critical && info[i]!.critical;
        const colour = critical ? CRIT : "#94a3b8";
        let d: string;
        // Project's elbow: out of the end, along, and down into the top of
        // the next bar a little way in. Only a successor that starts
        // before the predecessor ends needs to loop back round.
        if (toStart && x2 >= x1 - 2) {
          d = `M${x1.toFixed(1)} ${y1.toFixed(1)}H${(Math.max(x1 + 4, x2 + 5)).toFixed(1)}V${y2.toFixed(1)}`;
        } else if (toStart) {
          const ym = b.y + (b.y > y1 ? -rowH / 2 : rowH / 2);
          d = `M${x1.toFixed(1)} ${y1.toFixed(1)}h6V${ym.toFixed(1)}H${(x2 - 8).toFixed(1)}V${b.y.toFixed(1)}H${(x2 - 1).toFixed(1)}`;
        } else {
          const xr = Math.max(x1, x2) + 8;
          d = `M${x1.toFixed(1)} ${y1.toFixed(1)}H${xr.toFixed(1)}V${b.y.toFixed(1)}H${(x2 + 1).toFixed(1)}`;
        }
        const marker = `${tag}-${critical ? "crit" : "ah"}`;
        const id = interactive ? ` data-link="${escapeHtml(`${link.taskId}>${task.id}`)}"` : "";
        links.push(
          `<path d="${d}" fill="none" stroke="${colour}" stroke-width="1.1" marker-end="url(#${marker})"/>` +
            (interactive ? `<path class="ng-linkhit" d="${d}" fill="none" stroke="transparent" stroke-width="8"${id}/>` : ""),
        );
      }
    });
  }

  /* ------------------------------- table ------------------------------- */
  const table: string[] = [];
  if (columns.length) {
    table.push(`<rect x="0" y="0" width="${tableW}" height="${headH}" fill="#f1f5f9"/>`);
    let cx = 0;
    for (const column of columns) {
      const w = widthOf(column);
      const label = column === "id" ? "" : GANTT_COLUMN_LABEL[column];
      const right = column === "duration" || column === "percent";
      table.push(text(right ? cx + w - 6 : cx + 6, 34, fit(label, w - 8, 10), ` font-size="10" font-weight="600" fill="${DIM}" letter-spacing="0.04em"${right ? ` text-anchor="end"` : ""}`));
      cx += w;
      table.push(`<line x1="${cx}" x2="${cx}" y1="0" y2="${height}" stroke="${LINE}"/>`);
    }
    rows.forEach((i, at) => {
      const task = project.tasks[i]!;
      const entry = info[i]!;
      const y = yOf(at) + rowH / 2 + 4;
      const weight = entry.summary ? ` font-weight="${task.level === 1 ? 700 : 600}"` : "";
      let cx2 = 0;
      for (const column of columns) {
        const w = widthOf(column);
        let value = "";
        let anchor = "";
        let extra = "";
        switch (column) {
          case "id":
            value = String(i + 1);
            anchor = ` text-anchor="end"`;
            extra = ` fill="${DIM}" font-size="10"`;
            break;
          case "wbs":
            value = entry.wbs;
            extra = ` fill="${DIM}" font-size="10.5"`;
            break;
          case "name": {
            const indent = (task.level - 1) * 12;
            if (entry.summary) {
              const shut = project.view.collapsed.includes(task.id);
              table.push(
                `<path${interactive ? ` class="ng-caret" data-toggle="${escapeHtml(task.id)}"` : ""} d="${shut ? `M${cx2 + indent + 7} ${y - 8}l4 4l-4 4z` : `M${cx2 + indent + 5} ${y - 6}l8 0l-4 5z`}" fill="${DIM}"/>`,
              );
              if (interactive) {
                table.push(`<rect class="ng-caret" x="${cx2 + indent + 2}" y="${yOf(at)}" width="14" height="${rowH}" fill="transparent" data-toggle="${escapeHtml(task.id)}"/>`);
              }
            }
            if (entry.late) table.push(text(cx2 + w - 12, y, "!", ` fill="${CRIT}" font-weight="700"`));
            table.push(text(cx2 + indent + 18, y, fit(task.name || "(unnamed)", w - indent - (entry.late ? 36 : 24)), `${weight} fill="${task.name ? INK : "#a0aab4"}"`));
            cx2 += w;
            continue;
          }
          case "duration":
            value = !entry.summary && (task.milestone || task.duration === 0) ? "0d" : durationLabel(task.duration, project.calendar.hoursPerDay);
            anchor = ` text-anchor="end"`;
            break;
          case "start":
            value = formatWhen(isoDate(entry.start), entry.startAt - entry.start, hoursOf(task), false);
            break;
          case "finish":
            value = formatWhen(isoDate(entry.finish), entry.endAt - entry.finish, hoursOf(task), true);
            break;
          case "predecessors":
            value = formatPredecessors(project, task);
            break;
          case "resources":
            value = formatResources(project, task);
            break;
          case "percent":
            value = `${task.percent}%`;
            anchor = ` text-anchor="end"`;
            break;
        }
        const tx = anchor ? cx2 + w - 6 : cx2 + 6;
        table.push(text(tx, y, fit(value, w - 10, 10.5), `${anchor}${extra || ` fill="${INK}" font-size="10.5"`}${column === "duration" || column === "start" || column === "finish" ? weight : ""}`));
        cx2 += w;
      }
      if (interactive) {
        table.push(`<rect class="ng-row" x="0" y="${yOf(at)}" width="${tableW}" height="${rowH}" fill="transparent" data-row="${escapeHtml(task.id)}"/>`);
      }
    });
  }

  /* ------------------------------- header ------------------------------- */
  const header = part === "body" ? "" :
    `<rect x="${x0}" y="0" width="${chartW}" height="${headH}" fill="#f8fafc"/>` +
    `<line x1="${x0}" x2="${width}" y1="${headH / 2}" y2="${headH / 2}" stroke="${LINE}"/>` +
    top.join("") +
    bottom.filter((entry) => entry.startsWith("<text")).join("") +
    `<line x1="0" x2="${width}" y1="${headH}" y2="${headH}" stroke="#cbd5e1"/>` +
    // Today: a small marker on the header's edge, clear of the dates.
    (today >= d0 && today <= d1
      ? `<path d="M${(xOf(today) + ppd / 2 - 5).toFixed(1)} ${headH - 6}h10l-5 6z" fill="${TODAY}"><title>Today</title></path>`
      : "");

  const defs =
    `<defs>` +
    [[`${tag}-ah`, "#94a3b8"], [`${tag}-crit`, CRIT], [`${tag}-hot`, TODAY]]
      .map(
        ([id, colour]) =>
          `<marker id="${id}" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0L8 4L0 8z" fill="${colour}"/></marker>`,
      )
      .join("") +
    `</defs>`;

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" class="noter-gantt-svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" ` +
    `font-family="${FONT}" font-size="11">` +
    defs +
    parts.join("") +
    links.join("") +
    bars.join("") +
    table.join("") +
    header +
    (part === "all" ? `<rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" fill="none" stroke="#cbd5e1"/>` : "") +
    `</svg>`;

  return {
    svg,
    geometry: {
      x0,
      ppd,
      d0,
      days: d1 - d0,
      rowHeight: rowH,
      headerHeight: headH,
      rows: rows.map((i) => project.tasks[i]!.id),
      width,
      height,
      tableWidth: tableW,
    },
  };
}

/** The day under an x position on the chart. */
export function dayAt(geometry: GanttGeometry, x: number): number {
  return geometry.d0 + Math.floor((x - geometry.x0) / geometry.ppd);
}

/** The task under a y position, or null in the header or past the end. */
export function rowAt(geometry: GanttGeometry, y: number): string | null {
  const at = Math.floor((y - geometry.headerHeight) / geometry.rowHeight);
  return at >= 0 && at < geometry.rows.length ? geometry.rows[at]! : null;
}

/**
 * Splits a plan into runs of rows that fit a printed page. A summary is
 * never left alone at the foot of a page with its tasks on the next.
 */
export function ganttPages(
  project: Project,
  perPage: number,
  options: Pick<GanttOptions, "filter" | "folding"> & { first?: number } = {},
): [number, number][] {
  const rows = visibleTasks(project, options);
  const out = outline(project.tasks);
  const pages: [number, number][] = [];
  let at = 0;
  while (at < rows.length) {
    // The first run shares its sheet with the headings above the plan.
    let end = Math.min(rows.length, at + (pages.length ? perPage : options.first ?? perPage));
    if (end < rows.length && end - at > 2 && out.summary[rows[end - 1]!]) end -= 1;
    pages.push([at, end]);
    at = end;
  }
  return pages.length ? pages : [[0, 0]];
}

/** The tasks linked to one, both ways: what the planner tints when a task is picked. */
export function relatedTasks(project: Project, id: string): Set<string> {
  const related = new Set<string>();
  const task = project.tasks.find((entry) => entry.id === id);
  if (!task) return related;
  for (const link of task.links) related.add(link.taskId);
  for (const other of project.tasks) if (other.links.some((link) => link.taskId === id)) related.add(other.id);
  return related;
}

/** The key a plan's chart pictures travel under for Word, one per printed run. */
export function projectRasterId(blockId: string, run: number): string {
  return `${blockId}#${run}`;
}

export type { ProjectTask };
