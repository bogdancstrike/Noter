import { timelineBar, timelineRow } from "../shared/document";
import type { TimelineBar, TimelineBlock, TimelineRow } from "../shared/types";
import { h, select } from "./dom";
import { edit, paint } from "./state";

/**
 * The timeline block's editor.
 *
 * A timeline is a grid of columns with bars laid across it, so most of
 * what one does to it is done with the pointer:
 *
 *   - drag a bar to slide it along its row, or into another row
 *   - drag either end of a bar to stretch or shrink it
 *   - drag across an empty stretch of a row to draw a new bar there,
 *     or double-click a column to drop a one-column bar in it
 *   - drag a row by its grip to put it somewhere else in the list
 *
 * Ctrl or Alt held when a bar is let go leaves the original where it
 * was and puts down a copy, the same as a block dragged in the sheet.
 * Escape gives the drag up. While a drag is going the model is left
 * alone and only the chip moves; letting go is the one edit, so it is
 * one step on the undo stack.
 *
 * These are pointer drags rather than the browser's drag and drop that
 * `dnd.ts` uses: nothing here ever leaves the block, and a pointer drag
 * can snap to the columns as it goes.
 *
 * It is its own file only because it is long. `editor.ts` still owns
 * the block: `blockView` calls `timelineBlockView` the same way it
 * calls the views it holds itself.
 */

/** How far the pointer moves before a press becomes a drag. */
const THRESHOLD = 4;

const BAR_COLOURS = ["#54c6f9", "#6d8bff", "#8b5cf6", "#f472b6", "#f59e0b", "#22c55e", "#ef4444", "#64748b"];

type Drag =
  | {
      kind: "move" | "from" | "to";
      block: TimelineBlock;
      gantt: HTMLElement;
      row: number;
      bar: TimelineBar;
      chip: HTMLElement;
      startX: number;
      startY: number;
      startColumn: number;
      live: boolean;
      /** Where it would land now. */
      to: { row: number; from: number; to: number };
    }
  | {
      kind: "draw";
      block: TimelineBlock;
      gantt: HTMLElement;
      row: number;
      bars: HTMLElement;
      startX: number;
      startColumn: number;
      ghost: HTMLElement | null;
      span: { from: number; to: number };
    }
  | {
      kind: "row";
      block: TimelineBlock;
      gantt: HTMLElement;
      row: number;
      startY: number;
      live: boolean;
      at: number;
      line: HTMLElement | null;
    };

let drag: Drag | null = null;

/** A bar the next paint should put the caret in, once it is drawn. */
let focusBar: string | null = null;

window.addEventListener("mousemove", onMove);
window.addEventListener("mouseup", onUp);
window.addEventListener(
  "keydown",
  (event) => {
    if (event.key !== "Escape" || !drag) return;
    event.preventDefault();
    event.stopPropagation();
    cancel();
  },
  true,
);

/* ------------------------------------------------------------------ *
 * The view
 * ------------------------------------------------------------------ */

/** A small text input that writes straight into the document. */
function input(
  value: string,
  placeholder: string,
  onCommit: (value: string) => void,
  className = "",
): HTMLInputElement {
  const el = h(`input.blk__input${className ? `.${className}` : ""}`, {
    value,
    placeholder,
  }) as HTMLInputElement;
  el.addEventListener("change", () => edit(() => onCommit(el.value), "doc"));
  return el;
}

