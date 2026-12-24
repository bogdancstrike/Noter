/**
 * Counting work instead of timing it (docs/adr/0002-low-resource-use.md):
 * a count is the same on every machine.
 */

/** More frames than this and the view is taken to never rest. */
const ENDLESS = 60;

/**
 * Runs `run` and every animation frame it leads to, during it and after,
 * until none is asked for; how many there were. Throws when they do not end.
 */
export async function framesAfter(run: () => unknown): Promise<number> {
  const real = { ask: globalThis.requestAnimationFrame, cancel: globalThis.cancelAnimationFrame };
  const waiting = new Map<number, FrameRequestCallback>();
  let last = 0;
  globalThis.requestAnimationFrame = (callback) => {
    waiting.set(++last, callback);
    return last;
  };
  globalThis.cancelAnimationFrame = (id) => void waiting.delete(id);
  const turn = () => new Promise((resolve) => setTimeout(resolve, 0));
  let frames = 0;
  let running = true;
  try {
    const work = Promise.resolve(run()).finally(() => (running = false));
    // Its failure is thrown below, once the frames are done.
    work.catch(() => {});
    // A turn first: timers of no delay may ask for a frame too.
    for (await turn(); running || waiting.size; await turn()) {
      if (!waiting.size) continue;
      frames += 1;
      if (frames > ENDLESS) throw new Error(`still asking for frames after ${ENDLESS}`);
      const due = [...waiting.values()];
      waiting.clear();
      for (const callback of due) callback(performance.now());
    }
    await work;
    return frames;
  } finally {
    globalThis.requestAnimationFrame = real.ask;
    globalThis.cancelAnimationFrame = real.cancel;
  }
}

/** How often `object[name]` is called while `run` runs; it still does its work. */
export async function callsTo<K extends string>(object: Record<K, (...args: never[]) => unknown>, name: K, run: () => unknown): Promise<number> {
  const real = object[name];
  let calls = 0;
  object[name] = function (this: unknown, ...args: never[]) {
    calls += 1;
    return real.apply(this, args);
  };
  try {
    await run();
    return calls;
  } finally {
    object[name] = real;
  }
}
