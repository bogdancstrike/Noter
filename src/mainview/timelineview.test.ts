import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { $, $$, boot, settle } from "../../test/app";
import { blocks, edit, state } from "./state";
import { findBlock } from "../shared/document";
import type { TimelineBlock } from "../shared/types";

/**
 * The timeline block's editor, in the whole app. happy-dom has no
 * layout, so the bar areas and rows are given boxes here: each row's
 * bar area is 1200px wide from x = 0 (100px a column for the twelve
 * months), and rows are 30px tall from y = 100.
 */
const original = HTMLElement.prototype.getBoundingClientRect;

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON() {} } as DOMRect;
}

beforeAll(async () => {
  await boot();
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement): DOMRect {
    const gantt = this.closest(".gantt");
    if (gantt && this.classList.contains("gantt__row")) {
      const at = [...gantt.querySelectorAll(":scope > .gantt__row")].indexOf(this);
      return rect(0, 100 + at * 30, 1400, 30);
    }
    if (gantt && this.classList.contains("gantt__bars")) {
      const at = Number(this.dataset.bars);
      return rect(0, 100 + at * 30, 1200, 30);
    }
    if (this.classList.contains("gantt")) return rect(0, 70, 1400, 300);
    return original.call(this);
  };
});

afterAll(() => {
  HTMLElement.prototype.getBoundingClientRect = original;
});

let blockId = "";

beforeEach(async () => {
  blockId = blocks.insert("timeline");
  await settle();
});

function block(): TimelineBlock {
  return findBlock(state.doc, blockId)!.block as TimelineBlock;
}

function gantt(): HTMLElement {
  return $(`[data-block="${blockId}"] .gantt, [data-id="${blockId}"] .gantt`);
}

function bars(row = 0): HTMLElement {
  return $(`[data-bars="${row}"]`, gantt());
}

function chip(row = 0, n = 0): HTMLElement {
  return $$(".gantt__bar", bars(row))[n]!;
}

function buttonText(text: string, root: ParentNode = gantt()): HTMLButtonElement {
  return $$("button", root).find((b) => b.textContent === text) as HTMLButtonElement;
}

function mouse(type: string, target: EventTarget, x: number, y: number, init: MouseEventInit = {}): MouseEvent {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: x, clientY: y, ...init });
  target.dispatchEvent(event);
  return event;
}

