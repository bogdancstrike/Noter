/**
 * Export themes: the five built-in looks a preset can take (Clean,
 * Corporate, Academic, Technical, Minimal), as pure CSS generators for
 * paged media, and the themed HTML the PDF is printed from.
 *
 * How the pieces fit
 * ------------------
 * - The note's own print stylesheet (`printCss` in serialize.ts) sets
 *   every block; a theme only adds to it: fonts, accent, headings, the
 *   page box. So a themed PDF never loses a block kind the plain one has.
 * - Each theme is a `ThemeStyle`: declarations for the page box (an
 *   accent bar is a page background), for the cover's page box, for the
 *   running head and footer text, and ordinary element rules.
 *   `themeCss` turns it into WeasyPrint `@page` rules (margin boxes for
 *   the six header and footer slots, `counter(page)` and
 *   `counter(pages)`); `previewHtml` turns the same pieces into sheets of
 *   fixed size with the header and footer drawn in, for Settings › Export,
 *   since a browser does not draw `@page` margin boxes.
 * - `presetHtml` builds the document: the preset's cover (with its logo)
 *   as a sheet on the named page `cover` (no head, no number), a
 *   contents sheet, then the note's pages, each marked with its tree
 *   level so `pageBreakBefore` can decide where sheets break. Numbered
 *   headings are worked out here (1, 1.1, 1.1.1 by page depth, then the
 *   headings inside), so the contents list carries the same numbers.
 *
 * DOM-free: imported by both sides and by the tests.
 */
import { blockMarkup, pageMarkup } from "./blocks";
import { code, contents, defaultPrint, gatherContents, heading, list, newPage, paragraph, quote, table, tableRow } from "./document";
import {
  EXPORT_FONT_STACK,
  slotParts,
  expandTokens,
  tokenContext,
  type ExportPreset,
  type PresetSlots,
  type ThemeId,
  type TokenContext,
} from "./exportpresets";
import { escapeHtml } from "./richtext";
import { DOC_SCRIPT_ID, printCss } from "./serialize";
import type { DocPage, NoterDoc } from "./types";

/* ------------------------------------------------------------------ *
 * Themes
 * ------------------------------------------------------------------ */

interface ThemeStyle {
  /**
   * Declarations for the preview's sheet (an accent bar as a background).
   * On paper the same bar is the fixed `.xp-bar` element, repeated on
   * every sheet, since WeasyPrint does not size a page box's background.
   */
  page: string;
  /**
   * Declarations for the cover sheet's box (`.xp-cover__inner`, the whole
   * sheet): on the element rather than the page box, which the body's
   * white background would cover.
   */
  cover: string;
  /** Declarations for the header and footer text. */
  runner: string;
  /** Element rules. */
  css: (preset: ExportPreset) => string;
}

const mono = EXPORT_FONT_STACK.mono;