export function timelineBlockView(block: TimelineBlock): HTMLElement {
  const columns = block.columns.length;
  const columnOptions = block.columns.map((column, index) => ({
    value: String(index),
    label: column || String(index + 1),
  }));

  const head = h(
    "div.gantt__head",
    {},
    h("span.gantt__corner", {}),
    ...block.columns.map((column, index) =>
      input(column, String(index + 1), (value) => {
        block.columns[index] = value;
      }, "gantt__col"),
    ),
  );

  const rows = block.rows.map((row, rowIndex) => {
    const grip = h("span.gantt__grip", { title: "Drag to move the row", text: "⠇" });
    const bars = h(
      "div.gantt__bars",
      {
        title: "Drag across to draw a bar, or double-click a column",
        // The guide lines are drawn from the same count, so they line
        // up with the columns however many there are.
        style: { gridTemplateColumns: `repeat(${columns}, 1fr)`, "--cols": String(columns) },
        dataset: { bars: String(rowIndex) },
      },
      ...row.bars.map((bar, barIndex) => barChip(block, row, rowIndex, bar, barIndex)),
    );
    const el = h(
      "div.gantt__row",
      { dataset: { row: String(rowIndex) } },
      h(
        "div.gantt__lead",
        {},
        grip,
        input(row.label, "Stream", (value) => {
          row.label = value;
        }, "gantt__label"),
      ),
      bars,
      h(
        "div.gantt__row-tools",
        {},
        h("button.btn.btn--tiny", {
          text: "+ Bar",
          onClick: () => {
            const bar = timelineBar("", 0, Math.min(1, columns - 1), nextColour(block));
            focusBar = bar.id;
            edit(() => {
              row.bars.push(bar);
            }, "doc");
          },
        }),
        h("button.btn.btn--tiny", {
          text: "×",
          title: "Remove the row",
          onClick: () =>
            edit(() => {
              block.rows.splice(rowIndex, 1);
            }, "doc"),
        }),
      ),
    );

    grip.addEventListener("mousedown", (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      drag = {
        kind: "row",
        block,
        gantt: el.closest<HTMLElement>(".gantt")!,
        row: rowIndex,
        startY: event.clientY,
        live: false,
        at: rowIndex,
        line: null,
      };
    });

    bars.addEventListener("mousedown", (event) => {
      if (event.button !== 0 || event.target !== bars) return;
      event.preventDefault();
      const column = columnAt(bars, block, event.clientX);
      drag = {
        kind: "draw",
        block,
        gantt: el.closest<HTMLElement>(".gantt")!,
        row: rowIndex,
        bars,
        startX: event.clientX,
        startColumn: column,
        ghost: null,
        span: { from: column, to: column },
      };
    });

    bars.addEventListener("dblclick", (event) => {
      if (event.target !== bars) return;
      const column = columnAt(bars, block, event.clientX);
      const bar = timelineBar("", column, column, nextColour(block));
      focusBar = bar.id;
      edit(() => {
        row.bars.push(bar);
      }, "doc");
    });

    return el;
  });

  const barEditors = block.rows.flatMap((row) =>
    row.bars.map((bar) =>
      h(
        "div.gantt__span",
        {},
        h("span", { text: `${row.label || "Row"}: ${bar.label || "bar"}` }),
        select(columnOptions, String(bar.from), (value) =>
          edit(() => {
            bar.from = Number(value);
            bar.to = Math.max(bar.from, bar.to);
          }, "doc"),
        ),
        select(columnOptions, String(bar.to), (value) =>
          edit(() => {
            bar.to = Math.max(bar.from, Number(value));
          }, "doc"),
        ),
        (() => {
          const colour = h("input", { type: "color", value: bar.color }) as HTMLInputElement;
          colour.addEventListener("change", () =>
            edit(() => {
              bar.color = colour.value;
            }, "doc"),
          );
          return colour;
        })(),
      ),
    ),
  );

  const view = h(
    "div.gantt",
    {},
    head,
    ...rows,
    h(
      "div.blk__bar",
      {},
      h("button.btn.btn--tiny", {
        text: "+ Row",
        onClick: () =>
          edit(() => {
            block.rows.push(timelineRow("", []));
          }, "doc"),
      }),
      h("button.btn.btn--tiny", {
        text: "+ Column",
        onClick: () =>
          edit(() => {
            block.columns.push(String(block.columns.length + 1));
          }, "doc"),
      }),
      h("button.btn.btn--tiny", {
        text: "− Column",
        onClick: () =>
          edit(() => {
            if (block.columns.length <= 1) return;
            block.columns.pop();
            // A bar is never left hanging past the last column.
            const last = block.columns.length - 1;
            for (const row of block.rows) {
              for (const bar of row.bars) {
                bar.to = Math.min(bar.to, last);
                bar.from = Math.min(bar.from, bar.to);
              }
            }
            if (block.marker !== null && block.marker > last) block.marker = last;
          }, "doc"),
      }),
      h("span.blk__hint", { text: "Marker" }),
      select(
        [{ value: "", label: "None" }, ...columnOptions],
        block.marker === null ? "" : String(block.marker),
        (value) =>
          edit(() => {
            block.marker = value === "" ? null : Number(value);
          }, "doc"),
      ),
      h("span.blk__hint.gantt__tip", {
        text: "Drag bars to move them, their ends to resize, and across a row to draw one",
      }),
    ),
    barEditors.length ? h("div.gantt__spans", {}, ...barEditors) : null,
  );

  if (focusBar) {
    const id = focusBar;
    // The view is not in the page yet; the caret goes in once it is.
    queueMicrotask(() => {
      const label = document.querySelector<HTMLInputElement>(`[data-bar="${id}"] .gantt__bar-label`);
      if (!label) return;
      focusBar = null;
      label.focus();
    });
  }
  return view;
}

