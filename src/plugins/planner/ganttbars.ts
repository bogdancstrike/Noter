import { dayNumber, formatDate, formatResources, isIsoDate } from "./project";
import type { Frame } from "./ganttframe";
import { CRIT, darker, DIM, fit, INK, phaseColour, SUMMARY, text } from "./ganttink";
import { escapeHtml } from "../../shared/richtext";

/** Where a task's bar starts and ends. Exact moments: a task of a few hours is that share of its day. */
export function reach({ info, x0, d0, ppd }: Frame, i: number): { xs: number; xf: number } {
  const entry = info[i]!;
  const xs = x0 + (entry.startAt - d0) * ppd;
  return { xs, xf: Math.max(xs, x0 + (entry.endAt - d0) * ppd) };
}

/** The bars of the rows `from` to `to`, with their handles, deadlines and labels. */
export function drawBars(frame: Frame, from: number, to: number): string {
  const { project, info, phases, interactive, showCritical, showBaseline, columns, x0, d0, ppd, rowH, rows, xOf, yOf } = frame;
  const barH = rowH * 0.44;
  const bars: string[] = [];
  for (let at = from; at < to; at += 1) {
    const i = rows[at]!;
    const task = project.tasks[i]!;
    const entry = info[i]!;
    const colour = task.color || phaseColour(phases[i]!);
    const critical = showCritical && entry.critical;
    const y = yOf(at) + rowH * 0.28;
    const mid = yOf(at) + rowH / 2;
    // Exact moments: a task of a few hours is that share of its day.
    const { xs, xf } = reach(frame, i);
    const hook = interactive ? ` data-task="${escapeHtml(task.id)}"` : "";
    const milestone = !entry.summary && (task.milestone || task.duration === 0);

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
  }
  return bars.join("");
}
