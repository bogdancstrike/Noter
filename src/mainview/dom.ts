import { iconSvg } from "../shared/icons";
import { placePopup } from "../shared/popplace";
import { formatShortcut } from "./keymap";

export type Child = Node | string | number | null | undefined | false | Child[];

interface Props {
  class?: string;
  text?: string;
  html?: string;
  /** Plain properties, and custom `--name` ones alongside them. */
  style?: (Partial<CSSStyleDeclaration> & Record<string, string>) | string;
  dataset?: Record<string, string>;
  [key: string]: unknown;
}

/** Terse element factory: h("div.card", { text: "hi" }, child, child). */
export function h<K extends keyof HTMLElementTagNameMap>(
  spec: K | string,
  props: Props = {},
  ...children: Child[]
): HTMLElement {
  const [tagPart, ...classParts] = spec.split(".");
  const [tagName, id] = (tagPart || "div").split("#");
  const el = document.createElement(tagName || "div");
  if (id) el.id = id;
  if (classParts.length) el.className = classParts.join(" ");

  for (const [key, value] of Object.entries(props)) {
    if (value === null || value === undefined || value === false) continue;
    if (key === "class") {
      el.className = [el.className, value as string].filter(Boolean).join(" ");
    } else if (key === "text") {
      el.textContent = String(value);
    } else if (key === "html") {
      el.innerHTML = String(value);
    } else if (key === "style" && typeof value === "object") {
      // Custom properties have to go through setProperty; assignment
      // silently does nothing for them.
      for (const [name, entry] of Object.entries(value as Record<string, string>)) {
        if (name.startsWith("--")) el.style.setProperty(name, entry);
        else (el.style as unknown as Record<string, string>)[name] = entry;
      }
    } else if (key === "dataset") {
      Object.assign(el.dataset, value as Record<string, string>);
    } else if (key.startsWith("on") && typeof value === "function") {
      el.addEventListener(key.slice(2).toLowerCase(), value as EventListener);
    } else if (value === true) {
      el.setAttribute(key, "");
    } else {
      el.setAttribute(key, String(value));
    }
  }

  append(el, children);
  return el;
}

function append(parent: HTMLElement, children: Child[]): void {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    if (Array.isArray(child)) append(parent, child);
    else if (child instanceof Node) parent.appendChild(child);
    else parent.appendChild(document.createTextNode(String(child)));
  }
}

export function clear(el: HTMLElement): HTMLElement {
  el.replaceChildren();
  return el;
}

/* ---------- Panels ---------- */

/**
 * A titled section that folds away. Which ones are shut is remembered
 * for the session, so a panel you closed stays closed as the selection
 * changes under it.
 */
const shut = new Set<string>();

export function panel(id: string, title: string, ...children: (HTMLElement | null)[]): HTMLElement {
  const el = h("details.panel", { open: !shut.has(id) }) as HTMLDetailsElement;
  el.appendChild(h("summary.panel__title", { text: title }));
  for (const child of children) if (child) el.appendChild(child);
  el.addEventListener("toggle", () => {
    if (el.open) shut.delete(id);
    else shut.add(id);
  });
  return el;
}

/**
 * The one way out of a full-screen view (Settings, Documentation,
 * the graph, the planner, the studio): an × at the top right,
 * "Close (Esc)". `what` names the view for a screen reader.
 */
export function viewClose(what: string, onClick: () => void): HTMLButtonElement {
  return h("button.view__close", {
    type: "button",
    title: "Close (Esc)",
    "aria-label": `Close ${what}`,
    "aria-keyshortcuts": "Escape",
    html: iconSvg("lucide:x", 16).replace("<svg ", '<svg aria-hidden="true" focusable="false" '),
    onClick,
  }) as HTMLButtonElement;
}

/* ---------- Form helpers ---------- */

export function field(label: string, control: HTMLElement): HTMLElement {
  return h("div.field", {}, h("label", { text: label }), control);
}


export function select(
  options: { value: string; label: string }[],
  value: string | null,
  onCommit: (value: string) => void,
): HTMLSelectElement {
  const el = h("select") as HTMLSelectElement;
  for (const opt of options) {
    el.appendChild(h("option", { value: opt.value, text: opt.label }));
  }
  el.value = value ?? "";
  el.addEventListener("change", () => onCommit(el.value));
  return el;
}

