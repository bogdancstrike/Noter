import { DEFAULT_LOOK, normalizeLook } from "../shared/personalize";
import { BUILTIN_PRESETS, DEFAULT_PRESET_ID, normalizeDefaultPreset, normalizePresets, type ExportPreset } from "../shared/exportpresets";
import { presetApplies, writePresetExport } from "./presetexport";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { basename, dirname, extname, isAbsolute, join, resolve } from "node:path";
import {
  FILE_EXT,
  NOTER_EXT,
  THEME_PREFERENCES,
  type AppSettings,
  type ThemePreference,
  type DirectoryEntry,
  type DirectoryListing,
  type ExportFormat,
  type NoterDoc,
} from "../shared/types";
import { docFromHtml } from "../shared/import";
import { toHtml, toJson, toSvg } from "../shared/serialize";
import { readNoteBytes, readNotePath } from "./notenative";
import { toDocx } from "./docx";
import { writePdf } from "./pdf";
import { PROJECT_EXTENSIONS, writeProject } from "./projectfiles";

export const ROOT_DIR = join(homedir(), "Noter");
export const PREFS_PATH = join(ROOT_DIR, "preferences.json");

const RECENT_LIMIT = 10;

/** What a fresh install starts with; also the fallback for anything unreadable. */
export const DEFAULT_SETTINGS: AppSettings = {
  look: { ...DEFAULT_LOOK }, theme: "system", defaultTemplate: "blank", uiZoom: 1, pageWidth: "full", vaultFolder: ROOT_DIR, defaultPageTemplate: "blank", hiddenTemplates: [], drafts: true, reopenSession: true, authorName: osUserName(), printComments: false, exportPresets: structuredClone(BUILTIN_PRESETS), defaultPreset: DEFAULT_PRESET_ID };

/** The OS user's name: what review comments are signed with until Settings › General says otherwise. */
function osUserName(): string {
  try {
    return userInfo().username || "Me";
  } catch {
    return "Me";
  }
}

const prefs = readPrefs();
let recent: string[] = prefs.recent;
/** Whether this install has been used before. Decides the welcome note. */
let seen = prefs.seen;
/** Window-wide settings: the theme, the template a new note starts from. */
let settings: AppSettings = prefs.settings;

/* ------------------------------------------------------------------ *
 * Bundled sample
 * ------------------------------------------------------------------ */

const SAMPLE_NAME = "sample.noter.html";

/**
 * Beside the source in development, next to the bundled app once built.
 * First path that exists wins.
 */
export function samplePath(): string | null {
  const candidates = [
    join(process.cwd(), "examples", SAMPLE_NAME),
    resolve("..", "Resources", "app", "examples", SAMPLE_NAME),
    resolve("..", "Resources", "app", "views", "examples", SAMPLE_NAME),
    join(process.cwd(), "build", "examples", SAMPLE_NAME),
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

/* ------------------------------------------------------------------ *
 * What the app knows about the file system
 *
 * Which files are open is the view's business — it can hold several at
 * once — so nothing here is "the current file". This side keeps the
 * recent list, the welcome flag, and the reading and writing itself.
 * ------------------------------------------------------------------ */

export function fileInfo(): { recent: string[]; firstRun: boolean } {
  return { recent: recent.filter(existsSync), firstRun: !seen };
}

/** Remembers that the welcome note has been shown once. */
export function markSeen(): void {
  seen = true;
  writePrefs();
}

export function homeDirectory(): string {
  return existsSync(ROOT_DIR) ? ROOT_DIR : homedir();
}

export function pathExists(path: string): boolean {
  return existsSync(path);
}

/* ------------------------------------------------------------------ *
 * Reading and writing
 * ------------------------------------------------------------------ */

/**
 * Reads a note. The bundled sample is read with `remember: false` so it
 * never lands in the recent list.
 */
export function readDoc(path: string, remember = true): NoterDoc {
  const doc = readNotePath(path);
  if (!doc) {
    throw new Error(`${basename(path)} does not carry a Noter document.`);
  }
  if (remember) rememberRecent(resolve(path));
  return doc;
}

/**
 * Reads an HTML file that Noter did not write.
 *
 * A note the app saved carries its document in a script tag and comes
 * back exactly as it went in; anything else has to be read from the
 * markup itself. The file stays where it is — the import arrives as an
 * untitled note, so saving it never writes over the source.
 */
export function importDoc(path: string): NoterDoc {
  const bytes = readFileSync(path);
  const embedded = readNoteBytes(bytes);
  if (embedded) return embedded;
  const source = bytes.toString("utf8");
  const doc = docFromHtml(source, { title: basename(path).replace(/\.[^.]+$/, "") });
  if (!doc.pages.length) throw new Error(`${basename(path)} has nothing in it to read.`);
  return doc;
}

/** Writes the note and returns the path it actually landed on. */
export function writeDoc(doc: NoterDoc, path: string): string {
  const full = withExtension(resolve(path));
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, toHtml(doc), "utf8");
  rememberRecent(full);
  return full;
}

/**
 * Side exports. These never become the current file.
 *
 * PDF is the odd one out: it is rendered by WeasyPrint out of process,
 * so it is the reason this is asynchronous at all. Word is the other
 * one that is not text, and takes the pictures the view drew for it.
 */
export async function writeExport(
  doc: NoterDoc,
  path: string,
  format: ExportFormat,
  diagramId?: string,
  rasters?: Record<string, string>,
  preset?: ExportPreset,
  project?: string,
): Promise<string> {
  const full = resolve(path);
  mkdirSync(dirname(full), { recursive: true });
  if (preset && presetApplies(format)) return writePresetExport(doc, full, format as "pdf" | "docx" | "html", preset, project, rasters);
  if (format === "pdf") return writePdf(doc, full, { comments: settings.printComments });
  if (format === "mspdi" || format === "xlsx" || format === "csv") return writeProject(doc, full, format, diagramId);
  if (format === "docx") {
    writeFileSync(full, toDocx(doc, { rasters }));
    return full;
  }
  const body =
    format === "svg" ? toSvg(doc, diagramId) : format === "json" ? toJson(doc) : toHtml(doc);
  writeFileSync(full, body, "utf8");
  return full;
}

/* ------------------------------------------------------------------ *
 * Pictures
 *
 * A note is one file, so a picture goes into it whole. Reading one is
 * the only way bytes from outside enter a document, which is why the
 * size cap lives here rather than in the view.
 * ------------------------------------------------------------------ */

const IMAGE_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".bmp": "image/bmp",
  ".svg": "image/svg+xml",
};

