/** draglife.ts: one drag from start to end, whatever it carries, over places made for the test. */
import { beforeEach, expect, test } from "bun:test";
import { dragEvent, place as setBox, rect } from "../../test/helpers/state-group";
import { beginDrag, clearMarks, dragging, endDrag, explorerRedrawn, holdOpen, letGo, takeDrags } from "./draglife";

let host: HTMLElement;
let row: HTMLElement;
let calls: string[];

beforeEach(() => {
  endDrag();
  document.body.innerHTML = `<div class="explorer"><div class="row" draggable="true"></div><div class="other"></div></div>`;
  host = document.querySelector<HTMLElement>(".explorer")!;
  row = document.querySelector<HTMLElement>(".row")!;
  setBox(host, rect(0, 0, 200, 400));
  calls = [];
  takeDrags(host, ["page"], { over: (_event, what) => void calls.push(`over ${what.pageId}`), drop: () => void calls.push("drop") });
});

/** Drags `row` as a page (or as files), its rows faded with "faint". */
function start(type: "page" | "files" = "page"): void {
  row.addEventListener(
    "dragstart",
    (event) =>
      beginDrag(event as DragEvent, type === "page" ? { type, pageId: "p" } : { type, files: [] }, {
        faded: { rows: () => [document.querySelector<HTMLElement>(".row")], as: "faint" },
        redraw: () => calls.push("redraw"),
        left: () => calls.push("left"),
        ended: () => calls.push("ended"),
      }),
    { once: true },
  );
  row.dispatchEvent(dragEvent("dragstart"));
}

test("a place hears of its own kinds, from dragenter as from dragover; other kinds pass it by", () => {
  start();
  row.dispatchEvent(dragEvent("dragenter"));
  row.dispatchEvent(dragEvent("dragover"));
  expect(calls).toEqual(["over p", "over p"]);
  endDrag();
  calls = [];
  start("files");
  row.dispatchEvent(dragEvent("dragover"));
  row.dispatchEvent(dragEvent("drop"));
  expect(calls).toEqual([]);
});

test("leaving: not on a dragleave inside the place without a relatedTarget (WebKitGTK), nor from a row a repaint took", () => {
  start();
  row.dispatchEvent(dragEvent("dragleave", { x: 50, y: 50, related: null }));
  row.dispatchEvent(dragEvent("dragleave", { x: 500, y: 50, related: host }));
  expect(calls).toEqual([]);
  host.dispatchEvent(dragEvent("dragleave", { x: 500, y: 50, related: null }));
  expect(calls).toEqual(["left"]);
});

test("the drag ends though a repaint took its row out of the page, and nothing is left faded or marked", () => {
  start();
  const again = row.cloneNode() as HTMLElement;
  row.replaceWith(again);
  explorerRedrawn();
  expect(calls).toEqual(["redraw"]);
  expect(again.classList.contains("faint")).toBe(true);
  again.classList.add("drop-inside");
  again.dataset.drop = "Move here";
  row.dispatchEvent(new Event("dragend"));
  expect(dragging()).toBeNull();
  expect(again.className).toBe("row");
  expect(again.dataset.drop).toBeUndefined();
  expect(calls).toEqual(["redraw", "left", "ended"]);
  explorerRedrawn();
  expect(calls).toHaveLength(3);
});

test("a pointermove with no button down just before the drop (Wayland) does not lose the drop; moving on does end the drag", () => {
  const move = () => document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, buttons: 0 }));
  start();
  row.dispatchEvent(dragEvent("dragover"));
  move();
  expect(dragging()).not.toBeNull();
  row.dispatchEvent(dragEvent("drop"));
  expect(calls).toContain("drop");
  for (let i = 0; i < 5; i++) move();
  expect(dragging()).toBeNull();
  start();
  document.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, buttons: 1 }));
  expect(dragging()).toBeNull();
});

test("held over something shut it opens after a moment, not when the drag moved on or ended", async () => {
  const wait = () => new Promise((done) => setTimeout(done, 700));
  start();
  holdOpen("a", () => calls.push("open a"));
  holdOpen("b", () => calls.push("open b"));
  letGo("b");
  await wait();
  expect(calls).toEqual(["open b"]);
  holdOpen("c", () => calls.push("open c"));
  letGo();
  holdOpen("d", () => calls.push("open d"));
  endDrag();
  await wait();
  expect(calls).toEqual(["open b", "left", "ended"]);
  clearMarks();
});
