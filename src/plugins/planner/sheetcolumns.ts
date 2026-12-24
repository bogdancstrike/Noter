import { columnMenu } from "./plannermenus";
import { h, paint, state, whileHere } from "./bridge";
import type { TaskField } from "./plannerops";

/** The columns of the task sheet: which are on show, how wide, and their headings. */

export interface Column {
  field: TaskField | "id" | "mode" | "wbs";
  label: string;
  width: number;
  align?: "right";
}

export const COLUMNS: Column[] = [
  { field: "id", label: "", width: 36, align: "right" },
  { field: "mode", label: "", width: 24 },
  { field: "name", label: "Task Name", width: 250 },
  { field: "duration", label: "Duration", width: 70, align: "right" },
  { field: "start", label: "Start", width: 128 },
  { field: "finish", label: "Finish", width: 128 },
  { field: "predecessors", label: "Predecessors", width: 100 },
  { field: "resources", label: "Resource Names", width: 130 },
  { field: "percent", label: "% Done", width: 62, align: "right" },
];

/**
 * Columns hidden from the task sheet (from a heading's right-click menu).
 * A preference of the person, not of the plan, so it is kept in the
 * view's storage rather than the file; Task Name always shows.
 */
const HIDDEN_KEY = "noter.planner.hiddenColumns";
let hiddenColumns: Set<string> = (() => {
  try {
    const saved = JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? "[]");
    return new Set(Array.isArray(saved) ? saved.filter((entry): entry is string => typeof entry === "string" && entry !== "name") : []);
  } catch {
    return new Set<string>();
  }
})();

/** Changes with the choice of columns. */
export const hiddenKey = (): string => [...hiddenColumns].sort().join();

export function columnShown(field: Column["field"]): boolean {
  return !hiddenColumns.has(field);
}

function saveHidden(): void {
  try {
    localStorage.setItem(HIDDEN_KEY, JSON.stringify([...hiddenColumns]));
  } catch {
    // Storage full or off: the choice lasts until the window closes.
  }
  paint("planner");
}

/** Shows or hides a column of the task sheet; Task Name stays. */
export function toggleColumn(field: Column["field"]): void {
  if (field === "name") return;
  if (hiddenColumns.has(field)) hiddenColumns.delete(field);
  else hiddenColumns.add(field);
  saveHidden();
}

export function showAllColumns(): void {
  hiddenColumns = new Set();
  saveHidden();
}

/** The columns the sheet shows, in order. */
export function shownColumns(): Column[] {
  return COLUMNS.filter((column) => columnShown(column.field));
}

export function sheetWidth(): number {
  return shownColumns().reduce((total, column) => total + column.width, 0);
}

/** What a screen reader calls the columns with no visible heading. */
const COLUMN_NAME: Partial<Record<Column["field"], string>> = { id: "Row", mode: "Indicators" };

export function sheetHead(): HTMLElement {
  return h(
    "div.pl-row.pl-row--head",
    { role: "row", "aria-rowindex": "1", style: { width: `${sheetWidth()}px` } },
    ...shownColumns().map((column) => {
      const cell = h("div.pl-cell", {
        role: "columnheader",
        text: column.label,
        title: "Right-click to sort, hide or choose columns",
        "aria-label": column.label ? null : COLUMN_NAME[column.field] ?? null,
        style: { width: `${column.width}px`, textAlign: column.align ?? "left" },
        dataset: { field: column.field },
      });
      cell.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        columnMenu(event.clientX, event.clientY, column.field);
      });
      return cell;
    }),
  );
}

/**
 * The sheet's width beside the chart: what the splitter was dragged to,
 * but never more than two thirds of the planner, so a narrow planner
 * (a small window, the Pages sidebar open) still shows some chart.
 */
export function sheetColumns(): string {
  return `min(${state.plan.gridWidth}px, 66%) 6px minmax(0, 1fr)`;
}

/** Where the names start in a row. */
export function nameLeft(): number {
  let left = 0;
  for (const column of shownColumns()) {
    if (column.field === "name") break;
    left += column.width;
  }
  return left;
}

/** Drags the splitter between the sheet and the chart. */
export function startSplit(event: MouseEvent, splitter: HTMLElement): void {
  event.preventDefault();
  const main = splitter.closest<HTMLElement>(".pl-main")!;
  const startX = event.clientX;
  // From the width as shown, which the cap in `sheetColumns` may have narrowed.
  const startW = main.querySelector<HTMLElement>(".pl-gbody")?.getBoundingClientRect().width ?? state.plan.gridWidth;
  const move = (moveEvent: MouseEvent) => {
    state.plan.gridWidth = Math.max(140, Math.min(sheetWidth() + 2, startW + moveEvent.clientX - startX));
    main.style.gridTemplateColumns = sheetColumns();
  };
  const up = () => {
    here();
    window.removeEventListener("mousemove", move);
    window.removeEventListener("mouseup", up);
  };
  const here = whileHere(up);
  window.addEventListener("mousemove", move);
  window.addEventListener("mouseup", up);
}