/* ---------- Popup menus ----------
 *
 * One component for every menu: the menu bar's, a button's, a right-
 * click's, and the "/" block picker. Menus are keyboard-driven as well
 * as pointer-driven — ↑ ↓ Home End move, Enter runs, Escape closes —
 * and carry ARIA menu roles.
 *
 * Two options make a menu richer:
 *   - `filter`: a search field at the top narrows the entries as one
 *     types (labels and `keywords`). The "/" picker uses it.
 *   - an entry's `preview`: a panel beside the menu shows what the entry
 *     would make, while it is hovered or chosen by keyboard.
 *
 * Focus (WAI-ARIA menu button pattern): a menu opened from a button, a
 * tree row or anything else that is not a text field takes the focus,
 * on its first entry, and the arrows move it from entry to entry (roving
 * tabindex), so a screen reader reads each one. Escape, or running an
 * entry, gives the focus back to what opened it. The trigger carries
 * `aria-haspopup="menu"` and `aria-expanded`; ↓ on it opens the menu as
 * Enter and Space do.
 *
 * A menu opened from a text field does not take the focus (unless it
 * has a filter field), so words picked there survive until Cut or Copy
 * runs; the keys reach it through a capturing listener instead, and the
 * active entry is announced through a live region.
 */

export interface MenuEntry {
  label?: string;
  /** Markup for a small leading icon. */
  icon?: string;
  shortcut?: string;
  /** A second, quieter line under the label. */
  hint?: string;
  /** Extra words a filtering menu matches. */
  keywords?: string;
  disabled?: boolean;
  className?: string;
  separator?: boolean;
  /** A heading over the entries that follow (not clickable). */
  group?: string;
  /** What the entry would make, shown beside the menu while it is active. */
  preview?: () => HTMLElement;
  /**
   * A nested menu, opened beside this entry on hover, click, → or Enter
   * (← or Esc closes it). Keeps long menus short: rarer actions go in here.
   */
  submenu?: () => MenuEntry[];
  /** One of a set of choices (a theme): shown with ✓ when true, as `menuitemradio`. */
  checked?: boolean;
  run?: () => void;
}

export interface MenuOptions {
  /** A search field at the top that narrows the entries. */
  filter?: boolean;
  placeholder?: string;
  /** Called when the menu closes by Escape or a click elsewhere. */
  onDismiss?: () => void;
  /**
   * ← or → where the menu itself has no use for it (no submenu to open
   * or close): the menu bar moves to the menu beside this one.
   */
  onArrowAcross?: (step: 1 | -1) => void;
  /** Called when the menu is gone, however it closed. */
  onClose?: () => void;
}

interface OpenMenu {
  pop: HTMLElement;
  preview: HTMLElement | null;
  items: { el: HTMLElement; entry: MenuEntry }[];
  active: number;
  options: MenuOptions;
  /** The submenu open beside it, if any. */
  child: OpenMenu | null;
  /** Which entry the child belongs to. */
  childOf: number;
  /** The menu this one is a submenu of. */
  parent: OpenMenu | null;
  /** The focus is on the entries (roving tabindex), not left where it was. */
  takesFocus: boolean;
  /** What had the focus (or the button) when it opened: it gets the focus back. */
  opener: HTMLElement | null;
}

let current: OpenMenu | null = null;

/**
 * Where the pointer rested when the open menu appeared. A menu that opens
 * under a pointer that has not moved (opened from the keyboard, the mouse
 * parked where the entries land) must not take the entry under it as the
 * active one, nor open its submenu: only a real move does.
 */
let pointer: { x: number; y: number } | null = null;
let restingAt: { x: number; y: number } | null = null;
document.addEventListener(
  "mousemove",
  (event) => {
    pointer = { x: event.clientX, y: event.clientY };
    if (restingAt && (restingAt.x !== event.clientX || restingAt.y !== event.clientY)) restingAt = null;
  },
  true,
);

/** True when a pointer event comes from a pointer that has not moved since the menu opened. */
export function pointerResting(event: MouseEvent, resting: { x: number; y: number } | null): boolean {
  return !!resting && resting.x === event.clientX && resting.y === event.clientY;
}

/** The innermost open menu: where the keys go. */
function deepest(menu: OpenMenu): OpenMenu {
  return menu.child ? deepest(menu.child) : menu;
}

function closeChild(menu: OpenMenu): void {
  if (!menu.child) return;
  closeChild(menu.child);
  menu.child.pop.remove();
  menu.child.preview?.remove();
  menu.items[menu.childOf]?.el.setAttribute("aria-expanded", "false");
  menu.child = null;
  menu.childOf = -1;
}

