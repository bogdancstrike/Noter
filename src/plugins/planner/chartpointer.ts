import { atLeftEnd, startBarDrag } from "./bardrag";
import { hideTip, tip } from "./charttip";
import { rowAt, type GanttGeometry } from "./gantt";
import { linkDialog } from "./linkdialog";
import { planSchedule } from "./plancache";
import { emptyMenu, linkMenu, taskMenu } from "./plannermenus";
import { select as pick, selectLink, split } from "./plannerops";
import { durationLabel, formatDate, formatResources, isoDate, workAt } from "./project";
import { paint, state } from "./bridge";
import { LINK_TYPE_LABEL, type Project } from "../../shared/types";

/** Pointer work on the chart: picking, menus, the tooltip, and starting to drag a bar or one of its ends (bardrag.ts). */
export function wireChart(cbody: HTMLElement, project: Project, geo: GanttGeometry): void {
  const chart = cbody.querySelector<HTMLElement>(".pl-chart")!;
  const svg = chart.querySelector("svg")!;
  const local = (event: MouseEvent) => {
    const box = svg.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };

  chart.addEventListener("mousedown", (event) => {
    if (event.button !== 0) return;
    // What is being typed in a cell or the form is taken before the chart acts:
    // a press on a bar keeps the browser from moving the focus itself.
    document.getElementById("pl-grid")?.focus({ preventScroll: true });
    const target = event.target as Element;
    const linkHit = target.closest("[data-link]");
    if (linkHit) {
      selectLink(linkHit.getAttribute("data-link"));
      return;
    }
    const part = target.getAttribute("data-part");
    const taskId = target.getAttribute("data-task");
    const start = local(event);
    if (!part || !taskId) {
      const row = rowAt(geo, start.y);
      pick(row, event.ctrlKey || event.metaKey);
      return;
    }
    event.preventDefault();
    const task = project.tasks.find((entry) => entry.id === taskId)!;
    if (state.plan.splitting && part === "bar") {
      state.plan.splitting = false;
      const position = geo.d0 + (start.x - geo.x0) / geo.ppd;
      // Snapped to the hour when looking at days, to whole days otherwise.
      const hpd = project.calendar.hoursPerDay;
      const exact = workAt(project, taskId, position);
      const step = project.view.scale === "day" ? 1 / hpd : 1;
      const at = Math.min(task.duration - step, Math.max(step, Math.round(exact / step) * step));
      // A day's pause at the week and month zooms, half a day when looking at days.
      split(taskId, at, project.view.scale === "day" ? 0.5 : 1);
      return;
    }
    startBarDrag(event, { project, geo, svg, taskId, part, local });
  });

  // Right-click: a link's menu, a bar's (the task's, plus its links to
  // remove), a row's where it has no bar under the pointer, or the empty
  // chart's below the last row.
  chart.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    const target = event.target as Element;
    const linkKey = target.closest("[data-link]")?.getAttribute("data-link");
    if (linkKey) return linkMenu(event.clientX, event.clientY, linkKey);
    const onBar = target.closest("[data-task]")?.getAttribute("data-task");
    const taskId = onBar ?? rowAt(geo, local(event).y);
    if (taskId) taskMenu(event.clientX, event.clientY, taskId, !!onBar);
    else emptyMenu(event.clientX, event.clientY);
  });

  chart.addEventListener("dblclick", (event) => {
    const target = event.target as Element;
    const linkHit = target.closest("[data-link]");
    if (linkHit) {
      linkDialog(linkHit.getAttribute("data-link")!);
      return;
    }
    const taskId = target.getAttribute("data-task") ?? rowAt(geo, local(event).y);
    if (!taskId) return;
    state.plan.details = true;
    state.plan.selection = [taskId];
    paint("planner");
    document.getElementById("pl-d-name")?.focus();
  });

  chart.addEventListener("mousemove", (event) => {
    if (event.buttons) return;
    const target = event.target as Element;
    const taskId = target.getAttribute("data-task");
    // A resize cursor over a bar's left end, which drags the start.
    const first = taskId && target.getAttribute("data-part") === "bar" ? svg.querySelector<SVGRectElement>(`.ng-bar[data-task="${CSS.escape(taskId)}"]`) : null;
    chart.classList.toggle("pl-chart--begin", !!first && atLeftEnd(first, local(event).x));
    const linkKey = target.closest("[data-link]")?.getAttribute("data-link");
    if (linkKey) {
      const [from, to] = linkKey.split(">");
      const a = project.tasks.findIndex((entry) => entry.id === from);
      const b = project.tasks.findIndex((entry) => entry.id === to);
      const found = project.tasks[b]?.links.find((entry) => entry.taskId === from);
      if (found) {
        tip(event, `${LINK_TYPE_LABEL[found.type]}${found.lag ? `, lag ${found.lag}d` : ""}\n${a + 1} ${project.tasks[a]!.name} → ${b + 1} ${project.tasks[b]!.name}\nClick to pick, double-click to edit`);
      }
      return;
    }
    if (!taskId) {
      hideTip();
      return;
    }
    const index = project.tasks.findIndex((entry) => entry.id === taskId);
    const task = project.tasks[index];
    if (!task) return;
    const { info } = planSchedule(project);
    const entry = info[index]!;
    const resources = formatResources(project, task);
    tip(
      event,
      `${index + 1}  ${task.name || "(unnamed)"}\n` +
        `${formatDate(isoDate(entry.start), true)} → ${formatDate(isoDate(entry.finish), true)} · ${task.milestone ? "milestone" : `${task.duration}d`}\n` +
        `${task.percent}% done · ${entry.critical ? "critical" : `slack ${durationLabel(Number.isFinite(entry.slack) ? entry.slack : 0, project.calendar.hoursPerDay)}`}` +
        (task.mode === "manual" ? " · manual" : "") +
        (task.deadline ? `\nDeadline ${formatDate(task.deadline, true)}${entry.late ? " — missed" : ""}` : "") +
        (resources ? `\n${resources}` : ""),
    );
  });
  chart.addEventListener("mouseleave", () => hideTip());
}
