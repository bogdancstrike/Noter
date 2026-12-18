/**
 * Asking again when a request made while the app starts goes unanswered.
 *
 * On a loaded machine Electrobun can drop the webview's first messages to
 * Bun: its FFI callback is handed a string where it expects a pointer
 * ("error sending message to bun … ptr must be a number" in the log), so
 * the request never arrives and, with no deadline on requests (a native
 * dialog may stay open for minutes), never answers. A startup that waits
 * on one (the settings, the vault listing) then stalls for good: no
 * plugins, no restored tabs, "Reading the folder…" forever.
 *
 * The reads made while starting are safe to repeat, so `startupRequest`
 * asks again after a pause, a few times, and takes the first answer.
 * Once the app has been up a while it just asks once.
 */

/** How long after loading a request still counts as made while starting. */
export const STARTUP_WINDOW_MS = 15_000;

const loadedAt = typeof performance !== "undefined" ? performance.now() : 0;

const LATE = Symbol("late");

/** True while the app is still starting (`now` from performance.now()). */
export function starting(now = performance.now()): boolean {
  return now - loadedAt < STARTUP_WINDOW_MS;
}

/**
 * Runs `ask`; while starting, asks again each `wait` ms that goes by with
 * no answer, `tries` times in all, and settles with the first attempt that
 * settles (the last one is waited for without a limit).
 */
export async function startupRequest<T>(ask: () => Promise<T>, options: { wait?: number; tries?: number; now?: number } = {}): Promise<T> {
  const { wait = 3000, tries = 4 } = options;
  if (!starting(options.now)) return ask();
  const attempts: Promise<T>[] = [];
  for (let attempt = 1; attempt < tries; attempt++) {
    attempts.push(ask());
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<typeof LATE>((done) => (timer = setTimeout(() => done(LATE), wait)));
    try {
      const first = await Promise.race([...attempts, late]);
      if (first !== LATE) return first as T;
    } finally {
      clearTimeout(timer);
    }
    console.warn(`A request made while starting had no answer after ${wait} ms; asking again (${attempt + 1} of ${tries})`);
  }
  attempts.push(ask());
  return Promise.race(attempts);
}