/** Opens the submenu of `menu`'s entry `index` beside it. */
function openSubmenu(menu: OpenMenu, index: number, focusFirst: boolean): void {
  const item = menu.items[index];
  if (!item?.entry.submenu) return;
  if (menu.child && menu.childOf === index) {
    if (focusFirst) setActive(menu.child, firstEnabled(menu.child), true);
    return;
  }
  closeChild(menu);
  let entries: MenuEntry[];
  try {
    entries = item.entry.submenu();
  } catch {
    return;
  }
  if (!entries.some((entry) => !entry.separator && !entry.group)) return;
  const child = buildMenu(entries, {}, true);
  child.parent = menu;
  menu.child = child;
  menu.childOf = index;
  item.el.setAttribute("aria-expanded", "true");
  const row = item.el.getBoundingClientRect();
  const box = menu.pop.getBoundingClientRect();
  const width = child.pop.offsetWidth;
  const height = child.pop.offsetHeight;
  const left = box.right + width > window.innerWidth - 6 ? Math.max(6, box.left - width + 2) : box.right - 2;
  const top = Math.max(6, Math.min(row.top - 5, window.innerHeight - height - 6));
  child.pop.style.left = `${left}px`;
  child.pop.style.top = `${top}px`;
  if (focusFirst) setActive(child, firstEnabled(child), true);
}

function firstEnabled(menu: OpenMenu): number {
  return Math.max(0, menu.items.findIndex((item) => !item.entry.disabled && !item.el.hidden));
}

/** Whether a node is inside the open menu or any of its submenus or previews. */
function insideMenus(menu: OpenMenu | null, node: Node): boolean {
  for (let at = menu; at; at = at.child) {
    if (at.pop.contains(node) || at.preview?.contains(node)) return true;
  }
  return false;
}

export function closeMenu(): void {
  const closed = current;
  if (closed) closeChild(closed);
  closed?.pop.remove();
  closed?.preview?.remove();
  current = null;
  for (const el of document.querySelectorAll<HTMLElement>('[data-menu-open="true"]')) {
    el.dataset.menuOpen = "false";
    el.setAttribute("aria-expanded", "false");
  }
  closed?.options.onClose?.();
}

/** Whether typing goes into this element: a menu opened from it leaves it the focus. */
function isTextField(el: Element | null): boolean {
  return (
    el instanceof HTMLInputElement ||
    el instanceof HTMLTextAreaElement ||
    (el instanceof HTMLElement && el.isContentEditable)
  );
}

/** Where the caret was in a text field that opened the menu, to put it back on Escape. */
let openerRange: Range | null = null;

/**
 * The focus back where the menu was opened from. The opener may have
 * been repainted while the menu was open; its stand-in (same id, or same
 * `data-key` for a tree row) takes it then.
 */
function giveFocusBack(opener: HTMLElement | null): void {
  if (!opener) return;
  // Something already took it (a dialog, the editor's caret): leave it there.
  const now = document.activeElement;
  if (now && now !== document.body && now.isConnected) return;
  // A text field that lent the focus to the menu's filter (the "/" picker)
  // gets it back, with the caret where it was.
  if (isTextField(opener)) {
    if (!opener.isConnected) return;
    opener.focus({ preventScroll: true });
    if (openerRange && opener.contains(openerRange.startContainer)) {
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(openerRange);
    }
    return;
  }
  let target: HTMLElement | null = opener.isConnected ? opener : null;
  if (!target && opener.id) target = document.getElementById(opener.id);
  if (!target && opener.dataset.key) target = document.querySelector<HTMLElement>(`[data-key="${CSS.escape(opener.dataset.key)}"]`);
  target?.focus({ preventScroll: true });
}

/** Runs an entry: the menu closes and the focus goes home first, so a dialog the entry opens returns it there too. */
function choose(entry: MenuEntry): void {
  const opener = current?.takesFocus ? current.opener : null;
  closeMenu();
  giveFocusBack(opener);
  entry.run?.();
}

let liveRegion: HTMLElement | null = null;

/** Says `text` to a screen reader, for menus that leave the focus in a text field. */
function announceNow(text: string): void {
  if (!liveRegion || !liveRegion.isConnected) {
    liveRegion = h("div.sr-only", {
      "aria-live": "polite",
      role: "status",
      style: "position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0",
    });
    document.body.appendChild(liveRegion);
  }
  liveRegion.textContent = text;
}

/** Closing without choosing: Escape, or a click outside. */
function dismissMenu(): void {
  const onDismiss = current?.options.onDismiss;
  closeMenu();
  onDismiss?.();
}

export function menuIsOpen(): boolean {
  return current !== null;
}

