import { cellText } from "./cellvalues";
import { cellEdit, editBox } from "./celledit";
import { icon } from "./controls";
import { toggleCollapse, type TaskField } from "./plannerops";
import { formatDate, recurrenceText, type TaskInfo } from "./project";
import type { Column } from "./sheetcolumns";
import { h } from "./bridge";
import type { Project, ProjectTask } from "../../shared/types";

/** One cell of the task sheet. */

/** The indicator column's icon and what it means, worst news first. */
function indicator(task: ProjectTask, entry: TaskInfo, busy: string[] | undefined): { icon: string; text: string; kind: string } | null {
  // A missed deadline outranks the mode: it is what needs looking at.
  if (entry.late) {
    return {
      icon: "lucide:triangle-alert",
      text: entry.summary ? "A task in here finishes after its deadline" : `Finishes after its deadline (${formatDate(task.deadline ?? "", true)})`,
      kind: "late",
    };
  }
  if (busy) {
    return {
      icon: "lucide:circle-alert",
      text: `Over-allocated: ${busy.join(", ")} ${busy.length === 1 ? "has" : "have"} more work than time while this runs. See the Usage tab.`,
      kind: "busy",
    };
  }
  if (task.recurrence) return { icon: "lucide:repeat", text: `Recurring: ${recurrenceText(task.recurrence)}`, kind: "info" };
  if (task.mode === "manual") return { icon: "lucide:map-pin", text: "Manually scheduled: keeps its dates", kind: "info" };
  return null;
}

/** The name cell: indented to its level, a caret on a summary, a diamond on a milestone. */
function nameCell(cell: HTMLElement, project: Project, task: ProjectTask, entry: TaskInfo): void {
  cell.style.paddingLeft = `${6 + (task.level - 1) * 14}px`;
  if (entry.summary) {
    const shut = project.view.collapsed.includes(task.id);
    // The row says expanded or not to a screen reader, and Alt ← / → fold
    // it from the keyboard: the caret is for the pointer only.
    const caret = h("button.pl-caret", {
      type: "button",
      tabindex: "-1",
      "aria-hidden": "true",
      class: shut ? "pl-caret--shut" : "",
      html: icon("lucide:arrow-down", 11),
      title: shut ? "Show its tasks (Alt →)" : "Fold its tasks (Alt ←)",
    });
    caret.addEventListener("click", (event) => {
      event.stopPropagation();
      toggleCollapse(task.id);
    });
    cell.appendChild(caret);
  } else cell.appendChild(h("span.pl-caret.pl-caret--none", { "aria-hidden": "true" }));
  cell.appendChild(h("span.pl-cell__text", { text: task.name || "(unnamed)", class: task.name ? "" : "pl-cell__text--empty" }));
  if (task.milestone && !entry.summary) cell.appendChild(h("span.pl-badge", { text: "◆", role: "img", "aria-label": "milestone", title: "Milestone" }));
}

/** The cell of a task (the `index`th of the plan) under `column`: its value, or the box it is typed into. */
export function sheetCell(project: Project, index: number, entry: TaskInfo, column: Column, busy: string[] | undefined): HTMLElement {
  const task = project.tasks[index]!;
  const cell = h("div.pl-cell", {
    role: "gridcell",
    style: { width: `${column.width}px`, textAlign: column.align ?? "left" },
    dataset: { field: column.field },
  });
  const editing = cellEdit();
  if (editing?.taskId === task.id && editing.field === column.field) {
    cell.appendChild(editBox(project, task, column.field as TaskField));
  } else if (column.field === "name") {
    nameCell(cell, project, task, entry);
  } else if (column.field === "mode") {
    const mark = indicator(task, entry, busy);
    cell.classList.add("pl-cell--mode");
    if (mark) {
      cell.innerHTML = icon(mark.icon, 13);
      cell.classList.add(`pl-cell--${mark.kind}`);
      cell.title = mark.text;
      cell.setAttribute("aria-label", mark.text);
    } else cell.title = "Auto scheduled";
  } else if (column.field === "id") {
    cell.append(h("span.pl-grip", { text: "⠿", "aria-hidden": "true" }), h("span", { text: String(index + 1) }));
    cell.classList.add("pl-cell--id");
    cell.title = "Drag to move the task and its subtasks: before, after, or onto another task to put it inside";
  } else {
    // In a span, so a value wider than its column ends in "…" (a flex
    // cell's bare text is cut off mid-letter); the whole value on hover.
    const text = cellText(project, task, column.field, index, entry);
    cell.appendChild(h("span.pl-cell__text", { text }));
    if (text) cell.title = text;
  }
  return cell;
}
