/**
 * A stamp of the fonts on this machine, for the view's font-stack pruning
 * (mainview/fontprune.ts): it asks the engine again which families are
 * missing only when this changes. The modification times of the folders
 * fonts and fontconfig's caches live in: installing or removing a font
 * changes one of them (fc-cache rewrites its cache files).
 */
import { statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export function fontFolders(home = homedir()): string[] {
  if (process.platform === "darwin") return ["/System/Library/Fonts", "/Library/Fonts", join(home, "Library", "Fonts")];
  if (process.platform === "win32") return [join(process.env.WINDIR ?? "C:\\Windows", "Fonts"), join(home, "AppData", "Local", "Microsoft", "Windows", "Fonts")];
  return [
    "/usr/share/fonts",
    "/usr/local/share/fonts",
    "/var/cache/fontconfig",
    join(home, ".local", "share", "fonts"),
    join(home, ".fonts"),
    join(home, ".cache", "fontconfig"),
  ];
}

/** The folders' modification times, one text; a folder that is not there counts as "-". */
export function fontStamp(folders = fontFolders()): string {
  return folders
    .map((folder) => {
      try {
        return String(Math.round(statSync(folder).mtimeMs));
      } catch {
        return "-";
      }
    })
    .join(",");
}
