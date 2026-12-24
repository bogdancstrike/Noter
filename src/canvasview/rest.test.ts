/** Excalidraw's endless frame loop comes to rest (rest.ts). */
import { expect, test } from "bun:test";
import { LONGEST, restFrames } from "./rest";

/** A window whose frames run when told. */
function page() {
  const due = new Map<number, FrameRequestCallback>();
  let last = 0;
  const win = Object.assign(new EventTarget(), {
    requestAnimationFrame: (callback: FrameRequestCallback) => {
      due.set(++last, callback);
      return last;
    },
    cancelAnimationFrame: (id: number) => void due.delete(id),
  }) as unknown as Window;
  restFrames(win);
  /** Runs frames until none is due; how many. */
  const settle = () => {
    let frames = 0;
    while (due.size) {
      if (++frames > 10_000) throw new Error("never rests");
      const now = [...due.values()];
      due.clear();
      for (const callback of now) callback(frames);
    }
    return frames;
  };
  return { win, settle };
}

test("a loop that never ends waits after a while, and goes on when the canvas is touched", () => {
  const { win, settle } = page();
  let turns = 0;
  const loop = () => {
    turns += 1;
    win.requestAnimationFrame(loop);
  };
  win.requestAnimationFrame(loop);
  expect(settle()).toBe(LONGEST);
  expect(settle()).toBe(0);
  win.dispatchEvent(new Event("pointermove"));
  expect(settle()).toBe(LONGEST);
  expect(turns).toBe(2 * LONGEST);
});

test("a frame asked for outside a frame runs at once, also while a loop waits", () => {
  const { win, settle } = page();
  const loop = () => void win.requestAnimationFrame(loop);
  win.requestAnimationFrame(loop);
  settle();
  let drawn = 0;
  win.requestAnimationFrame(() => (drawn += 1));
  expect(settle()).toBe(1);
  expect(drawn).toBe(1);
});

test("a waiting frame can be cancelled; one that is due too", () => {
  const { win, settle } = page();
  let id = 0;
  const loop = () => void (id = win.requestAnimationFrame(loop));
  win.requestAnimationFrame(loop);
  settle();
  win.cancelAnimationFrame(id);
  win.dispatchEvent(new Event("keydown"));
  expect(settle()).toBe(0);
  win.cancelAnimationFrame(win.requestAnimationFrame(loop));
  expect(settle()).toBe(0);
});
