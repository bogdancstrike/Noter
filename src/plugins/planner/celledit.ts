import { dayRules } from "./datecal";
import { sayProblem } from "./datefield";
import { editValue } from "./cellvalues";
import { dateProblem } from "./limits";
import { addTask, plan, select as pick, setField, type TaskField } from "./plannerops";
import { calendarOf, clockText, offsetToMinutes } from "./project";
import { COLUMNS, shownColumns } from "./sheetcolumns";
import { closeDatePicker, focusDatePicker, h, openDatePicker, paint, planKey, state } from "./bridge";
import type { Project, ProjectTask } from "../../shared/types";
import { shownRows } from "./shownrows";

/** Typing into a cell of the sheet: one at a time, taken by Enter, Tab or leaving it. */

export interface CellEdit {
  taskId: string;
  field: TaskField;
  seed?: string;
  /** Not drawn yet. */
  fresh: boolean;
  /** The plan it is in. */
  on: string;
  /** Takes the text, as leaving the cell does. */
  finish?: () => void;
  /** Takes the text and leaves the cell open, for a save: what is typed goes on where it was. */
  take?: () => void;
  /** The text last taken that way. */
  taken?: string;
}

let editing: CellEdit | null = null;

/** The cell being typed into. */
export const cellEdit = (): CellEdit | null => editing;

/** Nothing is being typed into any more: the plan it was in is not in front, or its row is not on show. */
export function dropCellEdit(): void {
  editing = null;
}

export function startEdit(taskId: string, field: TaskField, seed?: string): void {
  editing = { taskId, field, seed, fresh: true, on: planKey() };
  state.plan.selection = [taskId];
  paint("planner");
}

/** A new task under the picked one (or at the end), with its name ready to type over. */
export function addAndName(milestone: boolean): void {
  // The new row has to be on show to be named: no filter knows its name yet.
  state.plan.filter = "";
  const id = addTask(milestone);
  if (id) startEdit(id, "name");
}

/** The cells Tab walks: the columns on show that can be typed into. */
const editOrder = () => shownColumns().map((column) => column.field).filter((field): field is TaskField => field !== "id" && field !== "mode" && field !== "wbs");

export function editBox(project: Project, task: ProjectTask, field: TaskField): HTMLInputElement {
  const seeded = editing?.seed;
  const column = COLUMNS.find((entry) => entry.field === field);
  const input = h("input.pl-cell__edit", {
    id: `pl-edit-${task.id}-${field}`,
    "aria-label": `${column?.label || field} of ${task.name || "the task"}${field === "start" || field === "finish" ? " (Alt \u2193 opens the calendar)" : ""}`,
    value: seeded ?? editValue(project, task, field),
    placeholder: field === "start" || field === "finish" ? "2026-10-19" : field === "predecessors" ? "3, 5SS+2d" : "",
  }) as HTMLInputElement;
  let settled = false;
  const edit = editing;
  const isNew = (value: string) => value !== edit?.taken && value !== editValue(project, task, field);
  const isDate = field === "start" || field === "finish";
  const finish = (save: boolean, next?: TaskField | "down" | "up") => {
    if (settled) return;
    settled = true;
    const value = input.value;
    const problem = save && next && isDate ? dateProblem(value) : null;
    if (problem) {
      // Said at the cell, which stays open to put it right.
      settled = false;
      sayProblem(input, problem);
      return;
    }
    editing = null;
    closeDatePicker();
    if (save && isNew(value)) setField(task.id, field, value);
    else paint("planner");
    if (!next) return;
    if (next === "down" || next === "up") {
      const rows = shownRows(plan()!, state.plan.filter).ids;
      const at = rows.indexOf(task.id) + (next === "down" ? 1 : -1);
      if (rows[at]) pick(rows[at]!);
    } else startEdit(task.id, next);
  };
  if (edit) {
    edit.finish = () => finish(true);
    edit.take = () => {
      const { value } = input;
      if (settled || !isNew(value)) return;
      const before = { seed: edit.seed, taken: edit.taken };
      // The cell is drawn again with the text as typed ("Drawing up the "), not as kept.
      edit.seed = edit.taken = value;
      if (!setField(task.id, field, value)) Object.assign(edit, before);
    };
  }
  input.addEventListener("keydown", (event) => {
    // The app's own keys (Ctrl S, Ctrl Tab to the next note) are not the cell's.
    if ((event.ctrlKey || event.metaKey) && event.key !== "Enter") return;
    event.stopPropagation();
    // Alt ↓ goes into the calendar dropped beside a date cell, as in a combo box.
    if (event.key === "ArrowDown" && event.altKey && (field === "start" || field === "finish")) {
      event.preventDefault();
      focusDatePicker();
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      finish(true, event.shiftKey ? "up" : "down");
    } else if (event.key === "Escape") {
      event.preventDefault();
      finish(false);
    } else if (event.key === "Tab") {
      event.preventDefault();
      const order = editOrder();
      const at = order.indexOf(field) + (event.shiftKey ? -1 : 1);
      finish(true, order[Math.max(0, Math.min(order.length - 1, at))]);
    }
  });
  // A repaint takes the box away and fires blur on the way out; only a
  // person leaving the field should end the edit — and going into the
  // calendar beside it is not leaving.
  const left = () => {
    if (!input.isConnected || settled || document.activeElement === input) return;
    if ((document.activeElement as HTMLElement | null)?.closest(".dp")) return;
    finish(true);
  };
  input.addEventListener("blur", (event) => {
    // Straight to the sheet or the chart: taken at once, before what the press there does.
    if (input.isConnected && (event.relatedTarget as Element | null)?.id === "pl-grid") finish(true);
    else setTimeout(left);
  });
  input.addEventListener("click", (event) => event.stopPropagation());

  // Start and finish drop a calendar down, the way Project's date cells do.
  if (field === "start" || field === "finish") {
    const end = field === "finish";
    const calendar = calendarOf(project, task);
    const offset = end ? task.finishOffset : task.startOffset;
    const plain = end ? offset >= 1 - 1e-9 : offset <= 1e-9;
    requestAnimationFrame(() => {
      if (!input.isConnected || settled) return;
      openDatePicker(input, {
        value: end ? task.finish : task.start,
        minutes: plain ? null : offsetToMinutes(offset, calendar.hoursPerDay, end),
        withTime: project.scheduler !== "days",
        end,
        calendar: dayRules(calendar),
        today: project.statusDate,
        onPick: (date, minutes) => {
          settled = true;
          editing = null;
          // The picked day's button is gone with the picker: the sheet keeps the focus.
          document.getElementById("pl-grid")?.focus({ preventScroll: true });
          setField(task.id, field, minutes === null ? date : `${date} ${clockText(minutes)}`);
        },
      });
    });
  }
  return input;
}
