/**
 * The raster icon sets' pictures, loaded on first use.
 *
 * Two of the icon sets (`ciscopng`, `classic`) are PNG pictures: 6.2 MB
 * of base64 that the window used to compile and keep from the first
 * moment, though most notes never draw one (25 MB of the window's
 * memory). Their names, groups, view boxes and status names stay in
 * `icons.ts`, so pickers list them and searches find them at once; the
 * pictures themselves (`body`, and each drawn status) live in the
 * generated `iconrasterdata.ts`, which reaches the view as a script of
 * its own (`views/iconsets/index.js`, src/iconsets/index.ts).
 *
 * `body` and `states[…]` of a raster icon are getters over that table:
 *
 * - Under Bun (the back end, tests, scripts) the table is read at once,
 *   the first time a picture is asked for, so everything Bun writes —
 *   a saved note, a PDF, a Word file — is what it always was.
 * - In the window, the first picture asked for starts loading the
 *   script and draws as an empty group (`PENDING_ART`) meanwhile; when
 *   the script is in, `onRasterArt` listeners run (the window repaints).
 *   Anything the window writes out (a save or export under Tauri, a
 *   picture export, Word rasters) waits for `rasterArtFor(value)` first,
 *   so no file ever carries a placeholder.
 */
import type { IconDef } from "./icons";

/** A raster icon's picture and its drawn statuses. */
export interface RasterArt {
  body: string;
  states?: Record<string, string>;
}

/** The raster sets, by set id: an icon id starting `<set>:` is in one. */
export const RASTER_SETS = ["ciscopng", "classic"] as const;

/** Drawn while the pictures load: nothing, and never written to a file. */
export const PENDING_ART = '<g data-noter-pending=""></g>';

let art: Record<string, RasterArt> | null = null;
let loading: Promise<void> | null = null;
let loader: (() => Promise<Record<string, RasterArt>>) | null = null;
/** Tests only: behave as the window does even under Bun. */
let windowMode = false;
const listeners = new Set<() => void>();

/** Whether the raster pictures are in memory. */
export function rasterArtLoaded(): boolean {
  return art !== null;
}

/** Puts the pictures in place (the Bun process at start; the loader in the window). */
export function installRasterArt(table: Record<string, RasterArt>): void {
  if (art) return;
  art = table;
  loading = null;
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch (error) {
      console.error("a raster icon listener failed", error);
    }
  }
}

/** How the window fetches the pictures' script (mainview/iconsets.ts). */
export function setRasterLoader(load: () => Promise<Record<string, RasterArt>>): void {
  loader = load;
}

/** Runs `listener` once the pictures arrive (each time, for a test that resets). */
export function onRasterArt(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Under Bun the generated module is right there: read it at once. */
function readNow(): boolean {
  if (art) return true;
  if (windowMode || typeof (globalThis as { Bun?: unknown }).Bun === "undefined") return false;
  // A computed name, so the view's bundler leaves the table out of the
  // main bundle (the window never runs this line: it has no Bun). Plain
  // `require`, not `import.meta`: the e2e scenarios are injected as a
  // classic script, where `import.meta` does not parse.
  const name = "./iconrasterdata";
  try {
    const mod = require(name) as { RASTER_ART: Record<string, RasterArt> };
    installRasterArt(mod.RASTER_ART);
  } catch {
    return false;
  }
  return art !== null;
}

/** Loads the pictures (once; a failed load may be tried again). */
export function loadRasterArt(): Promise<void> {
  if (art || readNow()) return Promise.resolve();
  if (!loading) {
    if (!loader) return Promise.resolve();
    loading = loader().then(
      (table) => installRasterArt(table),
      (error) => {
        loading = null;
        console.error("the raster icon sets could not be loaded", error);
      },
    );
  }
  return loading;
}

/** True when `id` names an icon of a raster set. */
export function isRasterIcon(id: string): boolean {
  const colon = id.indexOf(":");
  return colon > 0 && (RASTER_SETS as readonly string[]).includes(id.slice(0, colon));
}

/** Whether a value (a note, a diagram, request params) mentions a raster icon anywhere. */
export function mentionsRasterIcon(value: unknown): boolean {
  const stack: unknown[] = [value];
  while (stack.length) {
    const item = stack.pop();
    if (typeof item === "string") {
      if (item.length < 64 && isRasterIcon(item)) return true;
    } else if (Array.isArray(item)) {
      for (const entry of item) if (entry && typeof entry !== "number" && typeof entry !== "boolean") stack.push(entry);
    } else if (item && typeof item === "object") {
      for (const key in item) {
        const entry = (item as Record<string, unknown>)[key];
        if (entry && typeof entry !== "number" && typeof entry !== "boolean") stack.push(entry);
      }
    }
  }
  return false;
}

/**
 * Resolves once anything `value` would draw is drawable: at once when
 * the pictures are in or `value` names no raster icon, else after the
 * load. Call before writing a note, an export or a picture in the window.
 */
export function rasterArtFor(value: unknown): Promise<void> {
  if (art || !mentionsRasterIcon(value)) return Promise.resolve();
  return loadRasterArt();
}

function pictureOf(id: string): RasterArt | undefined {
  if (!art && !readNow()) {
    void loadRasterArt();
    return undefined;
  }
  return art![id];
}

/**
 * Makes the raster icons' `body` and `states` read from the table
 * (`icons.ts` calls it once). `stateNames`: each raster icon's drawn
 * statuses, known before the pictures are, so a status check
 * (`hasState`) answers the same before and after the load.
 */
export function lazyRasterArt(icons: Record<string, IconDef>, stateNames: Record<string, string[]>): void {
  for (const icon of Object.values(icons)) {
    if (icon.render !== "raster") continue;
    const id = icon.id;
    Object.defineProperty(icon, "body", {
      enumerable: true,
      configurable: true,
      get: () => pictureOf(id)?.body ?? PENDING_ART,
    });
    const names = stateNames[id];
    if (!names?.length) continue;
    const states: Record<string, string> = {};
    for (const name of names) {
      Object.defineProperty(states, name, {
        enumerable: true,
        get: () => pictureOf(id)?.states?.[name] ?? PENDING_ART,
      });
    }
    icon.states = states;
  }
}

/** Tests: forget the pictures, and act as the window (`window`) or as Bun. */
export function resetRasterArtForTests(window: boolean): void {
  art = null;
  loading = null;
  windowMode = window;
}