function barChip(
  block: TimelineBlock,
  row: TimelineRow,
  rowIndex: number,
  bar: TimelineBar,
  barIndex: number,
): HTMLElement {
  const chip = h("div.gantt__bar", {
    style: {
      gridColumn: `${bar.from + 1}/${bar.to + 2}`,
      background: bar.color,
    },
    dataset: { bar: bar.id },
    title: "Drag to move · Ctrl-drag to copy",
  });
  const fromEdge = h("span.gantt__edge.gantt__edge--from", { title: "Drag to change the start" });
  const toEdge = h("span.gantt__edge.gantt__edge--to", { title: "Drag to change the end" });
  chip.append(
    fromEdge,
    input(bar.label, "Phase", (value) => {
      bar.label = value;
    }, "gantt__bar-label"),
    h("button.gantt__bar-x", {
      text: "×",
      title: "Remove",
      onClick: () =>
        edit(() => {
          row.bars.splice(barIndex, 1);
        }, "doc"),
    }),
    toEdge,
  );

  chip.addEventListener("mousedown", (event) => {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement;
    if (target.closest(".gantt__bar-x")) return;
    const kind = target === fromEdge ? "from" : target === toEdge ? "to" : "move";
    // Pressing on the words leaves the caret free to go there; the drag
    // only takes over once the pointer really moves.
    if (!target.closest("input")) event.preventDefault();
    const bars = chip.parentElement as HTMLElement;
    drag = {
      kind,
      block,
      gantt: chip.closest<HTMLElement>(".gantt")!,
      row: rowIndex,
      bar,
      chip,
      startX: event.clientX,
      startY: event.clientY,
      startColumn: columnAt(bars, block, event.clientX),
      live: false,
      to: { row: rowIndex, from: bar.from, to: bar.to },
    };
  });
  return chip;
}

/** The column under a point across a row's bar area, clamped to the grid. */
function columnAt(bars: HTMLElement, block: TimelineBlock, x: number): number {
  const box = bars.getBoundingClientRect();
  const count = Math.max(1, block.columns.length);
  const at = Math.floor(((x - box.left) / Math.max(1, box.width)) * count);
  return Math.max(0, Math.min(count - 1, at));
}

/** The row of this timeline under a point, or the nearest one to it. */
function rowAt(gantt: HTMLElement, y: number): number {
  const rows = [...gantt.querySelectorAll<HTMLElement>(":scope > .gantt__row")];
  let best = 0;
  let distance = Infinity;
  rows.forEach((row, index) => {
    const box = row.getBoundingClientRect();
    if (y >= box.top && y <= box.bottom) {
      best = index;
      distance = -1;
      return;
    }
    const gap = Math.min(Math.abs(y - box.top), Math.abs(y - box.bottom));
    if (distance >= 0 && gap < distance) {
      best = index;
      distance = gap;
    }
  });
  return best;
}

/** The colour the next bar takes: the palette's next one after the last used. */
function nextColour(block: TimelineBlock): string {
  const used = block.rows.flatMap((row) => row.bars).length;
  return BAR_COLOURS[used % BAR_COLOURS.length]!;
}

/* ------------------------------------------------------------------ *
 * The drag
 * ------------------------------------------------------------------ */

