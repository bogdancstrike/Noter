/**
 * The app's settings as the view sees them.
 *
 * The Bun process owns them (`bun/files.ts`: stored in prefs.json and
 * normalised there); this module keeps the last copy it was given so
 * painting code can read them without a round trip, and tells listeners
 * when one changes. Change a setting with `changeSettings`, never by
 * writing to the object.
 */
import type { AppSettings, ColorScheme } from "../shared/types";
import { rpc } from "./state";
import { DEFAULT_LOOK } from "../shared/personalize";
import { BUILTIN_PRESETS, DEFAULT_PRESET_ID } from "../shared/exportpresets";

/** Used until the Bun process answers (and in tests without one). */
const FALLBACK: AppSettings = {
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

let current: AppSettings = { ...FALLBACK };
const listeners = new Set<(settings: AppSettings, previous: AppSettings) => void>();

export function settings(): Readonly<AppSettings> {
  return current;
}

/** Reads the settings from the Bun process; returns the desktop's scheme too. */
export async function loadSettings(): Promise<ColorScheme> {
  const result = await rpc.settings({});
  apply(result.settings);
  return result.system;
}

/** Changes some settings, saves them and tells every listener. */
export async function changeSettings(change: Partial<AppSettings>): Promise<AppSettings> {
  // Optimistic: the interface follows at once; the answer corrects it.
  apply({ ...current, ...change });
  const result = await rpc.updateSettings(change);
  apply(result.settings);
  return current;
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
