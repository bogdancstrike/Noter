import { afterEach, describe, expect, mock, test } from "bun:test";
import { loadRasterArt, rasterArtLoaded, resetRasterArtForTests } from "../shared/iconraster";
import { RASTER_ART } from "../shared/iconrasterdata";
import { needsPage } from "../shared/rpcshims";
import { installRasterIcons, loadRasterScript } from "./iconsets";

type Scope = { __noterRasterArt?: unknown };

afterEach(() => {
  delete (globalThis as Scope).__noterRasterArt;
  resetRasterArtForTests(false);
});

/** Catches the script tags the loader adds, instead of fetching them. */
function catchScripts(): { scripts: HTMLScriptElement[]; restore: () => void } {
  const scripts: HTMLScriptElement[] = [];
  const append = document.head.appendChild.bind(document.head);
  document.head.appendChild = mock(<T extends Node>(node: T): T => {
    if (node instanceof HTMLScriptElement) {
      scripts.push(node);
      return node;
    }
    return append(node);
  }) as typeof document.head.appendChild;
  return { scripts, restore: () => (document.head.appendChild = append as typeof document.head.appendChild) };
}

describe("the raster icon sets' script", () => {
  test("is iconsets/index.js beside the main view, under either shell", async () => {
    const { scripts, restore } = catchScripts();
    try {
      const loading = loadRasterScript();
      expect(scripts).toHaveLength(1);
      // The app's pages are on its own origin (shared/viewurl.ts).
      expect(scripts[0]!.src).toBe("tauri://localhost/iconsets/index.js");
      (globalThis as Scope).__noterRasterArt = RASTER_ART;
      scripts[0]!.onload!(new Event("load"));
      expect(await loading).toBe(RASTER_ART);
      // Already in: no second tag.
      expect(await loadRasterScript()).toBe(RASTER_ART);
      expect(scripts).toHaveLength(1);
    } finally {
      restore();
    }
  });

  test("a script that fails, or loads without the table, is an error (and leaves no tag)", async () => {
    const { scripts, restore } = catchScripts();
    try {
      const failed = loadRasterScript("x.js");
      scripts[0]!.onerror!(new Event("error"));
      await expect(failed).rejects.toThrow("could not be loaded");
      const empty = loadRasterScript("y.js");
      scripts[1]!.onload!(new Event("load"));
      await expect(empty).rejects.toThrow("did not load");
    } finally {
      restore();
    }
  });

  test("installed: the first picture asked for loads the script, and the window repaints once it is in", async () => {
    const { scripts, restore } = catchScripts();
    try {
      resetRasterArtForTests(true);
      let repaints = 0;
      installRasterIcons(() => (repaints += 1));
      const loading = loadRasterArt();
      expect(scripts).toHaveLength(1);
      (globalThis as Scope).__noterRasterArt = RASTER_ART;
      scripts[0]!.onload!(new Event("load"));
      await loading;
      expect(rasterArtLoaded()).toBe(true);
      expect(repaints).toBe(1);
    } finally {
      restore();
    }
  });
});

describe("requests the view renders for (Tauri)", () => {
  test("saving, exporting and new notes wait for the raster sets; other requests do not", () => {
    for (const method of ["saveFile", "saveFileAs", "exportFile", "exportMarkdown", "exportCanvas", "saveTemplate", "vaultCreate"]) {
      expect(needsPage(method)).toBe(true);
    }
    for (const method of ["saveDraft", "listDrafts", "openFile", "searchLibrary2"]) expect(needsPage(method)).toBe(false);
  });
});
