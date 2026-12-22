/**
 * Every setting, one row each: it has a control in Settings, code that
 * reads it outside Settings, a default (the same in the view and in the
 * Rust back end) and a normaliser that keeps a good value and turns a bad
 * one into the default. A new key in AppSettings or Look fails here
 * until it has a row, so no setting can be added half-wired; a row whose
 * readers are gone fails too, so no setting can stay behind its feature.
 */
import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { $$, backend, boot, settle, until } from "../../test/app";
import { rustSettings } from "../../test/helpers/native";
import { DEFAULT_LOOK, normalizeLook, type Look } from "../shared/personalize";
import type { AppSettings } from "../shared/types";
import { DEFAULT_SETTINGS } from "./settings";
import { closeSettings, openSettings, SECTIONS } from "./settingsview";

beforeAll(boot);
afterEach(async () => {
  closeSettings();
  backend.reset();
  await settle();
});

type Section = (typeof SECTIONS)[number];

interface Row {
  section: Section;
  /** The row's label in Settings, or a selector for a control that has none. */
  control: string;
  /** Files (under src/) that read it, other than the settings modules themselves. */
  readers: string[];
  /** A value the normaliser keeps, and one it turns into the default. */
  good: unknown;
  bad: unknown;
}

const SETTINGS: Record<Exclude<keyof AppSettings, "look">, Row> = {
  theme: { section: "Appearance", control: "Theme", readers: ["mainview/index.ts"], good: "dark", bad: "solarized" },
  uiZoom: { section: "Appearance", control: 'input[aria-label="Interface size"]', readers: ["mainview/index.ts"], good: 1.25, bad: "120%" },
  pageWidth: { section: "Appearance", control: "Page width", readers: ["mainview/index.ts"], good: "paper", bad: "wide" },
  drafts: { section: "General", control: "Keep unsaved work as drafts", readers: ["mainview/drafts.ts", "mainview/index.ts"], good: false, bad: "no" },
  reopenSession: { section: "General", control: "Reopen last session's tabs", readers: ["mainview/index.ts"], good: false, bad: 0 },
  authorName: { section: "General", control: "Your name", readers: ["mainview/commentsview.ts"], good: "Ada", bad: "   " },
  printComments: { section: "General", control: "Include comments when printing", readers: ["../native/src/rpc/filetypes.rs"], good: true, bad: "yes" },
  defaultTemplate: { section: "Templates", control: "New notes start from", readers: ["mainview/index.ts", "mainview/templategallery.ts"], good: "adr", bad: 7 },
  defaultPageTemplate: { section: "Templates", control: "New pages start from", readers: ["mainview/templategallery.ts"], good: "meeting", bad: "" },
  hiddenTemplates: { section: "Templates", control: ".set__item input.switch", readers: ["mainview/templategallery.ts"], good: ["adr"], bad: "adr" },
  vaultFolder: { section: "Files", control: "Vault folder", readers: ["../native/src/rpc/vault.rs", "../native/src/rpc/library/mod.rs", "mainview/findinnotes.ts"], good: "/srv/notes", bad: "relative/notes" },
  exportPresets: { section: "Export", control: 'ul[aria-label="Export presets"]', readers: ["mainview/exportsettings.ts"], good: undefined, bad: "none" },
  defaultPreset: { section: "Export", control: 'ul[aria-label="Export presets"] .chip', readers: ["mainview/exportsettings.ts"], good: undefined, bad: "no-such-preset" },
};

const LOOK: Record<keyof Look, Row> = {
  pageDark: { section: "Appearance", control: "Page colour, dark theme", readers: ["shared/personalize.ts"], good: "monokai", bad: "sepia" },
  pageLight: { section: "Appearance", control: "Page colour, light theme", readers: ["shared/personalize.ts"], good: "#ffeedd", bad: "monokai" },
  accent: { section: "Personalization", control: "Accent colour", readers: ["shared/personalize.ts"], good: "#e03131", bad: "red" },
  scheme: { section: "Personalization", control: "Colour scheme", readers: ["shared/personalize.ts"], good: "nord", bad: "dracula" },
  highlight: { section: "Personalization", control: "Highlight colour", readers: ["shared/personalize.ts"], good: "#8ce99a", bad: "#xyz" },
  uiFont: { section: "Personalization", control: "Interface font", readers: ["shared/personalize.ts"], good: "serif", bad: "comic" },
  pageFont: { section: "Personalization", control: "Page font", readers: ["shared/personalize.ts"], good: "mono", bad: 3 },
  pageSize: { section: "Personalization", control: "Page text size", readers: ["shared/personalize.ts"], good: 18, bad: "big" },
  lineHeight: { section: "Personalization", control: "Line height", readers: ["shared/personalize.ts"], good: 1.8, bad: null },
  corners: { section: "Personalization", control: "Corners", readers: ["shared/personalize.ts"], good: "round", bad: "square" },
  density: { section: "Personalization", control: "Density", readers: ["shared/personalize.ts"], good: "compact", bad: "dense" },
};

