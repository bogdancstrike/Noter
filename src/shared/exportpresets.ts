/**
 * Export presets: saved export profiles (a company PDF theme, its cover,
 * running head and footer), kept in the settings (`AppSettings.exportPresets`,
 * with `defaultPreset` naming the one the export dialog selects first).
 *
 * The contract
 * ------------
 * - A preset is plain data. `normalizePresets` checks every field of
 *   whatever was read from disk (or sent by the view) and fills gaps
 *   from `BUILTIN_PRESETS`, so the list is never empty and every preset
 *   is complete. The view calls it before it paints; the Rust back end
 *   does the same when it reads and writes the settings
 *   (native/src/rpc/settings.rs).
 * - `applyPreset(doc, preset)` is the one place a preset changes a note
 *   for export: page setup, fonts, accent, the running head, and a cover
 *   and contents page put in front. Word and the Noter-note export use
 *   it as is; the PDF goes further with the theme's own stylesheet
 *   (`exportthemes.ts`, `presetHtml`).
 * - Running heads and footers are three slots each, with tokens:
 *   {title} {page} {pages} {date} {author} {project}. `expandTokens`
 *   fills the static ones; {page} and {pages} are left to the printer
 *   (CSS counters, Word fields) or the preview.
 *
 * DOM-free: imported by both sides and by the tests.
 */
import { contents, cover, coverField, defaultPrint, gatherContents, newPage } from "./document";
import type { DocPage, NoterDoc, PrintSetup } from "./types";

export type ExportPresetFormat = "pdf" | "docx" | "html" | "md";
export type ThemeId = "clean" | "corporate" | "academic" | "technical" | "minimal";
export type PresetPaper = "A4" | "Letter";
export type PresetOrientation = "portrait" | "landscape";
export type ExportFont = "sans" | "serif" | "mono" | "humanist" | "slab";
export type PageBreakRule = "none" | "h1" | "page";

export const PRESET_FORMATS: ExportPresetFormat[] = ["pdf", "docx", "html", "md"];
export const PRESET_FORMAT_LABEL: Record<ExportPresetFormat, string> = {
  pdf: "PDF",
  docx: "Word document",
  html: "Web page (HTML)",
  md: "Markdown",
};
export const THEME_IDS: ThemeId[] = ["clean", "corporate", "academic", "technical", "minimal"];
export const EXPORT_FONTS: ExportFont[] = ["sans", "serif", "mono", "humanist", "slab"];
export const EXPORT_FONT_LABEL: Record<ExportFont, string> = {
  sans: "Sans (Inter, Helvetica)",
  serif: "Serif (Source Serif, Georgia)",
  mono: "Monospace (JetBrains Mono)",
  humanist: "Humanist (Source Sans, Noto)",
  slab: "Slab (Roboto Slab, Rockwell)",
};
/** CSS stacks; each ends in a generic family, so WeasyPrint always finds something. */
export const EXPORT_FONT_STACK: Record<ExportFont, string> = {
  sans: `"Inter", "Helvetica Neue", Arial, "Liberation Sans", sans-serif`,
  serif: `"Source Serif 4", "Source Serif Pro", Georgia, "Liberation Serif", "DejaVu Serif", serif`,
  mono: `"JetBrains Mono", "Fira Code", "DejaVu Sans Mono", "Liberation Mono", monospace`,
  humanist: `"Source Sans 3", "Source Sans Pro", "Segoe UI", "Noto Sans", "DejaVu Sans", sans-serif`,
  slab: `"Roboto Slab", Rockwell, "DejaVu Serif", serif`,
};
export const PAGE_BREAK_LABEL: Record<PageBreakRule, string> = {
  page: "Every page starts a new sheet",
  h1: "Only top-level pages start a new sheet",
  none: "Run on (no breaks between pages)",
};
/** The tokens a header or footer slot may hold. */
export const PRESET_TOKENS = ["{title}", "{page}", "{pages}", "{date}", "{author}", "{project}"] as const;

/** A logo bigger than this (as a data URL) is dropped: presets live in preferences.json. */
export const LOGO_MAX_CHARS = 300_000;

export interface PresetSlots {
  left: string;
  centre: string;
  right: string;
}

export interface PresetCover {
  enabled: boolean;
  /** Blank: the exported note's (or branch's) title. */
  title: string;
  subtitle: string;
  author: string;
  /** Blank: today, at export time. */
  date: string;
  /** A data URL (PNG, JPEG, SVG), at most LOGO_MAX_CHARS long; "" for none. */
  logo: string;
}

