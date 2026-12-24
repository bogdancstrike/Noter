/**
 * What is worked out from a plan, kept while the plan stays as it is: its
 * schedule, who is over-booked, its chart. The planner draws itself again
 * for every pick, filter and fold; none of those is a reason to schedule
 * three thousand tasks again.
 *
 * Only the plan open in the planner is kept, by the note's revision,
 * which every change to a note moves on (`document.revision`): a plan
 * drawn elsewhere (print, another note, a trial copy) is always worked
 * out. What is kept goes with the plan object, or with the next revision.
 * DOM-free.
 */
import type { Project } from "../../shared/types";
import { schedule, type ScheduleResult } from "./project";

interface Kept {
  revision: string;
  values: Map<string, { stamp: string; value: unknown }>;
}

const kept = new WeakMap<Project, Kept>();

/** The open plan's revision, or null for any other plan. Set by the bridge. */
let revisionOf: (project: Project) => string | null = () => null;

export function setPlanRevision(source: (project: Project) => string | null): void {
  revisionOf = source;
}

/** What changes with every change to the open plan; null for any other plan. */
export function planRevision(project: Project): string | null {
  return revisionOf(project);
}

/**
 * `make()`, or what it gave last for this plan at this revision. `stamp`
 * is what else the value depends on (a zoom, the folds): one value is
 * kept a `name`, the last one asked for.
 */
export function perRevision<T>(project: Project, name: string, make: () => T, stamp = ""): T {
  const revision = revisionOf(project);
  if (revision === null) return make();
  let entry = kept.get(project);
  if (entry?.revision !== revision) kept.set(project, (entry = { revision, values: new Map() }));
  const found = entry.values.get(name);
  if (found?.stamp === stamp) return found.value as T;
  const value = make();
  entry.values.set(name, { stamp, value });
  return value;
}

/** The plan's dates as `schedule(project, false)` gives them, for drawing: not to be changed. */
export function planSchedule(project: Project): ScheduleResult {
  return perRevision(project, "schedule", () => schedule(project, false));
}