const THEMES: Record<ThemeId, (preset: ExportPreset) => ThemeStyle> = {
  /* The note's own look: nothing on the page box, grey running heads. */
  clean: () => ({
    page: "",
    cover: "",
    runner: "font-size: 7.5pt; color: #999; letter-spacing: 0.04em;",
    css: () => `
      .noter-sheet h2 { color: var(--accent); }
      .xp-cover__band { background: var(--accent); height: 52mm; }
    `,
  }),

  /* An accent bar along the top of every sheet, a branded cover. */
  corporate: (preset) => ({
    // The preview's sheet; on paper the bar is `.xp-bar` (WeasyPrint sizes no page-box background).
    page: `background: linear-gradient(${preset.accent}, ${preset.accent}) no-repeat top left / 100% 5mm, #fff;`,
    cover: `background: ${preset.accent};`,
    runner: "font-size: 7.5pt; color: #475569; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase;",
    css: () => `
      .noter-sheet__title {
        color: var(--accent); border-bottom: 0; padding: 0 0 0 4mm;
        border-left: 2mm solid var(--accent); font-weight: 700;
      }
      .noter-sheet h2 { color: var(--accent); font-weight: 700; }
      .noter-sheet h3 { color: #1f2937; font-weight: 700; }
      .noter-table--grid th { background: var(--accent); color: #fff; border-color: var(--accent); }
      .xp-bar {
        position: fixed; top: -${preset.margins.top}mm; left: -${preset.margins.left}mm; right: -${preset.margins.right}mm;
        height: 5mm; background: var(--accent);
      }
      .xp-cover { color: #fff; }
      .xp-cover__inner { justify-content: center; }
      .xp-cover__title { font-size: 30pt; font-weight: 800; letter-spacing: -0.02em; }
      .xp-cover__subtitle { color: rgba(255, 255, 255, 0.82); }
      .xp-cover__meta { color: rgba(255, 255, 255, 0.85); border-top: 1px solid rgba(255, 255, 255, 0.35); padding-top: 5mm; }
      .xp-cover__logo { background: #fff; padding: 3mm; border-radius: 2mm; }
      .noter-toc__heading { color: var(--accent); }
    `,
  }),

  /* Serif, centred heads, numbered headings, justified text. */
  academic: () => ({
    page: "",
    cover: "",
    runner: "font-size: 8.5pt; color: #555; font-style: italic;",
    css: () => `
      .noter-sheet__body p { text-align: justify; hyphens: auto; }
      .noter-sheet__title { text-align: center; border-bottom: 0; font-weight: 600; font-size: 1.6em; }
      .noter-sheet h2, .noter-sheet h3, .noter-sheet h4 { font-weight: 600; letter-spacing: 0; }
      .noter-sheet h2 { font-size: 1.3em; }
      .noter-sheet h3 { font-size: 1.12em; font-style: italic; }
      .xp-cover { text-align: center; }
      .xp-cover__inner { justify-content: center; align-items: center; }
      .xp-cover__title { font-size: 26pt; font-weight: 600; }
      .xp-cover__rule { width: 40mm; border-top: 1px solid var(--accent); margin: 6mm auto; }
      .xp-cover__meta { justify-content: center; }
      blockquote { font-style: italic; }
    `,
  }),

  /* Architecture docs: monospace accents, a grid on the cover, firm tables. */
  technical: (preset) => ({
    page: "",
    cover:
      `background: repeating-linear-gradient(0deg, transparent 0 9.5mm, ${preset.accent}22 9.5mm 10mm),` +
      ` repeating-linear-gradient(90deg, transparent 0 9.5mm, ${preset.accent}22 9.5mm 10mm), #fbfdfe;`,
    runner: `font-family: ${mono}; font-size: 7pt; color: #64748b; letter-spacing: 0.02em;`,
    css: () => `
      .noter-sheet__title { font-family: ${mono}; border-bottom: 2px solid var(--accent); letter-spacing: -0.02em; }
      .noter-sheet h2, .noter-sheet h3, .noter-sheet h4 { font-family: ${mono}; letter-spacing: -0.01em; }
      .noter-sheet h2 { color: var(--accent); }
      .xp-num { color: var(--accent); }
      code { font-family: ${mono}; }
      .noter-table--grid th { font-family: ${mono}; font-size: 0.85em; background: #f1f5f9; }
      .noter-table--grid th, .noter-table--grid td { border-color: #cbd5e1; }
      .noter-figure { border: 1px solid #e2e8f0; padding: 3mm; }
      .xp-cover__title { font-family: ${mono}; font-size: 24pt; }
      .xp-cover__kicker { font-family: ${mono}; color: var(--accent); text-transform: uppercase; letter-spacing: 0.12em; font-size: 9pt; }
      .xp-cover__meta { font-family: ${mono}; }
    `,
  }),

  /* Nothing but the text. */
  minimal: () => ({
    page: "",
    cover: "",
    runner: "font-size: 8pt; color: #9ca3af;",
    css: () => `
      .noter-sheet__title { border-bottom: 0; padding-bottom: 0; font-weight: 500; }
      .noter-sheet h2, .noter-sheet h3, .noter-sheet h4 { font-weight: 500; }
      a { color: inherit; text-decoration: underline; }
      .xp-cover__inner { justify-content: flex-end; }
      .xp-cover__title { font-weight: 500; font-size: 24pt; }
    `,
  }),
};

/** What the six margin boxes are called, slot by slot. */
const BOXES: [keyof PresetSlots, string, string][] = [
  ["left", "top-left", "bottom-left"],
  ["centre", "top-center", "bottom-center"],
  ["right", "top-right", "bottom-right"],
];

function cssString(text: string): string {
  return `"${text.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, " ")}"`;
}

/** A header or footer slot as a CSS `content` value: strings and page counters. */
export function slotContent(template: string, ctx: TokenContext): string {
  const parts = slotParts(template, ctx);
  if (!parts.length) return "none";
  return parts.map((part) => ("text" in part ? cssString(part.text) : `counter(${part.counter})`)).join(" ");
}