export interface ExportPreset {
  id: string;
  name: string;
  format: ExportPresetFormat;
  theme: ThemeId;
  paper: PresetPaper;
  orientation: PresetOrientation;
  /** Millimetres. */
  margins: { top: number; right: number; bottom: number; left: number };
  fonts: { heading: ExportFont; body: ExportFont; /** Points. */ size: number };
  /** #rrggbb. */
  accent: string;
  cover: PresetCover;
  header: PresetSlots;
  footer: PresetSlots;
  /** A contents page after the cover. */
  toc: boolean;
  numberedHeadings: boolean;
  pageBreakBefore: PageBreakRule;
  /** Remarks left on pages (base board cards) printed under each page. */
  includeComments: boolean;
  /** Faint diagonal text on every sheet ("DRAFT"); "" for none. */
  watermark: string;
}

/** What a theme suggests for a new preset. The preset may change any of it. */
export interface ThemeDefaults {
  name: string;
  description: string;
  fonts: { heading: ExportFont; body: ExportFont; size: number };
  accent: string;
  numberedHeadings: boolean;
  header: PresetSlots;
  footer: PresetSlots;
}

export const THEME_DEFAULTS: Record<ThemeId, ThemeDefaults> = {
  clean: {
    name: "Clean",
    description: "Noter's own look: quiet sans, thin rules, numbers at the foot.",
    fonts: { heading: "sans", body: "sans", size: 11 },
    accent: "#2563eb",
    numberedHeadings: false,
    header: { left: "{title}", centre: "", right: "" },
    footer: { left: "", centre: "{page}", right: "" },
  },
  corporate: {
    name: "Corporate",
    description: "An accent bar on every sheet, bold sans headings, a branded cover.",
    fonts: { heading: "sans", body: "humanist", size: 10.5 },
    accent: "#0f4c81",
    numberedHeadings: false,
    header: { left: "{project}", centre: "", right: "{title}" },
    footer: { left: "{author}", centre: "", right: "Page {page} of {pages}" },
  },
  academic: {
    name: "Academic",
    description: "Serif text, numbered headings, centred running heads.",
    fonts: { heading: "serif", body: "serif", size: 11 },
    accent: "#7f1d1d",
    numberedHeadings: true,
    header: { left: "", centre: "{title}", right: "" },
    footer: { left: "", centre: "{page}", right: "" },
  },
  technical: {
    name: "Technical",
    description: "For architecture docs: monospace accents, numbered headings, a grid feel.",
    fonts: { heading: "mono", body: "sans", size: 10 },
    accent: "#0e7490",
    numberedHeadings: true,
    header: { left: "{project}", centre: "", right: "{date}" },
    footer: { left: "{title}", centre: "", right: "{page} / {pages}" },
  },
  minimal: {
    name: "Minimal",
    description: "Nothing but the text: generous margins, no rules, a number at the foot.",
    fonts: { heading: "sans", body: "serif", size: 11.5 },
    accent: "#111827",
    numberedHeadings: false,
    header: { left: "", centre: "", right: "" },
    footer: { left: "", centre: "{page}", right: "" },
  },
};

/** A new preset in a theme's look. */
export function presetFromTheme(theme: ThemeId, id: string, name = THEME_DEFAULTS[theme].name): ExportPreset {
  const t = THEME_DEFAULTS[theme];
  return {
    id,
    name,
    format: "pdf",
    theme,
    paper: "A4",
    orientation: "portrait",
    margins: theme === "minimal" ? { top: 28, right: 28, bottom: 30, left: 28 } : { top: 22, right: 20, bottom: 24, left: 20 },
    fonts: { ...t.fonts },
    accent: t.accent,
    cover: { enabled: theme !== "minimal", title: "", subtitle: "", author: "", date: "", logo: "" },
    header: { ...t.header },
    footer: { ...t.footer },
    toc: theme === "academic" || theme === "technical" || theme === "corporate",
    numberedHeadings: t.numberedHeadings,
    pageBreakBefore: "page",
    includeComments: false,
    watermark: "",
  };
}

/** One preset per theme: what a fresh install has, and what an empty list falls back to. */
export const BUILTIN_PRESETS: ExportPreset[] = THEME_IDS.map((theme) => presetFromTheme(theme, `builtin-${theme}`));

export const DEFAULT_PRESET_ID = "builtin-clean";

/* ------------------------------------------------------------------ *
 * Normalising
 * ------------------------------------------------------------------ */

