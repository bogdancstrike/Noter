/**
 * The app's settings as the view sees them.
 *
 * The back end owns them (native/src/rpc/settings.rs: stored in
 * preferences.json and normalised there); this module keeps the last copy it was given so
 * painting code can read them without a round trip, and tells listeners
 * when one changes. Change a setting with `changeSettings`, never by
 * writing to the object.
 */
import type { AppSettings, ColorScheme } from "../shared/types";
import { rpc } from "./state";
import { toast } from "./dom";
import { DEFAULT_LOOK } from "../shared/personalize";
import { BUILTIN_PRESETS, DEFAULT_PRESET_ID } from "../shared/exportpresets";
import { inTurn } from "./inturn";
import { startupRequest } from "./rpcretry";

/**
 * Used until the back end answers (and in tests without one), and
 * the defaults Settings' "Restore the defaults" buttons put back. The
 * same as the back end's (native/src/rpc/settings.rs; settingskeys.test.ts
 * checks it) but for the two that depend on the machine: the vault folder and
 * the OS user's name.
 */
export const DEFAULT_SETTINGS: Readonly<AppSettings> = {
  theme: "system",
  defaultTemplate: "blank",
  defaultPageTemplate: "blank",
  hiddenTemplates: [],
  drafts: true,
  reopenSession: true,
  uiZoom: 1,
  pageWidth: "full",
  vaultFolder: "",
  look: { ...DEFAULT_LOOK },
  authorName: "Me",
  printComments: false,
  exportPresets: BUILTIN_PRESETS,
  defaultPreset: DEFAULT_PRESET_ID,
};

let current: AppSettings = { ...DEFAULT_SETTINGS };
const listeners = new Set<(settings: AppSettings, previous: AppSettings) => void>();

export function settings(): Readonly<AppSettings> {
  return current;
}

/** Reads the settings from the back end; returns the desktop's scheme too. */
export async function loadSettings(): Promise<ColorScheme> {
  // Asked again if lost while the app starts (rpcretry.ts).
  const result = await startupRequest(() => rpc.settings({}));
  stamp = result.fontStamp ?? "";
  apply(result.settings);
  return result.system;
}

let stamp = "";

/** The back end's stamp of the machine's fonts (native/src/rpc/files.rs), "" until the settings came. */
export function fontStamp(): string {
  return stamp;
}

/** Changes some settings, saves them and tells every listener. */
export async function changeSettings(change: Partial<AppSettings>): Promise<AppSettings> {
  // Optimistic: the interface follows at once; the answer corrects it.
  apply({ ...current, ...change });
  const asked = (changes += 1);
  // In the order they were made: each answer has every change before it.
  const saving = inTurn("settings", () => rpc.updateSettings(change));
  saved = saving.then(() => undefined, () => undefined);
  const result = await saving;
  // An older answer does not know what was changed since: it would undo it until the next one.
  if (asked === changes) apply(result.settings);
  return current;
}

let changes = 0;

let saved: Promise<void> = Promise.resolve();

/**
 * Settles once the last change has reached the back end. Listeners
 * hear a change before that (the interface follows at once); one that
 * asks the back end something that depends on it (the vault folder's
 * listing) waits for this first.
 */
export function settingsSaved(): Promise<void> {
  return saved;
}

/** What the person is told when the window cannot zoom (a web view with no page zoom; the window answers zoom 1). */
export const NO_ZOOM =
  "The interface size can't change here: this window's web view has no zoom on Linux yet. Your desktop's text scaling (Settings › Accessibility) works instead.";

/**
 * Sets the interface size: the window first, and the setting only once
 * the window took it, so the setting never claims a size the window does
 * not have. Returns whether it took.
 */
export async function setInterfaceSize(zoom: number): Promise<boolean> {
  const next = Math.min(1.6, Math.max(0.7, Math.round(zoom * 100) / 100));
  settingSize = next;
  try {
    const result = await rpc.setPageZoom({ zoom: next }).catch(() => ({ ok: false }));
    if (!result.ok && next !== 1) {
      toast(NO_ZOOM, "info");
      return false;
    }
    await changeSettings({ uiZoom: next });
    return true;
  } finally {
    if (settingSize === next) settingSize = null;
  }
}

/** The size being set, while the window and the setting have not taken it yet. */
let settingSize: number | null = null;

/**
 * The interface size to step from: the one on its way while a change is
 * under way, so Ctrl − pressed twice quickly goes two steps, not one.
 */
export function interfaceSize(): number {
  return settingSize ?? settings().uiZoom;
}

/** Called after every change with the new and the previous settings. */
export function onSettingsChange(listener: (settings: AppSettings, previous: AppSettings) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function apply(next: AppSettings): void {
  const previous = current;
  current = next;
  if (JSON.stringify(previous) === JSON.stringify(next)) return;
  for (const listener of listeners) listener(current, previous);
}