// ↓ on a menu button opens its menu, as Enter and Space do (the button's click).
document.addEventListener("keydown", (event) => {
  if (current || event.defaultPrevented || event.key !== "ArrowDown" || event.altKey || event.ctrlKey || event.metaKey) return;
  const target = event.target as HTMLElement | null;
  if (!(target instanceof HTMLButtonElement) || target.closest(".pop")) return;
  if (target.getAttribute("aria-haspopup") !== "menu") return;
  event.preventDefault();
  target.click();
});

document.addEventListener("mousedown", (event) => {
  if (!current) return;
  if (insideMenus(current, event.target as Node)) return;
  dismissMenu();
});

document.addEventListener(
  "keydown",
  (event) => {
    if (!current) return;
    const menu = deepest(current);
    const visible = menu.items.filter((item) => !item.el.hidden && !item.entry.disabled);
    const at = visible.findIndex((item) => menu.items.indexOf(item) === menu.active);
    const go = (index: number) => {
      const item = visible[(index + visible.length) % visible.length];
      if (item) setActive(menu, menu.items.indexOf(item), true);
    };
    let handled = true;
    const across = current.options.onArrowAcross;
    switch (event.key) {
      case "Escape":
        if (menu.parent) backToParent(menu.parent);
        else {
          const opener = current.opener;
          dismissMenu();
          giveFocusBack(opener);
        }
        break;
      case "ArrowLeft":
        if (menu.parent) backToParent(menu.parent);
        else if (across) across(-1);
        else handled = false;
        break;
      case "ArrowRight":
        if (menu.items[menu.active]?.entry.submenu) openSubmenu(menu, menu.active, true);
        else if (across) across(1);
        else handled = false;
        break;
      case "ArrowDown":
        go(at + 1);
        break;
      case "ArrowUp":
        go(at <= 0 ? visible.length - 1 : at - 1);
        break;
      case "Home":
        if (menu.options.filter) handled = false;
        else go(0);
        break;
      case "End":
        if (menu.options.filter) handled = false;
        else go(visible.length - 1);
        break;
      case " ":
        // Space presses an entry when the entries have the focus; in a filter field it is a space.
        if (!current.takesFocus || menu.options.filter) {
          handled = false;
          break;
        }
      // falls through
      case "Enter": {
        const item = menu.items[menu.active];
        if (item && !item.el.hidden && !item.entry.disabled) {
          if (item.entry.submenu) {
            openSubmenu(menu, menu.active, true);
            break;
          }
          choose(item.entry);
        }
        break;
      }
      case "Tab": {
        // Tab leaves the menu from where it was opened, to the next stop after it.
        const opener = current.takesFocus ? current.opener : null;
        dismissMenu();
        giveFocusBack(opener);
        handled = false;
        break;
      }
      default:
        handled = false;
    }
    if (handled) {
      // The key is spent on the menu: whatever is behind it stays as it was.
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  },
  true,
);

/** Closes `parent`'s submenu and puts the focus back on the entry that opened it. */
function backToParent(parent: OpenMenu): void {
  closeChild(parent);
  if (parent.items[parent.active]) setActive(parent, parent.active);
}

/** The menu at the root of `menu`'s chain: it holds the focus mode. */
function rootOf(menu: OpenMenu): OpenMenu {
  return menu.parent ? rootOf(menu.parent) : menu;
}

function setActive(menu: OpenMenu, index: number, scroll = false): void {
  const before = menu.items[menu.active];
  before?.el.classList.remove("is-active");
  before?.el.setAttribute("tabindex", "-1");
  menu.active = index;
  const item = menu.items[index];
  const filter = menu.options.filter ? menu.pop.querySelector<HTMLInputElement>(".pop__filter") : null;
  if (!item) {
    filter?.removeAttribute("aria-activedescendant");
    showPreview(menu, null);
    return;
  }
  item.el.classList.add("is-active");
  if (filter) {
    // The filter field keeps the focus; it points at the entry Enter takes.
    filter.setAttribute("aria-activedescendant", item.el.id);
  } else if (rootOf(menu).takesFocus) {
    // Roving tabindex: the entry itself has the focus, so it is read out.
    item.el.setAttribute("tabindex", "0");
    if (document.activeElement !== item.el) item.el.focus({ preventScroll: true });
  } else {
    menu.pop.setAttribute("aria-activedescendant", item.el.id);
    announceNow(item.entry.label ?? "");
  }
  if (scroll) item.el.scrollIntoView({ block: "nearest" });
  showPreview(menu, item);
}

/** The preview panel beside the menu, level with the active entry. */
function showPreview(menu: OpenMenu, item: { el: HTMLElement; entry: MenuEntry } | null): void {
  menu.preview?.remove();
  menu.preview = null;
  if (!item?.entry.preview) return;
  let body: HTMLElement;
  try {
    body = item.entry.preview();
  } catch {
    return; // a preview is a nicety; never let it break the menu
  }
  const panel = h("div.pop-preview", { role: "note", "aria-label": `Preview: ${item.entry.label ?? ""}` }, body);
  document.body.appendChild(panel);
  const box = menu.pop.getBoundingClientRect();
  const row = item.el.getBoundingClientRect();
  const width = panel.offsetWidth;
  const height = panel.offsetHeight;
  const right = box.right + 8;
  const left = right + width > window.innerWidth - 6 ? Math.max(6, box.left - width - 8) : right;
  const top = Math.max(6, Math.min(row.top - 8, window.innerHeight - height - 6));
  panel.style.left = `${left}px`;
  panel.style.top = `${top}px`;
  menu.preview = panel;
}

/**
 * A menu hanging off a button. Clicking the same button again closes it,
 * so a menu never opens twice on one round trip of the pointer.
 */
export function menu(anchor: HTMLElement, entries: MenuEntry[], options: MenuOptions = {}): void {
  const wasOpen = anchor.dataset.menuOpen === "true";
  closeMenu();
  if (wasOpen) return;
  anchor.dataset.menuOpen = "true";
  if (!anchor.hasAttribute("aria-haspopup")) anchor.setAttribute("aria-haspopup", "menu");
  anchor.setAttribute("aria-expanded", "true");
  const focused = document.activeElement;
  const opener = focused instanceof HTMLElement && focused !== document.body && !anchor.contains(focused) && isTextField(focused) ? focused : anchor;
  const selection = window.getSelection();
  openerRange = isTextField(opener) && selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null;

  const pop = buildMenu(entries, options, false, opener);
  const box = anchor.getBoundingClientRect();
  // Below the anchor, or above it when there's more room; capped to the
  // room on that side, never over the anchor or the title and menu bar.
  const bar = document.getElementById("titlebar")?.getBoundingClientRect().bottom ?? 0;
  const view = { width: window.innerWidth, height: window.innerHeight, top: box.top >= bar ? bar : 0 };
  const at = placePopup(box, { width: pop.offsetWidth, height: pop.offsetHeight }, view);
  pop.style.maxHeight = `${at.maxHeight}px`;
  place(pop, at.left, at.top);
  if (at.side === "above") {
    // Pinned by its bottom edge, so it stays against the anchor as a filter shrinks it.
    pop.style.top = "auto";
    pop.style.bottom = `${window.innerHeight - (at.top + at.maxHeight)}px`;
  }
}

/**
 * A menu at the pointer, for a right-click. It opens down and to the
 * right of the point, and flips to whichever side has the room.
 */
export function menuAt(x: number, y: number, entries: MenuEntry[], options: MenuOptions = {}): void {
  closeMenu();
  if (!entries.some((entry) => !entry.separator && !entry.group)) return;
  const focused = document.activeElement;
  const pop = buildMenu(entries, options, false, focused instanceof HTMLElement && focused !== document.body ? focused : null);
  const width = pop.offsetWidth;
  const height = pop.offsetHeight;
  const left = x + width > window.innerWidth - 6 ? Math.max(6, x - width) : x;
  const top = y + height > window.innerHeight - 6 ? Math.max(6, y - height) : y;
  place(pop, left, top);
}

function place(pop: HTMLElement, left: number, top: number): void {
  pop.style.left = `${left}px`;
  pop.style.top = `${top}px`;
  if (current?.options.filter) pop.querySelector<HTMLInputElement>(".pop__filter")?.focus();
  // A filtering menu starts on its first entry (see buildMenu): mark it
  // and show its preview at once, not only after an arrow key.
  if (current && current.items.length && current.items[current.active]) setActive(current, current.active);
}

let menuCount = 0;

/** The menu's element, in the page so it can be measured. */
function buildMenu(entries: MenuEntry[], options: MenuOptions, nested?: false, opener?: HTMLElement | null): HTMLElement;
function buildMenu(entries: MenuEntry[], options: MenuOptions, nested: true): OpenMenu;
function buildMenu(entries: MenuEntry[], options: MenuOptions, nested = false, opener: HTMLElement | null = null): HTMLElement | OpenMenu {
  menuCount += 1;
  const pop = h("div.pop", { id: `menu${menuCount}`, role: "menu", "aria-orientation": "vertical", class: nested ? "pop--sub" : "" });
  const open: OpenMenu = {
    pop,
    preview: null,
    items: [],
    active: -1,
    options,
    child: null,
    childOf: -1,
    parent: null,
    // A text field keeps the focus (and the words picked in it); anything else gives it to the menu.
    takesFocus: !options.filter && !isTextField(opener ?? document.activeElement),
    opener,
  };
  const rules: { el: HTMLElement }[] = [];
  const heads: HTMLElement[] = [];

  if (options.filter) {
    const input = h("input.pop__filter", {
      type: "text",
      placeholder: options.placeholder ?? "Type to filter…",
      "aria-label": options.placeholder ?? "Filter",
      spellcheck: "false",
      role: "combobox",
      "aria-expanded": "true",
      "aria-controls": `menu${menuCount}`,
      "aria-autocomplete": "list",
    }) as HTMLInputElement;
    input.addEventListener("input", () => applyFilter(open, input.value, rules, heads));
    pop.appendChild(input);
  }

  // Separators only ever sit between two groups: none leading, none
  // trailing, and never two together.
  let pendingRule = false;
  // When some entries have an icon, the others keep its room empty, so
  // every label in the menu starts at the same place.
  const anyIcon = entries.some((entry) => !entry.separator && !entry.group && entry.icon);
  for (const entry of entries) {
    if (entry.separator) {
      pendingRule = open.items.length > 0;
      continue;
    }
    if (entry.group) {
      const head = h("div.pop__group", { text: entry.group, role: "presentation" });
      heads.push(head);
      pop.appendChild(head);
      pendingRule = false;
      continue;
    }
    if (pendingRule) {
      const rule = h("hr", { role: "separator" });
      rules.push({ el: rule });
      pop.appendChild(rule);
    }
    pendingRule = false;
    const index = open.items.length;
    const el = h(
      "button",
      {
        id: `menu${menuCount}-${index}`,
        role: entry.checked === undefined ? "menuitem" : "menuitemradio",
        "aria-checked": entry.checked === undefined ? undefined : String(entry.checked),
        tabindex: "-1",
        class: entry.className ?? "",
        disabled: entry.disabled,
        "aria-disabled": entry.disabled ? "true" : undefined,
        // A menu opened from a text field must not take the focus
        // away from it, or the words picked there are lost before
        // Cut or Copy can see them.
        onMouseDown: (event: MouseEvent) => event.preventDefault(),
        "aria-haspopup": entry.submenu ? "menu" : undefined,
        "aria-expanded": entry.submenu ? "false" : undefined,
        onMouseEnter: (event: MouseEvent) => {
          if (pointerResting(event, restingAt)) return;
          setActive(open, index);
          if (entry.submenu) openSubmenu(open, index, false);
          else closeChild(open);
        },
        onClick: () => {
          if (entry.submenu) {
            openSubmenu(open, index, true);
            return;
          }
          choose(entry);
        },
      },
      entry.icon
        ? h("span.pop__icon", { html: entry.icon, "aria-hidden": "true" })
        : anyIcon
          ? h("span.pop__icon.pop__icon--blank", { "aria-hidden": "true" })
          : null,
      entry.checked !== undefined ? h("span.pop__check", { text: entry.checked ? "\u2713" : "", "aria-hidden": "true" }) : null,
      h(
        "span.pop__text",
        {},
        h("span.pop__label", { text: entry.label ?? "" }),
        entry.hint ? h("span.pop__hint", { text: entry.hint }) : null,
      ),
      entry.shortcut ? h("kbd", { text: formatShortcut(entry.shortcut), "aria-hidden": "true" }) : null,
      entry.submenu ? h("span.pop__more", { text: "\u203a", "aria-hidden": "true" }) : null,
    );
    open.items.push({ el, entry });
    pop.appendChild(el);
  }
  pop.addEventListener("contextmenu", (event) => event.preventDefault());
  document.body.appendChild(pop);
  if (nested) {
    open.takesFocus = false; // the root menu's mode rules (rootOf)
    return open;
  }
  current = open;
  restingAt = pointer;
  // Every menu starts on its first entry, so Enter (or Space) takes it at
  // once, whether it was opened by the keyboard or the pointer.
  const first = open.items.findIndex((item) => !item.entry.disabled);
  if (first !== -1) open.active = first;
  return pop;
}

/**
 * A typed word matches a menu entry when the entry's words contain it,
 * or when it is one of them with an ending added: "drawing" finds
 * "draw", "tables" finds "table", "charts" finds "chart".
 */
export function matchesWord(haystack: string, word: string): boolean {
  if (haystack.includes(word)) return true;
  if (word.length < 4) return false;
  return haystack.split(/[^a-z0-9]+/).some((part) => part.length >= 3 && word.startsWith(part) && word.length - part.length <= 3);
}

function applyFilter(menu: OpenMenu, text: string, rules: { el: HTMLElement }[], heads: HTMLElement[]): void {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  // The highlighted entry is the first whose label starts with what was
  // typed ("tab" → Table), else the first that has the words as typed
  // ("canvas" → Drawing, by its keywords), else the first that matches
  // loosely (a hint's "can" is no reason to pick To-do for "canvas").
  let first = -1;
  let best = -1;
  let exact = -1;
  menu.items.forEach((item, index) => {
    const label = (item.entry.label ?? "").toLowerCase();
    const haystack = `${label} ${item.entry.keywords ?? ""} ${item.entry.hint ?? ""}`.toLowerCase();
    const shown = words.every((word) => matchesWord(haystack, word));
    item.el.hidden = !shown;
    if (!shown || item.entry.disabled) return;
    if (first === -1) first = index;
    if (best === -1 && words.length && label.split(/\s+/).some((part) => part.startsWith(words[0]!))) best = index;
    if (exact === -1 && words.length && words.every((word) => haystack.includes(word))) exact = index;
  });
  if (best !== -1) first = best;
  else if (exact !== -1) first = exact;
  // Rules and group headings only make sense over the whole list.
  for (const rule of rules) rule.el.hidden = words.length > 0;
  for (const head of heads) head.hidden = words.length > 0;
  let empty = menu.pop.querySelector<HTMLElement>(".pop__empty");
  if (first === -1) {
    if (!empty) menu.pop.appendChild((empty = h("div.pop__empty", { text: "Nothing matches" })));
  } else empty?.remove();
  setActive(menu, first);
}

/* ---------- Feedback ---------- */

const toastTimers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

export function toast(message: string, kind: "info" | "ok" | "error" = "info"): void {
  const host = document.getElementById("toasts");
  if (!host) return;
  const className = kind === "info" ? "" : `toast--${kind}`;
  // The same message again while it is still showing (New note, pressed
  // four times) restarts that toast instead of stacking copies of it.
  let el = [...host.querySelectorAll<HTMLElement>(":scope > .toast")].find((t) => t.textContent === message && t.className === `toast${className ? ` ${className}` : ""}`);
  if (el) clearTimeout(toastTimers.get(el));
  // Read out by #toasts (index.html), which is there before they are; an error at once.
  else el = h("div.toast", { class: className, text: message, role: kind === "error" ? "alert" : undefined });
  host.appendChild(el); // the newest last, a repeated one moved there too
  const shown = el;
  toastTimers.set(shown, setTimeout(() => shown.remove(), kind === "error" ? 7000 : 3600));
}

/**
 * A toast with buttons ("Undo", "Keep both"), shown for `ms` (ten
 * seconds unless given). A button runs its action and closes the toast.
 */
export function actionToast(message: string, kind: "info" | "ok" | "error", actions: { label: string; run: () => void }[], ms = 10000): HTMLElement | null {
  const host = document.getElementById("toasts");
  if (!host) return null;
  const el = h(
    "div.toast.toast--undo",
    { class: kind === "info" ? "" : `toast--${kind}`, role: kind === "error" ? "alert" : undefined },
    h("span", { text: message }),
    ...actions.map((action) =>
      h("button.btn.btn--quiet.toast__action", {
        type: "button",
        text: action.label,
        onClick: () => {
          el.remove();
          action.run();
        },
      }),
    ),
  );
  host.appendChild(el);
  setTimeout(() => el.remove(), ms);
  return el;
}

export interface ModalOptions {
  /** Extra class on the dialog, e.g. "modal--wide". */
  className?: string;
}

/**
 * A dialog over the window. `build` returns its body and footer; it is
 * handed `close`. Escape or a click on the backdrop dismisses it (and
 * calls `onDismiss`). Focus moves into the dialog, Tab stays inside it,
 * and closing puts the focus back where it was.
 */
export function modal(
  title: string,
  build: (close: () => void) => HTMLElement[],
  onDismiss?: () => void,
  options: ModalOptions = {},
): void {
  const root = document.getElementById("modal-root")!;
  const before = document.activeElement as HTMLElement | null;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    box.remove();
    if (!root.childElementCount) clear(root);
    document.removeEventListener("keydown", onKey);
    // Closed by Enter in a field: that key is spent. Unstopped, WebKit
    // hands its keypress to the button the focus goes back to, which
    // presses it (New page template opened its dialog again).
    const pressed = (window as { event?: Event }).event;
    if (pressed instanceof KeyboardEvent && pressed.type === "keydown" && pressed.key === "Enter") pressed.preventDefault();
    if (before && document.contains(before)) before.focus({ preventScroll: true });
  };
  /** Backing out rather than going through with it: Escape, or the backdrop. */
  const dismiss = () => {
    if (closed) return;
    close();
    onDismiss?.();
  };
  const onKey = (e: KeyboardEvent) => {
    // Only the dialog on top answers.
    if (root.lastElementChild !== box) return;
    if (e.key === "Escape" && !menuIsOpen()) {
      e.preventDefault();
      dismiss();
    } else if (e.key === "Tab") {
      const focusable = [...dialog.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      )].filter((el) => el.offsetParent !== null);
      if (!focusable.length) return;
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  };
  document.addEventListener("keydown", onKey);
  const headId = `modal-head-${Date.now().toString(36)}`;
  const dialog = h(
    "div.modal",
    { role: "dialog", "aria-modal": "true", "aria-labelledby": headId, class: options.className ?? "" },
    h("div.modal__head", { id: headId, text: title }),
    ...build(close),
  );
  const box = h("div.backdrop", { onClick: (e: MouseEvent) => e.target === e.currentTarget && dismiss() }, dialog);
  root.appendChild(box);
  // Something inside takes the focus, unless `build` already gave it away: what asks for it, else the first field, else the first button.
  requestAnimationFrame(() => {
    if (closed || dialog.contains(document.activeElement)) return;
    for (const first of ["[autofocus]", "input, select, textarea", "button"]) {
      const target = dialog.querySelector<HTMLElement>(first);
      if (target) return target.focus();
    }
  });
}