function str(value: unknown, fallback: string, max = 200): string {
  return typeof value === "string" ? value.slice(0, max) : fallback;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

function num(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

function colour(value: unknown, fallback: string): string {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value.trim()) ? value.trim().toLowerCase() : fallback;
}

function slots(value: unknown, fallback: PresetSlots): PresetSlots {
  const input = (value ?? {}) as Record<string, unknown>;
  return { left: str(input.left, fallback.left), centre: str(input.centre, fallback.centre), right: str(input.right, fallback.right) };
}

/** A logo is kept only as an image data URL under the size cap. */
export function normalizeLogo(value: unknown): string {
  if (typeof value !== "string" || value.length > LOGO_MAX_CHARS) return "";
  return /^data:image\/(png|jpeg|gif|webp|svg\+xml)[;,]/i.test(value) ? value : "";
}

/** One preset, every field checked; the theme's defaults fill anything missing. */
export function normalizePreset(raw: unknown, fallbackId = "preset"): ExportPreset {
  const input = (raw ?? {}) as Record<string, unknown>;
  const theme = oneOf(input.theme, THEME_IDS, "clean");
  const base = presetFromTheme(theme, fallbackId);
  const margins = (input.margins ?? {}) as Record<string, unknown>;
  const fonts = (input.fonts ?? {}) as Record<string, unknown>;
  const coverIn = (input.cover ?? {}) as Record<string, unknown>;
  const id = typeof input.id === "string" && /^[\w-]{1,64}$/.test(input.id) ? input.id : fallbackId;
  return {
    id,
    name: str(input.name, base.name, 80).trim() || base.name,
    format: oneOf(input.format, PRESET_FORMATS, base.format),
    theme,
    paper: oneOf(input.paper, ["A4", "Letter"] as const, base.paper),
    orientation: oneOf(input.orientation, ["portrait", "landscape"] as const, base.orientation),
    margins: {
      top: num(margins.top, 5, 60, base.margins.top),
      right: num(margins.right, 5, 60, base.margins.right),
      bottom: num(margins.bottom, 5, 60, base.margins.bottom),
      left: num(margins.left, 5, 60, base.margins.left),
    },
    fonts: {
      heading: oneOf(fonts.heading, EXPORT_FONTS, base.fonts.heading),
      body: oneOf(fonts.body, EXPORT_FONTS, base.fonts.body),
      size: num(fonts.size, 7, 16, base.fonts.size),
    },
    accent: colour(input.accent, base.accent),
    cover: {
      enabled: typeof coverIn.enabled === "boolean" ? coverIn.enabled : base.cover.enabled,
      title: str(coverIn.title, ""),
      subtitle: str(coverIn.subtitle, "", 400),
      author: str(coverIn.author, ""),
      date: str(coverIn.date, "", 40),
      logo: normalizeLogo(coverIn.logo),
    },
    header: slots(input.header, base.header),
    footer: slots(input.footer, base.footer),
    toc: typeof input.toc === "boolean" ? input.toc : base.toc,
    numberedHeadings: typeof input.numberedHeadings === "boolean" ? input.numberedHeadings : base.numberedHeadings,
    pageBreakBefore: oneOf(input.pageBreakBefore, ["none", "h1", "page"] as const, base.pageBreakBefore),
    includeComments: input.includeComments === true,
    watermark: str(input.watermark, "", 40),
  };
}

/**
 * The saved list: each preset normalised, ids made unique, at most 50.
 * Missing or empty, it is the built-in set.
 */
export function normalizePresets(raw: unknown): ExportPreset[] {
  if (!Array.isArray(raw) || !raw.length) return BUILTIN_PRESETS.map((preset) => structuredClone(preset));
  const seen = new Set<string>();
  const out: ExportPreset[] = [];
  for (const [index, entry] of raw.slice(0, 50).entries()) {
    const preset = normalizePreset(entry, `preset-${index + 1}`);
    let id = preset.id;
    for (let n = 2; seen.has(id); n += 1) id = `${preset.id}-${n}`;
    seen.add(id);
    out.push({ ...preset, id });
  }
  return out;
}

/** The default id when it names a preset in the list, else the first preset's. */
export function normalizeDefaultPreset(raw: unknown, presets: ExportPreset[]): string {
  return typeof raw === "string" && presets.some((preset) => preset.id === raw) ? raw : presets[0]?.id ?? DEFAULT_PRESET_ID;
}

/** The preset with this id, else the default, else the first. */
export function findPreset(presets: ExportPreset[], id: string | null | undefined, fallbackId?: string): ExportPreset {
  return presets.find((preset) => preset.id === id) ?? presets.find((preset) => preset.id === fallbackId) ?? presets[0] ?? BUILTIN_PRESETS[0]!;
}

/** An id no preset in the list has yet. */
export function freshPresetId(presets: ExportPreset[], stem = "preset"): string {
  const ids = new Set(presets.map((preset) => preset.id));
  let n = presets.length + 1;
  while (ids.has(`${stem}-${n}`)) n += 1;
  return `${stem}-${n}`;
}

/** A name not taken yet: "Corporate copy", "Corporate copy 2"… */
export function freshPresetName(presets: ExportPreset[], wanted: string): string {
  const names = new Set(presets.map((preset) => preset.name.toLowerCase()));
  if (!names.has(wanted.toLowerCase())) return wanted;
  let n = 2;
  while (names.has(`${wanted} ${n}`.toLowerCase())) n += 1;
  return `${wanted} ${n}`;
}

/* ------------------------------------------------------------------ *
 * Tokens
 * ------------------------------------------------------------------ */

/** What the static tokens stand for in one export. */
export interface TokenContext {
  /** The exported document: the note, or the branch's top page. */
  title: string;
  /** The note it came from. */
  project: string;
  author: string;
  /** Already formatted. */
  date: string;
}

/** A piece of a header or footer: literal text, or a page counter. */
export type SlotPart = { text: string } | { counter: "page" | "pages" };

/** Splits a slot into text and counters, the static tokens filled in. */
export function slotParts(template: string, ctx: TokenContext): SlotPart[] {
  const parts: SlotPart[] = [];
  for (const piece of template.split(/(\{(?:title|page|pages|date|author|project)\})/)) {
    if (!piece) continue;
    if (piece === "{page}" || piece === "{pages}") parts.push({ counter: piece === "{page}" ? "page" : "pages" });
    else {
      const text = piece.replace(/^\{(title|date|author|project)\}$/, (_, key: keyof TokenContext) => ctx[key]);
      const last = parts[parts.length - 1];
      if (last && "text" in last) last.text += text;
      else parts.push({ text });
    }
  }
  return parts.filter((part) => !("text" in part) || part.text);
}

/** A slot as plain text, with sample page numbers (the preview, Markdown). */
export function expandTokens(template: string, ctx: TokenContext, page = 1, pages = 1): string {
  return slotParts(template, ctx)
    .map((part) => ("text" in part ? part.text : String(part.counter === "page" ? page : pages)))
    .join("");
}

/** Today as "16 December 2026". */
export function longDate(at: Date = new Date()): string {
  const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  return `${at.getDate()} ${months[at.getMonth()]} ${at.getFullYear()}`;
}

export function tokenContext(preset: ExportPreset, doc: NoterDoc, project = doc.title, at: Date = new Date()): TokenContext {
  return {
    title: preset.cover.title || doc.title || "Untitled",
    project: project || doc.title || "",
    author: preset.cover.author,
    date: preset.cover.date || longDate(at),
  };
}

/* ------------------------------------------------------------------ *
 * Applying a preset to a note
 * ------------------------------------------------------------------ */

/** The note's print setup as the preset sets it (the PDF theme adds the rest). */
export function presetPrint(preset: ExportPreset, ctx: TokenContext, base: PrintSetup = defaultPrint()): PrintSetup {
  const flat = (slot: string) => expandTokens(slot, ctx).trim();
  return {
    ...base,
    size: preset.paper,
    margin: { ...preset.margins },
    headerLeft: flat(preset.header.left || preset.header.centre),
    headerRight: flat(preset.header.right),
    pageNumbers: [preset.footer.left, preset.footer.centre, preset.footer.right].some((slot) => slot.includes("{page}")),
    fontFamily: EXPORT_FONT_STACK[preset.fonts.body],
    fontSize: preset.fonts.size,
    accent: preset.accent,
  };
}

/** The cover page a preset puts in front (as a cover block, which Word and the note format know). */
export function presetCoverPage(preset: ExportPreset, ctx: TokenContext): DocPage {
  const fields = [ctx.author ? coverField("Author", ctx.author) : null, coverField("Date", ctx.date)].filter(
    (field): field is NonNullable<typeof field> => !!field,
  );
  const block = cover(ctx.title, preset.cover.subtitle, fields);
  block.stripe = preset.accent;
  const page = newPage(ctx.title, [block], "cover");
  page.id = "pg-export-cover";
  page.showTitle = false;
  return page;
}

/**
 * The note as a preset exports it: its print setup, plus a cover page
 * and a contents page in front when the preset asks. Orientation applies
 * to every content page. The note given is not changed.
 */
export function applyPreset(doc: NoterDoc, preset: ExportPreset, ctx: TokenContext = tokenContext(preset, doc)): NoterDoc {
  const pages: DocPage[] = doc.pages.map((page) =>
    preset.orientation === "landscape" && page.role === "content" ? { ...page, orientation: "landscape" } : page,
  );
  const front: DocPage[] = [];
  if (preset.cover.enabled) front.push(presetCoverPage(preset, ctx));
  if (preset.toc) {
    const toc = contents("Contents", true);
    toc.entries = gatherContents({ ...doc, pages }, toc.depth);
    const page = newPage("Contents", [toc], "front");
    page.id = "pg-export-contents";
    page.showTitle = false;
    front.push(page);
  }
  return { ...doc, title: ctx.title, print: presetPrint(preset, ctx, doc.print), pages: [...front, ...pages] };
}
