import { renderGantt } from "./gantt";
import { calendarMonth, renderCalendar, renderNetwork, renderTimeline } from "./planviews";
import { todayIso } from "./project";
import type { Project } from "../../shared/types";
import { renderUsage } from "./usage";

/**
 * Every view of a plan as one SVG picture, for the PNG and SVG exports.
 * The Gantt chart is the whole plan in one drawing (not paged as in
 * print), as it is shown: its zoom, columns, folding, critical path,
 * links and baseline, and the planner's filter when one is given.
 */

export type PlanView = "gantt" | "timeline" | "network" | "calendar" | "usage";

export const PLAN_VIEWS: PlanView[] = ["gantt", "timeline", "network", "calendar", "usage"];

export const PLAN_VIEW_LABEL: Record<PlanView, string> = {
  gantt: "Gantt chart",
  timeline: "Timeline",
  network: "Network diagram",
  calendar: "Calendar month",
  usage: "Resource usage",
};

export interface PictureOptions {
  /** The planner's filter, so the picture is what is on screen. */
  filter?: string;
  /** The month for the calendar, "YYYY-MM"; the plan's current one otherwise. */
  month?: string | null;
}

export function planPicture(project: Project, view: PlanView, options: PictureOptions = {}): string {
  switch (view) {
    case "gantt":
      return renderGantt(project, { filter: options.filter }).svg;
    case "timeline":
      return renderTimeline(project).svg;
    case "network":
      return renderNetwork(project, { critical: project.view.critical }).svg;
    case "calendar":
      return renderCalendar(project, options.month ?? calendarMonth(project, project.statusDate ?? todayIso()), { today: project.statusDate }).svg;
    case "usage":
      return renderUsage(project, project.view.scale).svg;
  }
}
