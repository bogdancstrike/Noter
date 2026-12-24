import { canPlaceTask, movingIds, type TaskPlacement } from "./projecttree";
import { announce, h } from "./bridge";
import { peekOpen, placeRows, plan, select as pick, selectRange } from "./plannerops";
import { nameLeft } from "./sheetcolumns";
import { ROW } from "./sheetrows";
import { shownRows } from "./shownrows";
import { state, whileHere } from "./bridge";
import type { ProjectTask } from "../../shared/types";

/**
 * Dragging rows in the planner's task sheet: the same language as the
 * Pages tree in the sidebar (`dnd.ts`), so moving a task feels like
 * moving a page.
 *
 * - The top quarter of a row puts the dragged tasks before it, the bottom
 *   quarter after it (after its whole subtree), the middle inside it as
 *   its last subtasks. The bottom of a summary that is open puts them
 *   first under it, where the line is drawn.
 * - A line at the depth they will take, or a box round the task they go
 *   into, glides from spot to spot; a pill says "Before “Design”" or
 *   "Into “Backend”", and turns red, "Can't go here", over the dragged
 *   tasks' own subtasks.
 * - The dragged rows fade, a ghost follows the pointer, the sheet
 *   scrolls by itself near its top and bottom, and holding over a folded
 *   summary unfolds it after a moment.
 * - Several picked rows move together; a summary takes its subtree.
 *
 * Pointer events throughout, not HTML5 drag and drop, which WebKitGTK
 * does unreliably. The drop is one `placeRows` (one undo step), and the
 * move is announced in a live region for screen readers.
 */

const ROW_INDENT = 14;
const EXPAND_DELAY = 650;

interface Drop {
  targetId: string;
  placement: TaskPlacement;
  ok: boolean;
}


/** The rows being dragged, subtasks and all: they fade, the ones that scroll into view too. */
let dragged: ReadonlySet<string> = new Set();

export const isDragged = (id: string): boolean => dragged.has(id);

function fade(ids: ReadonlySet<string>): void {
  dragged = ids;
  for (const row of document.querySelectorAll<HTMLElement>("#pl-grid .pl-row[data-task]")) row.classList.toggle("pl-row--dragged", ids.has(row.dataset.task!));
}

/** The press that began a drag has begun picking text too, which nothing else would let go of. */
const unpickText = () => window.getSelection()?.removeAllRanges();

const nameOf = (id: string) => plan()?.tasks.find((task) => task.id === id)?.name || "(unnamed)";

/** What the pill and the live region say about a drop. */
function dropText(drop: Drop): string {
  if (!drop.ok) return "Can't go here";
  const name = nameOf(drop.targetId);
  return drop.placement === "inside" ? `Into “${name}”` : drop.placement === "before" ? `Before “${name}”` : `After “${name}”`;
}

/**
 * Starts watching a press on a row. Let go without moving and it is a
 * click (pick, Ctrl to add, Shift for a run); moved past a few pixels
 * (fewer from the ⠿ handle) and it becomes a drag.
 */
