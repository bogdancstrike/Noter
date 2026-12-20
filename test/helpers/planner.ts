/**
 * Shared set-up for the planner's whole-app tests (planner.ts,
 * plannerops.ts, plannermenus.ts, plannerdrag.ts): a plan opened in the
 * real planner, and small helpers to find its rows and drive its menus.
 */
import { $, $$, boot, click, settle } from "../app";
import { closeMenu } from "../../src/mainview/dom";
import { paint, undo } from "../../src/mainview/state";
import { state } from "../../src/plugins/planner/bridge";
import { newPlan } from "../../src/plugins/planner/glue";
import type { Project, ProjectTask } from "../../src/shared/types";
import { plan } from "../../src/plugins/planner/plannerops";

/** Opens a new plan (the worked example, or a blank one) in the planner. */
export async function openPlan(example = true): Promise<Project> {
  await boot();
  closeMenu();
  document.getElementById("modal-root")!.innerHTML = "";
  newPlan(example);
  await settle(2);
  return plan()!;
}

export function project(): Project {
  return plan()!;
}

export function task(name: string): ProjectTask {
  const found = project().tasks.find((entry) => entry.name === name);
  if (!found) throw new Error(`no task ${name}`);
  return found;
}

export function id(name: string): string {
  return task(name).id;
}

export function names(): string[] {
  return project().tasks.map((entry) => entry.name);
}

export function row(name: string): HTMLElement {
  return $(`#pl-row-${id(name)}`);
}

export function cell(name: string, field: string): HTMLElement {
  return $(`[data-field="${field}"]`, row(name));
}

/** The menus in the page, the last opened last. */
export function pops(): HTMLElement[] {
  return $$(".pop");
}

/** The labels of the newest menu's entries. */
export function menuLabels(pop: HTMLElement = pops().at(-1)!): string[] {
  return $$(":scope > button .pop__label", pop).map((el) => el.textContent ?? "");
}

/** The entry of the newest open menu (or of `pop`) labelled `label`. */
export function entry(label: string | RegExp, pop?: HTMLElement): HTMLButtonElement {
  const menus = pop ? [pop] : [...pops()].reverse();
  for (const menu of menus) {
    for (const button of $$(":scope > button", menu)) {
      const text = button.querySelector(".pop__label")?.textContent ?? "";
      if (typeof label === "string" ? text === label : label.test(text)) return button as HTMLButtonElement;
    }
  }
  throw new Error(`no menu entry ${label} in ${menus.map((m) => menuLabels(m).join("|")).join(" / ")}`);
}

/** Clicks through a menu path: submenus open, the last entry runs. */
export function choose(...path: (string | RegExp)[]): void {
  for (const label of path) click(entry(label));
}

/** The open dialog (the newest). */
export function dialog(): HTMLElement {
  const all = $$("#modal-root .modal");
  if (!all.length) throw new Error("no dialog open");
  return all.at(-1)!;
}

export function dialogButton(text: string): HTMLButtonElement {
  const found = $$("button", dialog()).find((button) => button.textContent?.trim() === text);
  if (!found) throw new Error(`no dialog button ${text}`);
  return found as HTMLButtonElement;
}

export function toasts(): string[] {
  return $$("#toasts .toast").map((el) => el.textContent ?? "");
}

export function lastToast(): string {
  return toasts().at(-1) ?? "";
}

export function clearToasts(): void {
  document.getElementById("toasts")!.innerHTML = "";
}

/** Undoes everything on the open note's stack. */
export function undoAll(): void {
  for (let i = 0; i < 200 && state.dirty; i += 1) undo();
}

/** Picks rows by name (the first is the cursor). */
export function pickRows(...rows: string[]): void {
  state.plan.selection = rows.map(id);
  paint("modes");
}
