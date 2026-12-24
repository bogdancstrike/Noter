import type { TaskPlacement } from "./projecttree";
import { plan } from "./plannerops";
import { nameLeft } from "./sheetcolumns";
import { ROW } from "./sheetrows";
import { h } from "./bridge";
import type { ProjectTask } from "../../shared/types";

/** Where dragged rows would land in the task sheet, and the line or box that shows it (plannerdrag.ts). */

const ROW_INDENT = 14;

export interface Drop {
  targetId: string;
  placement: TaskPlacement;
  ok: boolean;
}

export const nameOf = (id: string): string => plan()?.tasks.find((task) => task.id === id)?.name || "(unnamed)";

/** What the pill and the live region say about a drop. */
export function dropText(drop: Drop): string {
  if (!drop.ok) return "Can't go here";
  const name = nameOf(drop.targetId);
  return drop.placement === "inside" ? `Into “${name}”` : drop.placement === "before" ? `Before “${name}”` : `After “${name}”`;
}

/** The rows being dragged, subtasks and all: they fade, the ones that scroll into view too. */
let dragged: ReadonlySet<string> = new Set();

export const isDragged = (id: string): boolean => dragged.has(id);

export function fade(ids: ReadonlySet<string>): void {
  dragged = ids;
  for (const row of document.querySelectorAll<HTMLElement>("#pl-grid .pl-row[data-task]")) row.classList.toggle("pl-row--dragged", ids.has(row.dataset.task!));
}

/** The row, and the part of it, `y` rows down the sheet. */
export function dropSpot(rows: ProjectTask[], y: number): { at: number; placement: TaskPlacement } {
  const index = Math.floor(y);
  // Below the last row: after the last top-level task.
  if (index >= rows.length) return { at: Math.max(0, rows.findLastIndex((task) => task.level === 1)), placement: "after" };
  const at = Math.max(0, index);
  const fraction = index < 0 ? 0 : y - index;
  const placement = fraction < 0.28 ? "before" : fraction > 0.72 ? "after" : "inside";
  // The bottom of an open summary: first under it, where the line shows.
  if (placement === "after" && (rows[at + 1]?.level ?? 0) > rows[at]!.level) return { at: at + 1, placement: "before" };
  return { at, placement };
}

/** The line (before, after) or the box (inside), with its pill. */
export class DropMarker {
  private el: HTMLElement | null = null;

  hide(): void {
    this.el?.remove();
    this.el = null;
  }

  show(gbody: HTMLElement, sheet: HTMLElement, rows: ProjectTask[], row: number, drop: Drop): void {
    const el = this.in(sheet);
    const { level } = rows[row]!;
    const inside = drop.placement === "inside";
    // "After" a summary lands after its subtree: the line goes under its last row showing.
    let end = row + 1;
    if (drop.placement === "after") while (end < rows.length && rows[end]!.level > level) end += 1;
    const left = nameLeft() + (inside ? 2 : 8) + (level - 1) * ROW_INDENT;
    const right = gbody.scrollLeft + gbody.clientWidth - 8;
    el.className = `tree-drop pl-drop tree-drop--${inside ? "box" : "line"}${drop.ok ? "" : " tree-drop--no"}`;
    el.style.top = `${inside ? row * ROW : (drop.placement === "before" ? row : end) * ROW - 1}px`;
    el.style.height = `${inside ? ROW : 2}px`;
    el.style.left = `${left}px`;
    el.style.width = `${Math.max(80, right - left)}px`;
    el.firstElementChild!.textContent = dropText(drop);
  }

  /** The marker, made again whenever a repaint (a summary unfolding) replaced the sheet. */
  private in(sheet: HTMLElement): HTMLElement {
    if (this.el?.parentElement === sheet) return this.el;
    this.hide();
    const el = h("div.tree-drop.pl-drop", { "aria-hidden": "true" }, h("span.tree-drop__label"));
    sheet.appendChild(el);
    el.style.transition = "none";
    requestAnimationFrame(() => (el.style.transition = ""));
    return (this.el = el);
  }
}
