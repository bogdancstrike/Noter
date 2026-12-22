/**
 * The in-page half of the end-to-end tests (the app's half is
 * desktop/src/e2e.rs, the input and shots scripts/e2e-driver.ts).
 *
 * This file is bundled on its own by scripts/e2e.ts and injected into the
 * real app's webview; it never ships in the app. A scenario drives the app
 * with real input (keys, clicks, drags go through X11 → GTK → WebKit) and
 * checks the DOM:
 *
 *   scenario("Markdown: # makes a heading", async (t) => {
 *     await t.newPage();
 *     await t.type("# Title ");
 *     t.expect(t.caretBlock()?.matches(".blk--heading"), "a heading block");
 *   });
 *
 * Scenarios run one after another in registration order; each starts from
 * whatever the previous left, so each sets up what it needs (`newPage`).
 *
 * Besides input and checks, a scenario can read and write files in the
 * throwaway home (`t.file`, `t.writeFile`), read the window's frame and
 * X11 properties (`t.frame`, `t.windowProperty`), and quit the app to
 * see what a restart brings back (`t.quitAndRestart`, `t.restarted`).
 */

type Ack = { resolve: (value: unknown) => void; reject: (error: Error) => void };

declare global {
  interface Window {
    __e2eAck?: (id: number, error: string | null, value?: unknown) => void;
    __noterLog?: (msg: string) => void;
    /** Set by the app (desktop/src/e2e.rs) when it was restarted by `t.quitAndRestart()`: the scenario to resume. */
    __e2eResume?: string;
  }
}

const pending = new Map<number, Ack>();
let nextId = 1;

window.__e2eAck = (id, error, value) => {
  const ack = pending.get(id);
  if (!ack) return;
  pending.delete(id);
  if (error) ack.reject(new Error(error));
  else ack.resolve(value);
};

/** Sends one request to the app's side (desktop/src/e2e.rs, scripts/e2e-driver.ts) and waits for it to be carried out; some answer with a value. */
function send(op: string, data: Record<string, unknown> = {}): Promise<unknown> {
  const id = nextId++;
  const done = new Promise<unknown>((resolve, reject) => {
    pending.set(id, { resolve, reject });
    setTimeout(() => {
      if (pending.delete(id)) reject(new Error(`no answer to ${op}`));
    }, 20000);
  });
  window.__noterLog?.(`E2E ${JSON.stringify({ op, id, ...data })}`);
  return done;
}

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** An element by selector, or the first visible element whose text is `text` (`text=Settings`). */
export function find(target: string | Element, root: ParentNode = document): HTMLElement | null {
  if (typeof target !== "string") return target as HTMLElement;
  if (target.startsWith("text=")) {
    const wanted = target.slice(5).trim();
    const all = [...root.querySelectorAll<HTMLElement>("button, [role=menuitem], [role=tab], [role=treeitem], a, label, span, div, li")];
    return all.find((el) => visible(el) && el.textContent?.trim() === wanted) ?? null;
  }
  return root.querySelector<HTMLElement>(target);
}

export function visible(el: Element): boolean {
  const rect = el.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return false;
  const style = getComputedStyle(el);
  return style.visibility !== "hidden" && style.display !== "none" && Number(style.opacity) > 0.01;
}

export class TestFailure extends Error {}

/** A native dialog the app asked for, as `t.dialogs` reports it (its message, or a file chooser's starting folder). */
export type DialogSeen = { kind: "message" | "file"; title: string; message: string; detail: string; buttons: string[]; answered: boolean };

/** A file or folder in the test's home folder, as `t.file` reports it. */
export type FileInfo = { exists: boolean; isDirectory: boolean; text: string | null; entries: string[] };

/** What a scenario gets: real input, waiting, checks. */
export class T {
  /**
   * True in the second half of a scenario that called `quitAndRestart`:
   * the app was quit through its own window and started again (same home
   * folder), and the scenario runs once more from the top.
   */
  restarted = false;