/**
 * Renames in place: swaps `label` for a text box holding `current`, all
 * selected. Enter or leaving the box keeps the new name (when it is not
 * empty and differs), Esc puts the label back unchanged. Keys and clicks
 * stay in the box, so the tree around it does not react to them.
 */
export function inlineRename(label: HTMLElement, current: string, commit: (name: string) => void): void {
  const row = label.closest<HTMLElement>("[draggable]");
  const input = h("input.inline-rename", { value: current, "aria-label": "New name", spellcheck: "false" }) as HTMLInputElement;
  let done = false;
  // A row that is a <button> (the explorer's) clicks itself when Space is
  // released inside the box: it would open or close the folder and repaint
  // the box away mid-word. Clicks the keyboard makes (detail 0) on the row
  // are dropped while renaming; real clicks still finish the rename (blur).
  const host = label.closest<HTMLElement>("button") ?? label.parentElement;
  const keyClick = (event: MouseEvent) => {
    if (event.detail === 0 && event.target === host) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  };
  host?.addEventListener("click", keyClick, true);
  const finish = (keep: boolean) => {
    if (done) return;
    done = true;
    host?.removeEventListener("click", keyClick, true);
    if (row) row.draggable = true;
    const name = input.value.trim();
    input.replaceWith(label);
    if (keep && name && name !== current) commit(name);
    else (row ?? label).focus?.();
  };
  input.addEventListener("keydown", (event) => {
    event.stopPropagation();
    if (event.key === "Enter") {
      event.preventDefault();
      finish(true);
    } else if (event.key === "Escape") {
      event.preventDefault();
      finish(false);
    }
  });
  // Space's release is the box's alone: a <button> row would take it as a press.
  input.addEventListener("keyup", (event) => {
    event.stopPropagation();
    if (event.key === " ") event.preventDefault();
  });
  for (const type of ["click", "dblclick", "mousedown", "contextmenu"]) input.addEventListener(type, (event) => event.stopPropagation());
  input.addEventListener("blur", () => finish(true));
  if (row) row.draggable = false;
  label.replaceWith(input);
  input.focus();
  input.select();
}

let lastClick = { key: "", at: 0 };

/**
 * Whether this click is the second of a double-click on the same thing
 * (`key`). The browser's own dblclick is lost when the first click
 * repaints the row, as the sidebar trees do, so they count for themselves.
 */
export function isSecondClick(key: string, within = 450): boolean {
  const now = Date.now();
  const second = lastClick.key === key && now - lastClick.at < within;
  lastClick = second ? { key: "", at: 0 } : { key, at: now };
  return second;
}

/**
 * Says something to a screen reader: one polite live region for the
 * app's announcements (comments, the planner's moves), made once.
 */
export function announce(text: string): void {
  let live = document.getElementById("pl-live");
  if (!live) {
    live = h("div.sr-only", { id: "pl-live", role: "status", "aria-live": "polite" });
    document.body.appendChild(live);
  }
  // Emptied first, so the same words twice are still read out.
  live.textContent = "";
  window.setTimeout(() => live && (live.textContent = text), 30);
}
