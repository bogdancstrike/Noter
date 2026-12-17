/**
 * The whole app, in process, for view tests: index.html's body in
 * happy-dom, src/mainview/index.ts booted against the real Bun handlers
 * (test/fakes/backend.ts) over a scratch home folder.
 *
 *   import { boot } from "../../test/app";
 *   const app = await boot();
 *
 * `boot` runs once per test file (bun test --isolate / --parallel give
 * each file a fresh DOM and module registry); later calls return the
 * same app.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { backend, relayToView } from "./fakes/backend";
import { sendToView } from "./fakes/electrobun-view";

const SRC = join(import.meta.dir, "..", "src");

/** Lets pending promises, microtasks and zero-delay timers run. */
export async function settle(rounds = 3): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

/** Waits until `check` returns something truthy (or throws after `ms`). */
export async function until<T>(check: () => T, ms = 2000, what = "condition"): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  for (;;) {
    const value = check();
    if (value) return value as NonNullable<T>;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

export function bodyHtml(): string {
  const html = readFileSync(join(SRC, "mainview", "index.html"), "utf8");
  const body = /<body>([\s\S]*)<\/body>/.exec(html)?.[1] ?? "";
  return body.replace(/<script[\s\S]*?<\/script>/g, "");
}

let booted: Promise<void> | null = null;

/** Boots the app once: index.html's body, then src/mainview/index.ts. */
export function boot(): Promise<void> {
  booted ??= (async () => {
    document.body.innerHTML = bodyHtml();
    relayToView((name, payload) => sendToView(name, payload));
    await import(join(SRC, "mainview", "index.ts"));
    await settle(10);
  })();
  return booted;
}

export { backend, sendToView };

/* ------------------------------------------------------------------ *
 * Input
 * ------------------------------------------------------------------ */

export function $(selector: string, root: ParentNode = document): HTMLElement {
  const found = root.querySelector<HTMLElement>(selector);
  if (!found) throw new Error(`nothing matches ${selector}`);
  return found;
}

export function $$(selector: string, root: ParentNode = document): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(selector)];
}

/** The first element under `root` matching `selector` whose text includes `text`. */
export function byText(text: string | RegExp, selector = "*", root: ParentNode = document): HTMLElement {
  const found = findByText(text, selector, root);
  if (!found) throw new Error(`no ${selector} with text ${text}`);
  return found;
}

export function findByText(text: string | RegExp, selector = "*", root: ParentNode = document): HTMLElement | null {
  const all = [...root.querySelectorAll<HTMLElement>(selector)];
  const matches = (el: HTMLElement) => {
    const content = (el.textContent ?? "").trim();
    return typeof text === "string" ? content.includes(text) : text.test(content);
  };
  // The deepest match: the element itself, not its ancestors.
  const hits = all.filter(matches);
  return hits.find((el) => !hits.some((other) => other !== el && el.contains(other))) ?? null;
}

export function click(el: Element, init: MouseEventInit = {}): void {
  el.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true, ...init }));
  el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, ...init }));
  el.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, cancelable: true, ...init }));
  el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, ...init }));
  el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...init }));
}

export function contextMenu(el: Element, init: MouseEventInit = {}): void {
  el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, ...init }));
}

export interface KeyInit {
  ctrl?: boolean;
  shift?: boolean;
  alt?: boolean;
  meta?: boolean;
  code?: string;
}

function codeFor(key: string): string {
  if (/^[a-z]$/i.test(key)) return `Key${key.toUpperCase()}`;
  if (/^[0-9]$/.test(key)) return `Digit${key}`;
  if (key === " ") return "Space";
  return key;
}

/** Sends keydown (then keyup) to `target` (the focused element by default). Returns false when it was prevented. */
export function key(name: string, init: KeyInit = {}, target: Element | null = document.activeElement ?? document.body): boolean {
  const options: KeyboardEventInit = {
    key: name,
    code: init.code ?? codeFor(name),
    ctrlKey: !!init.ctrl,
    shiftKey: !!init.shift,
    altKey: !!init.alt,
    metaKey: !!init.meta,
    bubbles: true,
    cancelable: true,
  };
  const el = target ?? document.body;
  const down = new KeyboardEvent("keydown", options);
  const ok = el.dispatchEvent(down);
  el.dispatchEvent(new KeyboardEvent("keyup", options));
  return ok;
}

/** Sets an input's value and fires input + change. */
export function type(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string): void {
  el.value = value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}