/** How big a picture may be before it stops being worth embedding. */
export const IMAGE_LIMIT = 12 * 1024 * 1024;

export function imageExtensions(): string[] {
  return Object.keys(IMAGE_TYPES);
}

/** Reads a picture as a data URI, or throws with a reason to show. */
export function readImage(path: string): { src: string; name: string } {
  const type = IMAGE_TYPES[extname(path).toLowerCase()];
  if (!type) throw new Error(`${basename(path)} is not a picture Noter can read.`);
  const stats = statSync(path);
  if (stats.size > IMAGE_LIMIT) {
    throw new Error(
      `${basename(path)} is ${(stats.size / 1024 / 1024).toFixed(1)} MB. ` +
        `A note carries its pictures, so ${IMAGE_LIMIT / 1024 / 1024} MB is the limit.`,
    );
  }
  const bytes = readFileSync(path);
  return { src: `data:${type};base64,${bytes.toString("base64")}`, name: basename(path) };
}

/**
 * Keeps the double-barrelled extension intact. `plan` becomes
 * `plan.noter.html`, `plan.html` becomes `plan.noter.html`, and a name
 * that already ends correctly is left alone.
 */
export function withExtension(path: string): string {
  // `.noter` is the app's own extension too: the same file, another name.
  if (path.toLowerCase().endsWith(FILE_EXT) || path.toLowerCase().endsWith(NOTER_EXT)) return path;
  const extension = extname(path);
  const stem = extension ? path.slice(0, -extension.length) : path;
  return `${stem.replace(/\.noter$/i, "")}${FILE_EXT}`;
}