  /** Presses keys together: "ctrl+shift+p", "Escape", "F2". */
  async key(combo: string): Promise<void> {
    await send("key", { combo });
  }

  /**
   * Holds keys down ("ctrl", "shift") until `keyUp`: for what a held key
   * does while the pointer moves (Ctrl-hover previews). Always pair it
   * with `keyUp` in a `finally`.
   */
  async keyDown(...keys: string[]): Promise<void> {
    await send("hold", { keys, down: true });
  }

  async keyUp(...keys: string[]): Promise<void> {
    await send("hold", { keys, down: false });
  }

  /**
   * Native dialogs are scripted in an end-to-end run (a GTK modal would
   * stop the bridge): queues the answers the next dialogs get, in order —
   * `{ button: 1 }` presses a message box's second button, `{ paths:
   * ["~/Notes"] }` is what a file chooser picks. A dialog with nothing
   * queued is cancelled. Returns (and forgets) the dialogs asked so far.
   */
  async answerDialogs(answers: { button?: number; paths?: string[] }[]): Promise<DialogSeen[]> {
    return (await send("dialogs", { answers })) as DialogSeen[];
  }

  /** The native dialogs the app asked for since the last call (each forgotten once read). */
  async dialogs(): Promise<DialogSeen[]> {
    return (await send("dialogs", {})) as DialogSeen[];
  }

  /** Types text with real key presses ("\n" is Enter). */
  async type(text: string): Promise<void> {
    await send("type", { text });
  }

  /**
   * A file or folder in the test's (throwaway) home folder, read by the
   * driver: `~/Noter/session.json`, or a path relative to the home folder.
   * Paths outside the home folder are refused.
   */
  async file(path: string): Promise<FileInfo> {
    return (await send("fs", { action: "read", path })) as FileInfo;
  }

  /** Writes a file in the test's home folder (folders made as needed), to set up a scenario. */
  async writeFile(path: string, text: string): Promise<void> {
    await send("fs", { action: "write", path, text });
  }

  /** The repository the test runs from (absolute), for its own files. */
  async repo(): Promise<string> {
    return (await send("fs", { action: "repo", path: "" })) as string;
  }

  /** The test's home folder (absolute). */
  async home(): Promise<string> {
    return (await send("fs", { action: "home", path: "" })) as string;
  }

  /** An X11 property of the app's window, as `xprop` prints it ("WM_CLASS(STRING) = …"). */
  async windowProperty(name: string): Promise<string> {
    return (await send("xprop", { name })) as string;
  }

  /** The window's frame on screen, as the app sees it. */
  async frame(): Promise<{ x: number; y: number; width: number; height: number; zoom: number | null }> {
    return (await send("frame")) as { x: number; y: number; width: number; height: number; zoom: number | null };
  }

  /**
   * Quits the app the way a person does — `quit` clicks or presses
   * whatever closes it — and has the runner start it again with the same
   * home folder. The scenario then runs again from the top with
   * `t.restarted` true. Fails if the app is still running after 15 s.
   */
  async quitAndRestart(scenarioName: string, quit: () => Promise<void>): Promise<never> {
    await send("restart", { name: scenarioName });
    await quit();
    await sleep(15000);
    throw new TestFailure("the app did not quit");
  }

  /** Clicks the middle of an element (scrolled into view first), or a point; `mods` are held meanwhile (["ctrl"], ["shift"]). */
  async click(
    target: string | Element | [number, number],
    options: { button?: "left" | "right" | "middle" | "wheelUp" | "wheelDown"; double?: boolean; mods?: string[] } = {},
  ): Promise<void> {
    const [x, y] = Array.isArray(target) ? target : await this.centre(target);
    // X11 sends a mouse wheel notch as a press of button 4 (up) or 5 (down).
    const buttons = { left: 1, middle: 2, right: 3, wheelUp: 4, wheelDown: 5 } as const;
    const button = buttons[options.button ?? "left"];
    await send("click", { x, y, button, double: !!options.double, ...(options.mods?.length ? { mods: options.mods } : {}) });
  }