/** The paper size in millimetres, turned for landscape. */
export function sheetSize(preset: ExportPreset, landscape = preset.orientation === "landscape"): { width: number; height: number } {
  const [w, h] = preset.paper === "Letter" ? [215.9, 279.4] : [210, 297];
  return landscape ? { width: h, height: w } : { width: w, height: h };
}

/** Element rules every theme shares: fonts, accent, the cover's frame, numbers, comments, watermark. */
function commonCss(preset: ExportPreset): string {
  const portrait = sheetSize(preset, false);
  const headingFont = EXPORT_FONT_STACK[preset.fonts.heading];
  return `
  :root { --accent: ${preset.accent}; }
  body { font-family: ${EXPORT_FONT_STACK[preset.fonts.body]}; font-size: ${preset.fonts.size}pt; }
  .noter-sheet__title, .noter-sheet h2, .noter-sheet h3, .noter-sheet h4,
  .noter-toc__heading, .xp-cover__title { font-family: ${headingFont}; }
  .xp-num { font-weight: inherit; margin-right: 0.45em; }
  .xp-cover { page: cover; break-before: page; padding: 0; position: relative; }
  .xp-cover:first-child { break-before: auto; }
  .xp-cover__inner {
    height: ${portrait.height}mm; box-sizing: border-box; overflow: hidden;
    display: flex; flex-direction: column; justify-content: flex-end; gap: 3mm;
    padding: 24mm ${Math.max(18, preset.margins.left)}mm 26mm;
  }
  .xp-cover__logo { max-width: 60mm; max-height: 28mm; object-fit: contain; align-self: flex-start; margin-bottom: 8mm; }
  .xp-cover__title { font-size: 28pt; line-height: 1.15; font-weight: 700; }
  .xp-cover__subtitle { font-size: 13pt; color: #4b5563; }
  .xp-cover__meta { display: flex; gap: 10mm; font-size: 9pt; color: #6b7280; margin-top: 6mm; }
  .xp-cover__meta span { white-space: nowrap; }
  .xp-cover__band { position: absolute; top: 0; left: 0; right: 0; }
  .xp-toc { break-before: page; }
  .xp-toc .noter-toc__num { min-width: 2.6em; }
  .xp-comments { margin-top: 1.2em; padding-top: 0.6em; border-top: 1px solid var(--line); font-size: 0.85em; color: #4b5563; break-inside: avoid; }
  .xp-comments h4 { font-size: 0.9em; margin: 0 0 0.3em; }
  .xp-comments li { margin-bottom: 0.3em; }
  .xp-watermark {
    position: fixed; top: 40%; left: 0; right: 0; text-align: center; z-index: -1;
    transform: rotate(-30deg); font-size: 72pt; font-weight: 700; letter-spacing: 0.1em;
    color: rgba(0, 0, 0, 0.06); font-family: ${headingFont};
  }
  ${preset.pageBreakBefore === "none" ? `.xp-page { break-before: auto; } .xp-toc + .xp-page, .xp-cover + .xp-page { break-before: page; }` : ""}
  ${preset.pageBreakBefore === "h1" ? `.xp-page:not(.xp-lvl-0) { break-before: auto; } .xp-toc + .xp-page, .xp-cover + .xp-page { break-before: page; }` : ""}
  `;
}

/** The theme's stylesheet for paged media (WeasyPrint): page boxes, margin boxes, element rules. */
export function themeCss(preset: ExportPreset, ctx: TokenContext): string {
  const style = THEMES[preset.theme](preset);
  const { width, height } = sheetSize(preset);
  const m = preset.margins;
  // Margin boxes inherit nothing from the body: give them its font first.
  const runner = `font-family: ${EXPORT_FONT_STACK[preset.fonts.body]}; ${style.runner}`;
  const boxes = BOXES.map(
    ([slot, top, bottom]) =>
      `@${top} { content: ${slotContent(preset.header[slot], ctx)}; ${runner} }\n` +
      `    @${bottom} { content: ${slotContent(preset.footer[slot], ctx)}; ${runner} }`,
  ).join("\n    ");
  const none = BOXES.map(([, top, bottom]) => `@${top} { content: none; } @${bottom} { content: none; }`).join(" ");
  return `
  @page {
    size: ${width}mm ${height}mm;
    margin: ${m.top}mm ${m.right}mm ${m.bottom}mm ${m.left}mm;
    ${boxes}
  }
  @page landscape { size: ${sheetSize(preset, true).width}mm ${sheetSize(preset, true).height}mm; }
  @page cover { size: ${sheetSize(preset, false).width}mm ${sheetSize(preset, false).height}mm; margin: 0; ${none} }
  /* Physical page numbers, so {page} of {pages} agree: front matter does not restart the count. */
  @page front { counter-reset: none; }
  ${commonCss(preset)}
  .xp-cover__inner { ${style.cover} }
  ${style.css(preset)}
  `;
}