export function looksLikeNote(name: string): boolean {
  const lower = name.toLowerCase();
  return /\.(noter|noter\.html|html|noter\.json|json|xml|csv|xlsx|xlsm)$/.test(lower) || PROJECT_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

/* ------------------------------------------------------------------ *
 * Browsing
 *
 * The app lists folders itself rather than leaning on the native
 * dialog's extension filter, which cannot express `.noter.html`.
 * ------------------------------------------------------------------ */

/**
 * A folder's subfolders and the files a dialog can pick in it: notes (and
 * what Noter can open as one), or workspace files (`.noter-workspace`).
 */
export function listDirectory(path?: string, kind: "notes" | "workspaces" = "notes"): DirectoryListing {
  const target = resolve(path && path.trim() ? path : homeDirectory());
  const parentPath = dirname(target);
  const parent = parentPath === target ? null : parentPath;

  let names: string[];
  try {
    names = readdirSync(target);
  } catch {
    return { path: target, parent, entries: [] };
  }

  const folders: DirectoryEntry[] = [];
  const notes: DirectoryEntry[] = [];
  for (const name of names) {
    if (name.startsWith(".")) continue;
    const full = join(target, name);
    let stats;
    try {
      stats = statSync(full);
    } catch {
      continue; // a broken link, or something we may not look at
    }
    if (stats.isDirectory()) folders.push({ name, path: full, isDirectory: true });
    else if (kind === "workspaces" ? /\.noter-workspace$/i.test(name) : looksLikeNote(name)) notes.push({ name, path: full, isDirectory: false });
  }

  const byName = (a: DirectoryEntry, b: DirectoryEntry) => a.name.localeCompare(b.name);
  return { path: target, parent, entries: [...folders.sort(byName), ...notes.sort(byName)] };
}

/* ------------------------------------------------------------------ *
 * Recent files
 * ------------------------------------------------------------------ */

/** Settings read from disk, each field checked; anything unknown falls back to the default. */
export function normalizeSettings(raw: unknown): AppSettings {
  const input = (raw ?? {}) as Record<string, unknown>;
  return {
    theme: THEME_PREFERENCES.includes(input.theme as ThemePreference)
      ? (input.theme as ThemePreference)
      : DEFAULT_SETTINGS.theme,
    defaultTemplate:
      typeof input.defaultTemplate === "string" && input.defaultTemplate
        ? input.defaultTemplate
        : DEFAULT_SETTINGS.defaultTemplate,
    uiZoom:
      typeof input.uiZoom === "number" && Number.isFinite(input.uiZoom)
        ? Math.min(1.6, Math.max(0.7, Math.round(input.uiZoom * 100) / 100))
        : DEFAULT_SETTINGS.uiZoom,
    pageWidth: input.pageWidth === "paper" ? "paper" : "full",
    defaultPageTemplate:
      typeof input.defaultPageTemplate === "string" && input.defaultPageTemplate
        ? input.defaultPageTemplate
        : DEFAULT_SETTINGS.defaultPageTemplate,
    hiddenTemplates: Array.isArray(input.hiddenTemplates)
      ? input.hiddenTemplates.filter((id): id is string => typeof id === "string").slice(0, 200)
      : [],
    drafts: input.drafts !== false,
    reopenSession: input.reopenSession !== false,
    // The Files explorer's folder: any absolute path; ~/Noter otherwise.
    vaultFolder:
      typeof input.vaultFolder === "string" && isAbsolute(input.vaultFolder.trim())
        ? input.vaultFolder.trim()
        : DEFAULT_SETTINGS.vaultFolder,
    look: normalizeLook(input.look),
    authorName:
      typeof input.authorName === "string" && input.authorName.trim()
        ? input.authorName.trim().slice(0, 80)
        : DEFAULT_SETTINGS.authorName,
    printComments: input.printComments === true,
    // Export presets (shared/exportpresets.ts): never empty, the default always one of them.
    ...presetSettings(input.exportPresets, input.defaultPreset),
  };
}

function presetSettings(rawPresets: unknown, rawDefault: unknown): Pick<AppSettings, "exportPresets" | "defaultPreset"> {
  const exportPresets = normalizePresets(rawPresets);
  return { exportPresets, defaultPreset: normalizeDefaultPreset(rawDefault, exportPresets) };
}

function readPrefs(): { recent: string[]; seen: boolean; settings: AppSettings } {
  try {
    const parsed = JSON.parse(readFileSync(PREFS_PATH, "utf8"));
    return {
      recent: Array.isArray(parsed?.recent) ? parsed.recent.slice(0, RECENT_LIMIT) : [],
      seen: parsed?.seen === true,
      settings: normalizeSettings(parsed?.settings),
    };
  } catch {
    return { recent: [], seen: false, settings: { ...DEFAULT_SETTINGS } };
  }
}

export function getSettings(): AppSettings {
  return { ...settings };
}

export function updateSettings(change: Partial<AppSettings>): AppSettings {
  settings = normalizeSettings({ ...settings, ...change });
  writePrefs();
  return getSettings();
}

function writePrefs(): void {
  try {
    mkdirSync(ROOT_DIR, { recursive: true });
    writeFileSync(PREFS_PATH, JSON.stringify({ recent, seen, settings }, null, 2), "utf8");
  } catch {
    /* preferences are a convenience, never fatal */
  }
}

export function rememberRecent(path: string): void {
  recent = [path, ...recent.filter((entry) => entry !== path)].slice(0, RECENT_LIMIT);
  writePrefs();
}

/** Empties the recent list (File › Open recent › Clear the list). */
export function clearRecent(): void {
  recent = [];
  writePrefs();
}

/* ------------------------------------------------------------------ *
 * Native panels
 * ------------------------------------------------------------------ */

/**
 * A native Open panel's filter for some extensions (".mpp", ".noter.html").
 *
 * Electrobun hands the string to each platform as it is. On Linux it is
 * a comma-separated list of GTK glob patterns ("*.mpp,*.xml"), added
 * unchanged and case-sensitive, so each comes in lower and upper case;
 * the panel also offers "All files" beside it. Elsewhere it is bare
 * extensions ("mpp,xml"), the form the picture picker always used.
 */
export function dialogFilter(extensions: string[], platform: string = process.platform): string {
  const bare = [...new Set(extensions.map((ext) => ext.replace(/^\./, "").toLowerCase()))];
  if (platform !== "linux") return bare.join(",");
  return bare.flatMap((ext) => [`*.${ext}`, `*.${ext.toUpperCase()}`]).join(",");
}

