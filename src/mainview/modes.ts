/**
 * Modes (`api.registerMode`, docs/PLUGINS.md, Modes): a plugin's editor
 * that covers the whole window for the note in front, the way the
 * diagram studio does — the planner is one. A mode
 *
 *   - gets a root element of its own, once, to build its bar and body in
 *     (hidden while the mode is shut; the mode shows and hides it);
 *   - says whether it is open now (`isOpen`): a mode keeps what is open
 *     per note, so switching tabs shows it again where it was;
 *   - is drawn on every whole-window paint (`paint`) and asked to shut
 *     when the person goes to another page or another editor opens;
 *   - takes the keys first while it is open (`key`), and the app leaves
 *     its page-level keys alone (find, graph, undo, block moves): the
 *     mode has its own;
 *   - may say what the status bar shows while it is open (`hint`).
 *
 * The core asks `modeOpen()` where it used to ask "is the planner open".
 */

export interface ModeSpec {
  /** "<plugin id>.<mode id>". */
  id: string;
  title: string;
  /** Builds the mode's bar and body in `root` (called once, when it is registered). */
  mount(root: HTMLElement): void;
  /** Whether it is open for the note in front. */
  isOpen(): boolean;
  /** Draws it (shown or hidden) for the note in front. */
  paint(): void;
  /** Shuts it for the note in front. */
  close(): void;
  /** A key while it is open: true when the mode took it. */
  key?(event: KeyboardEvent, inText: boolean): boolean;
  /** The status bar's words while it is open. */
  hint?(): string | null;
  /** Called when it is unregistered (its plugin turned off), after its root is gone. */
  dispose?(): void;
}

interface Mounted {
  spec: ModeSpec;
  root: HTMLElement;
}

const modes: Mounted[] = [];

function guarded<T>(spec: ModeSpec, where: string, run: () => T, fallback: T): T {
  try {
    return run();
  } catch (error) {
    console.error(`mode ${spec.id}: ${where} failed`, error);
    return fallback;
  }
}

/** Registers a mode: its root is made and mounted now. Returns the undo (the mode shut and its root removed). */
export function registerMode(spec: ModeSpec): () => void {
  const root = document.createElement("section");
  root.className = "mode-root";
  root.dataset.mode = spec.id;
  root.hidden = true;
  // Over the window like the studio: before the toasts and dialogs, so they stay on top.
  const before = document.getElementById("toasts");
  if (before?.parentElement) before.parentElement.insertBefore(root, before);
  else document.body.appendChild(root);
  const entry: Mounted = { spec, root };
  modes.push(entry);
  guarded(spec, "mount", () => spec.mount(root), undefined);
  return () => {
    const at = modes.indexOf(entry);
    if (at === -1) return;
    if (guarded(spec, "isOpen", () => spec.isOpen(), false)) guarded(spec, "close", () => spec.close(), undefined);
    modes.splice(at, 1);
    root.remove();
    guarded(spec, "dispose", () => spec.dispose?.(), undefined);
  };
}

/** The mode open for the note in front, if any. */
export function openMode(): ModeSpec | null {
  return modes.find((entry) => guarded(entry.spec, "isOpen", () => entry.spec.isOpen(), false))?.spec ?? null;
}

/** Whether a mode covers the window for the note in front. */
export function modeOpen(): boolean {
  return openMode() !== null;
}

/** Draws every mode (each shows or hides itself). */
export function paintModes(): void {
  for (const entry of modes) guarded(entry.spec, "paint", () => entry.spec.paint(), undefined);
}

/** Shuts whatever mode is open (another page, the studio, a note closed), but `except`. */
export function closeModes(except?: string): void {
  for (const entry of modes) {
    if (entry.spec.id === except) continue;
    if (guarded(entry.spec, "isOpen", () => entry.spec.isOpen(), false)) guarded(entry.spec, "close", () => entry.spec.close(), undefined);
  }
}

/** A key for the open mode: true when it took it. */
export function modeKey(event: KeyboardEvent, inText: boolean): boolean {
  const mode = openMode();
  return !!mode?.key && guarded(mode, "key", () => mode.key!(event, inText), false);
}

/** The open mode's status bar words, or null. */
export function modeHint(): string | null {
  const mode = openMode();
  return mode?.hint ? guarded(mode, "hint", () => mode.hint!(), null) : null;
}

export function registeredModes(): readonly ModeSpec[] {
  return modes.map((entry) => entry.spec);
}

/** Called as a mode opens: the studio (and any other mode) gives way. Set by index.ts. */
let opening: (id: string) => void = (id) => closeModes(id);

export function setModeOpening(handler: (id: string) => void): void {
  opening = handler;
}

export function modeOpening(id: string): void {
  opening(id);
}

/** The shortcut sheet (index.ts), for `api.ui.showShortcuts`: everything, or one surface's keys. */
let shortcutSheet: (surface?: string) => void = () => {};

export function setShortcutSheet(show: (surface?: string) => void): void {
  shortcutSheet = show;
}

export function showShortcuts(surface?: string): void {
  shortcutSheet(surface);
}
