import { visibleTasks } from "./gantt";
import { perRevision } from "./plancache";
import type { Project } from "../../shared/types";

/** The rows of the planner's sheet and chart, top to bottom, whether in view or scrolled away. */
export interface ShownRows {
  /** The tasks, as indexes into the plan. */
  tasks: number[];
  ids: string[];
  /** The row of each task. */
  at: ReadonlyMap<string, number>;
}

export function shownRows(project: Project, filter: string): ShownRows {
  const stamp = JSON.stringify([filter, project.view.collapsed]);
  return perRevision(project, "rows", () => {
    const tasks = visibleTasks(project, { filter });
    const ids = tasks.map((i) => project.tasks[i]!.id);
    return { tasks, ids, at: new Map(ids.map((id, at) => [id, at])) };
  }, stamp);
}
