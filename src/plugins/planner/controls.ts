import { iconSvg } from "../../shared/icons";
import { h, select } from "./bridge";

/**
 * The planner's controls. Every button is made by `tool()`, so they all
 * carry the same things: an icon, a name a screen reader can read even
 * when the visible label is folded away on a narrow window, a tooltip
 * that says what it does and its key, and an id that lets the focus find
 * it again after the repaint every change brings.
 */

export const MOD = navigator.platform.toLowerCase().includes("mac") ? "Cmd" : "Ctrl";

/** An icon inside a control: decoration only, the control is named by its label. */
export function icon(id: string, size = 14): string {
  return iconSvg(id, size).replace("<svg ", '<svg aria-hidden="true" focusable="false" ');
}

export interface ToolSpec {
  /** A stable id: the focus is put back on it after a repaint. */
  id: string;
  icon: string;
  label: string;
  /** What it does, when the label alone does not say. */
  hint?: string;
  /** Its shortcut, as shown in the tooltip. */
  keys?: string;
  run: () => void;
  disabled?: boolean;
  /** Set for an on/off button: announced as pressed or not. */
  pressed?: boolean;
  /** The label is never shown, only read out and in the tooltip. */
  iconOnly?: boolean;
  /** The label stays when narrow windows fold the others away. */
  keep?: boolean;
  /** It opens a menu. */
  menu?: boolean;
  variant?: "primary" | "danger" | "accent";
}

export function tool(spec: ToolSpec): HTMLButtonElement {
  const tip = `${spec.hint ?? spec.label}${spec.keys ? ` (${spec.keys})` : ""}`;
  const classes = [
    spec.iconOnly ? "pl-btn--icon" : "",
    spec.keep ? "pl-btn--keep" : "",
    spec.pressed ? "btn--on" : "",
    spec.variant ? `pl-btn--${spec.variant}` : "",
  ];
  const button = h("button.btn.btn--tiny.pl-btn", {
    id: spec.id,
    type: "button",
    class: classes.filter(Boolean).join(" "),
    title: tip,
    "aria-label": spec.label,
    "aria-pressed": spec.pressed === undefined ? null : String(spec.pressed),
    "aria-haspopup": spec.menu ? "menu" : null,
    disabled: spec.disabled,
    html:
      icon(spec.icon) +
      (spec.iconOnly ? "" : `<span class="pl-btn__label">${escapeAttr(spec.label)}</span>`) +
      (spec.menu ? `<span class="pl-btn__more" aria-hidden="true">${icon("lucide:arrow-down", 10)}</span>` : ""),
    onClick: spec.run,
  }) as HTMLButtonElement;
  return button;
}

/** A labelled cluster of controls in a toolbar, with a hairline before the next. */
export function group(label: string, ...controls: (HTMLElement | null)[]): HTMLElement {
  return h("div.pl-group", { role: "group", "aria-label": label }, ...controls);
}

/**
 * Roving focus (the WAI-ARIA toolbar and tabs patterns): the whole row
 * is one Tab stop, the arrows walk its buttons, Home and End jump to the
 * ends. Text fields in the row keep their own stop, since the arrows
 * belong to their caret. Which button holds the stop is remembered by
 * id, because every change rebuilds the row from scratch.
 */
const rovingStop = new Map<string, string>();

/** The next time this row is drawn, its Tab stop is the preferred button again. */
export const forgetStop = (row: string): void => void rovingStop.delete(row);

export function roving(row: HTMLElement, preferred?: string): HTMLElement {
  const key = row.id;
  row.dataset.roving = "true";
  // Buttons folded away on a narrow planner (display: none) are skipped;
  // before the row is on the page none has a box yet, so all count.
  const shown = (item: HTMLElement) => !row.isConnected || item.getClientRects().length > 0;
  const items = () => [...row.querySelectorAll<HTMLElement>("button:not(:disabled)")].filter(shown);
  const all = items();
  const remembered = rovingStop.get(key);
  const stop =
    all.find((item) => item.id === remembered) ??
    all.find((item) => item.id === preferred) ??
    all[0];
  for (const item of all) item.tabIndex = item === stop ? 0 : -1;
  // Once laid out: if the stop was folded away, the first shown button takes it.
  requestAnimationFrame(() => {
    const visible = items();
    if (visible.length && !visible.some((item) => item.tabIndex === 0)) visible[0]!.tabIndex = 0;
  });
  row.addEventListener("focusin", (event) => {
    const item = event.target as HTMLElement;
    if (!item.id || !items().includes(item)) return;
    rovingStop.set(key, item.id);
    for (const other of items()) other.tabIndex = other === item ? 0 : -1;
  });
  row.addEventListener("keydown", (event) => {
    const list = items();
    const at = list.indexOf(event.target as HTMLElement);
    if (at < 0) return;
    const next =
      event.key === "ArrowRight" ? list[(at + 1) % list.length]
      : event.key === "ArrowLeft" ? list[(at - 1 + list.length) % list.length]
      : event.key === "Home" ? list[0]
      : event.key === "End" ? list[list.length - 1]
      : null;
    if (!next) return;
    // Spent here: the planner's own arrow keys must not also move the pick.
    event.preventDefault();
    next.focus();
  });
  return row;
}

/** True when the person has asked the system for less motion. */
export function reducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function escapeAttr(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

/** An id made from a label, the same on every repaint so the focus can find the field again. */
function labelId(label: string): string {
  return `pl-f-${label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`;
}

/**
 * A form field: its label tied to the control by `for`, so a click on
 * the words lands in the field and a screen reader reads them with it.
 * A date field is a wrapper; its text box is what the label names. A
 * cluster of controls (the working days) is a group the label names.
 */
export function labelled(label: string, control: HTMLElement): HTMLElement {
  const inner = control.matches("input, select, textarea") ? [control] : [...control.querySelectorAll<HTMLElement>("input, select, textarea")];
  const tag = h("label", { text: label }) as HTMLLabelElement;
  if (inner.length === 1) {
    const target = inner[0]!;
    if (!target.id) target.id = labelId(label);
    tag.htmlFor = target.id;
  } else {
    tag.id = `${labelId(label)}-label`;
    control.setAttribute("role", "group");
    control.setAttribute("aria-labelledby", tag.id);
  }
  return h("div.field", {}, tag, control);
}

interface Choice {
  value: string;
  label: string;
}

/**
 * A list to choose from that is long (every task of the plan) and seldom
 * opened: it holds `first`, and all of its choices once it is about to be
 * used, by pointer or by keyboard.
 */
export function lazySelect(first: Choice[], all: () => Choice[], value: string, onChange: (value: string) => void): HTMLSelectElement {
  const box = select(first, value, onChange);
  const fill = () => {
    for (const used of ["pointerdown", "focus"]) box.removeEventListener(used, fill);
    const had = new Set(first.map((choice) => choice.value));
    const chosen = box.value;
    const options = all().map((choice) => (had.has(choice.value) ? [...box.options].find((option) => option.value === choice.value)! : h("option", { value: choice.value, text: choice.label })));
    box.replaceChildren(...options);
    box.value = chosen;
  };
  for (const used of ["pointerdown", "focus"]) box.addEventListener(used, fill);
  return box;
}