/* ------------------------------------------------------------------ *
 * Numbering
 * ------------------------------------------------------------------ */

/**
 * Section numbers by element id: content pages 1, 1.1, 1.1.1 by tree
 * level; the headings inside a page continue from its number
 * (2.3 → 2.3.1, 2.3.1.1), and its child pages after its headings.
 */
export function headingNumbers(pages: DocPage[]): Map<string, string> {
  const out = new Map<string, string>();
  const levels: number[] = [];
  for (const page of pages) {
    if (page.role !== "content") continue;
    const level = Math.max(0, Math.min(5, page.level ?? 0));
    levels.length = level + 1;
    for (let i = 0; i < level; i += 1) levels[i] ||= 1;
    levels[level] = (levels[level] ?? 0) + 1;
    const own = levels.join(".");
    out.set(page.id, own);
    const inner: number[] = [];
    for (const block of page.blocks) {
      if (block.kind !== "heading") continue;
      const depth = Math.max(1, Math.min(3, block.level)) - 1;
      inner.length = depth + 1;
      for (let i = 0; i < depth; i += 1) inner[i] ||= 1;
      inner[depth] = (inner[depth] ?? 0) + 1;
      out.set(block.id, `${own}.${inner.join(".")}`);
    }
    // A child page continues after the page's own top-level headings: 1.1, 1.2, then the child 1.3.
    if (inner[0]) levels[level + 1] = inner[0];
  }
  return out;
}

