import { hideTip, tip } from "./charttip";
import { rowAt, type GanttGeometry } from "./gantt";
import { dragBegin, dragFinish, dragProgress, dragStart, link, select as pick } from "./plannerops";
import { dayNumber, formatDate, isoDate } from "./project";
import { paint, state, whileHere } from "./bridge";
import type { Project } from "../../shared/types";

const DRAG_THRESHOLD = 3;

export interface BarPress {
  project: Project;
  geo: GanttGeometry;
  svg: SVGSVGElement;
  taskId: string;
  /** Which part of it: the bar, its end, its progress, its link handle, a summary. */
  part: string;
  /** Where the pointer is in the chart. */
  local: (event: MouseEvent) => { x: number; y: number };
}

/** Follows a press on a bar until it is let go: a click picks the task, a drag moves, stretches, fills or links it. */
export function startBarDrag(event: MouseEvent, { project, geo, svg, taskId, part, local }: BarPress): void {
  const start = local(event);
  const task = project.tasks.find((entry) => entry.id === taskId)!;
  const pieces = [...svg.querySelectorAll<SVGElement>(`[data-task="${CSS.escape(taskId)}"]`)];
  const barRects = [...svg.querySelectorAll<SVGRectElement>(`.ng-bar[data-task="${CSS.escape(taskId)}"]`)];
  // Stretching works on the last piece of a split task, which is where its end is.
  const barRect = barRects[barRects.length - 1] ?? null;
  const firstRect = barRects[0] ?? null;
  const startDay = dayNumber(task.start);
  const finishDay = dayNumber(task.finish);
  // The first few pixels of a task's bar are its left end: dragging
  // them moves the start and keeps the finish.
  const begin = part === "bar" && !!firstRect && !task.milestone && atLeftEnd(firstRect, start.x);
  let live = false;
  let days = 0;
  let percent = task.percent;
  let line: SVGLineElement | null = null;

  const move = (moveEvent: MouseEvent) => {
    const now = local(moveEvent);
    if (!live && Math.abs(now.x - start.x) + Math.abs(now.y - start.y) < DRAG_THRESHOLD) return;
    live = true;
    days = Math.round((now.x - start.x) / geo.ppd);
    if (begin && firstRect) {
      const x = parseFloat(firstRect.getAttribute("x")!);
      const right = x + parseFloat(firstRect.getAttribute("width")!);
      const left = Math.min(right - geo.ppd / 4, geo.x0 + (Math.min(startDay + days, finishDay) - geo.d0) * geo.ppd);
      firstRect.setAttribute("x", String(left));
      firstRect.setAttribute("width", String(right - left));
      const from = Math.min(startDay + days, finishDay);
      tip(moveEvent, `${task.name || "Task"}\nStart ${formatDate(isoDate(from), true)}\nFinish ${formatDate(task.finish, true)} (kept)`);
    } else if (part === "bar" || part === "summary") {
      if (part === "summary") return;
      for (const piece of pieces) piece.setAttribute("transform", `translate(${days * geo.ppd} 0)`);
      tip(moveEvent, `${task.name || "Task"}\nStart ${formatDate(isoDate(startDay + days), true)}\nFinish about ${formatDate(isoDate(finishDay + days), true)}`);
    } else if (part === "end" && barRect) {
      const x = parseFloat(barRect.getAttribute("x")!);
      const right = geo.x0 + (finishDay + 1 + days - geo.d0) * geo.ppd;
      barRect.setAttribute("width", String(Math.max(geo.ppd / 4, right - x)));
      tip(moveEvent, `${task.name || "Task"}\nStart ${formatDate(task.start, true)} (kept)\nFinish ${formatDate(isoDate(Math.max(startDay, finishDay + days)), true)}`);
    } else if (part === "progress" && barRect && firstRect) {
      const x0 = parseFloat(firstRect.getAttribute("x")!);
      const w = parseFloat(barRect.getAttribute("x")!) + parseFloat(barRect.getAttribute("width")!) - x0;
      percent = Math.max(0, Math.min(100, Math.round(((now.x - x0) / w) * 100)));
      tip(moveEvent, `${percent}% complete`);
    } else if (part === "link") {
      if (!line) {
        line = document.createElementNS("http://www.w3.org/2000/svg", "line");
        line.setAttribute("stroke", "#0b6e8a");
        line.setAttribute("stroke-width", "1.6");
        line.setAttribute("stroke-dasharray", "4 3");
        line.setAttribute("x1", String(start.x));
        line.setAttribute("y1", String(start.y));
        svg.appendChild(line);
      }
      line.setAttribute("x2", String(now.x));
      line.setAttribute("y2", String(now.y));
      const over = rowAt(geo, now.y);
      const overTask = over && project.tasks.find((entry) => entry.id === over);
      tip(moveEvent, overTask && over !== taskId ? `Link to: ${overTask.name || "(unnamed)"}` : "Drop on the task that follows");
    }
  };
  const stop = () => {
    here();
    window.removeEventListener("mousemove", move);
    window.removeEventListener("mouseup", up);
    hideTip();
    line?.remove();
  };
  const here = whileHere(stop);
  const up = (upEvent: MouseEvent) => {
    stop();
    if (!live) {
      pick(taskId, upEvent.ctrlKey || upEvent.metaKey);
      return;
    }
    if (begin && days) dragBegin(taskId, isoDate(Math.min(startDay + days, finishDay)));
    else if (part === "bar" && days) dragStart(taskId, isoDate(startDay + days));
    else if (part === "end" && days) dragFinish(taskId, isoDate(Math.max(startDay, finishDay + days)));
    else if (part === "progress" && percent !== task.percent) dragProgress(taskId, percent);
    else if (part === "link") {
      const to = rowAt(geo, local(upEvent).y);
      if (to && to !== taskId && link(taskId, to)) {
        state.plan.link = `${taskId}>${to}`;
        paint("planner");
      }
    } else paint("planner");
  };
  window.addEventListener("mousemove", move);
  window.addEventListener("mouseup", up);
}

/** Whether `x` (in the chart's SVG) is on the left end of a bar drawn by `rect`. */
export function atLeftEnd(rect: SVGRectElement, x: number): boolean {
  const left = parseFloat(rect.getAttribute("x") ?? "0");
  const width = parseFloat(rect.getAttribute("width") ?? "0");
  return width >= 14 && x >= left - 2 && x <= left + 5;
}
