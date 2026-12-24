/**
 * The planner's one way into the app: everything it uses of Noter goes
 * through the plugin API handed to `connect` when the plugin starts
 * (index.ts), and the planner's modules import it from here — never from
 * src/mainview (a test fails if they do, plannerguard.test.ts).
 *
 * The names are the ones the planner was written against (`state.plan`,
 * `paint("planner")`, `edit(…, "doc", "planner")`), so its code reads as
 * before; what each does is the API's.
 */
import type { AppPart, PluginAPI, UIKit } from "../../mainview/plugins/api";
import type { MenuEntry } from "../../mainview/dom";
import type { ItemRef } from "../../shared/itemref";
import { findBlock } from "../../shared/document";
import type { NoterDoc, Project } from "../../shared/types";
import { setPlanRevision } from "./plancache";

export type { MenuEntry };

/** The planner's views: Project's Gantt chart and its other sheets. */
export type PlannerTab = "gantt" | "network" | "calendar" | "resources" | "usage" | "project";

/** Everything the planner needs that is not part of the plan itself: one per open note. */
export interface PlannerUI {
  /** Which project block is open in the planner, or null when it is shut. */
  blockId: string | null;
  /** Picked tasks; the first is the one the details panel shows. */
  selection: string[];
  /** A picked link, as "predecessorId>successorId". */
  link: string | null;
  tab: PlannerTab;
  /** Tasks whose name or WBS holds this. */
  filter: string;
  /** The month the Calendar view shows, "YYYY-MM"; null for the plan's own. */
  month: string | null;
  /** Width of the task sheet beside the chart, in pixels. */
  gridWidth: number;
  /** The task details panel under the chart. */
  details: boolean;
  /** Which calendar the Project tab is editing: "" for the plan's own. */
  calendar: string;
  /** The Split tool is armed: the next click on a bar puts a pause there. */
  splitting: boolean;
}

export function freshPlannerUI(): PlannerUI {
  return { blockId: null, selection: [], link: null, tab: "gantt", filter: "", month: null, gridWidth: 640, details: true, calendar: "", splitting: false };
}

let api: PluginAPI | null = null;

function app(): PluginAPI {
  if (!api) throw new Error("The planner plugin is not running");
  return api;
}

/** The planner's state per open note, by the note's id. */
const perNote = new Map<string, PlannerUI>();

/** Selection listeners the planner's modules set up when they load, wired to the app's while it runs. */
const selectionListeners = new Set<(refs: readonly ItemRef[], from: string) => void>();

/** Painted by the mode (planner.ts `paintPlanner`), set by index.ts. */
let paintMode: (now?: boolean) => void = () => {};

export function setModePainter(painter: (now?: boolean) => void): void {
  paintMode = painter;
}

/** Hands the planner the API (the plugin's activate); returns the undo. */
export function connect(given: PluginAPI): () => void {
  api = given;
  setPlanRevision((project) => (project === activeProject() ? `${given.document.noteId()}:${given.document.revision()}` : null));
  const off = given.selection.onChange((refs, from) => {
    for (const listener of selectionListeners) {
      try {
        listener(refs, from);
      } catch (error) {
        console.error("planner: a selection listener failed", error);
      }
    }
  });
  return () => {
    off();
    api = null;
    setPlanRevision(() => null);
  };
}

export function connected(): boolean {
  return api !== null;
}

/** Forgets what was open in each note (the plugin turned off: it comes back shut). */
export function forgetNotes(): void {
  perNote.clear();
}

/* ---------- state ---------- */

export const state = {
  get plan(): PlannerUI {
    const id = app().document.noteId();
    let ui = perNote.get(id);
    if (!ui) {
      ui = freshPlannerUI();
      perNote.set(id, ui);
    }
    return ui;
  },
  set plan(value: PlannerUI) {
    perNote.set(app().document.noteId(), value);
  },
  get doc(): NoterDoc {
    return app().document.doc();
  },
  get path(): string | null {
    return app().document.path();
  },
  get dirty(): boolean {
    return app().document.dirty();
  },
};

/** Which plan of which note the planner is on: the ids of a note and its blocks may be another's too (a copy). */
export function planKey(): string {
  return `${app().document.noteId()}:${state.plan.blockId ?? ""}`;
}

/** The plan open in the planner, or null. */
export function activeProject(): Project | null {
  if (!api) return null;
  const site = findBlock(state.doc, state.plan.blockId);
  return site && site.block.kind === "project" ? site.block.project : null;
}

/* ---------- drawing and changing ---------- */

type Pane = "planner" | "doc" | "sidebar" | "chrome";

/** Draws parts again: "planner" alone is the planner's own paint; nothing named is the whole window. */
export function paint(...panes: Pane[]): void {
  if (!api) return;
  if (panes.length && panes.every((pane) => pane === "planner")) {
    paintMode();
    return;
  }
  api.document.repaint(...(panes.map((pane) => (pane === "planner" ? "modes" : pane)) as AppPart[]));
}

/** Draws the planner at once, for a change made by a drag still going on (the rest waits for the pointer: steadypaint.ts). */
export function paintNow(): void {
  if (api) paintMode(true);
}

/** One change to the note: one undo step, then the parts named drawn again. */
export function edit(mutate: (doc: NoterDoc) => void, ...panes: Pane[]): void {
  app().document.change(mutate, panes.length ? (panes.map((pane) => (pane === "planner" ? "modes" : pane)) as AppPart[]) : undefined);
}

