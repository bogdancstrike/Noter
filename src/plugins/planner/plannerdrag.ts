import { visibleTasks } from "./gantt";
import { canPlaceTask, movingIds, type TaskPlacement } from "./projecttree";
import { h } from "../../mainview/dom";
import { peekOpen, placeRows, plan, select as pick, selectRange } from "./plannerops";
import { state } from "../../mainview/state";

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

/** One polite live region for the planner's announcements, made once. */
export function announce(text: string): void {
  let live = document.getElementById("pl-live");
  if (!live) {
    live = h("div.pl-sr", { id: "pl-live", role: "status", "aria-live": "polite" });
    document.body.appendChild(live);
  }
  // Emptied first, so the same words twice are still read out.
  live.textContent = "";
  window.setTimeout(() => live && (live.textContent = text), 30);
}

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
    const rows = [...sheet.querySelectorAll<HTMLElement>(".pl-row[data-task]")];
    // The dragged rows fade (again, after a repaint).
    for (const row of rows) row.classList.toggle("pl-row--dragged", inside.has(row.dataset.task!));
    if (!rows.length) return hideMarker();
    const top = rows[0]!.getBoundingClientRect().top;
    const height = rows[0]!.offsetHeight || 26;
    const index = Math.floor((pointer.y - top) / height);
    let row: HTMLElement;
    let placement: TaskPlacement;
    if (index >= rows.length) {
      // Below the last row: after the last top-level task.
      row = [...rows].reverse().find((entry) => entry.getAttribute("aria-level") === "1") ?? rows.at(-1)!;
      placement = "after";
    } else {
      row = rows[Math.max(0, index)]!;
      const fraction = index < 0 ? 0 : (pointer.y - top - index * height) / height;
      placement = fraction < 0.28 ? "before" : fraction > 0.72 ? "after" : "inside";
      // The bottom of an open summary: first under it, where the line shows.
      const next = rows[index + 1];
      const level = Number(row.getAttribute("aria-level") ?? "1");
      if (placement === "after" && next && Number(next.getAttribute("aria-level") ?? "1") > level) {
        row = next;
        placement = "before";
      }
    }
    const targetId = row.dataset.task!;
    if (moving.includes(targetId)) {
      // Over a dragged row itself: nowhere to go, nothing to say. Over
      // one of its subtasks the drop is refused, in red.
      drop = null;
      return hideMarker();
    }
    const current = plan();
    const ok = !!current && canPlaceTask(current.tasks, moving, targetId);
    drop = { targetId, placement, ok };
    draw(gbody, sheet, row, rows, drop);

    // Holding over a folded summary unfolds it, so the drop can go deeper.
    if (placement === "inside" && ok && row.getAttribute("aria-expanded") === "false") {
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
  const draw = (gbody: HTMLElement, sheet: HTMLElement, row: HTMLElement, rows: HTMLElement[], at: Drop) => {
    const el = markerIn(sheet);
    const level = Number(row.getAttribute("aria-level") ?? "1");
    const name = row.querySelector<HTMLElement>("[data-field='name']");
    const nameLeft = name ? name.offsetLeft : 60;
    // "After" a summary lands after its subtree: the line goes under its last row showing.
    let bottom = row;
    if (at.placement === "after") {
      for (let i = rows.indexOf(row) + 1; i < rows.length; i += 1) {
        if (Number(rows[i]!.getAttribute("aria-level") ?? "1") <= level) break;
        bottom = rows[i]!;
      }
    }
    const depth = level - 1 + (at.placement === "inside" ? 1 : 0);
    const right = gbody.scrollLeft + gbody.clientWidth - 8;
    el.className = `tree-drop pl-drop tree-drop--${at.placement === "inside" ? "box" : "line"}${at.ok ? "" : " tree-drop--no"}`;
    if (at.placement === "inside") {
      const left = nameLeft + 2 + (level - 1) * ROW_INDENT;
      el.style.top = `${row.offsetTop}px`;
      el.style.height = `${row.offsetHeight}px`;
      el.style.left = `${left}px`;
      el.style.width = `${Math.max(80, right - left)}px`;
    } else {
      const left = nameLeft + 8 + depth * ROW_INDENT;
      const y = at.placement === "before" ? row.offsetTop : bottom.offsetTop + bottom.offsetHeight;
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
    const first = project.tasks.find((task) => task.id === moving[0]);
    const extra = inside.size - 1;
    ghost = document.body.appendChild(
      h("div.pl-ghost", { "aria-hidden": "true", text: `↕ ${first?.name || "(unnamed)"}${extra > 0 ? `  + ${extra} more` : ""}` }),
    );
    scroller = requestAnimationFrame(tick);
  };

  const stop = () => {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onCancel);
    window.removeEventListener("keydown", onKey, true);
    cancelAnimationFrame(scroller);
    document.body.classList.remove("pl-dragging");
    hideMarker();
    ghost?.remove();
    for (const row of document.querySelectorAll(".pl-row--dragged")) row.classList.remove("pl-row--dragged");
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
      const visible = visibleTasks(current, { filter: state.plan.filter }).map((i) => current.tasks[i]!.id);
      if (upEvent.shiftKey) selectRange(id, visible);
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

  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onCancel);
  window.addEventListener("keydown", onKey, true);
}
