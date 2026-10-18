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

/* ---------- Popup menus ---------- */

export interface MenuEntry {
  label?: string;
  /** Markup for a small leading icon. */
  icon?: string;
  shortcut?: string;
  disabled?: boolean;
  className?: string;
  separator?: boolean;
  run?: () => void;
}

let openMenu: HTMLElement | null = null;

export function closeMenu(): void {
  openMenu?.remove();
  openMenu = null;
  for (const el of document.querySelectorAll<HTMLElement>('[data-menu-open="true"]')) {
    el.dataset.menuOpen = "false";
  }
}

document.addEventListener("mousedown", (event) => {
  if (openMenu && !openMenu.contains(event.target as Node)) closeMenu();
});
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || !openMenu) return;
  // The Escape that closes a menu is spent on it: whatever was picked
  // behind the menu stays picked.
  closeMenu();
  event.stopImmediatePropagation();
  event.preventDefault();
});

/**
 * A menu hanging off a button. Clicking the same button again closes it,
 * so a menu never opens twice on one round trip of the pointer.
 */
export function menu(anchor: HTMLElement, entries: MenuEntry[]): void {
  const wasOpen = anchor.dataset.menuOpen === "true";
  closeMenu();
  if (wasOpen) return;
  anchor.dataset.menuOpen = "true";

  const pop = buildMenu(entries);
  const box = anchor.getBoundingClientRect();
  const width = pop.offsetWidth;
  const height = pop.offsetHeight;
  const left = Math.min(Math.max(6, box.left), window.innerWidth - width - 6);
  const below = box.bottom + 4;
  const top = below + height > window.innerHeight - 6 ? Math.max(6, box.top - height - 4) : below;
  pop.style.left = `${left}px`;
  pop.style.top = `${top}px`;
  openMenu = pop;
}

/**
 * A menu at the pointer, for a right-click. It opens down and to the
 * right of the point, and flips to whichever side has the room.
 */
export function menuAt(x: number, y: number, entries: MenuEntry[]): void {
  closeMenu();
  if (!entries.some((entry) => !entry.separator)) return;
  const pop = buildMenu(entries);
  const width = pop.offsetWidth;
  const height = pop.offsetHeight;
  const left = x + width > window.innerWidth - 6 ? Math.max(6, x - width) : x;
  const top = y + height > window.innerHeight - 6 ? Math.max(6, y - height) : y;
  pop.style.left = `${left}px`;
  pop.style.top = `${top}px`;
  openMenu = pop;
}

/** The menu's element, in the page so it can be measured. */
function buildMenu(entries: MenuEntry[]): HTMLElement {
  const pop = h("div.pop");
  // Separators only ever sit between two groups: none leading, none
  // trailing, and never two together.
  let pendingRule = false;
  for (const entry of entries) {
    if (entry.separator) {
      pendingRule = pop.childElementCount > 0;
      continue;
    }
    if (pendingRule) pop.appendChild(h("hr"));
    pendingRule = false;
    pop.appendChild(
      h(
        "button",
        {
          class: entry.className ?? "",
          disabled: entry.disabled,
          // A menu opened from a text field must not take the focus
          // away from it, or the words picked there are lost before
          // Cut or Copy can see them.
          onMouseDown: (event: MouseEvent) => event.preventDefault(),
          onClick: () => {
            closeMenu();
            entry.run?.();
          },
        },
        entry.icon ? h("span.pop__icon", { html: entry.icon }) : null,
        h("span.pop__label", { text: entry.label ?? "" }),
        entry.shortcut ? h("kbd", { text: entry.shortcut }) : null,
      ),
    );
  }
  pop.addEventListener("contextmenu", (event) => event.preventDefault());
  document.body.appendChild(pop);
  return pop;
}

/* ---------- Feedback ---------- */

export function toast(message: string, kind: "info" | "ok" | "error" = "info"): void {
  const host = document.getElementById("toasts");
  if (!host) return;
  const el = h("div.toast", { class: kind === "info" ? "" : `toast--${kind}`, text: message });
  host.appendChild(el);
  setTimeout(() => el.remove(), kind === "error" ? 7000 : 3600);
}

export function modal(
  title: string,
  build: (close: () => void) => HTMLElement[],
  onDismiss?: () => void,
): void {
  const root = document.getElementById("modal-root")!;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    clear(root);
    document.removeEventListener("keydown", onKey);
  };
  /** Backing out rather than going through with it: Escape, or the backdrop. */
  const dismiss = () => {
    if (closed) return;
    close();
    onDismiss?.();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") dismiss();
  };
  document.addEventListener("keydown", onKey);
  root.appendChild(
    h(
      "div.backdrop",
      { onClick: (e: MouseEvent) => e.target === e.currentTarget && dismiss() },
      h(
        "div.modal",
        { role: "dialog", "aria-modal": "true" },
        h("div.modal__head", { text: title }),
        ...build(close),
      ),
    ),
  );
}