  rightClick(target: string | Element): Promise<void> {
    return this.click(target, { button: "right" });
  }

  doubleClick(target: string | Element): Promise<void> {
    return this.click(target, { double: true });
  }

  /** Moves the pointer over an element's middle, or to a point (page coordinates; outside the page reaches other windows). */
  async hover(target: string | Element | [number, number]): Promise<void> {
    const [x, y] = Array.isArray(target) ? target : await this.centre(target);
    await send("move", { x, y });
  }

  /**
   * Presses at `from`, moves to `to` in small steps and releases there.
   * `hold` keeps the button down that many ms at `to` before the release
   * (a hover that opens a folded row, or time to look at a drop marker:
   * start the drag without awaiting it and watch the page meanwhile).
   * `slow` moves in many small, paced steps and nudges the pointer at
   * `to` before the release: what a native (HTML) drag and drop needs,
   * whose session starts only after the first moves.
   */
  async drag(from: string | Element | [number, number], to: string | Element | [number, number], options: { hold?: number; slow?: boolean; cancel?: boolean } = {}): Promise<void> {
    const a = Array.isArray(from) ? from : await this.centre(from);
    const b = Array.isArray(to) ? to : await this.centre(to);
    // A beat over the target before letting go: GTK drops only where the page has answered the last move.
    await send("drag", { from: a, to: b, hold: options.hold ?? 250, ...(options.slow ? { slow: true } : {}), ...(options.cancel ? { cancel: true } : {}) });
  }

  /**
   * Saves a screenshot as <out>/shots/<name>.png: the whole screen, or only
   * the app window with `{ window: true }` (and `dir` for another folder).
   */
  async shot(name: string, options: { window?: boolean; dir?: string } = {}): Promise<void> {
    await send("shot", { name, ...options });
  }

  log(text: string): void {
    window.__noterLog?.(`E2E ${JSON.stringify({ op: "log", id: 0, text })}`);
  }

  private async centre(target: string | Element): Promise<[number, number]> {
    const el = await this.waitFor(target);
    el.scrollIntoView({ block: "nearest", inline: "nearest" });
    // Measured now and again after the scroll settles; a repaint that
    // replaced the element meanwhile (its twin drawn in the same place)
    // leaves the first measure, not the detached element's 0,0.
    let rect = el.getBoundingClientRect();
    await sleep(30);
    if (el.isConnected) rect = el.getBoundingClientRect();
    return [rect.left + rect.width / 2, rect.top + rect.height / 2];
  }

  /** Waits for an element (visible) or a condition; fails after `ms`. */
  async waitFor(target: string | Element, ms?: number): Promise<HTMLElement>;
  async waitFor<V>(check: () => V | null | undefined | false, ms?: number, what?: string): Promise<V>;
  async waitFor(target: unknown, ms = 4000, what?: string): Promise<unknown> {
    const started = performance.now();
    for (;;) {
      let value: unknown;
      if (typeof target === "function") value = (target as () => unknown)();
      else {
        const el = find(target as string | Element);
        value = el && visible(el) ? el : null;
      }
      if (value) return value;
      if (performance.now() - started > ms) {
        throw new TestFailure(`timed out waiting for ${what ?? (typeof target === "string" ? target : "a condition")}`);
      }
      await sleep(50);
    }
  }

  /** Waits until `selector` matches nothing visible. */
  async waitGone(selector: string, ms = 4000): Promise<void> {
    await this.waitFor(() => ![...document.querySelectorAll(selector)].some(visible), ms, `${selector} to go away`);
  }

  expect(condition: unknown, message: string): void {
    if (!condition) throw new TestFailure(message);
  }

