import { addAndName, cellEdit, startEdit } from "./celledit";
import { icon } from "./controls";
import { isDragged } from "./droptarget";
import { startRowDrag } from "./plannerdrag";
import { taskMenu } from "./plannermenus";
import type { TaskField } from "./plannerops";
import type { TaskInfo } from "./project";
import type { RowWindow } from "./rowwindow";
import { sheetCell } from "./sheetcells";
import { sheetWidth, shownColumns, type Column } from "./sheetcolumns";
import type { ShownRows } from "./shownrows";
import { overallocatedTasks } from "./usage";
import { h, state } from "./bridge";
import type { Project } from "../../shared/types";

/** A row's height, in the sheet and in the chart beside it. */
export const ROW = 26;

/** Room under the last row, in the sheet as in the chart (planner.css `.pl-chart`), so both scroll as far. */
const FOOT = 49;

export interface PickedRows {
  picked: ReadonlySet<string>;
  /** The tasks linked to the first one picked. */
  related: ReadonlySet<string>;
}

interface Row {
  el: HTMLElement;
  /** The column being typed into when it was built, or none. */
  typing: string;
}

/**
 * The rows of the task sheet that are in view, kept in step with what is
 * picked and what is typed into. A pick changes the look of the rows it
 * concerns; a row is built again only to type into it, or after.
 */
export class SheetRows {
  readonly el: HTMLElement;
  private readonly drawn = new Map<string, Row>();
  private readonly busy: Map<string, string[]>;

  constructor(
    private readonly project: Project,
    private readonly rows: ShownRows,
    private readonly info: TaskInfo[],
  ) {
    this.busy = overallocatedTasks(project);
    this.el = h("div.pl-sheet", { role: "none", style: { width: `${sheetWidth()}px`, height: `${rows.ids.length * ROW + FOOT}px` } });
    if (rows.ids.length && !state.plan.filter) this.el.appendChild(addRow(rows.ids.length * ROW));
    this.listen();
  }

  /** Draws the rows of the window, and the picked one wherever it is: the keyboard is on it. */
  draw([from, to]: RowWindow, look: PickedRows): void {
    const wanted = new Set(this.rows.ids.slice(from, to));
    for (const id of [state.plan.selection[0], cellEdit()?.taskId]) if (id && this.rows.at.has(id)) wanted.add(id);
    for (const [id, row] of this.drawn) {
      if (wanted.has(id) && row.typing === typingIn(id)) continue;
      row.el.remove();
      this.drawn.delete(id);
    }
    // In the order of the plan, moving none that is there already: that would take the focus from its cell.
    let next = this.el.firstChild;
    for (const at of [...wanted].map((id) => this.rows.at.get(id)!).sort((a, b) => a - b)) {
      const id = this.rows.ids[at]!;
      const row = this.drawn.get(id) ?? this.build(id, at);
      if (row.el === next) next = next.nextSibling;
      else this.el.insertBefore(row.el, next);
      this.dress(row.el, id, look);
    }
  }

  private dress(el: HTMLElement, id: string, { picked, related }: PickedRows): void {
    const on = picked.has(id);
    if (el.getAttribute("aria-selected") !== String(on)) el.setAttribute("aria-selected", String(on));
    for (const [name, wanted] of [["pl-row--on", on], ["pl-row--related", related.has(id)], ["pl-row--dragged", isDragged(id)]] as const) {
      if (el.classList.contains(name) !== wanted) el.classList.toggle(name, wanted);
    }
  }

  private build(id: string, at: number): Row {
    const { project } = this;
    const index = this.rows.tasks[at]!;
    const task = project.tasks[index]!;
    const entry = this.info[index]!;
    const el = h("div.pl-row", {
      id: `pl-row-${id}`,
      role: "row",
      "aria-rowindex": String(at + 2),
      "aria-level": String(task.level),
      "aria-selected": "false",
      "aria-expanded": entry.summary ? String(!project.view.collapsed.includes(id)) : null,
      class: [
        at % 2 ? "pl-row--odd" : "",
        entry.summary ? "pl-row--summary" : "",
        task.level === 1 && entry.summary ? "pl-row--phase" : "",
        project.view.critical && entry.critical ? "pl-row--critical" : "",
      ].filter(Boolean).join(" "),
      style: { top: `${at * ROW}px` },
      dataset: { task: id },
    }, ...shownColumns().map((column) => sheetCell(project, index, entry, column, this.busy.get(id))));
    const row = { el, typing: typingIn(id) };
    this.drawn.set(id, row);
    return row;
  }

  /** One listener of each kind for all the rows, whichever are there. */
  private listen(): void {
    const taskAt = (event: Event) => (event.target as HTMLElement).closest<HTMLElement>(".pl-row[data-task]")?.dataset.task;
    // Two quick presses in one place are a double click only on one row: the sheet may have scrolled between them.
    let pressed: string | undefined;
    let onOne = true;
    // A press picks the row when let go where it was, and drags it once
    // moved: before, after or into another task (plannerdrag.ts).
    this.el.addEventListener("pointerdown", (event) => {
      const target = event.target as HTMLElement;
      const id = taskAt(event);
      onOne = event.detail < 2 || id === pressed;
      pressed = id;
      if (!id || target.closest(".pl-cell__edit, .pl-caret") || cellEdit() || (event.detail > 1 && onOne)) return;
      startRowDrag(event, id, !!target.closest(".pl-grip"));
    });
    this.el.addEventListener("contextmenu", (event) => {
      const id = taskAt(event);
      if (!id) return;
      event.preventDefault();
      event.stopPropagation();
      taskMenu(event.clientX, event.clientY, id);
    });
    this.el.addEventListener("dblclick", (event) => {
      const id = taskAt(event);
      const field = (event.target as HTMLElement).closest<HTMLElement>("[data-field]")?.dataset.field as Column["field"] | undefined;
      if (!id || !onOne || !field || field === "id" || field === "mode" || field === "wbs") return;
      startEdit(id, field as TaskField);
    });
  }
}

const typingIn = (id: string): string => (cellEdit()?.taskId === id ? cellEdit()!.field : "");

/**
 * A last, ghost row that adds a task at the end of the plan: where the
 * eye goes looking for the next line, as in a spreadsheet. For the
 * pointer; the keyboard has Insert.
 */
function addRow(top: number): HTMLElement {
  const button = h("button.pl-addrow", {
    type: "button",
    tabindex: "-1",
    "aria-hidden": "true",
    title: "Add a task at the end of the plan",
    html: `${icon("lucide:plus", 13)}<span>Add task</span>`,
  });
  button.addEventListener("mousedown", (event) => event.stopPropagation());
  button.addEventListener("click", () => {
    state.plan.selection = [];
    addAndName(false);
  });
  return h("div.pl-row.pl-row--add", { role: "none", style: { top: `${top}px` } }, button);
}
