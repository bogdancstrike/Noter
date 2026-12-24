/**
 * Rest for the canvas (docs/adr/0002-low-resource-use.md, rule 1).
 *
 * Excalidraw keeps one frame loop for as long as it is shown: it looks for
 * other people's laser pointers (`LaserTrails`), which Noter never has, and
 * nothing it offers stops it. A frame asked for from inside a frame, more
 * than `LONGEST` in a row with nobody touching the canvas, is such a loop: it
 * waits for the next touch. An animation is over long before that, and a
 * frame asked for by an event or a timer starts a new count, so nothing a
 * person sees ever waits.
 */

/** Frames in a row, each asked for by the one before: three seconds. */
export const LONGEST = 180;

const TOUCHES = ["pointerdown", "pointermove", "wheel", "keydown", "focus"] as const;

/** Makes `win`'s animation frames rest. */
export function restFrames(win: Window): void {
  const ask = win.requestAnimationFrame.bind(win);
  const cancel = win.cancelAnimationFrame.bind(win);
  /** How many frames in a row led to the one running now; 0 outside a frame. */
  let row = 0;
  const waiting = new Map<number, FrameRequestCallback>();
  let lastWaiting = 0;

  const run = (callback: FrameRequestCallback, nth: number) =>
    ask((now) => {
      row = nth;
      try {
        callback(now);
      } finally {
        row = 0;
      }
    });
  win.requestAnimationFrame = (callback) => {
    if (row < LONGEST) return run(callback, row + 1);
    // Its own numbers, below zero: never one of the engine's.
    waiting.set(--lastWaiting, callback);
    return lastWaiting;
  };
  win.cancelAnimationFrame = (id) => {
    if (!waiting.delete(id)) cancel(id);
  };
  const wake = () => {
    const due = [...waiting.values()];
    waiting.clear();
    for (const callback of due) run(callback, 1);
  };
  for (const type of TOUCHES) win.addEventListener(type, wake, { capture: true, passive: true });
}
