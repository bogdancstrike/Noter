/**
 * The in-page half of the end-to-end tests (the Bun half is bun/e2e.ts).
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
 */

type Ack = { resolve: () => void; reject: (error: Error) => void };

declare global {
  interface Window {
    __e2eAck?: (id: number, error: string | null) => void;
    __noterLog?: (msg: string) => void;
  }
}

const pending = new Map<number, Ack>();
let nextId = 1;

window.__e2eAck = (id, error) => {
  const ack = pending.get(id);
  if (!ack) return;
  pending.delete(id);
  if (error) ack.reject(new Error(error));
  else ack.resolve();
};

/** Sends one request to the Bun side and waits for it to be carried out. */
function send(op: string, data: Record<string, unknown> = {}): Promise<void> {
  const id = nextId++;
  const done = new Promise<void>((resolve, reject) => {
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

/** What a scenario gets: real input, waiting, checks. */
export class T {
  /** Presses keys together: "ctrl+shift+p", "Escape", "F2". */
  key(combo: string): Promise<void> {
    return send("key", { combo });
  }

  /** Types text with real key presses ("\n" is Enter). */
  type(text: string): Promise<void> {
    return send("type", { text });
  }

  /** Clicks the middle of an element (scrolled into view first), or a point; `mods` are held meanwhile (["ctrl"], ["shift"]). */
  async click(
    target: string | Element | [number, number],
    options: { button?: "left" | "right" | "middle"; double?: boolean; mods?: string[] } = {},
  ): Promise<void> {
    const [x, y] = Array.isArray(target) ? target : await this.centre(target);
    const button = options.button === "right" ? 3 : options.button === "middle" ? 2 : 1;
    await send("click", { x, y, button, double: !!options.double, ...(options.mods?.length ? { mods: options.mods } : {}) });
  }

  rightClick(target: string | Element): Promise<void> {
    return this.click(target, { button: "right" });
  }

  doubleClick(target: string | Element): Promise<void> {
    return this.click(target, { double: true });
  }

  async hover(target: string | Element): Promise<void> {
    const [x, y] = await this.centre(target);
    await send("move", { x, y });
  }

  async drag(from: string | Element | [number, number], to: string | Element | [number, number]): Promise<void> {
    const a = Array.isArray(from) ? from : await this.centre(from);
    const b = Array.isArray(to) ? to : await this.centre(to);
    await send("drag", { from: a, to: b });
  }

  /**
   * Saves a screenshot as <out>/shots/<name>.png: the whole screen, or only
   * the app window with `{ window: true }` (and `dir` for another folder).
   */
  shot(name: string, options: { window?: boolean; dir?: string } = {}): Promise<void> {
    return send("shot", { name, ...options });
  }

  log(text: string): void {
    window.__noterLog?.(`E2E ${JSON.stringify({ op: "log", id: 0, text })}`);
  }

  private async centre(target: string | Element): Promise<[number, number]> {
    const el = await this.waitFor(target);
    el.scrollIntoView({ block: "nearest", inline: "nearest" });
    await sleep(30);
    const rect = el.getBoundingClientRect();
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

/** Runs every registered scenario (or those whose name contains NOTER_E2E_ONLY), reporting each. */
export async function runAll(only?: string): Promise<void> {
  const t = new T();
  // The app is ready once its window parts are drawn.
  await t.waitFor(() => document.querySelector("#tabs, #sidebar") && document.querySelector("[data-block], .sheet"), 30000, "the app to start");
  await sleep(800);
  // Xvfb has no window manager: the window gets keyboard focus from a click.
  // The status bar is a safe place to click.
  await t.click([Math.round(window.innerWidth / 2), window.innerHeight - 6]);
  let passed = 0;
  let failed = 0;
  for (const { name, run } of scenarios) {
    // "a|b" runs the scenarios whose name has a or b (scripts/screenshots.ts resumes with the ones left).
    if (only && !only.split("|").some((part) => name.toLowerCase().includes(part.trim().toLowerCase()))) continue;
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