const source = (file: string) => readFileSync(join(import.meta.dir, "..", file), "utf8");

/** The back end's defaults (a home with no preferences file) and its normaliser (`Prefs::read`). */
const BACKEND_DEFAULTS = rustSettings();
const normalizeSettings = (raw: unknown) => rustSettings(raw);

describe("every setting has a row", () => {
  test("the tables name exactly the settings there are", () => {
    expect(Object.keys(SETTINGS).sort()).toEqual(Object.keys(BACKEND_DEFAULTS).filter((key) => key !== "look").sort());
    expect(Object.keys(LOOK).sort()).toEqual(Object.keys(DEFAULT_LOOK).sort());
  });

  test("the view's defaults are the back end's, but for the two that depend on the machine", () => {
    const { vaultFolder: _a, authorName: _b, ...backend } = BACKEND_DEFAULTS;
    const { vaultFolder: _c, authorName: _d, ...view } = DEFAULT_SETTINGS;
    expect(view).toEqual(backend);
    expect(DEFAULT_SETTINGS.look).toEqual(DEFAULT_LOOK);
  });
});

describe("each setting is read outside Settings", () => {
  for (const [key, row] of [...Object.entries(SETTINGS), ...Object.entries(LOOK)]) {
    test(key, () => {
      // `settings().key`, `.key`, `{ key }` or `look.key`: a use, not the declaration in types.ts
      // (in the Rust back end, `settings.snake_key`).
      const snake = key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
      for (const file of row.readers) {
        const use = new RegExp(`[.{,]\\s*${file.endsWith(".rs") ? snake : key}\\b`);
        expect({ file, reads: use.test(source(file)) }).toEqual({ file, reads: true });
      }
    });
  }
});

describe("each setting is normalised", () => {
  for (const [key, row] of Object.entries(SETTINGS)) {
    test(key, () => {
      const fallback = BACKEND_DEFAULTS[key as keyof AppSettings];
      expect(normalizeSettings({ [key]: row.bad })[key as keyof AppSettings]).toEqual(fallback);
      if (row.good !== undefined) expect(normalizeSettings({ [key]: row.good })[key as keyof AppSettings]).toEqual(row.good as never);
    });
  }
  for (const [key, row] of Object.entries(LOOK)) {
    test(`look.${key}`, () => {
      expect(normalizeLook({ [key]: row.bad })[key as keyof Look]).toEqual(DEFAULT_LOOK[key as keyof Look]);
      expect(normalizeLook({ [key]: row.good })[key as keyof Look]).toEqual(row.good as never);
      expect(normalizeSettings({ look: { [key]: row.good } }).look[key as keyof Look]).toEqual(row.good as never);
    });
  }

  test("an old preferences file: settings of removed features are dropped, odd values become defaults", () => {
    const old = normalizeSettings({
      theme: "dark",
      analytics: { enabled: true },
      siteTheme: "book",
      serveOnLocalhost: true,
      explorerTab: "files",
      fileCap: 2000,
      uiZoom: Number.NaN,
      look: [1, 2, 3],
      exportPresets: [{ id: 3 }],
      hiddenTemplates: [1, "adr", null],
    });
    expect(Object.keys(old).sort()).toEqual(Object.keys(BACKEND_DEFAULTS).sort());
    expect(old.theme).toBe("dark");
    expect(old.uiZoom).toBe(1);
    expect(old.look).toEqual(DEFAULT_LOOK);
    expect(old.exportPresets.length).toBeGreaterThan(0);
    expect(old.exportPresets.map((preset) => preset.id)).toContain(old.defaultPreset);
    expect(old.hiddenTemplates).toEqual(["adr"]);
  });
});

describe("each setting has a control in Settings", () => {
  const controlIn = (page: HTMLElement, control: string) =>
    /^[.#[a-z]/.test(control) && /[\[.#\]]/.test(control)
      ? page.querySelector(control)
      : $$(".set__row", page).find((row) => row.querySelector("label")?.textContent === control)?.querySelector(".set__control > *") ?? null;

  for (const section of SECTIONS) {
    const rows = [...Object.entries(SETTINGS), ...Object.entries(LOOK).map(([key, row]) => [`look.${key}`, row] as const)].filter(([, row]) => row.section === section);
    if (!rows.length) continue;
    test(section, async () => {
      openSettings(section);
      const page = document.getElementById("settings-page")!;
      for (const [key, row] of rows) {
        const found = await until(() => controlIn(page, row.control), 2000, `${key}'s control`).catch(() => null);
        expect({ key, control: !!found }).toEqual({ key, control: true });
      }
    });
  }
});
