import { durationLabel, formatPredecessors, formatResources, formatWhen, isoDate } from "./project";
import type { Frame } from "./ganttframe";
import { CRIT, DIM, fit, INK, LINE, text } from "./ganttink";
import { escapeHtml } from "../../shared/richtext";
import { GANTT_COLUMN_LABEL } from "../../shared/types";

/** The table at the left of a chart that is printed or on a page (the planner has its sheet instead). */
export function drawTable(frame: Frame): string {
  const { project, info, columns, widthOf, hoursOf, interactive, rows, rowH, headH, tableW, height, yOf } = frame;
  if (!columns.length) return "";
  const table: string[] = [];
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
  return table.join("");
}
