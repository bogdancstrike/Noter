/**
 * Sections of the sidebar under the explorer, each drawn by whoever
 * registered it (plugins: `api.registerSidebarPanel`, plugins/host.ts).
 * A panel is a heading that folds it (remembered) over a body the panel
 * draws; it is drawn once when it appears and again when it asks
 * (`refresh`). One that throws shows its error in its body, and the
 * sidebar carries on.
 */
import { h } from "./dom";
import { iconSvg } from "../shared/icons";

export interface SidebarPanel {
  /** Unique: "<plugin id>.<id>". */
  id: string;
  title: string;
  icon?: string;
  render(ctx: { el: HTMLElement; refresh(): void }): void | (() => void);
  /** Whether it is shown now (default: always); asked on every `paintPanels`. */
  when?(): boolean;
  order?: number;
}

const panels: SidebarPanel[] = [];
const FOLDED_KEY = "noter.sidebar.folded";
let host: HTMLElement | null = null;
const mounted = new Map<string, { root: HTMLElement; cleanup?: () => void }>();

function folded(): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(FOLDED_KEY) ?? "[]");
    return new Set(Array.isArray(raw) ? raw.filter((id): id is string => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

function setFolded(id: string, fold: boolean): void {
  const ids = folded();
  if (fold) ids.add(id);
  else ids.delete(id);
  try {
    localStorage.setItem(FOLDED_KEY, JSON.stringify([...ids]));
  } catch {
    /* kept for this run only */
  }
}

export function registerSidebarPanel(panel: SidebarPanel): () => void {
  panels.push(panel);
  paintPanels();
  return () => {
    const at = panels.indexOf(panel);
    if (at === -1) return;
    panels.splice(at, 1);
    unmount(panel.id);
    paintPanels();
  };
}

export function sidebarPanels(): readonly SidebarPanel[] {
  return panels;
}

function unmount(id: string): void {
  const entry = mounted.get(id);
  if (!entry) return;
  mounted.delete(id);
  try {
    entry.cleanup?.();
  } catch (error) {
    console.error(`sidebar panel ${id}: cleaning up failed`, error);
  }
  entry.root.remove();
}

function draw(panel: SidebarPanel, body: HTMLElement): (() => void) | undefined {
  body.replaceChildren();
  try {
    const cleanup = panel.render({ el: body, refresh: () => redraw(panel) });
    return typeof cleanup === "function" ? cleanup : undefined;
  } catch (error) {
    console.error(`sidebar panel ${panel.id} failed`, error);
    body.replaceChildren(h("div.side-panel__error", { text: `This panel failed: ${error instanceof Error ? error.message : String(error)}` }));
    return undefined;
  }
}

function redraw(panel: SidebarPanel): void {
  const entry = mounted.get(panel.id);
  if (!entry) return;
  try {
    entry.cleanup?.();
  } catch (error) {
    console.error(`sidebar panel ${panel.id}: cleaning up failed`, error);
  }
  const body = entry.root.querySelector<HTMLElement>(":scope > .side-panel__body");
  if (body) entry.cleanup = draw(panel, body);
}

function mount(panel: SidebarPanel): HTMLElement {
  const fold = folded().has(panel.id);
  const body = h("div.side-panel__body", { role: "region", "aria-label": panel.title });
  body.hidden = fold;
  const head = h(
    "button.side-panel__head",
    { type: "button", "aria-expanded": String(!fold), title: fold ? `Show ${panel.title}` : `Fold ${panel.title}` },
    h("span.side-panel__chevron", { text: fold ? "\u25b8" : "\u25be", "aria-hidden": "true" }),
    panel.icon ? h("span.side-panel__icon", { html: panel.icon.trimStart().startsWith("<") ? panel.icon : iconSvg(panel.icon, 14), "aria-hidden": "true" }) : null,
    h("span.side-panel__title", { text: panel.title }),
  );
  const root = h("section.side-panel", { dataset: { panel: panel.id } }, head, body);
  head.addEventListener("click", () => {
    const shut = !body.hidden;
    body.hidden = shut;
    head.setAttribute("aria-expanded", String(!shut));
    head.title = shut ? `Show ${panel.title}` : `Fold ${panel.title}`;
    head.querySelector(".side-panel__chevron")!.textContent = shut ? "\u25b8" : "\u25be";
    setFolded(panel.id, shut);
  });
  const entry = { root, cleanup: undefined as (() => void) | undefined };
  mounted.set(panel.id, entry);
  entry.cleanup = draw(panel, body);
  return root;
}

/** Where the panels go (the sidebar, index.ts); drawn there now and whenever they change. */
export function setSidebarPanelHost(el: HTMLElement): void {
  host = el;
  paintPanels();
}

function shown(panel: SidebarPanel): boolean {
  if (!panel.when) return true;
  try {
    return panel.when() !== false;
  } catch (error) {
    console.error(`sidebar panel ${panel.id}: when failed`, error);
    return false;
  }
}

/** Puts every panel that is shown in the host, in order; ones already drawn are kept as they are. */
export function paintPanels(): void {
  if (!host) return;
  const order = panels
    .filter(shown)
    .map((panel, at) => ({ panel, at }))
    .sort((a, b) => (a.panel.order ?? 0) - (b.panel.order ?? 0) || a.at - b.at)
    .map(({ panel }) => panel);
  for (const id of [...mounted.keys()]) if (!order.some((panel) => panel.id === id)) unmount(id);
  const roots = order.map((panel) => mounted.get(panel.id)?.root ?? mount(panel));
  host.replaceChildren(...roots);
  host.hidden = roots.length === 0;
}
