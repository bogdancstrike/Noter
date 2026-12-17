/**
 * Helpers for the explorer tests (vaultview, sidebar, itemactions,
 * vaultops, pageheader, reveal, workspacecommands): the vault folder in
 * the fake home, rows of the one explorer tree, menus, dialogs and the
 * quick pick.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { $$, click, key, settle, until } from "../app";
import { menuItem } from "./blockviews";
import { isSecondClick } from "../../src/mainview/dom";

export { chooseMenu, closeAllDialogs, dialogButton, menuItem, openPageWith, openPages, toasts, topDialog } from "./blockviews";

/** The vault folder (~/Noter in the fake home). */
export function vaultDir(): string {
  return join(homedir(), "Noter");
}

/** Writes `files` (relative path → content) into the vault; a path ending in "/" is a folder. */
export function seedVault(files: Record<string, string>): string {
  const root = vaultDir();
  mkdirSync(root, { recursive: true });
  for (const [rel, text] of Object.entries(files)) {
    const path = join(root, rel);
    if (rel.endsWith("/")) mkdirSync(path, { recursive: true });
    else {
      mkdirSync(join(path, ".."), { recursive: true });
      writeFileSync(path, text);
    }
  }
  return root;
}

/** The explorer row of a vault path, or null. */
export function fileRow(path: string): HTMLElement | null {
  return $$(".vault__row").find((row) => row.dataset.path === path) ?? null;
}

/** The explorer row of a vault path, waiting for it to be drawn. */
export function waitRow(path: string): Promise<HTMLElement> {
  return until(() => fileRow(path), 3000, `row ${path}`);
}

/** The page row of a page id, or null. */
export function pageRow(id: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`.tree__row[data-page="${id}"]`);
}

/** The labels of the open menus' entries. */
export function menuLabels(): string[] {
  return $$(".pop .pop__label").map((el) => el.textContent ?? "");
}

/** Waits for a menu entry. */
export function waitMenuItem(label: string | RegExp): Promise<HTMLButtonElement> {
  return until(() => menuItem(label), 2000, `menu entry ${label}`);
}

/** Whether a menu is open. */
export function menuOpen(): boolean {
  return !!document.querySelector(".pop");
}

/** Closes open menus with Escape (as many levels as are open). */
export function escapeMenus(): void {
  for (let i = 0; i < 4 && menuOpen(); i++) key("Escape", {}, document.body);
}

/** The quick pick open now (its input), or null. */
export function quickPickInput(): HTMLInputElement | null {
  return document.querySelector<HTMLInputElement>(".cmdp__input");
}

/** Waits for the quick pick, filters it to `text` and presses Enter (the best match). */
export async function pickQuick(text: string): Promise<void> {
  const input = await until(quickPickInput, 2000, "quick pick");
  input.value = text;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  key("Enter", {}, input);
  await settle();
}

/** The quick pick's row labels (the ones drawn). */
export function quickPickLabels(): string[] {
  return $$(".cmdp__row").map((row) => row.getAttribute("aria-label") ?? "");
}

/** Dismisses the quick pick with Escape. */
export async function dismissQuick(): Promise<void> {
  const input = await until(quickPickInput, 2000, "quick pick");
  key("Escape", {}, input);
  await settle();
}

/** Clicks twice, as a double-click the trees count themselves. */
export function doubleClick(el: Element): void {
  click(el);
  click(el);
}

/** A DataTransfer stand-in for drag events (happy-dom has none on DragEvent). */
export function dragEvent(type: string, init: { relatedTarget?: EventTarget | null } = {}): DragEvent {
  const data = new Map<string, string>();
  const event = new Event(type, { bubbles: true, cancelable: true }) as DragEvent;
  Object.defineProperty(event, "dataTransfer", {
    value: {
      setData: (kind: string, value: string) => data.set(kind, value),
      getData: (kind: string) => data.get(kind) ?? "",
      effectAllowed: "all",
      dropEffect: "none",
      types: [],
      files: [],
      items: [],
      setDragImage: () => {},
    },
  });
  Object.defineProperty(event, "relatedTarget", { value: init.relatedTarget ?? null });
  Object.defineProperty(event, "clientX", { value: 10 });
  Object.defineProperty(event, "clientY", { value: 10 });
  return event;
}

/** Opens `doc` in a tab of its own and closes every other tab (unsaved changes dropped), so the note is the only one open. */
export async function onlyNote(doc: import("../../src/shared/types").NoterDoc, path: string | null = null): Promise<void> {
  const { file, tabs } = await import("../../src/mainview/state");
  file.openDoc(doc, path);
  const keep = tabs.activeId();
  for (const session of [...tabs.list()]) {
    if (session.id === keep) continue;
    session.dirty = false;
    await tabs.close(session.id);
  }
  await settle();
}

/** Forgets the last click, so the next click on a row is not taken for the second of a double-click. */
export function forgetLastClick(): void {
  isSecondClick("\u0000");
}
