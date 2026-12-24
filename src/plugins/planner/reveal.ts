import { reducedMotion } from "./controls";
import { ganttStage, syncScroll } from "./ganttview";
import { planSchedule } from "./plancache";
import { plan } from "./plannerops";
import { isIsoDate, dayNumber, outline, todayIso } from "./project";
import { ROW } from "./sheetrows";
import { paint, state } from "./bridge";
import type { Project } from "../../shared/types";

/** Bringing a task, a row or a day into view. */

/** The plan's status date, or today. */
export function statusDay(project: Project): number {
  return dayNumber(project.statusDate && isIsoDate(project.statusDate) ? project.statusDate : todayIso());
}

const glide = () => (reducedMotion() ? "auto" : "smooth") as ScrollBehavior;

/** Scrolls the chart to today (the plan's status date, when it has one). */
export function scrollToToday(): void {
  const project = plan();
  if (project) scrollToDay(statusDay(project));
}

/** Shows the task form under the chart for one task, and puts the focus in its name. */
export function openDetails(taskId: string): void {
  state.plan.details = true;
  state.plan.selection = [taskId];
  paint("planner");
  document.getElementById("pl-d-name")?.focus();
}

export function scrollToDay(day: number): void {
  const stage = ganttStage();
  if (!stage) return;
  const { cbody, chart: { geometry } } = stage;
  cbody.scrollTo({ left: Math.max(0, (day - geometry.d0) * geometry.ppd - cbody.clientWidth / 3), behavior: glide() });
}

/** Scrolls the sheet and chart so a task is in view, opening its summaries. */
export function revealTask(id: string): void {
  const project = plan();
  if (!project) return;
  const out = outline(project.tasks);
  const at = project.tasks.findIndex((task) => task.id === id);
  if (at < 0) return;
  const shut = new Set(project.view.collapsed);
  for (let p = out.parent[at]!; p >= 0; p = out.parent[p]!) shut.delete(project.tasks[p]!.id);
  if (shut.size < project.view.collapsed.length) project.view.collapsed = [...shut];
  state.plan.tab = "gantt";
  state.plan.selection = [id];
  paint("planner");
  const stage = ganttStage();
  const row = stage?.rows.at.get(id);
  if (!stage || row === undefined) return;
  const { cbody, chart: { geometry } } = stage;
  const { info } = planSchedule(project);
  cbody.scrollTo({
    top: Math.max(0, row * ROW - cbody.clientHeight / 3),
    left: Math.max(0, (info[at]!.start - geometry.d0) * geometry.ppd - 60),
    behavior: glide(),
  });
}

/** Scrolls just enough to bring a row into view. */
export function revealRow(id: string): void {
  const stage = ganttStage();
  const row = stage?.rows.at.get(id);
  if (!stage || row === undefined) return;
  const { cbody } = stage;
  const top = row * ROW;
  const was = cbody.scrollTop;
  if (top < was) cbody.scrollTop = top;
  else if (top + ROW > was + cbody.clientHeight - 16) cbody.scrollTop = top + ROW - cbody.clientHeight + 16;
  if (cbody.scrollTop !== was) syncScroll();
}