function numbered(markup: string, page: DocPage, numbers: Map<string, string>): string {
  let out = markup;
  const own = numbers.get(page.id);
  if (own) out = out.replace(`<h1 class="noter-sheet__title">`, (open) => `${open}<span class="xp-num">${own}</span>`);
  for (const block of page.blocks) {
    const number = block.kind === "heading" ? numbers.get(block.id) : undefined;
    if (number) out = out.replace(new RegExp(`(<h[2-4] id="${block.id}">)`), `$1<span class="xp-num">${number}</span>`);
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * The document
 * ------------------------------------------------------------------ */

export interface PresetHtmlOptions {
  /** The note the export came from ({project}); the doc's title when absent. */
  project?: string;
  at?: Date;
  /** Carry the note's JSON, so the file reopens as a note (the HTML format). */
  embedDoc?: boolean;
}

function coverMarkup(preset: ExportPreset, ctx: TokenContext): string {
  const meta = [ctx.author, ctx.date].filter(Boolean).map((text) => `<span>${escapeHtml(text)}</span>`).join("");
  return (
    `<section class="noter-sheet noter-sheet--cover xp-cover" id="pg-export-cover">` +
    (preset.theme === "clean" ? `<div class="xp-cover__band"></div>` : "") +
    `<div class="xp-cover__inner">` +
    (preset.cover.logo ? `<img class="xp-cover__logo" alt="" src="${escapeHtml(preset.cover.logo)}" />` : "") +
    (preset.theme === "technical" && ctx.project && ctx.project !== ctx.title ? `<div class="xp-cover__kicker">${escapeHtml(ctx.project)}</div>` : "") +
    `<div class="xp-cover__title">${escapeHtml(ctx.title)}</div>` +
    (preset.theme === "academic" ? `<div class="xp-cover__rule"></div>` : "") +
    (preset.cover.subtitle ? `<div class="xp-cover__subtitle">${escapeHtml(preset.cover.subtitle)}</div>` : "") +
    (meta ? `<div class="xp-cover__meta">${meta}</div>` : "") +
    `</div></section>`
  );
}

function commentsMarkup(page: DocPage): string {
  const comments = page.comments ?? [];
  if (!comments.length) return "";
  const items = comments
    .map(
      (comment) =>
        `<li>${comment.author ? `<strong>${escapeHtml(comment.author)}</strong> ` : ""}` +
        `${comment.at ? `<span>${escapeHtml(comment.at.slice(0, 10))}</span>: ` : ""}${escapeHtml(comment.text)}</li>`,
    )
    .join("");
  return `<aside class="xp-comments"><h4>Comments</h4><ul>${items}</ul></aside>`;
}

/** The body: cover, contents, then the pages, each marked with its level. */
export function presetBody(doc: NoterDoc, preset: ExportPreset, ctx: TokenContext): string {
  const pages = doc.pages.map((page) =>
    preset.orientation === "landscape" && page.role === "content" ? { ...page, orientation: "landscape" as const } : page,
  );
  const numbers = preset.numberedHeadings ? headingNumbers(pages) : new Map<string, string>();
  const parts: string[] = [];
  if (preset.watermark) parts.push(`<div class="xp-watermark" aria-hidden="true">${escapeHtml(preset.watermark)}</div>`);
  if (preset.theme === "corporate") parts.push(`<div class="xp-bar" aria-hidden="true"></div>`);
  if (preset.cover.enabled) parts.push(coverMarkup(preset, ctx));
  if (preset.toc) {
    const toc = contents("Contents", true);
    toc.entries = gatherContents({ ...doc, pages }, 2).map((entry) => ({ ...entry, number: numbers.get(entry.target) ?? "" }));
    parts.push(`<section class="noter-sheet noter-sheet--front xp-toc" id="pg-export-contents">${blockMarkup(toc)}</section>`);
  }
  const whole = { ...doc, pages };
  for (const page of pages) {
    let markup = pageMarkup(page, whole).replace(
      `<section class="noter-sheet`,
      `<section class="noter-sheet xp-page xp-lvl-${Math.max(0, Math.min(5, page.level ?? 0))}`,
    );
    markup = numbered(markup, page, numbers);
    if (preset.includeComments) markup = markup.replace(/<\/section>$/, `${commentsMarkup(page)}</section>`);
    parts.push(markup);
  }
  return parts.join("\n");
}

/**
 * The note as a preset prints it: a whole HTML document for WeasyPrint
 * (the PDF), or to keep as a web page (the HTML format, which also
 * carries the note so Noter can open it again).
 */
export function presetHtml(doc: NoterDoc, preset: ExportPreset, options: PresetHtmlOptions = {}): string {
  const ctx = tokenContext(preset, doc, options.project ?? doc.title, options.at);
  const print = { ...doc.print, size: preset.paper, margin: { ...preset.margins }, accent: preset.accent, fontSize: preset.fonts.size };
  const json = options.embedDoc
    ? `\n<script type="application/json" id="${DOC_SCRIPT_ID}">\n${JSON.stringify(doc).replace(/</g, "\\u003c")}\n</script>`
    : "";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="generator" content="Noter export preset: ${escapeHtml(preset.name)}" />
<title>${escapeHtml(ctx.title)}</title>
<style>${printCss(print)}</style>
<style>${themeCss(preset, ctx)}</style>
</head>
<body>
<article class="noter-doc xp-theme-${preset.theme}">
${presetBody(doc, preset, ctx)}
</article>${json}
</body>
</html>
`;
}

/* ------------------------------------------------------------------ *
 * The preview (Settings › Export)
 * ------------------------------------------------------------------ */

/** A short note to show a theme on: headings, text, a list, a table, code, a quote. */
export function samplePresetDoc(): NoterDoc {
  const decisions = table(3, 3, "grid");
  decisions.header = true;
  decisions.rows = [
    tableRow(["Decision", "Status", "Owner"]),
    tableRow(["Event sourcing for the ledger", "Accepted", "Platform"]),
    tableRow(["One database per service", "Proposed", "Architecture"]),
  ];
  const intro = newPage("Introduction", [
    paragraph(
      "This document describes the <b>payments platform</b>: what it does, how it is built and how it is run. It is the reference for every team that changes it.",
    ),
    heading("Scope", 1),
    paragraph("It covers the services in the ledger domain and their dependencies. Card issuing is described in a document of its own."),
    list("bullet", ["Ledger and settlement", "Payment initiation", "Reporting"]),
    heading("Decisions", 2),
    decisions,
    quote("Every change to the ledger is an event that is kept for ever.", "ADR-004"),
    code("POST /payments\n{ \"amount\": 1200, \"currency\": \"EUR\" }", "json"),
  ]);
  intro.id = "pg-sample-intro";
  const design = newPage("Design", [paragraph("The services talk over a message bus; each owns its data.")]);
  design.id = "pg-sample-design";
  return { version: 1, title: "Payments platform", print: { ...defaultPrint(), fontFamily: EXPORT_FONT_STACK.sans }, pages: [intro, design] };
}

/**
 * A screen picture of the first sheets as the PDF prints them: the
 * cover (when the preset has one) and the first content sheet, each a
 * fixed-size sheet with the running head and footer drawn in (a browser
 * draws no `@page` margin boxes). A whole document, for an iframe's
 * `srcdoc`, so none of it leaks into the app.
 */
export function previewHtml(preset: ExportPreset, doc: NoterDoc = samplePresetDoc(), options: { dark?: boolean; scale?: number } = {}): string {
  const dark = options.dark === true;
  const scale = options.scale ?? 1;
  const ctx = tokenContext(preset, doc, "Architecture handbook", new Date(2026, 11, 16));
  const style = THEMES[preset.theme](preset);
  const { width, height } = sheetSize(preset);
  const portrait = sheetSize(preset, false);
  const m = preset.margins;
  const total = 2 + (preset.cover.enabled ? 1 : 0) + (preset.toc ? 1 : 0);
  const pageNo = 1 + (preset.toc ? 1 : 0);
  const runner = (slots: PresetSlots, edge: "top" | "bottom") =>
    `<div class="xpv-run xpv-run--${edge}">` +
    BOXES.map(([slot]) => `<span class="xpv-${slot}">${escapeHtml(expandTokens(slots[slot], ctx, pageNo, total))}</span>`).join("") +
    `</div>`;
  const page = doc.pages[0]!;
  const numbers = preset.numberedHeadings ? headingNumbers(doc.pages) : new Map<string, string>();
  const body = numbered(pageMarkup(page, doc), page, numbers).replace(/^<section[^>]*>|<\/section>$/g, "");
  const print = { ...doc.print, size: preset.paper, margin: { ...m }, accent: preset.accent, fontSize: preset.fonts.size };
  return `<!doctype html><html><head><meta charset="utf-8" />
<style>${printCss(print).replace(/@media screen\s*\{[\s\S]*$/, "")}</style>
<style>${commonCss(preset)}${style.css(preset)}</style>
<style>
  html, body { margin: 0; background: ${dark ? "#1b1f26" : "#e9edf2"}; }
  body { zoom: ${scale}; padding: 18px; display: flex; flex-direction: column; align-items: center; gap: 18px; }
  .xpv-sheet { position: relative; background: #fff; box-shadow: 0 4px 18px rgba(0,0,0,0.18); overflow: hidden; flex: none; }
  .xpv-sheet--page { width: ${width}mm; height: ${height}mm; ${style.page} }
  .xpv-sheet--cover { width: ${portrait.width}mm; height: ${portrait.height}mm; }
  .xp-cover__inner { ${style.cover} }
  .xpv-area { position: absolute; top: ${m.top}mm; left: ${m.left}mm; right: ${m.right}mm; bottom: ${m.bottom}mm; overflow: hidden; }
  .xpv-run { position: absolute; left: ${m.left}mm; right: ${m.right}mm; display: flex; align-items: center; ${style.runner} }
  .xpv-run--top { top: 0; height: ${m.top}mm; }
  .xpv-run--bottom { bottom: 0; height: ${m.bottom}mm; }
  .xpv-run span { flex: 1; white-space: nowrap; overflow: hidden; }
  .xpv-centre { text-align: center; }
  .xpv-right { text-align: right; }
  .xp-cover { page: auto; }
  .xp-watermark { position: absolute; top: 40%; }
  .xp-bar { display: none; }
  .xpv-run { font-family: ${EXPORT_FONT_STACK[preset.fonts.body]}; }
</style></head><body>
${preset.cover.enabled ? `<div class="xpv-sheet xpv-sheet--cover">${coverMarkup(preset, ctx).replace(/^<section[^>]*>|<\/section>$/g, "")}</div>` : ""}
<div class="xpv-sheet xpv-sheet--page">
  ${runner(preset.header, "top")}
  <div class="xpv-area noter-sheet">${body}</div>
  ${runner(preset.footer, "bottom")}
  ${preset.watermark ? `<div class="xp-watermark">${escapeHtml(preset.watermark)}</div>` : ""}
</div>
</body></html>`;
}
