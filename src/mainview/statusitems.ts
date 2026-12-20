/**
 * The status bar's items: short labels (or buttons) worked out each time
 * the bar is drawn, which is after every change to the note. The app's
 * own counts ("3 pages · 812 words · 2 diagrams") are one of them;
 * plugins add theirs with `api.registerStatusItem` (plugins/host.ts).
 * An item that throws is left out, never the bar.
 */
export interface StatusItem {
  /** Unique: "<plugin id>.<id>", or the app's own ("core.counts"). */
  id: string;
  text(): string | null;
  title?: string | (() => string);
  run?(): void | Promise<void>;
  align?: "left" | "right";
  order?: number;
}

export interface StatusShown {
  id: string;
  text: string;
  title: string;
  run?: () => void | Promise<void>;
  align: "left" | "right";
}

const items: StatusItem[] = [];
let refresh: () => void = () => {};

/** The shell's way to draw the bar again (index.ts). */
export function setStatusRefresh(next: () => void): void {
  refresh = next;
}

/** Draws the status bar again now. */
export function refreshStatus(): void {
  refresh();
}

export function registerStatusItem(item: StatusItem): () => void {
  items.push(item);
  refresh();
  return () => {
    const at = items.indexOf(item);
    if (at === -1) return;
    items.splice(at, 1);
    refresh();
  };
}

/** What each item says now, in order; the ones with nothing to say left out. */
export function statusItems(): StatusShown[] {
  const shown: (StatusShown & { order: number; at: number })[] = [];
  items.forEach((item, at) => {
    try {
      const text = item.text();
      if (!text) return;
      const title = typeof item.title === "function" ? item.title() : item.title ?? "";
      shown.push({ id: item.id, text, title, run: item.run, align: item.align ?? "right", order: item.order ?? 0, at });
    } catch (error) {
      console.error(`status item ${item.id} failed`, error);
    }
  });
  return shown.sort((a, b) => a.order - b.order || a.at - b.at).map(({ order, at, ...rest }) => (void order, void at, rest));
}
