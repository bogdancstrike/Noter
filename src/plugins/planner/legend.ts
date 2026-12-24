import { phaseColour, phaseOf } from "./gantt";
import { revealTask } from "./reveal";
import { h } from "./bridge";
import type { Project } from "../../shared/types";

/** Phases named before the rest wait behind "+N more". */
export const LEGEND_SHOWN = 16;

/**
 * The plan's phases, each a button that scrolls to it. A long list opens
 * on asking and scrolls in its own few lines (planner.css), so the rows
 * below always have their room.
 */
export function legend(project: Project): HTMLElement | null {
  const phases = phaseOf(project);
  const items = project.tasks.flatMap((task, i) => (task.level === 1 ? [{ task, colour: task.color || phaseColour(phases[i]!) }] : []));
  if (items.length < 2) return null;
  const item = ({ task, colour }: (typeof items)[number]) =>
    h("button.pl-legend__item", { type: "button", title: `Go to ${task.name}`, onClick: () => revealTask(task.id) }, h("i", { style: { background: colour } }), task.name || "(unnamed)");
  const rest = items.slice(LEGEND_SHOWN);
  const box = h("div.pl-legend", {}, ...items.slice(0, LEGEND_SHOWN).map(item));
  if (rest.length) {
    const more = h("button.pl-legend__item.pl-legend__more", {
      type: "button",
      id: "pl-legend-more",
      text: `+${rest.length} more`,
      title: "Show every phase",
      onClick: () => {
        const added = rest.map(item);
        more.replaceWith(...added);
        added[0]!.focus();
      },
    });
    box.appendChild(more);
  }
  return box;
}
