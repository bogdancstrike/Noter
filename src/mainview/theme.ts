/**
 * Light, dark, or whatever the desktop says ("System", the default).
 *
 * The theme is one attribute: `data-theme="light"` or `"dark"` on
 * <html>. index.css defines the chrome's colours as variables in
 * `:root` (dark) and overrides them under `:root[data-theme="light"]`,
 * so nothing else in the app knows themes exist. The page follows the
 * theme on screen unless Settings › Appearance says "Always white"
 * (personalize.ts sets its colours); it always prints white.
 *
 * "System" is answered by two sources, and dark wins if either says so:
 * the engine's `prefers-color-scheme`, and the back end, which asks
 * the desktop directly (native/src/rpc/appearance.rs) because WebKitGTK on GTK 3
 * does not hear GNOME's colour-scheme setting. Both are listened to, so
 * the window follows a switch in the desktop's settings while open.
 *
 * The last resolved theme is cached in localStorage and applied before
 * the first paint, so a dark desktop never sees a flash of light.
 */
import type { ColorScheme, ThemePreference } from "../shared/types";

const CACHE_KEY = "noter.theme";

let preference: ThemePreference = "system";
let desktopScheme: ColorScheme = "light";
const media = window.matchMedia?.("(prefers-color-scheme: dark)");
const listeners = new Set<() => void>();

/** What a preference comes to, given what the desktop and the engine say. */
export function resolveTheme(pref: ThemePreference, desktop: ColorScheme, engineDark: boolean): ColorScheme {
  if (pref !== "system") return pref;
  return desktop === "dark" || engineDark ? "dark" : "light";
}

export function currentTheme(): ColorScheme {
  return resolveTheme(preference, desktopScheme, media?.matches ?? false);
}

export function themePreference(): ThemePreference {
  return preference;
}

function apply(): void {
  const theme = currentTheme();
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
  try {
    localStorage.setItem(CACHE_KEY, theme);
  } catch {
    /* storage is a convenience */
  }
  for (const listener of listeners) listener();
}

/** Applies the cached theme at once, before anything is drawn. */
export function applyCachedTheme(): void {
  let cached: string | null = null;
  try {
    cached = localStorage.getItem(CACHE_KEY);
  } catch {
    /* none */
  }
  const theme = cached === "light" || cached === "dark" ? cached : media?.matches ? "dark" : "light";
  document.documentElement.dataset.theme = theme;
}

/** Sets up from the saved settings and starts following the desktop. */
export function initTheme(pref: ThemePreference, desktop: ColorScheme): void {
  preference = pref;
  desktopScheme = desktop;
  media?.addEventListener("change", apply);
  apply();
}

/** The desktop switched (a message from the back end). */
export function setDesktopScheme(scheme: ColorScheme): void {
  desktopScheme = scheme;
  apply();
}

/** The person picked a theme. Saving it is the caller's job. */
export function setThemePreference(pref: ThemePreference): void {
  preference = pref;
  apply();
}

/** Called after every theme change, e.g. to repaint a canvas that draws with colours. */
export function onThemeChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