  equal<V>(actual: V, expected: V, message: string): void {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      throw new TestFailure(`${message}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    }
  }

  /** The block element holding the caret. */
  caretBlock(): HTMLElement | null {
    const node = getSelection()?.anchorNode ?? null;
    const el = node instanceof Element ? node : node?.parentElement ?? null;
    return el?.closest<HTMLElement>("[data-block]") ?? document.activeElement?.closest<HTMLElement>("[data-block]") ?? null;
  }

  /** The visible menu (popup) if one is open. */
  menu(): HTMLElement | null {
    return [...document.querySelectorAll<HTMLElement>(".pop")].filter(visible).pop() ?? null;
  }

  /** Closes menus and dialogs. */
  async escape(times = 2): Promise<void> {
    for (let i = 0; i < times; i++) await this.key("Escape");
  }
}

type Scenario = { name: string; run: (t: T) => Promise<void> };
const scenarios: Scenario[] = [];

export function scenario(name: string, run: (t: T) => Promise<void>): void {
  scenarios.push({ name, run });
}

/** More open notes than this and the harness closes the others before a scenario. */
const OPEN_NOTES_KEPT = 12;

/** Runs every registered scenario (or those whose name contains NOTER_E2E_ONLY; with NOTER_E2E_PART "2/6", the second sixth of them), reporting each. */
export async function runAll(only?: string, part?: string): Promise<void> {
  const t = new T();
  // Which document runs the scenarios (one per page load; more than one means the page was replaced mid-run).
  t.log(`scenarios start in ${location.href} (document from ${new Date(performance.timeOrigin).toISOString()})`);
  // The app is ready once its window parts are drawn.
  await t.waitFor(() => document.querySelector("#tabs, #sidebar") && document.querySelector("[data-block], .sheet"), 30000, "the app to start");
  await sleep(800);
  // Xvfb has no window manager: the window gets keyboard focus from a click.
  // The status bar is a safe place to click.
  // macOS and Windows have one, and no driver to click with (scripts/e2e.ts).
  if (/linux/i.test(navigator.platform)) await t.click([Math.round(window.innerWidth / 2), window.innerHeight - 6]);
  let passed = 0;
  let failed = 0;
  // After `quitAndRestart` the app is a new process: skip to the scenario that quit it, which runs again.
  let resume = window.__e2eResume ?? "";
  if (resume && !scenarios.some((entry) => entry.name === resume)) {
    await send("result", { name: resume, ok: false, error: "the restarted app has no scenario of that name", ms: 0 });
    resume = "";
  }
  const [nth, parts] = (part || "1/1").split("/").map(Number) as [number, number];
  // "a|b" runs the scenarios whose name has a or b (scripts/screenshots.ts resumes with the ones left).
  const chosen = scenarios.filter(({ name }) => !only || only.split("|").some((part) => name.toLowerCase().includes(part.trim().toLowerCase())));
  // Neighbours stay together: some scenarios go on from the one before.
  const from = (n: number) => Math.round((chosen.length * n) / parts);
  for (const { name, run } of chosen.slice(from(nth - 1), from(nth))) {
    if (resume) {
      if (name !== resume) continue;
      resume = "";
      t.restarted = true;
    } else {
      t.restarted = false;
    }
    // A long run piles up the notes earlier scenarios opened, and a window
    // with a hundred open notes is not what a scenario means to test: past
    // a handful, all but the note in front are closed (unsaved ones without
    // asking) before the next scenario starts (task 89.1).
    const closeOthers = (window as { __noterCloseOthers?: () => number }).__noterCloseOthers;
    if (closeOthers && !t.restarted && document.querySelectorAll("#tabs [role=tab]").length > OPEN_NOTES_KEPT) {
      const closed = closeOthers();
      t.log(`closed ${closed} notes left open by earlier scenarios`);
      await sleep(300);
    }
    const started = performance.now();
    try {
      await run(t);
      passed++;
      await send("result", { name, ok: true, ms: Math.round(performance.now() - started) });
    } catch (error) {
      failed++;
      const message = error instanceof Error ? error.message : String(error);
      try {
        await t.shot(`FAIL ${name}`);
      } catch {
        /* the failure matters more than its picture */
      }
      await send("result", { name, ok: false, error: message, ms: Math.round(performance.now() - started) });
      try {
        await t.escape(3);
      } catch {
        /* best effort */
      }
    }
  }
  await send("done", { passed, failed });
}
