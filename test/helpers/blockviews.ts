/**
 * Helpers for the block-view tests (kanban, base, embed, graph,
 * sequence, canvas, hover preview): a fresh page with given blocks in
 * the booted app, and small finders for menus, dialogs and toasts.
 */
import { $, $$, click, findByText, settle } from "../app";
import { newPage } from "../../src/shared/document";
import type { Block, DocPage } from "../../src/shared/types";
import { edit, paint, state } from "../../src/mainview/state";

/** Puts a new page holding `blocks` at the end of the note, opens it and paints. */
export async function openPageWith(blocks: Block[], title = "Test page", patch: Partial<DocPage> = {}): Promise<DocPage> {
  const page = { ...newPage(title, blocks), ...patch };
  edit((doc) => void doc.pages.push(page), "sidebar");
  state.pageId = page.id;
  state.blockId = null;
  paint();
  await settle();
  return page;
}

/** Puts `pages` at the end of the note (the first one opened), as one tree under it when their levels say so. */
export async function openPages(pages: DocPage[]): Promise<DocPage[]> {
  edit((doc) => void doc.pages.push(...pages), "sidebar");
  state.pageId = pages[0]!.id;
  state.blockId = null;
  paint();
  await settle();
  return pages;
}

/** The block's shell on the sheet. */
export function blockEl(id: string): HTMLElement {
  return $(`.blk[data-block="${id}"]`);
}

/** The open menu's entry labelled `label` (exact match on its label). */
export function menuItem(label: string | RegExp): HTMLButtonElement | null {
  const items = $$(".pop [role^=menuitem]") as HTMLButtonElement[];
  return (
    items.find((item) => {
      const text = item.querySelector(".pop__label")?.textContent ?? "";
      return typeof label === "string" ? text === label : label.test(text);
    }) ?? null
  );
}

/** Clicks the open menu's entry `label`; throws if there is none. */
export function chooseMenu(label: string | RegExp): void {
  const item = menuItem(label);
  if (!item) throw new Error(`no menu entry ${label}; have: ${$$(".pop .pop__label").map((el) => el.textContent).join(" | ")}`);
  click(item);
}

/** The dialog on top, or null. */
export function topDialog(): HTMLElement | null {
  const all = $$("#modal-root .modal");
  return all[all.length - 1] ?? null;
}

/** A button in the top dialog by its text. */
export function dialogButton(text: string | RegExp): HTMLButtonElement {
  const dialog = topDialog();
  if (!dialog) throw new Error("no dialog open");
  const found = $$("button", dialog).find((el) => (typeof text === "string" ? el.textContent?.trim() === text : text.test(el.textContent ?? "")));
  if (!found) throw new Error(`no button ${text} in the dialog; have: ${$$("button", dialog).map((el) => el.textContent?.trim()).join(" | ")}`);
  return found as HTMLButtonElement;
}

/** Toast texts showing now. */
export function toasts(): string[] {
  return $$("#toasts .toast").map((el) => el.textContent ?? "");
}

export function closeAllDialogs(): void {
  for (const box of $$("#modal-root .backdrop")) box.remove();
  for (const pop of $$(".pop")) pop.remove();
}

/** A button by its text, under `root`. */
export function button(text: string | RegExp, root: ParentNode = document): HTMLButtonElement {
  const found = findByText(text, "button", root);
  if (!found) throw new Error(`no button ${text}`);
  return found as HTMLButtonElement;
}

export { settle };
