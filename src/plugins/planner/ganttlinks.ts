import type { Frame } from "./ganttframe";
import { reach } from "./ganttbars";
import { CRIT } from "./ganttink";
import { escapeHtml } from "../../shared/richtext";

/** The links that touch or cross the rows `from` to `to`; both their ends have a row of the chart. */
export function drawLinks(frame: Frame, from: number, to: number): string {
  const { project, info, rows, rowH, yOf, showLinks, showCritical, interactive, tag } = frame;
  if (!showLinks) return "";
  const links: string[] = [];
  const rowOf = new Map(rows.map((i, at) => [project.tasks[i]!.id, at]));
  rows.forEach((i, at) => {
    const task = project.tasks[i]!;
    for (const link of task.links) {
      const before = rowOf.get(link.taskId);
      if (before === undefined || Math.max(at, before) < from || Math.min(at, before) >= to) continue;
      const p = rows[before]!;
      const a = { ...reach(frame, p), y: yOf(before) + rowH / 2 };
      const b = { ...reach(frame, i), y: yOf(at) + rowH / 2 };
      const fromEnd = link.type === "FS" || link.type === "FF";
      const toStart = link.type === "FS" || link.type === "SS";
      const x1 = fromEnd ? a.xf : a.xs;
      const x2 = toStart ? b.xs : b.xf;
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
  return links.join("");
}
