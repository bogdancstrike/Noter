/**
 * Loads the raster icon sets' pictures into the window on first use:
 * the script `iconsets/index.js` beside the main view (src/iconsets/),
 * then a repaint so what was drawn while they loaded shows them
 * (shared/iconraster.ts).
 */
import { onRasterArt, setRasterLoader, type RasterArt } from "../shared/iconraster";
import { viewUrl } from "../shared/viewurl";

type Scope = { __noterRasterArt?: Record<string, RasterArt> };

/** Adds the script to the page and resolves with its table. */
export function loadRasterScript(src = viewUrl("iconsets/index.js")): Promise<Record<string, RasterArt>> {
  const ready = (globalThis as Scope).__noterRasterArt;
  if (ready) return Promise.resolve(ready);
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.onload = () => {
      const table = (globalThis as Scope).__noterRasterArt;
      if (table) resolve(table);
      else reject(new Error("The icon pictures did not load"));
    };
    script.onerror = () => {
      script.remove();
      reject(new Error("The icon pictures could not be loaded"));
    };
    document.head.appendChild(script);
  });
}

/** Wires the loader and the repaint once the pictures are in (index.ts). */
export function installRasterIcons(repaint: () => void): void {
  setRasterLoader(() => loadRasterScript());
  onRasterArt(repaint);
}