function onMove(event: MouseEvent): void {
  if (!drag) return;
  if (!(event.buttons & 1)) {
    cancel();
    return;
  }

  if (drag.kind === "row") {
    if (!drag.live) {
      if (Math.abs(event.clientY - drag.startY) < THRESHOLD) return;
      drag.live = true;
      document.body.classList.add("gantt-dragging");
      drag.gantt.querySelectorAll(".gantt__row")[drag.row]?.classList.add("gantt__row--lifted");
    }
    event.preventDefault();
    const rows = [...drag.gantt.querySelectorAll<HTMLElement>(":scope > .gantt__row")];
    const rects = rows.map((row) => row.getBoundingClientRect());
    let at = rects.length;
    for (let i = 0; i < rects.length; i += 1) {
      if (event.clientY < rects[i]!.top + rects[i]!.height / 2) {
        at = i;
        break;
      }
    }
    drag.at = at;
    const y = at < rects.length ? rects[at]!.top : rects[rects.length - 1]!.bottom;
    const frame = drag.gantt.getBoundingClientRect();
    if (!drag.line) {
      drag.line = h("div.dnd-line");
      document.body.appendChild(drag.line);
    }
    Object.assign(drag.line.style, {
      left: `${frame.left}px`,
      top: `${y - 1.5}px`,
      width: `${frame.width}px`,
      height: "3px",
    });
    return;
  }

  if (drag.kind === "draw") {
    const column = columnAt(drag.bars, drag.block, event.clientX);
    if (!drag.ghost) {
      if (Math.abs(event.clientX - drag.startX) < THRESHOLD) return;
      drag.ghost = h("div.gantt__bar.gantt__bar--ghost", {
        style: { background: nextColour(drag.block) },
      });
      drag.bars.appendChild(drag.ghost);
      document.body.classList.add("gantt-dragging");
    }
    event.preventDefault();
    drag.span = { from: Math.min(drag.startColumn, column), to: Math.max(drag.startColumn, column) };
    drag.ghost.style.gridColumn = `${drag.span.from + 1}/${drag.span.to + 2}`;
    return;
  }

  // A bar: moved, or one of its ends.
  if (!drag.live) {
    const far = Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY);
    if (far < THRESHOLD) return;
    drag.live = true;
    const active = document.activeElement;
    if (active instanceof HTMLElement && drag.chip.contains(active)) active.blur();
    window.getSelection()?.removeAllRanges();
    drag.chip.classList.add("gantt__bar--lifted");
    document.body.classList.add("gantt-dragging", `gantt-dragging--${drag.kind}`);
  }
  event.preventDefault();

  const last = drag.block.columns.length - 1;
  const { from, to } = drag.bar;
  const row = drag.kind === "move" ? rowAt(drag.gantt, event.clientY) : drag.row;
  const bars = drag.gantt.querySelector<HTMLElement>(`[data-bars="${row}"]`) ?? drag.chip.parentElement!;
  const column = columnAt(bars, drag.block, event.clientX);

  let next = { row, from, to };
  if (drag.kind === "move") {
    const length = to - from;
    const start = Math.max(0, Math.min(last - length, from + column - drag.startColumn));
    next = { row, from: start, to: start + length };
  } else if (drag.kind === "from") {
    next = { row, from: Math.min(column, to), to };
  } else {
    next = { row, from, to: Math.max(column, from) };
  }
  drag.to = next;

  if (drag.chip.parentElement !== bars) bars.appendChild(drag.chip);
  drag.chip.style.gridColumn = `${next.from + 1}/${next.to + 2}`;
  drag.chip.classList.toggle("gantt__bar--copy", drag.kind === "move" && (event.ctrlKey || event.altKey));
}

function onUp(event: MouseEvent): void {
  if (!drag) return;
  const done = drag;
  drag = null;
  tidy(done);

  if (done.kind === "row") {
    if (!done.live) return;
    const at = done.at;
    if (at === done.row || at === done.row + 1) {
      repaintFrom();
      return;
    }
    edit(() => {
      const [moving] = done.block.rows.splice(done.row, 1);
      done.block.rows.splice(at > done.row ? at - 1 : at, 0, moving!);
    }, "doc");
    return;
  }

  if (done.kind === "draw") {
    if (!done.ghost) return;
    const row = done.block.rows[done.row];
    if (!row) return;
    const bar = timelineBar("", done.span.from, done.span.to, nextColour(done.block));
    focusBar = bar.id;
    edit(() => {
      row.bars.push(bar);
    }, "doc");
    return;
  }

  if (!done.live) return;
  const { bar, block } = done;
  const target = done.to;
  const copy = done.kind === "move" && (event.ctrlKey || event.altKey);
  const unchanged = target.row === done.row && target.from === bar.from && target.to === bar.to;
  if (unchanged && !copy) {
    repaintFrom();
    return;
  }
  edit(() => {
    const source = block.rows[done.row];
    const into = block.rows[target.row];
    if (!source || !into) return;
    if (copy) {
      into.bars.push(timelineBar(bar.label, target.from, target.to, bar.color));
      return;
    }
    bar.from = target.from;
    bar.to = target.to;
    if (into !== source) {
      source.bars.splice(source.bars.indexOf(bar), 1);
      into.bars.push(bar);
    }
  }, "doc");
}

/** Gives the drag up and puts everything back the way the model says. */
function cancel(): void {
  if (!drag) return;
  const done = drag;
  drag = null;
  tidy(done);
  repaintFrom();
}

function tidy(done: Drag): void {
  document.body.classList.remove(
    "gantt-dragging",
    "gantt-dragging--move",
    "gantt-dragging--from",
    "gantt-dragging--to",
  );
  if (done.kind === "row") {
    done.line?.remove();
    done.gantt.querySelectorAll(".gantt__row--lifted").forEach((row) => row.classList.remove("gantt__row--lifted"));
  }
  if (done.kind === "draw") done.ghost?.remove();
  if (done.kind === "move" || done.kind === "from" || done.kind === "to") {
    done.chip.classList.remove("gantt__bar--lifted", "gantt__bar--copy");
  }
}

/**
 * Nothing changed, but the chip may have been moved about: an empty
 * edit would take an undo step, so the sheet is simply redrawn.
 */
function repaintFrom(): void {
  paint("doc");
}
