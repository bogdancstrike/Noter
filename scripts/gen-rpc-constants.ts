#!/usr/bin/env bun
/**
 * Writes native/src/rpc/constants.json: the lists and defaults the Rust
 * RPC handlers (native/src/rpc/) check settings against, taken from the
 * TypeScript that owns them, so the two never drift. The parity test
 * (scripts/gen-rpc-constants.test.ts) fails when the file is out of date.
 *
 *   bun scripts/gen-rpc-constants.ts
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { BUILTIN_PRESETS, DEFAULT_PRESET_ID, EXPORT_FONTS, LOGO_MAX_CHARS, PRESET_FORMATS, THEME_IDS, presetFromTheme } from "../src/shared/exportpresets";
import { DARK_PAGES, DEFAULT_LOOK, FONTS, LIGHT_PAGES, SCHEMES } from "../src/shared/personalize";
import { FILE_EXT, NOTER_EXT, THEME_PREFERENCES } from "../src/shared/types";
import { PROJECT_EXTENSIONS } from "../src/plugins/planner/extensions";

export const CONSTANTS_PATH = join(import.meta.dir, "..", "native", "src", "rpc", "constants.json");

export function rpcConstants(): string {
  const constants = {
    themePreferences: THEME_PREFERENCES,
    schemeIds: SCHEMES.map((scheme) => scheme.id),
    pageDarkIds: DARK_PAGES.map((page) => page.id),
    pageLightIds: LIGHT_PAGES.map((page) => page.id),
    fonts: FONTS,
    defaultLook: DEFAULT_LOOK,
    themeIds: THEME_IDS,
    presetFormats: PRESET_FORMATS,
    exportFonts: EXPORT_FONTS,
    themeBases: Object.fromEntries(THEME_IDS.map((theme) => [theme, presetFromTheme(theme, "")])),
    builtinPresets: BUILTIN_PRESETS,
    defaultPresetId: DEFAULT_PRESET_ID,
    logoMaxChars: LOGO_MAX_CHARS,
    projectExtensions: PROJECT_EXTENSIONS,
    fileExt: FILE_EXT,
    noterExt: NOTER_EXT,
  };
  return `${JSON.stringify(constants, null, 2)}\n`;
}

if (import.meta.main) {
  writeFileSync(CONSTANTS_PATH, rpcConstants(), "utf8");
  console.log(`wrote ${CONSTANTS_PATH}`);
}