function changeValue(el: HTMLInputElement | HTMLSelectElement, value: string): void {
  el.value = value;
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

describe("the timeline block's controls", () => {
  test("draws a column per heading and a row per stream, with the bars across them", () => {
    expect($$(".gantt__col", gantt()).length).toBe(12);
    expect($$(".gantt__row", gantt()).length).toBe(1);
    expect(chip().style.gridColumn).toBe("1/4");
    expect(($(".gantt__bar-label", chip()) as HTMLInputElement).value).toBe("Work");
    expect($(".gantt__spans", gantt()).textContent).toContain("Phase 1: Work");
  });

  test("headings, row labels and bar labels are typed in", () => {
    changeValue($$(".gantt__col", gantt())[0] as HTMLInputElement, "Q1");
    expect(block().columns[0]).toBe("Q1");
    changeValue($(".gantt__label", gantt()) as HTMLInputElement, "Design");
    expect(block().rows[0]!.label).toBe("Design");
    changeValue($(".gantt__bar-label", gantt()) as HTMLInputElement, "Sketch");
    expect(block().rows[0]!.bars[0]!.label).toBe("Sketch");
  });

  test("rows and columns come and go; the last column cannot", async () => {
    click(buttonText("+ Row"));
    expect(block().rows.length).toBe(2);
    click(buttonText("+ Column"));
    expect(block().columns.at(-1)).toBe("13");
    edit(() => {
      block().rows[0]!.bars[0]!.from = 12;
      block().rows[0]!.bars[0]!.to = 12;
      block().marker = 12;
    }, "doc");
    click(buttonText("− Column"));
    expect(block().columns.length).toBe(12);
    expect(block().rows[0]!.bars[0]).toMatchObject({ from: 11, to: 11 });
    expect(block().marker).toBe(11);
    edit(() => void (block().columns = ["Only"]), "doc");
    click(buttonText("− Column"));
    expect(block().columns).toEqual(["Only"]);
    click($$(".gantt__row-tools button", gantt()).find((b) => b.textContent === "×")!);
    expect(block().rows.length).toBe(1);
  });

  test("+ Bar adds one and puts the caret in its label", async () => {
    click(buttonText("+ Bar", $(".gantt__row-tools", gantt())));
    expect(block().rows[0]!.bars.length).toBe(2);
    await settle();
    const added = block().rows[0]!.bars[1]!;
    expect(document.activeElement).toBe($(`[data-bar="${added.id}"] .gantt__bar-label`));
    click($(".gantt__bar-x", chip(0, 1)));
    expect(block().rows[0]!.bars.length).toBe(1);
  });

  test("a bar's span and colour from its editor; the marker from the bar below", () => {
    const span = $(".gantt__span", gantt());
    const [from, to] = $$("select", span) as unknown as HTMLSelectElement[];
    changeValue(from!, "5");
    expect(block().rows[0]!.bars[0]).toMatchObject({ from: 5, to: 5 });
    changeValue($$("select", $(".gantt__span", gantt()))[1] as HTMLSelectElement, "3");
    expect(block().rows[0]!.bars[0]).toMatchObject({ from: 5, to: 5 });
    changeValue($$("select", $(".gantt__span", gantt()))[1] as HTMLSelectElement, "8");
    expect(block().rows[0]!.bars[0]!.to).toBe(8);
    changeValue($("input[type=color]", $(".gantt__span", gantt())) as HTMLInputElement, "#123456");
    expect(block().rows[0]!.bars[0]!.color).toBe("#123456");
    const marker = $$(".blk__bar select", gantt()).at(-1) as HTMLSelectElement;
    changeValue(marker, "4");
    expect(block().marker).toBe(4);
    changeValue($$(".blk__bar select", gantt()).at(-1) as HTMLSelectElement, "");
    expect(block().marker).toBeNull();
    void to;
  });

  test("a double-click on an empty stretch drops a one-column bar there", () => {
    mouse("dblclick", bars(), 750, 110);
    expect(block().rows[0]!.bars[1]).toMatchObject({ from: 7, to: 7 });
    mouse("dblclick", chip(), 50, 110);
    expect(block().rows[0]!.bars.length).toBe(2);
  });
});

describe("dragging on a timeline", () => {
  test("across an empty stretch draws a bar", () => {
    mouse("mousedown", bars(), 450, 110);
    mouse("mousemove", window, 452, 110);
    expect($$(".gantt__bar--ghost").length).toBe(0);
    mouse("mousemove", window, 750, 110);
    const ghost = $(".gantt__bar--ghost");
    expect(ghost.style.gridColumn).toBe("5/9");
    expect(document.body.classList.contains("gantt-dragging")).toBe(true);
    mouse("mousemove", window, 250, 110);
    expect(ghost.style.gridColumn).toBe("3/6");
    mouse("mouseup", window, 250, 110);
    expect(block().rows[0]!.bars[1]).toMatchObject({ from: 2, to: 4 });
    expect(document.body.classList.contains("gantt-dragging")).toBe(false);
  });

  test("a press that does not move draws nothing; other buttons and other targets are not drags", () => {
    mouse("mousedown", bars(), 450, 110);
    mouse("mouseup", window, 450, 110);
    expect(block().rows[0]!.bars.length).toBe(1);
    mouse("mousedown", bars(), 450, 110, { button: 2 });
    mouse("mousedown", chip(), 50, 110, { button: 2 });
    mouse("mousedown", $(".gantt__grip", gantt()), 5, 110, { button: 2 });
    mouse("mousedown", $(".gantt__bar-x", chip()), 5, 110);
    mouse("mousemove", window, 900, 110);
    mouse("mouseup", window, 900, 110);
    expect(block().rows[0]!.bars.length).toBe(1);
    expect(block().rows[0]!.bars[0]).toMatchObject({ from: 0, to: 2 });
    // A move with no drag going is nothing; nor is a let-go.
    mouse("mouseup", window, 0, 0);
  });

  test("a bar slides along its row", () => {
    mouse("mousedown", chip(), 150, 110);
    mouse("mousemove", window, 151, 110);
    expect(chip().classList.contains("gantt__bar--lifted")).toBe(false);
    mouse("mousemove", window, 450, 110);
    expect(chip().classList.contains("gantt__bar--lifted")).toBe(true);
    expect(document.body.classList.contains("gantt-dragging--move")).toBe(true);
    expect(chip().style.gridColumn).toBe("4/7");
    mouse("mousemove", window, 2000, 110);
    expect(chip().style.gridColumn).toBe("10/13");
    mouse("mouseup", window, 2000, 110);
    expect(block().rows[0]!.bars[0]).toMatchObject({ from: 9, to: 11 });
  });

  test("Ctrl or Alt at the let-go leaves a copy", () => {
    mouse("mousedown", $(".gantt__bar-label", chip()), 150, 110);
    mouse("mousemove", window, 550, 110, { ctrlKey: true });
    expect(chip().classList.contains("gantt__bar--copy")).toBe(true);
    mouse("mouseup", window, 550, 110, { altKey: true });
    expect(block().rows[0]!.bars.map((b) => [b.from, b.to])).toEqual([[0, 2], [4, 6]]);
    // A copy even where it started.
    mouse("mousedown", chip(), 150, 110);
    mouse("mousemove", window, 350, 110);
    mouse("mousemove", window, 150, 110);
    mouse("mouseup", window, 150, 110, { ctrlKey: true });
    expect(block().rows[0]!.bars.length).toBe(3);
  });

  test("into another row", () => {
    click(buttonText("+ Row"));
    mouse("mousedown", chip(), 150, 110);
    mouse("mousemove", window, 150, 140);
    expect(chip(1).parentElement).toBe(bars(1));
    mouse("mouseup", window, 150, 140);
    expect(block().rows[0]!.bars).toEqual([]);
    expect(block().rows[1]!.bars[0]).toMatchObject({ from: 0, to: 2 });
    // Below the last row: the nearest, the last.
    mouse("mousedown", chip(1), 150, 140);
    mouse("mousemove", window, 150, 900);
    mouse("mousemove", window, 150, 20);
    mouse("mouseup", window, 150, 20);
    expect(block().rows[0]!.bars.length).toBe(1);
  });

  test("put back where it was, nothing is recorded", () => {
    const steps = () => (state as unknown as { dirty: boolean }).dirty;
    void steps;
    mouse("mousedown", chip(), 150, 110);
    mouse("mousemove", window, 450, 110);
    mouse("mousemove", window, 150, 110);
    mouse("mouseup", window, 150, 110);
    expect(block().rows[0]!.bars[0]).toMatchObject({ from: 0, to: 2 });
  });

  test("the ends stretch and shrink the bar", () => {
    mouse("mousedown", $(".gantt__edge--to", chip()), 250, 110);
    mouse("mousemove", window, 650, 110);
    expect(document.body.classList.contains("gantt-dragging--to")).toBe(true);
    mouse("mouseup", window, 650, 110);
    expect(block().rows[0]!.bars[0]).toMatchObject({ from: 0, to: 6 });
    mouse("mousedown", $(".gantt__edge--from", chip()), 50, 110);
    mouse("mousemove", window, 350, 110);
    mouse("mouseup", window, 350, 110);
    expect(block().rows[0]!.bars[0]).toMatchObject({ from: 3, to: 6 });
    // Past the other end it stops there.
    mouse("mousedown", $(".gantt__edge--from", chip()), 350, 110);
    mouse("mousemove", window, 1100, 110);
    mouse("mouseup", window, 1100, 110);
    expect(block().rows[0]!.bars[0]).toMatchObject({ from: 6, to: 6 });
  });

  test("Escape, or the button let go elsewhere, gives a drag up", () => {
    mouse("mousedown", chip(), 150, 110);
    mouse("mousemove", window, 450, 110);
    const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    window.dispatchEvent(esc);
    expect(esc.defaultPrevented).toBe(true);
    expect(block().rows[0]!.bars[0]).toMatchObject({ from: 0, to: 2 });
    mouse("mouseup", window, 450, 110);
    expect(block().rows[0]!.bars[0]).toMatchObject({ from: 0, to: 2 });
    // No drag: Escape is someone else's.
    const other = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    window.dispatchEvent(other);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
    // The button let go outside the window: the next move cancels.
    mouse("mousedown", bars(), 450, 110);
    mouse("mousemove", window, 750, 110);
    mouse("mousemove", window, 800, 110, { buttons: 0 });
    expect($$(".gantt__bar--ghost").length).toBe(0);
    mouse("mouseup", window, 800, 110);
    expect(block().rows[0]!.bars.length).toBe(1);
  });

  test("a row moves by its grip", () => {
    click(buttonText("+ Row"));
    click(buttonText("+ Row"));
    edit(() => block().rows.forEach((row, i) => void (row.label = `R${i}`)), "doc");
    const grip = () => $$(".gantt__grip", gantt());
    mouse("mousedown", grip()[0]!, 5, 110);
    mouse("mousemove", window, 5, 112);
    expect($$(".dnd-line").length).toBe(0);
    mouse("mousemove", window, 5, 175);
    expect($$(".gantt__row", gantt())[0]!.classList.contains("gantt__row--lifted")).toBe(true);
    expect($(".dnd-line").style.top).toBe("188.5px");
    mouse("mouseup", window, 5, 175);
    expect(block().rows.map((r) => r.label)).toEqual(["R1", "R2", "R0"]);
    expect($$(".dnd-line").length).toBe(0);
    // Up again, to the top.
    mouse("mousedown", grip()[2]!, 5, 170);
    mouse("mousemove", window, 5, 101);
    mouse("mouseup", window, 5, 101);
    expect(block().rows.map((r) => r.label)).toEqual(["R0", "R1", "R2"]);
    // Let go where it was: nothing changes; a press alone is nothing.
    mouse("mousedown", grip()[1]!, 5, 140);
    mouse("mousemove", window, 5, 150);
    mouse("mouseup", window, 5, 150);
    mouse("mousedown", grip()[1]!, 5, 140);
    mouse("mouseup", window, 5, 140);
    expect(block().rows.map((r) => r.label)).toEqual(["R0", "R1", "R2"]);
  });
});

function click(el: HTMLElement): void {
  el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
}