export function startRowDrag(event: PointerEvent, id: string, fromHandle: boolean): void {
  if (event.button !== 0) return;
  const project = plan();
  if (!project) return;
  const startX = event.clientX;
  const startY = event.clientY;
  const threshold = fromHandle ? 2 : 5;
  const moving = state.plan.selection.includes(id) && state.plan.selection.length > 1 ? [...state.plan.selection] : [id];
  const inside = movingIds(project.tasks, moving);
  let live = false;
  let pointer = { x: startX, y: startY };
  let drop: Drop | null = null;
  let marker: HTMLElement | null = null;
  let label: HTMLElement | null = null;
  let ghost: HTMLElement | null = null;
  let scroller = 0;
  let expandTimer = 0;
  let expandFor = "";

  const grid = () => document.getElementById("pl-grid");

  /** The marker, made again whenever a repaint (a summary unfolding) replaced the sheet. */
  const markerIn = (sheet: HTMLElement): HTMLElement => {
    if (!marker || marker.parentElement !== sheet) {
      marker?.remove();
      label = h("span.tree-drop__label");
      marker = h("div.tree-drop.pl-drop", { "aria-hidden": "true" }, label);
      sheet.appendChild(marker);
      marker.style.transition = "none";
      requestAnimationFrame(() => marker && (marker.style.transition = ""));
    }
    return marker;
  };

  const hideMarker = () => {
    marker?.remove();
    marker = null;
    clearTimeout(expandTimer);
    expandFor = "";
  };

  /** Works out the drop under the pointer and draws it. */
  const place = () => {
    const gbody = grid()?.querySelector<HTMLElement>(".pl-gbody");
    const sheet = gbody?.querySelector<HTMLElement>(".pl-sheet");
    if (!gbody || !sheet) return;
    const current = plan();
    const shown = current && shownRows(current, state.plan.filter);
    if (!shown?.ids.length) return hideMarker();
    // From the plan, not from the page: only the rows in view are there.
    const rows = shown.tasks.map((i) => current!.tasks[i]!);
    const top = sheet.getBoundingClientRect().top;
    const index = Math.floor((pointer.y - top) / ROW);
    let at: number;
    let placement: TaskPlacement;
    if (index >= rows.length) {
      // Below the last row: after the last top-level task.
      at = Math.max(0, rows.findLastIndex((task) => task.level === 1));
      placement = "after";
    } else {
      at = Math.max(0, index);
      const fraction = index < 0 ? 0 : (pointer.y - top - index * ROW) / ROW;
      placement = fraction < 0.28 ? "before" : fraction > 0.72 ? "after" : "inside";
      // The bottom of an open summary: first under it, where the line shows.
      if (placement === "after" && (rows[at + 1]?.level ?? 0) > rows[at]!.level) {
        at += 1;
        placement = "before";
      }
    }
    const targetId = rows[at]!.id;
    if (moving.includes(targetId)) {
      // Over a dragged row itself: nowhere to go, nothing to say. Over
      // one of its subtasks the drop is refused, in red.
      drop = null;
      return hideMarker();
    }
    const ok = canPlaceTask(current!.tasks, moving, targetId);
    drop = { targetId, placement, ok };
    draw(gbody, sheet, rows, at, drop);

    // Holding over a folded summary unfolds it, so the drop can go deeper.
    if (placement === "inside" && ok && current!.view.collapsed.includes(targetId)) {
      if (expandFor !== targetId) {
        clearTimeout(expandTimer);
        expandFor = targetId;
        expandTimer = window.setTimeout(() => {
          peekOpen(targetId);
          place();
        }, EXPAND_DELAY);
      }
    } else if (expandFor && expandFor !== targetId) {
      clearTimeout(expandTimer);
      expandFor = "";
    }
  };

  /** The line (before, after) or the box (inside), with its pill. */
  const draw = (gbody: HTMLElement, sheet: HTMLElement, rows: ProjectTask[], row: number, at: Drop) => {
    const el = markerIn(sheet);
    const level = rows[row]!.level;
    const left0 = nameLeft();
    // "After" a summary lands after its subtree: the line goes under its last row showing.
    let end = row + 1;
    if (at.placement === "after") while (end < rows.length && rows[end]!.level > level) end += 1;
    const depth = level - 1 + (at.placement === "inside" ? 1 : 0);
    const right = gbody.scrollLeft + gbody.clientWidth - 8;
    el.className = `tree-drop pl-drop tree-drop--${at.placement === "inside" ? "box" : "line"}${at.ok ? "" : " tree-drop--no"}`;
    if (at.placement === "inside") {
      const left = left0 + 2 + (level - 1) * ROW_INDENT;
      el.style.top = `${row * ROW}px`;
      el.style.height = `${ROW}px`;
      el.style.left = `${left}px`;
      el.style.width = `${Math.max(80, right - left)}px`;
    } else {
      const left = left0 + 8 + depth * ROW_INDENT;
      const y = (at.placement === "before" ? row : end) * ROW;
      el.style.top = `${y - 1}px`;
      el.style.height = "2px";
      el.style.left = `${left}px`;
      el.style.width = `${Math.max(80, right - left)}px`;
    }
    label!.textContent = dropText(at);
  };

  // Near the top or bottom edge the sheet (and the chart with it) scrolls.
  const tick = () => {
    const gbody = grid()?.querySelector<HTMLElement>(".pl-gbody");
    const cbody = grid()?.querySelector<HTMLElement>(".pl-cbody");
    if (gbody && cbody) {
      const box = gbody.getBoundingClientRect();
      const edge = 32;
      const speed = pointer.y < box.top + edge ? -(box.top + edge - pointer.y) : pointer.y > box.bottom - edge ? pointer.y - (box.bottom - edge) : 0;
      if (speed) {
        cbody.scrollTop += Math.max(-24, Math.min(24, speed / 2));
        place();
      }
    }
    scroller = requestAnimationFrame(tick);
  };

  const begin = () => {
    live = true;
    document.body.classList.add("pl-dragging");
    unpickText();
    fade(inside);
    const first = project.tasks.find((task) => task.id === moving[0]);
    const extra = inside.size - 1;
    ghost = document.body.appendChild(
      h("div.pl-ghost", { "aria-hidden": "true", text: `↕ ${first?.name || "(unnamed)"}${extra > 0 ? `  + ${extra} more` : ""}` }),
    );
    scroller = requestAnimationFrame(tick);
  };

  const stop = () => {
    here();
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onCancel);
    window.removeEventListener("keydown", onKey, true);
    cancelAnimationFrame(scroller);
    document.body.classList.remove("pl-dragging");
    hideMarker();
    ghost?.remove();
    fade(new Set());
    if (live) unpickText();
  };

  const onMove = (moveEvent: PointerEvent) => {
    pointer = { x: moveEvent.clientX, y: moveEvent.clientY };
    if (!live) {
      if (Math.abs(pointer.x - startX) + Math.abs(pointer.y - startY) < threshold) return;
      begin();
    }
    if (ghost) {
      ghost.style.left = `${pointer.x + 14}px`;
      ghost.style.top = `${pointer.y + 10}px`;
    }
    place();
  };

  const onUp = (upEvent: PointerEvent) => {
    const wasLive = live;
    const at = drop;
    stop();
    if (!wasLive) {
      const current = plan();
      if (!current) return;
      if (upEvent.shiftKey) selectRange(id, shownRows(current, state.plan.filter).ids);
      else pick(id, upEvent.ctrlKey || upEvent.metaKey);
      return;
    }
    if (!at) return;
    if (!at.ok) {
      announce("Can't go there: a task cannot go inside itself.");
      return;
    }
    const count = inside.size;
    const what = moving.length === 1 ? `“${nameOf(moving[0]!)}”${count > 1 ? ` and its ${count - 1} subtask${count === 2 ? "" : "s"}` : ""}` : `${count} tasks`;
    const where = dropText(at).replace(/^Into/, "into").replace(/^Before/, "before").replace(/^After/, "after");
    if (placeRows(moving, at.targetId, at.placement)) announce(`Moved ${what} ${where}.`);
  };

  const onCancel = () => stop();

  // Esc gives the drag up, before the planner's own Esc could close it.
  const onKey = (keyEvent: KeyboardEvent) => {
    if (keyEvent.key !== "Escape" || !live) return;
    keyEvent.preventDefault();
    keyEvent.stopPropagation();
    stop();
    announce("Move cancelled.");
  };

  const here = whileHere(stop);
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onCancel);
  window.addEventListener("keydown", onKey, true);
}
