/**
 * Applies the person's look (Settings › Personalization) to the window:
 * the CSS variables `shared/personalize.ts` works out for the look and
 * the current theme, set on <html> so they win over index.css. Called
 * at start, whenever the settings change and whenever the theme flips
 * (a scheme and an accent have a value for each theme).
 *
 * <html data-page> says how the page is drawn (Settings › Appearance ›
 * Page colour): "dark", "tint" (a light colour other than white) or
 * "white", for the stylesheets that keep paper colours of their own;
 * <html data-paper> is its colour, so drawings follow a change of it.
 *
 * The last variables are cached in localStorage and put back before the
 * first paint, like the theme, so the window never flashes the default
 * colours on start.
 */
import { LOOK_VARIABLES, lookVars, pageIsDark, type Look } from "../shared/personalize";
import { currentTheme, onThemeChange } from "./theme";
import { onSettingsChange, settings } from "./settings";
import { onMissingFamiliesChange, windowStack } from "./fontprune";

/** The font variables, without the families this machine lacks (fontprune.ts). */
const FONT_VARIABLES = new Set(["--sans", "--page-font"]);

const CACHE_KEY = "noter.look";

function setVars(vars: Record<string, string>): void {
  const style = document.documentElement.style;
  for (const name of LOOK_VARIABLES) {
    if (name in vars) style.setProperty(name, FONT_VARIABLES.has(name) ? windowStack(vars[name]!) : vars[name]!);
    else style.removeProperty(name);
  }
  // Stylesheets with paper colours of their own (planner.css's task
  // sheet and chart) switch them on this: "dark", "tint" or "white".
  document.documentElement.dataset.paper = vars["--paper"] ?? "#ffffff";
  document.documentElement.dataset.page = pageIsDark(vars) ? "dark" : vars["--paper"] ? "tint" : "white";
}

/** Applies `look` now (Settings uses this to preview before saving). */
export function applyLook(look: Look = settings().look): void {
  const vars = lookVars(look, currentTheme());
  setVars(vars);
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(vars));
  } catch {
    /* storage is a convenience */
  }
}

/** Puts back the last look's variables before anything is drawn. */
export function applyCachedLook(): void {
  try {
    const cached = JSON.parse(localStorage.getItem(CACHE_KEY) ?? "{}") as Record<string, string>;
    if (cached && typeof cached === "object") setVars(cached);
  } catch {
    /* nothing cached */
  }
}

/** Keeps the window's look in step with the settings and the theme. */
export function initLook(): void {
  applyLook();
  onMissingFamiliesChange(() => applyLook());
  onSettingsChange((next, previous) => {
    if (JSON.stringify(next.look) !== JSON.stringify(previous.look)) applyLook(next.look);
  });
  onThemeChange(() => applyLook());
}
