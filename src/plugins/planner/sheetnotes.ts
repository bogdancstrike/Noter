import { addAndName } from "./celledit";
import { icon, tool } from "./controls";
import { stoppedText } from "./limits";
import { planSchedule } from "./plancache";
import { revealTask } from "./reveal";
import { h, paint, state } from "./bridge";
import type { Project } from "../../shared/types";

/** What the chart view says beside its rows: that there are none, or that some are stopped at the last date. */

/** The warning over a plan whose tasks would run past the dates a plan can hold: they are shown stopped there. */
export function stoppedNote(project: Project): HTMLElement | null {
  const { stopped } = planSchedule(project);
  if (!stopped.length) return null;
  return h(
    "p.pl-stopped",
    { role: "status" },
    h("span", { html: icon("lucide:triangle-alert", 13) }),
    h("span", { text: stoppedText(stopped.length) }),
    h("button.pl-linkish", { type: "button", id: "pl-stopped-go", text: "Show the first", onClick: () => revealTask(stopped[0]!) }),
  );
}

/**
 * What the sheet shows with no rows: with a filter on, that nothing
 * matched and a way out; on a new plan, the one thing to do next.
 */
export function emptyState(): HTMLElement {
  if (state.plan.filter) {
    return h(
      "div.pl-emptystate",
      {},
      h(
        "div.pl-emptystate__card",
        { role: "status" },
        h("span.pl-emptystate__icon", { html: icon("lucide:search", 22) }),
        h("strong", { text: `No task matches “${state.plan.filter}”` }),
        h("p", { text: "The filter looks at task names and WBS codes." }),
        tool({
          id: "pl-empty-clear",
          icon: "lucide:x",
          label: "Clear the filter",
          keep: true,
          run: () => {
            state.plan.filter = "";
            paint("planner");
          },
        }),
      ),
    );
  }
  return h(
    "div.pl-emptystate",
    {},
    h(
      "div.pl-emptystate__card",
      {},
      h("span.pl-emptystate__icon", { html: icon("lucide:list-todo", 22) }),
      h("strong", { text: "This plan has no tasks yet" }),
      h("p", { text: "Add the first one and give it a name; the chart draws itself as you go." }),
      h(
        "div.pl-emptystate__actions",
        {},
        tool({ id: "pl-empty-task", icon: "lucide:plus", label: "Add the first task", keys: "Insert", keep: true, variant: "accent", run: () => addAndName(false) }),
        tool({ id: "pl-empty-milestone", icon: "lucide:diamond", label: "Add a milestone", keys: "Shift Insert", keep: true, run: () => addAndName(true) }),
      ),
    ),
  );
}
