/**
 * Helpers for the shell tests (src/mainview/app/shell.*.test.ts): the
 * title bar's menus opened and driven entry by entry, the dialog on top
 * read and answered, the toasts read, and the app put back to one clean
 * note between tests.
 */
import { $, $$, backend, click, settle, until } from "../app";

async function stateModule() {
  return await import("../../src/mainview/state");
}

/** Every open menu, outermost first. */
export function pops(): HTMLElement[] {
  return $$(".pop");
}

/** The labels of a menu's entries. */
export function labels(pop: HTMLElement): string[] {
  return $$("[role^=menuitem]", pop).map((el) => el.querySelector(".pop__label")?.textContent ?? "");
}

/** The entry of `pop` labelled `label` (exact, or matching a RegExp). */
export function entry(pop: HTMLElement, label: string | RegExp): HTMLButtonElement {
  const found = $$("[role^=menuitem]", pop).find((el) => {
    const text = el.querySelector(".pop__label")?.textContent ?? "";
    return typeof label === "string" ? text === label : label.test(text);
  });
  if (!found) throw new Error(`no entry ${label} in: ${labels(pop).join(" | ")}`);
  return found as HTMLButtonElement;
}

/** Opens a title-bar menu ("File", "Edit", …, "Menu") and returns it. */
export function openMenu(name: string): HTMLElement {
  closeMenus();
  const button = $(`#tb-menu-${name.toLowerCase()}`);
  click(button);
  const all = pops();
  const top = all.find((pop) => !pop.classList.contains("pop--sub"));
  if (!top) throw new Error(`the ${name} menu did not open`);
  return top;
}

/** Opens the submenu `label` of `pop` and returns it. */
export function openSub(pop: HTMLElement, label: string | RegExp): HTMLElement {
  click(entry(pop, label));
  const subs = pops().filter((el) => el.classList.contains("pop--sub"));
  const sub = subs[subs.length - 1];
  if (!sub) throw new Error(`no submenu under ${label}`);
  return sub;
}

/**
 * Follows a path through the title bar: openPath("File", "Export", "PDF")
 * opens File, then Export, then clicks PDF. Returns the last menu when the
 * path ends on a submenu.
 */
export function menuPath(name: string, ...path: (string | RegExp)[]): HTMLElement {
  let pop = openMenu(name);
  for (let i = 0; i < path.length; i++) {
    const label = path[i]!;
    const el = entry(pop, label);
    if (i === path.length - 1 && el.getAttribute("aria-haspopup") !== "menu") {
      if (el.disabled) throw new Error(`${label} is disabled`);
      click(el);
      return pop;
    }
    pop = openSub(pop, label);
  }
  return pop;
}

/** Whether the entry at the end of the path is disabled (the menu is closed afterwards). */
export function isDisabled(name: string, ...path: (string | RegExp)[]): boolean {
  let pop = openMenu(name);
  for (const label of path.slice(0, -1)) pop = openSub(pop, label);
  const disabled = entry(pop, path[path.length - 1]!).disabled;
  closeMenus();
  return disabled;
}

export function closeMenus(): void {
  document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  for (const pop of pops()) pop.remove();
  for (const el of $$('[data-menu-open="true"]')) el.dataset.menuOpen = "false";
}

/** The dialogs that are open, oldest first. */
export function dialogsOpen(): HTMLElement[] {
  return $$("#modal-root .modal");
}

/** The dialog on top, or null. */
export function topDialog(): HTMLElement | null {
  const all = dialogsOpen();
  return all[all.length - 1] ?? null;
}

/** Waits for a dialog headed `title` and returns it. */
export async function dialog(title: string | RegExp): Promise<HTMLElement> {
  return until(
    () =>
      dialogsOpen().find((el) => {
        const head = el.querySelector(".modal__head")?.textContent ?? "";
        return typeof title === "string" ? head === title : title.test(head);
      }),
    2000,
    `dialog ${title}`,
  );
}

/** A button of `root` by its text. */
export function button(root: ParentNode, text: string | RegExp): HTMLButtonElement {
  const found = $$("button", root as HTMLElement).find((el) => {
    const content = (el.textContent ?? "").trim();
    return typeof text === "string" ? content === text : text.test(content);
  });
  if (!found) throw new Error(`no button ${text}`);
  return found as HTMLButtonElement;
}

/** Closes every dialog (Escape on each, then whatever is left is dropped). */
export function closeDialogs(): void {
  for (let i = 0; i < 6 && dialogsOpen().length; i++) {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  }
  const root = document.getElementById("modal-root");
  if (root) root.replaceChildren();
}

/** The toasts' texts, oldest first. */
export function toasts(): string[] {
  return $$("#toasts .toast").map((el) => el.textContent ?? "");
}

export function clearToasts(): void {
  document.getElementById("toasts")?.replaceChildren();
}

/** Waits for a toast containing `text`. */
export async function toastWith(text: string | RegExp): Promise<string> {
  return until(
    () => toasts().find((t) => (typeof text === "string" ? t.includes(text) : text.test(t))),
    2000,
    `toast ${text}`,
  );
}

/**
 * Back to one clean, unsaved note in front: menus and dialogs closed,
 * the studio and planner shut, other tabs closed without asking, backend
 * overrides cleared.
 */
export async function resetShell(): Promise<void> {
  const { tabs, state, studio, file, paint, blockRange, tablePick } = await stateModule();
  const { closeModes } = await import("../../src/mainview/modes");
  closeMenus();
  closeDialogs();
  backend.reset();
  // Close everything without the save prompt: mark every note clean first.
  for (const note of tabs.list()) note.dirty = false;
  state.dirty = false;
  if (state.dia.blockId) studio.close();
  closeModes();
  for (const note of [...tabs.list()]) await tabs.close(note.id);
  await file.new();
  for (const note of [...tabs.list()].slice(0, -1)) await tabs.close(note.id);
  blockRange.clear(false);
  tablePick.set(null, false);
  state.blockId = null;
  paint();
  await settle();
  clearToasts();
  (document.activeElement as HTMLElement | null)?.blur?.();
}
