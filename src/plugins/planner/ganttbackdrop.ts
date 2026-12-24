import { weekday } from "./project";
import type { Frame } from "./ganttframe";
import { BAND, CRIT, DIM, INK, LINE, text, TODAY, WEEKEND } from "./ganttink";

/** What lies behind a chart's bars, and its date header: these follow the days, not the rows. */

const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** The stripes under every second row, for the rows `from` to `to`. */
export function drawStripes({ width, rowH, yOf }: Frame, from: number, to: number): string {
  const parts: string[] = [];
  for (let at = from; at < to; at += 1) {
    if (at % 2) parts.push(`<rect x="0" y="${yOf(at)}" width="${width}" height="${rowH}" fill="${BAND}"/>`);
  }
  return parts.join("");
}

/** The days off, the lines of the grid and the status line, down the whole chart. */
export function drawDays(frame: Frame): string {
  const { cal, scale, part, today, d0, d1, ppd, headH, height, xOf } = frame;
  const parts: string[] = [];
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
  // Labels belong to the header; the lines run on down through the rows.
  parts.push(...grid(frame).bottom.filter((entry) => part !== "body" || !entry.startsWith("<text")));
  if (today >= d0 && today <= d1) {
    const x = xOf(today) + ppd / 2;
    parts.push(
      `<line class="ng-today" x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${headH}" y2="${height}" stroke="${TODAY}" stroke-width="1.5" stroke-dasharray="4 3"/>`,
    );
  }
  return parts.join("");
}

/** The two rows of dates, each date with its line: `top` the months or years, `bottom` what is under them. */
function grid({ cal, scale, d0, d1, ppd, headH, height, xOf }: Frame): { top: string[]; bottom: string[] } {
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
  return { top, bottom };
}

export function drawHeader(frame: Frame): string {
  const { x0, chartW, width, headH, today, d0, d1, ppd, xOf } = frame;
  const { top, bottom } = grid(frame);
  return (
    `<rect x="${x0}" y="0" width="${chartW}" height="${headH}" fill="#f8fafc"/>` +
    `<line x1="${x0}" x2="${width}" y1="${headH / 2}" y2="${headH / 2}" stroke="${LINE}"/>` +
    top.join("") +
    bottom.filter((entry) => entry.startsWith("<text")).join("") +
    `<line x1="0" x2="${width}" y1="${headH}" y2="${headH}" stroke="#cbd5e1"/>` +
    // Today: a small marker on the header's edge, clear of the dates.
    (today >= d0 && today <= d1
      ? `<path d="M${(xOf(today) + ppd / 2 - 5).toFixed(1)} ${headH - 6}h10l-5 6z" fill="${TODAY}"><title>Today</title></path>`
      : "")
  );
}

/** The arrow heads of the links: plain, critical, and of what is picked. */
export function drawMarkers({ tag }: Frame): string {
  return (
    `<defs>` +
    [[`${tag}-ah`, "#94a3b8"], [`${tag}-crit`, CRIT], [`${tag}-hot`, TODAY]]
      .map(
        ([id, colour]) =>
          `<marker id="${id}" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0L8 4L0 8z" fill="${colour}"/></marker>`,
      )
      .join("") +
    `</defs>`
  );
}