export const undo = (): void => app().document.undo();
export const redo = (): void => app().document.redo();
export const canUndo = (): boolean => !!api && api.document.canUndo();
export const canRedo = (): boolean => !!api && api.document.canRedo();

export const file = {
  save: (): Promise<boolean> => app().document.save(),
  /** Discard changes (revert to saved): asks first. */
  revert: (): void => app().document.revert(),
};

export const tabs = {
  activeId: (): string => app().document.noteId(),
};

/** Opening and shutting the planner over the note (the mode). */
export const planner = {
  open(blockId: string): void {
    const site = findBlock(state.doc, blockId);
    if (!site || site.block.kind !== "project") return;
    // The studio (and any other mode) gives way.
    app().ui.modeOpening("planner");
    const ui = state.plan;
    ui.blockId = blockId;
    ui.selection = [];
    ui.link = null;
    ui.filter = "";
    ui.month = null;
    // The studio (or another mode) gives way, and the whole window is drawn with the planner over it.
    app().document.repaint();
  },
  close(): void {
    const ui = state.plan;
    ui.blockId = null;
    ui.selection = [];
    ui.link = null;
    app().document.repaint();
  },
};

/* ---------- the shared selection ---------- */

export function sharedSelection(): readonly ItemRef[] {
  return api ? api.selection.get() : [];
}

export function selectionSource(): string | null {
  return api ? api.selection.source() : null;
}

export function selectShared(refs: readonly ItemRef[], options: { from: string; mode?: "replace" }): void {
  app().selection.set(refs, options.from);
}

export function clearSelection(from = "app"): void {
  api?.selection.clear(from);
}

export function onSelection(listener: (refs: readonly ItemRef[], from: string) => void): () => void {
  selectionListeners.add(listener);
  return () => selectionListeners.delete(listener);
}

export function itemRefOf(blockId: string, item: string): ItemRef | null {
  return app().document.itemRef(blockId, item);
}

/* ---------- what is under way in a note ---------- */

/** A dialog, a drag: begun on the plan in front, and given up when its note is left, so that it cannot end in another. */
const underWay = new Set<() => void>();

/** `giveUp` runs if the note is left before the function returned is called. */
export function whileHere(giveUp: () => void): () => void {
  underWay.add(giveUp);
  return () => underWay.delete(giveUp);
}

/** The note in front is being left: its dialogs, menus, calendars and drags go. */
export function leaveNote(): void {
  if (state.plan.blockId !== null) {
    closeMenu();
    closeDatePicker();
  }
  for (const giveUp of [...underWay]) giveUp();
  underWay.clear();
}

/** Waits for an answer about the note in front; null when another note is in front by then. */
export async function stillHere<T>(answer: Promise<T>): Promise<T | null> {
  const note = app().document.noteId();
  const value = await answer;
  return api?.document.noteId() === note ? value : null;
}

/* ---------- the app's widgets ---------- */

function kit(): UIKit {
  return app().ui.kit;
}

export const h: UIKit["h"] = (...args: Parameters<UIKit["h"]>) => kit().h(...args);
export const clear: UIKit["clear"] = (el) => kit().clear(el);
export const select: UIKit["select"] = (...args: Parameters<UIKit["select"]>) => kit().select(...args);
export const menu: UIKit["menu"] = (...args: Parameters<UIKit["menu"]>) => kit().menu(...args);
export const menuAt: UIKit["menuAt"] = (...args: Parameters<UIKit["menuAt"]>) => kit().menuAt(...args);
export const closeMenu: UIKit["closeMenu"] = () => kit().closeMenu();
export const modal: UIKit["modal"] = (title, build, onDismiss, options) => {
  let over = () => {};
  kit().modal(
    title,
    (close) => {
      over = whileHere(close);
      return build(() => {
        over();
        close();
      });
    },
    () => {
      over();
      onDismiss?.();
    },
    options,
  );
};
export const announce = (text: string): void => kit().announce(text);
export const toast = (message: string, kind: "info" | "ok" | "error" = "info"): void => app().ui.toast(message, kind);
export const quickPick: UIKit["quickPick"] = (...args: Parameters<UIKit["quickPick"]>) => kit().quickPick(...args);
export const platformMenu: UIKit["actionsMenu"] = (...args: Parameters<UIKit["actionsMenu"]>) => kit().actionsMenu(...args);
export const openDatePicker: UIKit["openDatePicker"] = (...args: Parameters<UIKit["openDatePicker"]>) => kit().openDatePicker(...args);
export const closeDatePicker: UIKit["closeDatePicker"] = () => (api ? kit().closeDatePicker() : undefined);
export const focusDatePicker: UIKit["focusDatePicker"] = () => kit().focusDatePicker();
export const datePickerOpen: UIKit["datePickerOpen"] = () => !!api && kit().datePickerOpen();
export const dateField: UIKit["dateField"] = (...args: Parameters<UIKit["dateField"]>) => kit().dateField(...args);
export const svgToPng = (svg: string, scale?: number): Promise<string | null> => kit().svgToPng(svg, scale);

/** The API itself, for the plugin's own glue (index.ts). */
export function pluginApi(): PluginAPI {
  return app();
}
