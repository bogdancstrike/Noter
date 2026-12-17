/**
 * Helpers for the editor tests (src/mainview/editor*.test.ts,
 * format.test.ts, blockpicker.test.ts): a page built from blocks and
 * painted, the open menu read and driven, a caret or a selection put in
 * an editable, and the engine's editing commands (`execCommand`, which
 * happy-dom does not have) recorded.
 */
import type { Block } from "../../src/shared/types";
import { $, $$, click, settle } from "../app";

/** The state module, imported lazily so it is the instance the booted app uses. */
async function stateModule() {
  return await import("../../src/mainview/state");
}

/** Puts `blocks` on the page in front (as its only blocks) and paints the sheet. */
export async function page(...blocks: Block[]): Promise<Block[]> {
  const { currentPage, state, paint, blockRange, tablePick } = await stateModule();
  blockRange.clear(false);
  tablePick.set(null, false);
  const p = currentPage();
  p.blocks = blocks;
  state.blockId = null;
  paint("doc", "chrome");
  return blocks;
}

/** The shell of a block in the sheet. */
export function shell(id: string): HTMLElement {
  return $(`#doc [data-block="${id}"]`);
}

/** The first editable text of a block (or the one for an item or cell id). */
export function field(blockId: string, itemId?: string): HTMLElement {
  return itemId ? $(`#doc [data-item="${itemId}"], #doc [data-cell="${itemId}"]`) : $(`#doc [data-block="${blockId}"] .rt`);
}

/** The menu that is open (the outermost, or the last submenu), or null. */
export function openMenu(sub = false): HTMLElement | null {
  const pops = $$(".pop");
  if (!pops.length) return null;
  return sub ? pops[pops.length - 1]! : (pops.find((p) => !p.classList.contains("pop--sub")) ?? null);
}

/** The labels of the open menu's entries. */
export function menuLabels(sub = false): string[] {
  const pop = openMenu(sub);
  if (!pop) return [];
  return $$("[role^=menuitem]", pop).map((el) => el.querySelector(".pop__label")?.textContent ?? "");
}

/** The entry of the open menu (or its open submenu) whose label is `label`. */
export function menuItem(label: string | RegExp, sub = false): HTMLButtonElement {
  const pop = openMenu(sub);
  if (!pop) throw new Error("no menu is open");
  const found = $$("[role^=menuitem]", pop).find((el) => {
    const text = el.querySelector(".pop__label")?.textContent ?? "";
    return typeof label === "string" ? text === label : label.test(text);
  });
  if (!found) throw new Error(`no menu entry ${label} in ${menuLabels(sub).join(" | ")}`);
  return found as HTMLButtonElement;
}

/** Clicks an entry of the open menu (`sub`: of its open submenu). */
export async function choose(label: string | RegExp, sub = false): Promise<void> {
  click(menuItem(label, sub));
  await settle();
}

/** Opens an entry's submenu by hovering it. */
export function hover(el: Element): void {
  el.dispatchEvent(new MouseEvent("mouseenter", { bubbles: false }));
}

/** Closes any open menu. */
export async function closeMenus(): Promise<void> {
  const { closeMenu } = await import("../../src/mainview/dom");
  closeMenu();
}

/** Puts the caret in `el`: at its start, its end, or `offset` into its first text. */
export function caret(el: Node, at: "start" | "end" | number = "end"): void {
  const range = document.createRange();
  if (typeof at === "number") {
    const text = firstText(el) ?? el;
    range.setStart(text, at);
  } else {
    range.selectNodeContents(el);
    range.collapse(at === "start");
  }
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
}

/** Selects from `start` to `end` in `el`'s text nodes (by character offsets across them). */
export function selectText(el: Node, start = 0, end?: number): Range {
  const texts: Text[] = [];
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let node = walk.nextNode(); node; node = walk.nextNode()) texts.push(node as Text);
  const total = texts.reduce((sum, t) => sum + t.data.length, 0);
  const stop = end ?? total;
  // A start prefers the head of the next text node, an end the tail of this one.
  const locate = (offset: number, isEnd: boolean): [Text, number] => {
    let left = offset;
    for (const t of texts) {
      if (isEnd ? left <= t.data.length : left < t.data.length) return [t, left];
      left -= t.data.length;
    }
    const last = texts[texts.length - 1]!;
    return [last, last.data.length];
  };
  const range = document.createRange();
  const [a, ao] = locate(start, false);
  const [b, bo] = locate(stop, true);
  range.setStart(a, ao);
  range.setEnd(b, bo);
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  return range;
}

export function firstText(el: Node): Text | null {
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  return walk.nextNode() as Text | null;
}

/**
 * Records `document.execCommand` calls (happy-dom has none); `result` is
 * what it answers. "copy" fires a copy event the way an engine does, and
 * what its listeners put on the clipboard is kept in `copied`.
 */
export function recordCommands(result: boolean | ((name: string, value?: string) => boolean) = false): {
  calls: [string, string | undefined][];
  copied: Record<string, string>;
  restore: () => void;
} {
  const calls: [string, string | undefined][] = [];
  const copied: Record<string, string> = {};
  const doc = document as unknown as { execCommand?: (name: string, ui?: boolean, value?: string) => boolean };
  const before = doc.execCommand;
  doc.execCommand = (name: string, _ui?: boolean, value?: string) => {
    calls.push([name, value]);
    if (name === "copy") {
      for (const key of Object.keys(copied)) delete copied[key];
      const event = new Event("copy", { bubbles: true, cancelable: true }) as ClipboardEvent;
      Object.defineProperty(event, "clipboardData", {
        value: { setData: (type: string, data: string) => void (copied[type] = data), getData: (type: string) => copied[type] ?? "" },
      });
      document.dispatchEvent(event);
    }
    return typeof result === "function" ? result(name, value) : result;
  };
  return {
    calls,
    copied,
    restore: () => {
      doc.execCommand = before;
    },
  };
}

/** A paste event carrying `data` (MIME type → text) and optionally files. */
export function pasteEvent(data: Record<string, string>, files: File[] = []): ClipboardEvent {
  const transfer = {
    getData: (type: string) => data[type] ?? "",
    setData: () => {},
    types: Object.keys(data),
    files: Object.assign([...files], { item: (i: number) => files[i] ?? null }),
  } as unknown as DataTransfer;
  const event = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
  Object.defineProperty(event, "clipboardData", { value: transfer });
  return event;
}

/** The text of the toasts shown so far. */
export function toasts(): string[] {
  return $$("#toasts .toast").map((el) => el.textContent ?? "");
}

export async function clearToasts(): Promise<void> {
  for (const el of $$("#toasts .toast")) el.remove();
}

export { $, $$, click, settle };
