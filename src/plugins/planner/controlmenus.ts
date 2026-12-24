import { group, tool, type ToolSpec } from "./controls";
import { closeMenu, menu, type MenuEntry } from "./bridge";

/** Menus that hang off the planner's buttons, by pointer and by keyboard. */

/**
 * A menu hanging off a planner button, reachable from the keyboard: the
 * first entry takes the focus when it was opened by a key, the arrows
 * walk it, and closing it — by Escape or by a pick — gives the focus
 * back to the button, so a keyboard user is never dropped on the page.
 */
export function plannerMenu(anchor: HTMLElement, entries: MenuEntry[], byKey: boolean): void {
  const wrapped = entries.map((entry) =>
    entry.run ? { ...entry, run: () => { anchor.focus(); entry.run!(); } } : entry,
  );
  menu(anchor, wrapped);
  // `menu()` keeps one menu open at a time, so the one in the page is ours.
  const pop = document.querySelector<HTMLElement>("body > .pop");
  if (!pop || anchor.dataset.menuOpen !== "true") return;
  pop.setAttribute("role", "menu");
  pop.setAttribute("aria-label", anchor.getAttribute("aria-label") ?? "");
  const buttons = () => [...pop.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
  for (const button of pop.querySelectorAll("button")) {
    button.setAttribute("role", "menuitem");
    button.tabIndex = -1;
  }
  anchor.setAttribute("aria-expanded", "true");
  pop.addEventListener("keydown", (event) => {
    const list = buttons();
    const at = list.indexOf(document.activeElement as HTMLButtonElement);
    let next: HTMLButtonElement | undefined;
    if (event.key === "ArrowDown") next = list[(at + 1) % list.length];
    else if (event.key === "ArrowUp") next = list[(at - 1 + list.length) % list.length];
    else if (event.key === "Home") next = list[0];
    else if (event.key === "End") next = list[list.length - 1];
    else if (event.key === "Escape" || event.key === "Tab") {
      closeMenu();
      anchor.setAttribute("aria-expanded", "false");
      anchor.focus();
      event.preventDefault();
      event.stopPropagation();
      return;
    } else return;
    event.preventDefault();
    event.stopPropagation();
    next?.focus();
  });
  if (byKey) buttons()[0]?.focus();
}

/** A button that opens a menu: a click from the pointer, or Enter / Space / ↓ from the keyboard. */
export function menuTool(spec: Omit<ToolSpec, "run" | "menu">, entries: () => MenuEntry[]): HTMLButtonElement {
  const button = tool({ ...spec, menu: true, run: () => {} });
  button.setAttribute("aria-expanded", "false");
  // `detail` is 0 for a click made by Enter or Space.
  button.addEventListener("click", (event) => plannerMenu(button, entries(), event.detail === 0));
  button.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowDown") return;
    event.preventDefault();
    event.stopPropagation();
    plannerMenu(button, entries(), true);
  });
  return button;
}

/**
 * Narrow planners fold part of a toolbar into a "More" menu (see the
 * container queries at the end of planner.css): the folded groups carry
 * `.pl-fold` and are hidden, and the More button, hidden on wide
 * planners, offers the same actions from the same specs — so nothing is
 * out of reach and nothing needs a horizontal scroll.
 */
export function specEntry(spec: ToolSpec): MenuEntry {
  return {
    label: spec.label,
    shortcut: spec.keys,
    disabled: spec.disabled,
    checked: spec.pressed,
    className: spec.variant === "danger" ? "danger" : undefined,
    run: spec.run,
  };
}

/** A toolbar group that folds into the More menu on a narrow planner. */
export function foldGroup(label: string, ...controls: (HTMLElement | null)[]): HTMLElement {
  const box = group(label, ...controls);
  box.classList.add("pl-fold");
  return box;
}

/** The More button: only shown when the planner is narrow enough to fold groups away. */
export function moreTool(id: string, hint: string, entries: () => MenuEntry[]): HTMLButtonElement {
  const button = menuTool({ id, icon: "lucide:ellipsis", label: "More", hint, iconOnly: true }, entries);
  button.classList.add("pl-more");
  return button;
}
