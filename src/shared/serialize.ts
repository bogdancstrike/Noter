import { isPluginKind, jsonValue, kindFormat } from "./pluginblocks";
import { documentMarkup, pageMarkup } from "./blocks";
import { normalizeBase } from "./bases";
import { normalizeBoard, normalizeComments } from "./kanban";
import { normalizeThreads, printedComments, PRINTED_COMMENTS_CSS } from "./comments";
import { normalizeEmbed } from "./embeds";
import { CANVAS_PRINT_CSS, normalizeCanvasScene, sanitizeCanvasSvg } from "./canvas";
import {
  defaultCanvas,
  emptyDiagram,
  fitEntity,
  legendHeight,
  makeCaption,
  makeEntity,
  makeField,
  makeLegend,
  makeLink,
  makeLinkMark,
  makeNode,
  makeZone,
  newId,
} from "./diagram";
import { defaultPrint, emptyDoc, imageSource, newPage, paragraph } from "./document";
import { normalizeLevels } from "./pagetree";
import { normalizeProperties } from "./properties";
import { renderDiagram } from "./render";
import { makeRack, rackHeightFor } from "./rack";
import { cssString, cssValue, safeId } from "./encode";
import { repaired } from "./oldnotes";
import { escapeHtml, richTextCss, sanitizeHtml } from "./richtext";
import { codeTokenCss } from "./codehighlight";
import { isDiagramCode } from "./mdinput";
import {
  blankSequence,
  makeActor,
  makeDivider,
  makeFragment,
  makeMessage,
  makeNote,
  makeSection,
  renderSequence,
} from "./sequence";
import {
  ACTOR_KINDS,
  CONSTRAINT_TYPES,
  GANTT_COLUMNS,
  GANTT_SCALES,
  LINK_TYPES,
  RESOURCE_TYPES,
  type Project,
  type ProjectTask,
  ARROWS,
  CABLES,
  DEVICE_STATUSES,
  DOC_VERSION,
  LINK_MARK_KINDS,
  LINK_STATUSES,
  RACK_DEVICE_KINDS,
  RACK_LABEL_SIDES,
  type RackItem,
  ZONE_SHAPES,
  type LinkMark,
  FIELD_KEYS,
  FRAGMENT_KINDS,
  GRAPH_MODES,
  LINK_DASHES,
  LIST_STYLES,
  MESSAGE_KINDS,
  NOTE_SIDES,
  PAGE_ROLES,
  PAGE_SIZES,
  ROUTERS,
  TABLE_STYLES,
  ZONE_STYLES,
  type Block,
  type Diagram,
  type DiagramElement,
  type DocPage,
  type Endpoint,
  type EntityField,
  type LegendElement,
  type LegendEntry,
  type ListItem,
  type Margins,
  type NodeShape,
  type NoterDoc,
  type PageSize,
  type PrintSetup,
  type SequenceDiagram,
  type SequenceSection,
  type SequenceStep,
  type TableRow,
  type Waypoint,
} from "./types";

/**
 * A saved note is an ordinary web page: open it in any browser and the
 * pages, text and diagrams are all there. The document JSON rides along
 * in a script tag so the same file opens back into the editor without
 * losing anything.
 */

export const DOC_SCRIPT_ID = "noter-document";

const GENERATOR = "Noter 0.2";

/** Leaves out what only travels to the back end with a save: a plugin block's printed look (types.ts `PluginBlock`). */
function withoutPrinted(this: unknown, key: string, value: unknown): unknown {
  return key === "printed" && (this as { kind?: unknown } | null)?.kind === "plugin" ? undefined : value;
}

function embed(doc: NoterDoc): string {
  // `<` is escaped so nothing in the document text can close the tag.
  return JSON.stringify(doc, withoutPrinted).replace(/</g, "\\u003c");
}

const PAGE_SIZE_CSS: Record<PageSize, string> = {
  A4: "A4",
  A5: "A5",
  Letter: "Letter",
  Legal: "Legal",
};

/**
 * The stylesheet a saved note carries.
 *
 * It is a print stylesheet first: page size, margins, what runs along
 * the top of every sheet, and how each kind of block sets. A browser
 * shows the same thing with the sheets drawn as cards, so reading the
 * file and printing it never disagree about anything but the paper.
 */
function pageCss(print: PrintSetup): string {
  const paper = PAGE_SIZE_CSS[print.size] ?? "A4";
  const { top, right, bottom, left } = print.margin;
  const margin = `${top}mm ${right}mm ${bottom}mm ${left}mm`;
  const runner = (content: string) =>
    content
      ? `content: ${cssString(content)}; font-size: 7.5pt; color: #999; letter-spacing: 0.04em;`
      : `content: none;`;

  return `
  @page {
    size: ${paper} portrait;
    margin: ${margin};
    @top-left { ${runner(print.headerLeft)} }
    @top-right { ${runner(print.headerRight)} }
    @bottom-center { ${print.pageNumbers ? "content: counter(page); font-size: 7.5pt; color: #999;" : "content: none;"} }
  }
  /* The cover takes the whole sheet: no running head, no number. */
  @page cover {
    margin: 0;
    @top-left { content: none; }
    @top-right { content: none; }
    @bottom-center { content: none; }
  }
  /* Front matter is headed but not numbered, and the body starts at 1. */
  @page front {
    counter-reset: page 0;
    @bottom-center { content: none; }
  }
  @page landscape { size: ${paper} landscape; }

  :root { color-scheme: light; --ink: ${print.ink}; --accent: ${print.accent}; --dim: #6b7280; --line: #e5e7eb; }
  * { box-sizing: border-box; margin: 0; padding: 0; }

  body {
    font-family: ${print.fontFamily};
    font-size: ${print.fontSize}pt;
    line-height: 1.65;
    color: var(--ink);
    background: #fff;
  }
  a { color: var(--accent); text-decoration: none; }
  p { margin-bottom: 0.75em; }
  b, strong { font-weight: 700; }

  .noter-doc__head { margin-bottom: 1.4em; }
  .noter-doc__head h1 { font-size: 1.56em; font-weight: 700; letter-spacing: -0.02em; }
  .noter-doc__head p { color: var(--dim); font-size: 0.63em; }
  .noter-sheet { break-before: page; }
  .noter-sheet:first-child { break-before: auto; }
  .noter-sheet--cover { page: cover; }
  .noter-sheet--front { page: front; }
  .noter-sheet--landscape { page: landscape; }
  .noter-sheet__title {
    font-size: 1.74em; font-weight: 600; letter-spacing: -0.015em; line-height: 1.25;
    margin-bottom: 0.7em; padding-bottom: 0.45em; border-bottom: 1px solid var(--line);
    break-after: avoid;
  }
  /* The three heading levels are one family, as they are in the editor
     (.head in index.css): the same weight, spacing and colour, told
     apart by size alone, in the editor's proportions to body text. */
  .noter-sheet h2,
  .noter-sheet h3,
  .noter-sheet h4 {
    font-weight: 600; letter-spacing: -0.01em; line-height: 1.3; color: var(--ink);
    margin: 0.9em 0 0.3em; break-after: avoid; break-inside: avoid;
  }
  .noter-sheet h2 { font-size: 1.55em; }
  .noter-sheet h3 { font-size: 1.26em; }
  .noter-sheet h4 { font-size: 1.06em; }
  .noter-sheet__title + h2, .noter-sheet__title + h3, .noter-sheet__title + h4 { margin-top: 0.2em; }
  /* Front matter sits a little lower down its sheet. */
  .noter-sheet--front { padding-top: 8mm; }

  ul, ol { padding-left: 2em; margin-bottom: 1em; }
  li { margin-bottom: 1em; }
  ul.noter-plain, ul.noter-plain ul { list-style: none; }
  ul ul, ol ol, ul ol, ol ul { margin-top: 0.2em; margin-bottom: 0; }
  ul.noter-todo, ul.noter-todo ul { list-style: none; padding-left: 0.4em; }
  .noter-todo li { display: flex; gap: 9px; align-items: baseline; }
  .noter-todo li.done > span:last-child { color: var(--dim); text-decoration: line-through; }
  .noter-tick {
    flex: none; width: 1em; height: 1em; border: 1px solid #b6c0cd; border-radius: 3px;
    display: inline-flex; align-items: center; justify-content: center;
    font-size: 0.8em; line-height: 1; color: #16a34a;
  }

  blockquote {
    margin: 0 0 1em; padding: 0.2em 0 0.2em 1em;
    border-left: 3px solid var(--line); color: #475569;
  }
  blockquote cite { display: block; margin-top: 0.4em; font-size: 0.8em; color: var(--dim); font-style: normal; }
  hr { border: 0; border-top: 1px solid var(--line); margin: 1.4em 0; }

  code {
    font-family: 'JetBrains Mono', 'Fira Code', 'Courier New', monospace;
    font-size: 0.9em; background: rgba(34, 34, 34, 0.13); border-radius: 3px;
    padding: 4px 8px; color: var(--ink);
  }
  code.full { display: inline-block; width: 100%; text-align: center; line-height: 0.9em; }
  pre {
    background: #222; border-radius: 8px; padding: 14px 16px; margin: 1em 0;
    break-inside: avoid; overflow: hidden;
  }
  pre code {
    font-size: 0.578em; background: none; padding: 0; color: #e2e8f0;
    white-space: pre; line-height: 1.5;
  }
  ${codeTokenCss("pre")}

  /* Lines of their own inside inline text. The gaps hang below rather
     than above, so a line that lands at the top of a page does not
     carry a margin over the break with it. */
  .para { display: block; margin-bottom: 0.75em; }
  .indent { display: block; margin: 0 0 1em 2em; }
  /* A status pill. On its own it is small caps and nothing else; the
     coloured variants are the ones that carry a background. */
  .badge {
    display: inline-block; font-size: 0.48em; font-weight: 600; padding: 1px 5px;
    border-radius: 3px; letter-spacing: 0.04em; text-transform: uppercase;
  }
  .badge-blue { background: #ddd; color: #1e40af; }
  .badge-green { background: #ddd; color: #065f46; }
  .badge-amber { background: #ddd; color: #92400e; }
  .badge-red { background: #ddd; color: #991b1b; }
  .badge-grey { background: #ddd; color: #374151; }
  /* Coloured words, highlights and tags: the same rules the editor uses. */
  ${richTextCss()}

  /* Tables ------------------------------------------------------- */
  /* A long table is allowed to run over a page; a record table, which
     reads as one object, is kept whole. */
  .noter-table { margin-bottom: 1em; overflow: hidden; }
  .noter-table--records { margin: 1em 0; break-inside: avoid; }
  .noter-table table { width: 100%; border-collapse: collapse; }
  .noter-table--grid th, .noter-table--grid td {
    border: 1px solid var(--line); padding: 7px 10px; text-align: left; vertical-align: top;
  }
  .noter-table--grid th { background: #f8fafc; font-weight: 600; }

  .noter-table--records table { font-size: 0.63em; }
  .noter-table--records thead tr { background: rgba(34, 34, 34, 0.13); }
  .noter-table--records thead th {
    text-align: left; padding: 7px 10px; font-weight: 600; font-size: 0.92em; letter-spacing: 0.04em;
  }
  .noter-table--records tbody tr:nth-child(even) { background: #f3f3f3; }
  .noter-table--records tbody td {
    padding: 6px 10px; border-bottom: 1px solid #f0f0f0; color: #333; vertical-align: top;
  }
  .noter-table--records tbody td:first-child { font-weight: 500; color: var(--ink); }

  .noter-table--flat tbody td { padding: 6px 10px; color: #333; vertical-align: top; }

  .noter-table--rows table { font-size: 0.63em; }
  .noter-table--rows tr { border-bottom: 1px solid #f0f0f0; }
  .noter-table--rows tr:nth-child(even) { background: #f9f9f9; }
  .noter-table--rows td { padding: 8px 10px; vertical-align: top; color: #333; }
  .noter-table--rows td:first-child { font-weight: 600; color: var(--ink); width: 22%; }
  .noter-table--rows ul, .noter-table--rows ol { margin: 0; padding-left: 1.4em; }
  .noter-table--rows li { margin-bottom: 0.3em; }

  /* Cover -------------------------------------------------------- */
  .noter-sheet--cover .noter-sheet__body { height: 100%; }
  .noter-cover {
    height: calc(297mm - 30mm);
    display: flex; flex-direction: column; justify-content: flex-end;
    padding-bottom: 12mm;
  }
  .noter-cover__stripe { position: absolute; top: 0; left: 0; right: 0; height: 52mm; }
  .noter-cover__body { padding: 0 20mm; }
  .noter-cover h1 {
    font-size: 1.78em; font-weight: 700; letter-spacing: -0.03em;
    line-height: 1.25; margin-bottom: 10px;
  }
  .noter-cover__subtitle { font-size: 0.889em; color: var(--dim); margin-bottom: 32px; }
  .noter-cover__meta { display: flex; gap: 32px; font-size: 0.593em; color: #999; }
  .noter-cover__meta strong { color: #374151; font-weight: 600; }

  /* Contents ----------------------------------------------------- */
  .noter-toc__heading { font-size: 1.56em; font-weight: 700; margin-bottom: 0.5em; padding-bottom: 5px; }
  /* The numbers hang in the margin, so the titles line up with the text. */
  .noter-toc ol { list-style: none; padding-left: 0; margin: 0 0 0 -20px; }
  .noter-toc ol ol { margin-left: 0; }
  .noter-toc__entry {
    display: flex; align-items: baseline; gap: 6px;
    border-bottom: 1px dotted #eee; color: var(--ink); text-decoration: none;
  }
  .noter-toc__num { font-weight: 600; color: #333; min-width: 18px; font-size: 0.8em; }
  .noter-toc__title { flex: 1; }
  .noter-toc__page { color: #aaa; }
  .noter-toc__entry--auto::after { content: target-counter(attr(href), page); color: #aaa; }
  /* A run of deeper entries starts a little below the line above it. */
  .noter-toc li.lvl0 + li.lvl1,
  .noter-toc li.lvl1 + li.lvl2,
  .noter-toc li.lvl2 + li.lvl3 { margin-top: 20px; }
  .noter-toc li.lvl1 { margin-left: 24px; }
  .noter-toc li.lvl2 { margin-left: 48px; }
  .noter-toc li.lvl3 { margin-left: 72px; }

  /* Timeline ----------------------------------------------------- */
  .noter-gantt { display: grid; position: relative; overflow: hidden; border-radius: 12px; margin-bottom: 1em; }
  .noter-gantt__row {
    display: grid; grid-template-columns: var(--gantt-label, 150px) 1fr;
    background: #fff; align-items: center;
  }
  .noter-gantt__row:nth-child(odd) { background: #f5f5f5; }
  .noter-gantt__label { padding: 15px 0; font-size: 0.72em; font-weight: 700; text-align: center; }
  .noter-gantt__row--head {
    color: #fff; background: #0a3444 !important;
    grid-template-columns: var(--gantt-label, 150px) repeat(var(--gantt-cols, 12), 1fr);
  }
  .noter-gantt__row--head span { text-align: center; font-size: 0.72em; font-weight: 700; padding: 20px 0; }
  .noter-gantt__row--lines {
    position: absolute; height: 100%; width: 100%; background: transparent;
    grid-template-columns: var(--gantt-label, 150px) repeat(var(--gantt-cols, 12), 1fr);
  }
  .noter-gantt__row--lines span { display: block; border-right: 1px solid rgba(0, 0, 0, 0.1); }
  .noter-gantt__row--lines span.marker { background: rgba(10, 52, 68, 0.13); }
  .noter-gantt__bars {
    list-style: none; display: grid; padding: 4px 0; margin: 0;
    grid-template-columns: repeat(var(--gantt-cols, 12), 1fr);
    grid-gap: 8px 0; border-top: 1px solid rgba(221, 221, 221, 0.8);
  }
  .noter-gantt__bars li {
    font-size: 0.78em; font-weight: 500; text-align: left; min-height: 15px;
    background: #54c6f9; padding: 5px 12px; color: #fff; border-radius: 20px; overflow: hidden;
  }

  /* Project plans ------------------------------------------------ */
  /* Each run of rows is its own chart and is kept whole on a page. */
  .noter-figure.noter-plan { break-inside: auto; }
  .noter-plan__facts { font-size: 0.7em; color: var(--dim); margin-bottom: 0.5em; }
  .noter-plan__run { break-inside: avoid; margin-bottom: 6mm; }
  .noter-plan__run svg { display: block; width: 100%; height: auto; }

  /* Embeds and bases ------------------------------------------- */
  /* An embed is the other page's content behind a thin rule; a base
     is a table per group. Both are drawn from the note at save time. */
  .noter-embed { border-left: 2px solid var(--line); padding-left: 12px; margin: 0.8em 0; }
  .noter-embed__head { font-size: 0.75em; color: var(--dim); margin: 0 0 0.3em; }
  .noter-embed__head a { color: inherit; text-decoration: none; }
  .noter-embed__why { font-size: 0.85em; color: var(--dim); font-style: italic; }
  .noter-base { margin: 1em 0; }
  .noter-base__title { font-weight: 600; margin: 0 0 0.4em; }
  .noter-base__group { font-size: 0.8em; color: var(--dim); margin: 0.9em 0 0.3em; break-after: avoid; }
  .noter-base__group strong { color: var(--ink); }
  .noter-base__group span { margin-left: 4px; }
  .noter-base__empty { font-size: 0.85em; color: var(--dim); font-style: italic; }
  .noter-base td a { color: inherit; }

  /* Kanban boards (shared/kanban.ts): columns side by side. */
  .noter-board { margin: 1em 0; break-inside: avoid; }
  .noter-board__title { font-weight: 600; margin: 0 0 0.4em; }
  .noter-board__cols { display: table; table-layout: fixed; width: 100%; border-spacing: 6px 0; }
  .noter-board__col { display: table-cell; vertical-align: top; border: 1px solid var(--line); border-radius: 4px; padding: 4px 6px; }
  .noter-board__head { font-size: 0.75em; font-weight: 600; letter-spacing: 0.04em; margin: 0 0 0.3em; }
  .noter-board__head span { color: var(--dim); font-weight: 400; margin-left: 3px; }
  .noter-board__col ul { list-style: none; margin: 0; padding: 0; }
  .noter-board__card { font-size: 0.85em; border-top: 1px solid var(--line); padding: 3px 0; }
  .noter-board__facts { display: block; font-size: 0.8em; color: var(--dim); }
  .noter-board__none { font-size: 0.8em; color: var(--dim); font-style: italic; margin: 0; }


  /* Canvases (shared/canvas.ts) ---------------------------------- */
  ${CANVAS_PRINT_CSS}

  /* Pictures ----------------------------------------------------- */
  /* The width is a share of the text column, so it means the same on
     paper as on screen. A picture is kept whole across a break. */
  .noter-image { margin: 1.2em 0; break-inside: avoid; }
  .noter-image img { display: block; width: var(--pic-width, 100%); height: auto; }
  .noter-image--center img { margin: 0 auto; }
  .noter-image--right img { margin-left: auto; }
  .noter-image--framed img { border: 1px solid var(--line); }
  .noter-image figcaption {
    font-size: 0.556em; color: #999; text-align: center; margin-top: 5px; font-style: italic;
  }
  .noter-image--left figcaption { text-align: left; }
  .noter-image--right figcaption { text-align: right; }

  /* Diagrams ----------------------------------------------------- */
  .noter-figure { margin: 1.4em 0; break-inside: avoid; }
  .noter-canvas svg { display: block; max-width: 100%; height: auto; margin: 0 auto; }
  .noter-figure figcaption {
    font-size: 0.556em; color: #999; text-align: center; margin-top: 5px; font-style: italic;
  }

  @media screen {
    body { background: #eef1f6; padding: 24px 16px; }
    .noter-doc { max-width: 210mm; margin: 0 auto; }
    .noter-sheet {
      background: #fff; border-radius: 10px; box-shadow: 0 10px 30px rgba(15, 23, 42, 0.08);
      padding: ${top}mm ${right}mm ${bottom}mm ${left}mm; margin-bottom: 20px;
    }
    .noter-sheet--cover { padding: 0; overflow: hidden; }
    .noter-cover { position: relative; height: 297mm; }
  }
`;
}

/**
 * A short head, for a note that does not carry a cover of its own. A
 * document with a cover block says all of this on its front page, so
 * printing it again above the first section would only be in the way.
 */
function headMarkup(doc: NoterDoc, stamp: string): string {
  const hasCover = doc.pages.some((page) => page.blocks.some((block) => block.kind === "cover"));
  if (hasCover) return "";
  return (
    `<header class="noter-doc__head">` +
    `<h1>${escapeHtml(doc.title || "Note")}</h1>` +
    `<p>${doc.pages.length} page${doc.pages.length === 1 ? "" : "s"} \u00b7 saved ${stamp} with Noter</p>` +
    `</header>`
  );
}

/**
 * The head goes inside the first sheet rather than before it, so it
 * prints on that sheet whatever its orientation instead of on a page of
 * its own ahead of a landscape one.
 */
function withHead(markup: string, head: string): string {
  if (!head) return markup;
  return markup.replace(/(<section class="noter-sheet[^>]*>)/, (open) => `${open}${head}`);
}

/**
 * The saved file's stylesheet, for drawing printed block markup inside
 * the app (the block picker's previews, in a shadow root so it cannot
 * touch the interface).
 */
export function printCss(print: PrintSetup): string {
  return pageCss(print);
}

export interface HtmlOptions {
  /**
   * Print the review comments (Settings › General): each thread's words
   * marked and numbered, its notes at the foot of the page. Off, an
   * anchor is a plain span that draws nothing.
   */
  comments?: boolean;
}

/** The document's printed markup, with its comments when asked for. */
function bodyMarkup(doc: NoterDoc, options: HtmlOptions): string {
  if (!options.comments || !doc.pages.some((page) => page.threads?.length)) return documentMarkup(doc);
  const printed = printedComments(doc);
  return printed.doc.pages
    .map((page) => {
      const markup = pageMarkup(page, printed.doc);
      const notes = printed.notes.get(page.id);
      return notes ? markup.replace(/<\/section>$/, (end) => `${notes}${end}`) : markup;
    })
    .join("\n");
}

/**
 * What a saved page may load: its pictures, wherever they are. It carries
 * its styles, and has no script, font or frame, so nothing else ever runs in it.
 */
export const PAGE_POLICY = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: https: http: file:; style-src 'unsafe-inline'" />`;

export function toHtml(doc: NoterDoc, savedAt = new Date(), options: HtmlOptions = {}): string {
  const stamp = savedAt.toISOString().slice(0, 16).replace("T", " ");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
${PAGE_POLICY}
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="generator" content="${GENERATOR}" />
<title>${escapeHtml(doc.title || "Note")}</title>
<style>${pageCss(doc.print)}${options.comments ? `\n${PRINTED_COMMENTS_CSS}` : ""}</style>
</head>
<body>
<article class="noter-doc">
${withHead(bodyMarkup(doc, options), headMarkup(doc, stamp))}
</article>
<script type="application/json" id="${DOC_SCRIPT_ID}">
${embed(doc)}
</script>
</body>
</html>
`;
}

/** Pulls the document back out of a file the app wrote earlier. */
export function fromHtml(source: string): NoterDoc | null {
  const trimmed = source.trim();
  if (trimmed.startsWith("{")) return normalizeDoc(safeParse(trimmed));

  const match = new RegExp(
    `<script[^>]*id=["']${DOC_SCRIPT_ID}["'][^>]*>([\\s\\S]*?)<\\/script>`,
    "i",
  ).exec(source);
  if (!match) return null;
  return normalizeDoc(safeParse(match[1]!));
}

function safeParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ *
 * Normalising
 *
 * Files can be hand-edited, older, or truncated. Everything read from
 * disk goes through here, so the editor only ever sees a whole
 * document, and version 1 notes — a single canvas, no pages — arrive as
 * a one-page document with the drawing in a diagram block.
 * ------------------------------------------------------------------ */

function num(value: unknown, fallback: number): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function str(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

function endpoint(value: unknown, known: Set<string>): Endpoint {
  const raw = (value ?? {}) as Record<string, unknown>;
  const named = safeId(raw.nodeId);
  const nodeId = named && known.has(named) ? named : null;
  const anchorIn = (raw.anchor ?? null) as Record<string, unknown> | null;
  // An anchor is a fraction of the box, so it is only ever 0..1, and it
  // means nothing without something to be a fraction of.
  const anchor =
    nodeId && anchorIn && typeof anchorIn === "object"
      ? {
          x: Math.min(1, Math.max(0, num(anchorIn.x, 0.5))),
          y: Math.min(1, Math.max(0, num(anchorIn.y, 0.5))),
        }
      : null;
  return {
    nodeId,
    port: oneOf(raw.port, ["auto", "top", "right", "bottom", "left"] as const, "auto"),
    anchor,
    field: nodeId && typeof raw.field === "string" ? safeId(raw.field) : null,
    x: num(raw.x, 0),
    y: num(raw.y, 0),
  };
}

function waypoints(value: unknown): Waypoint[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((point) => point && typeof point === "object")
    .map((point) => {
      const raw = point as Record<string, unknown>;
      return { x: num(raw.x, 0), y: num(raw.y, 0) };
    });
}

/**
 * A rack's devices. Each is clipped to the cabinet, and one that would
 * overlap a device already read is dropped rather than drawn over it.
 */
function rackItems(value: unknown, units: number): RackItem[] {
  const list = Array.isArray(value) ? value : [];
  const out: RackItem[] = [];
  const taken = new Set<number>();
  const seen = new Set<string>();
  for (const entry of list) {
    if (!entry || typeof entry !== "object") continue;
    const item = entry as Record<string, unknown>;
    const size = Math.max(1, Math.min(units, Math.round(num(item.size, 1))));
    const unit = Math.max(1, Math.min(units - size + 1, Math.round(num(item.unit, 1))));
    const spans = Array.from({ length: size }, (_, at) => unit + at);
    if (spans.some((at) => taken.has(at))) continue;
    spans.forEach((at) => taken.add(at));
    let id = safeId(item.id);
    if (!id || seen.has(id)) id = newId("ru");
    seen.add(id);
    out.push({
      id,
      label: str(item.label),
      kind: oneOf(item.kind, RACK_DEVICE_KINDS, "server"),
      unit,
      size,
      color: cssValue(item.color, null) || null,
    });
  }
  return out;
}

function entityFields(value: unknown): EntityField[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((field) => field && typeof field === "object")
    .map((field) => {
      const raw = field as Record<string, unknown>;
      return makeField({
        id: safeId(raw.id) || newId("f"),
        name: str(raw.name),
        type: str(raw.type),
        key: oneOf(raw.key, FIELD_KEYS, "none"),
        required: bool(raw.required, false),
      });
    });
}

type LinkElementCable = (typeof CABLES)[number];

/** A security level is a number from 0 to 100, kept as typed; anything else is blank. */
function securityLevel(value: unknown): string {
  const text = typeof value === "number" ? String(value) : str(value).trim();
  if (!text) return "";
  const level = Number(text);
  return Number.isFinite(level) ? String(Math.max(0, Math.min(100, Math.round(level)))) : "";
}

/** A link's hand-placed markers, each with every field it needs. */
function linkMarks(value: unknown): LinkMark[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.flatMap((raw) => {
    if (!raw || typeof raw !== "object") return [];
    const mark = raw as Record<string, unknown>;
    let id = safeId(mark.id);
    if (!id || seen.has(id)) id = newId("mk");
    seen.add(id);
    const side = num(mark.side, 0);
    return [
      makeLinkMark({
        id,
        kind: oneOf(mark.kind, LINK_MARK_KINDS, "tag"),
        t: Math.max(0, Math.min(1, num(mark.t, 0.5))),
        side: side < 0 ? -1 : side > 0 ? 1 : 0,
        size: Math.max(0.5, Math.min(2.5, num(mark.size, 1))),
        color: cssValue(mark.color, null) || null,
        text: str(mark.text).slice(0, 24),
        glyph: str(mark.glyph, "lock"),
        icon: typeof mark.icon === "string" && mark.icon ? mark.icon : null,
        reverse: bool(mark.reverse, false),
      }),
    ];
  });
}

export function normalizeDiagram(raw: unknown): Diagram {
  const input = (raw ?? {}) as Record<string, unknown>;
  // Version 1 kept the canvas under `page`.
  const canvasIn = ((input.canvas ?? input.page ?? {}) as object) as Record<string, unknown>;
  const canvas = { ...defaultCanvas() };
  canvas.width = Math.max(120, num(canvasIn.width, canvas.width));
  canvas.height = Math.max(120, num(canvasIn.height, canvas.height));
  canvas.background = cssValue(canvasIn.background, canvas.background);
  canvas.grid = Math.max(2, num(canvasIn.grid, canvas.grid));
  canvas.showGrid = bool(canvasIn.showGrid, false);
  canvas.snap = bool(canvasIn.snap, true);
  canvas.autoFit = bool(canvasIn.autoFit, true);

  const elementsIn = Array.isArray(input.elements) ? input.elements : [];
  const diagram: Diagram = { canvas, elements: [] };

  // Both nodes and entities can hold the end of a link.
  const nodeIds = new Set<string>();
  for (const item of elementsIn) {
    const element = item as Record<string, unknown>;
    if (
      element &&
      (element.kind === "node" || element.kind === "entity") &&
      typeof element.id === "string"
    ) {
      nodeIds.add(safeId(element.id));
    }
  }

  const seen = new Set<string>();
  for (const item of elementsIn) {
    if (!item || typeof item !== "object") continue;
    const element = item as Record<string, unknown>;
    let id = safeId(element.id);
    if (!id || seen.has(id)) id = newId();
    seen.add(id);
    const group = typeof element.group === "string" ? safeId(element.group) : null;

    switch (element.kind) {
      case "node":
        diagram.elements.push(
          makeNode({
            id,
            group,
            x: num(element.x, 0),
            y: num(element.y, 0),
            w: Math.max(20, num(element.w, 160)),
            h: Math.max(20, num(element.h, 80)),
            shape: str(element.shape, "round") as NodeShape,
            label: str(element.label),
            text: str(element.text),
            icon: typeof element.icon === "string" ? migrateIcon(element.icon) : null,
            iconPlacement: oneOf(
              element.iconPlacement,
              ["top", "left", "background", "only"] as const,
              "top",
            ),
            iconSize: num(element.iconSize, 28),
            iconColor: cssValue(element.iconColor, null),
            fill: cssValue(element.fill, "#eef2ff"),
            stroke: cssValue(element.stroke, "#4f46e5"),
            strokeWidth: num(element.strokeWidth, 1.5),
            dashed: bool(element.dashed, false),
            radius: num(element.radius, 10),
            textColor: cssValue(element.textColor, "#1e293b"),
            fontSize: num(element.fontSize, 14),
            align: oneOf(element.align, ["left", "center", "right"] as const, "center"),
            opacity: num(element.opacity, 1),
            shadow: bool(element.shadow, false),
            status: oneOf(element.status, DEVICE_STATUSES, "default"),
          }),
        );
        break;
      case "text":
        diagram.elements.push(
          makeCaption({
            id,
            group,
            x: num(element.x, 0),
            y: num(element.y, 0),
            w: Math.max(40, num(element.w, 240)),
            h: Math.max(16, num(element.h, 60)),
            text: str(element.text),
            fontSize: num(element.fontSize, 14),
            color: cssValue(element.color, "#1e293b"),
            align: oneOf(element.align, ["left", "center", "right"] as const, "left"),
            bold: bool(element.bold, false),
            italic: bool(element.italic, false),
            lineHeight: num(element.lineHeight, 1.45),
          }),
        );
        break;
      case "zone":
        diagram.elements.push(
          makeZone({
            id,
            group,
            x: num(element.x, 0),
            y: num(element.y, 0),
            w: Math.max(40, num(element.w, 300)),
            h: Math.max(40, num(element.h, 200)),
            label: str(element.label),
            style: oneOf(element.style, ZONE_STYLES, "corner"),
            fill: cssValue(element.fill, "#6366f1"),
            stroke: cssValue(element.stroke, "#6366f1"),
            dashed: bool(element.dashed, true),
            radius: num(element.radius, 14),
            opacity: num(element.opacity, 0.08),
            labelColor: cssValue(element.labelColor, "#4f46e5"),
            fontSize: num(element.fontSize, 13),
            shape: oneOf(element.shape, ZONE_SHAPES, "rect"),
            security: securityLevel(element.security),
          }),
        );
        break;
      case "link":
        diagram.elements.push(
          makeLink(endpoint(element.from, nodeIds), endpoint(element.to, nodeIds), {
            id,
            group,
            points: waypoints(element.points),
            router: oneOf(element.router, ROUTERS, "orthogonal"),
            arrowStart: oneOf(element.arrowStart, ARROWS, "none"),
            arrowEnd: oneOf(element.arrowEnd, ARROWS, "arrow"),
            label: str(element.label),
            stroke: cssValue(element.stroke, "#64748b"),
            strokeWidth: num(element.strokeWidth, 1.6),
            // Links used to carry a plain `dashed` flag; a file written
            // before dash patterns existed comes back as a dashed line.
            dash: oneOf(element.dash, LINK_DASHES, bool(element.dashed, false) ? "dashed" : "solid"),
            fontSize: num(element.fontSize, 12),
            cable: CABLES.includes(element.cable as never) ? (element.cable as LinkElementCable) : null,
            fromPort: str(element.fromPort).slice(0, 60),
            toPort: str(element.toPort).slice(0, 60),
            status: oneOf(element.status, LINK_STATUSES, "none"),
            weight: str(element.weight).slice(0, 24),
            dce: element.dce === "to" ? "to" : "from",
            autoMarks: bool(element.autoMarks, true),
            marks: linkMarks(element.marks),
          }),
        );
        break;
      case "entity": {
        const fields = entityFields(element.fields);
        const entity = makeEntity({
          id,
          group,
          x: num(element.x, 0),
          y: num(element.y, 0),
          w: Math.max(80, num(element.w, 220)),
          h: Math.max(40, num(element.h, 120)),
          name: str(element.name, "Entity"),
          note: str(element.note),
          fields: fields.length ? fields : [makeField()],
          fill: cssValue(element.fill, "#ffffff"),
          headerFill: cssValue(element.headerFill, "#4f46e5"),
          headerText: cssValue(element.headerText, "#ffffff"),
          stroke: cssValue(element.stroke, "#4f46e5"),
          textColor: cssValue(element.textColor, "#1e293b"),
          fontSize: num(element.fontSize, 13),
          radius: num(element.radius, 8),
          shadow: bool(element.shadow, false),
        });
        // The height follows the field list, so a file that disagrees
        // with itself is corrected rather than trusted.
        fitEntity(entity);
        diagram.elements.push(entity);
        break;
      }
      case "rack": {
        const units = Math.max(1, Math.min(60, Math.round(num(element.units, 24))));
        const rack = makeRack({
          id,
          group,
          x: num(element.x, 0),
          y: num(element.y, 0),
          w: Math.max(80, num(element.w, 420)),
          title: str(element.title),
          units,
          numbering: bool(element.numbering, true),
          labelSide: oneOf(element.labelSide, RACK_LABEL_SIDES, "right"),
          labelWidth: Math.max(0, num(element.labelWidth, 180)),
          leaders: bool(element.leaders, true),
          items: rackItems(element.items, units),
          frame: cssValue(element.frame, "#3b4048"),
          textColor: cssValue(element.textColor, "#1e293b"),
          fontSize: Math.max(6, num(element.fontSize, 13)),
        });
        // A height too short for its units is grown, not squashed.
        const smallest = rackHeightFor(rack, 4);
        rack.h = Math.max(smallest, num(element.h, rack.h));
        diagram.elements.push(rack);
        break;
      }
      case "legend": {
        const entriesIn = Array.isArray(element.entries) ? element.entries : [];
        const entries: LegendEntry[] = entriesIn.map((row) => {
          const entry = (row ?? {}) as Record<string, unknown>;
          return {
            id: safeId(entry.id) || newId("le"),
            label: str(entry.label),
            stroke: cssValue(entry.stroke, "#1e293b"),
            strokeWidth: num(entry.strokeWidth, 1.6),
            dash: oneOf(entry.dash, LINK_DASHES, "solid"),
            router: oneOf(entry.router, ROUTERS, "straight"),
          };
        });
        const legend: LegendElement = makeLegend({
          id,
          group,
          x: num(element.x, 0),
          y: num(element.y, 0),
          w: Math.max(120, num(element.w, 240)),
          h: Math.max(40, num(element.h, legendHeight(entries.length))),
          title: str(element.title, "Legend"),
          entries,
          fill: cssValue(element.fill, "#ffffff"),
          stroke: cssValue(element.stroke, "#94a3b8"),
          textColor: cssValue(element.textColor, "#1e293b"),
          fontSize: num(element.fontSize, 13),
        });
        diagram.elements.push(legend);
        break;
      }
      default:
        break;
    }
    // A box pinned in the studio stays pinned (links have no `locked`).
    const added = diagram.elements[diagram.elements.length - 1];
    if (element.locked === true && added && added.id === id && added.kind !== "link") added.locked = true;
  }

  return diagram;
}

/** Version 1 stored bare Lucide names; icons are namespaced now. */
function migrateIcon(id: string): string {
  return id.includes(":") ? id : `lucide:${id}`;
}

function normalizeListItem(raw: unknown): ListItem {
  const item = (raw ?? {}) as Record<string, unknown>;
  return {
    id: safeId(item.id) || newId("li"),
    html: sanitizeHtml(str(item.html)),
    indent: Math.max(0, Math.min(3, Math.round(num(item.indent, 0)))),
    done: bool(item.done, false),
  };
}

function normalizeRow(raw: unknown, columns: number): TableRow {
  const row = (raw ?? {}) as Record<string, unknown>;
  const cellsIn = Array.isArray(row.cells) ? row.cells : [];
  const cells = cellsIn.map((cell) => {
    const value = (cell ?? {}) as Record<string, unknown>;
    return { id: safeId(value.id) || newId("td"), html: sanitizeHtml(str(value.html)) };
  });
  while (cells.length < columns) cells.push({ id: newId("td"), html: "" });
  return { id: safeId(row.id) || newId("tr"), cells: cells.slice(0, columns) };
}

/* ------------------------------------------------------------------ *
 * Sequences
 *
 * A step tree, so this recurses. Anything pointing at a lifeline that
 * is not in the actor list is dropped on the way in, the same way an
 * anchor with no box to belong to is.
 * ------------------------------------------------------------------ */

function normalizeSteps(raw: unknown, known: Set<string>): SequenceStep[] {
  const list = Array.isArray(raw) ? raw : [];
  const steps: SequenceStep[] = [];
  for (const entry of list) {
    const step = (entry ?? {}) as Record<string, unknown>;
    if (step.kind === "note") {
      const over = (Array.isArray(step.over) ? step.over : [])
        .map((id) => safeId(id))
        .filter((id) => known.has(id));
      if (!over.length) continue;
      steps.push(
        makeNote({
          id: safeId(step.id) || undefined,
          text: str(step.text),
          over,
          side: oneOf(step.side, NOTE_SIDES, "right"),
        }),
      );
    } else if (step.kind === "divider") {
      const divider = makeDivider(str(step.label));
      if (safeId(step.id)) divider.id = safeId(step.id);
      steps.push(divider);
    } else if (step.kind === "fragment") {
      const sectionsIn = Array.isArray(step.sections) ? step.sections : [];
      const sections: SequenceSection[] = sectionsIn.map((section) => {
        const row = (section ?? {}) as Record<string, unknown>;
        return makeSection({
          id: safeId(row.id) || undefined,
          label: str(row.label),
          steps: normalizeSteps(row.steps, known),
        });
      });
      steps.push(
        makeFragment({
          id: safeId(step.id) || undefined,
          frame: oneOf(step.frame, FRAGMENT_KINDS, "alt"),
          label: str(step.label),
          sections: sections.length ? sections : [makeSection()],
        }),
      );
    } else {
      const from = safeId(step.from);
      const to = safeId(step.to);
      if (!known.has(from) || !known.has(to)) continue;
      steps.push(
        makeMessage({
          id: safeId(step.id) || undefined,
          from,
          to,
          label: str(step.label),
          arrow: oneOf(step.arrow, MESSAGE_KINDS, "sync"),
          activate: bool(step.activate, false),
          deactivate: bool(step.deactivate, false),
        }),
      );
    }
  }
  return steps;
}

export function normalizeSequence(raw: unknown): SequenceDiagram {
  // A damaged field comes back empty rather than as the starter one:
  // a normaliser reports what was there, it does not invent content.
  if (!raw || typeof raw !== "object") return blankSequence();
  const input = raw as Record<string, unknown>;
  const actorsIn = Array.isArray(input.actors) ? input.actors : [];
  const actors = actorsIn.map((entry) => {
    const actor = (entry ?? {}) as Record<string, unknown>;
    return makeActor({
      id: safeId(actor.id) || undefined,
      name: str(actor.name, "Participant"),
      kind: oneOf(actor.kind, ACTOR_KINDS, "participant"),
      color: cssValue(actor.color, "#4f46e5") || "#4f46e5",
    });
  });
  const known = new Set(actors.map((actor) => actor.id));
  return {
    actors,
    steps: normalizeSteps(input.steps, known),
    spacing: Math.max(90, Math.min(420, Math.round(num(input.spacing, 170)))),
    activations: bool(input.activations, true),
    numbered: bool(input.numbered, false),
    background: cssValue(input.background, "#ffffff") || "#ffffff",
  };
}

/** Kinds Noter no longer has: their blocks are left out. */
const RETIRED_KINDS: ReadonlySet<string> = new Set(["analytics"]);

/** A block nothing here can read: as read, deep-copied, only an id made if it had none. */
function keptAsRead(block: Record<string, unknown>, id: string): Block {
  const copy = JSON.parse(JSON.stringify(block)) as Record<string, unknown>;
  if (copy.id !== id) copy.id = id;
  return copy as unknown as Block;
}

function normalizeBlock(raw: unknown): Block | null {
  if (!raw || typeof raw !== "object") return null;
  const block = raw as Record<string, unknown>;
  const id = safeId(block.id) || newId("b");

  switch (block.kind) {
    case "heading":
      return {
        kind: "heading",
        id,
        level: ([1, 2, 3] as const).includes(num(block.level, 2) as 1 | 2 | 3)
          ? (num(block.level, 2) as 1 | 2 | 3)
          : 2,
        html: sanitizeHtml(str(block.html)),
      };
    case "paragraph":
      return { kind: "paragraph", id, html: sanitizeHtml(str(block.html)) };
    case "list": {
      const itemsIn = Array.isArray(block.items) ? block.items : [];
      const items = itemsIn.map(normalizeListItem);
      return {
        kind: "list",
        id,
        style: oneOf(block.style, LIST_STYLES, "bullet"),
        items: items.length ? items : [normalizeListItem({})],
      };
    }
    case "table": {
      const rowsIn = Array.isArray(block.rows) ? block.rows : [];
      const columns = Math.max(
        1,
        ...rowsIn.map((row) => {
          const cells = (row as Record<string, unknown>)?.cells;
          return Array.isArray(cells) ? cells.length : 1;
        }),
      );
      const rows = rowsIn.map((row) => normalizeRow(row, columns));
      return {
        kind: "table",
        id,
        header: bool(block.header, true),
        style: oneOf(block.style, TABLE_STYLES, "grid"),
        rows: rows.length ? rows : [normalizeRow({}, columns)],
      };
    }
    case "quote":
      return { kind: "quote", id, html: sanitizeHtml(str(block.html)), cite: str(block.cite) };
    case "code": {
      const language = str(block.language);
      const svg = isDiagramCode(language) ? sanitizeCanvasSvg(block.svg) : "";
      return {
        kind: "code",
        id,
        text: str(block.text),
        language,
        // A diagram block's (Mermaid, PlantUML, C4) cached picture and its source toggle (mdinput.ts).
        ...(svg ? { svg } : {}),
        ...(isDiagramCode(language) && block.hideSource === true ? { hideSource: true } : {}),
      };
    }
    case "divider":
      return { kind: "divider", id };
    case "diagram":
      return {
        kind: "diagram",
        id,
        caption: str(block.caption),
        diagram: normalizeDiagram(block.diagram),
      };
    case "image":
      return {
        kind: "image",
        id,
        src: imageSource(str(block.src)),
        alt: str(block.alt),
        caption: str(block.caption),
        width: Math.max(10, Math.min(100, Math.round(num(block.width, 100)))),
        align: oneOf(block.align, ["left", "center", "right"] as const, "center"),
        radius: Math.max(0, Math.min(48, Math.round(num(block.radius, 6)))),
        border: bool(block.border, false),
      };
    case "sequence":
      return {
        kind: "sequence",
        id,
        caption: str(block.caption),
        sequence: normalizeSequence(block.sequence),
      };
    case "cover": {
      const fieldsIn = Array.isArray(block.fields) ? block.fields : [];
      return {
        kind: "cover",
        id,
        title: sanitizeHtml(str(block.title)),
        subtitle: str(block.subtitle),
        stripe: cssValue(block.stripe, "#222222"),
        fields: fieldsIn.map((field) => {
          const entry = (field ?? {}) as Record<string, unknown>;
          return {
            id: safeId(entry.id) || newId("cf"),
            label: str(entry.label),
            value: str(entry.value),
          };
        }),
      };
    }
    case "contents": {
      const entriesIn = Array.isArray(block.entries) ? block.entries : [];
      return {
        kind: "contents",
        id,
        title: str(block.title, "Contents"),
        auto: bool(block.auto, true),
        depth: Math.max(1, Math.min(4, Math.round(num(block.depth, 2)))),
        entries: entriesIn.map((entry) => {
          const row = (entry ?? {}) as Record<string, unknown>;
          return {
            id: safeId(row.id) || newId("ce"),
            number: str(row.number),
            text: str(row.text),
            level: Math.max(0, Math.min(3, Math.round(num(row.level, 0)))),
            page: str(row.page),
            target: safeId(row.target),
          };
        }),
      };
    }
    case "timeline": {
      const columnsIn = Array.isArray(block.columns) ? block.columns : [];
      const columns = columnsIn.map((column) => str(column)).filter(() => true);
      const width = columns.length || 12;
      const rowsIn = Array.isArray(block.rows) ? block.rows : [];
      const marker = block.marker === null || block.marker === undefined ? null : Math.round(num(block.marker, 0));
      return {
        kind: "timeline",
        id,
        columns: columns.length ? columns : Array.from({ length: 12 }, (_, i) => String(i + 1)),
        marker: marker === null || marker < 0 || marker >= width ? null : marker,
        labelWidth: Math.max(40, Math.round(num(block.labelWidth, 150))),
        rows: rowsIn.map((row) => {
          const entry = (row ?? {}) as Record<string, unknown>;
          const barsIn = Array.isArray(entry.bars) ? entry.bars : [];
          return {
            id: safeId(entry.id) || newId("gr"),
            label: str(entry.label),
            bars: barsIn.map((bar) => {
              const item = (bar ?? {}) as Record<string, unknown>;
              const from = Math.max(0, Math.min(width - 1, Math.round(num(item.from, 0))));
              return {
                id: safeId(item.id) || newId("bar"),
                label: str(item.label),
                from,
                to: Math.max(from, Math.min(width - 1, Math.round(num(item.to, from)))),
                color: cssValue(item.color, "#54c6f9") || "#54c6f9",
              };
            }),
          };
        }),
      };
    }
    case "embed":
      return normalizeEmbed(block, id);
    case "base":
      return normalizeBase(block, id);
    case "board":
      return normalizeBoard(block, id);
    // The scene is Excalidraw's own JSON: see shared/canvas.ts.
    case "canvas":
      return {
        kind: "canvas",
        id,
        caption: str(block.caption),
        scene: normalizeCanvasScene(block.scene),
        svg: sanitizeCanvasSvg(block.svg),
      };
    // Which pages are checked against the note once every page is read (`pruneGraphs`).
    case "graph":
      return {
        kind: "graph",
        id,
        pageIds: Array.isArray(block.pageIds)
          ? [...new Set(block.pageIds.map(safeId).filter(Boolean))]
          : null,
        mode: oneOf(block.mode, GRAPH_MODES, "links"),
        caption: str(block.caption),
      };
    // A plugin's block is kept whole, plugin or no plugin: its data is the
    // plugin's business (shared/pluginblocks.ts). The Rust reader does the same.
    case "plugin":
      return { kind: "plugin", id, type: str(block.type), data: jsonValue(block.data ?? null), text: str(block.text) };
    // A block of a plugin's own top-level kind (the planner's "project"):
    // read by its plugin when it is on. Kept exactly as it was read when it
    // is off, and so is a kind this version does not know (a newer Noter's),
    // so saving the note leaves it as it was (pluginblocks.ts).
    default: {
      const kind = str(block.kind);
      if (!kind || RETIRED_KINDS.has(kind)) return null;
      return kindFormat(kind)?.normalize?.(block, id) ?? keptAsRead(block, id);
    }
  }
}

function normalizePage(raw: unknown, fallbackTitle: string): DocPage {
  const page = (raw ?? {}) as Record<string, unknown>;
  const blocksIn = Array.isArray(page.blocks) ? page.blocks : [];
  const blocks = blocksIn.map(normalizeBlock).filter((block): block is Block => block !== null);
  const role = oneOf(page.role, PAGE_ROLES, "content");
  // Comments only where a page has some (added on a base board's card).
  const comments = normalizeComments(page.comments);
  // Review threads (shared/comments.ts), likewise only where there are some.
  const threads = normalizeThreads(page.threads);
  for (const thread of threads) {
    thread.anchor.blockId = safeId(thread.anchor.blockId);
    for (const comment of thread.comments) comment.id = safeId(comment.id);
  }
  return {
    ...(comments.length ? { comments } : {}),
    ...(threads.length ? { threads } : {}),
    id: safeId(page.id) || newId("pg"),
    title: str(page.title, fallbackTitle) || fallbackTitle,
    // Notes written before pages had a role showed every title, and
    // that is still the sensible default for a body page.
    showTitle: bool(page.showTitle, role === "content"),
    role,
    orientation: oneOf(page.orientation, ["portrait", "landscape"] as const, "portrait"),
    // Older notes have no tree: every page is at the top. The outline
    // itself is repaired once all pages are read (`normalizeLevels`).
    level: Math.max(0, Math.round(num(page.level, 0))),
    folderKind: str(page.folderKind).trim().slice(0, 40),
    properties: normalizeProperties(page.properties),
    blocks: blocks.length ? blocks : [paragraph()],
  };
}

/**
 * Drops from every graph block the page ids that name no page of the
 * note (pages deleted, or a block pasted in from another note). A graph
 * of every page (`null`) is left as it is.
 */
export function pruneGraphs(pages: DocPage[]): DocPage[] {
  const known = new Set(pages.map((page) => page.id));
  for (const page of pages) {
    for (const block of page.blocks) {
      if (block.kind === "graph" && block.pageIds) block.pageIds = block.pageIds.filter((id) => known.has(id));
    }
  }
  return pages;
}

function normalizeMargins(raw: unknown, fallback: Margins): Margins {
  const margin = (raw ?? {}) as Record<string, unknown>;
  return {
    top: num(margin.top, fallback.top),
    right: num(margin.right, fallback.right),
    bottom: num(margin.bottom, fallback.bottom),
    left: num(margin.left, fallback.left),
  };
}

function normalizePrint(raw: unknown): PrintSetup {
  const fallback = defaultPrint();
  const setup = (raw ?? {}) as Record<string, unknown>;
  return {
    size: oneOf(setup.size, PAGE_SIZES, fallback.size),
    margin: normalizeMargins(setup.margin, fallback.margin),
    headerLeft: str(setup.headerLeft),
    headerRight: str(setup.headerRight),
    pageNumbers: bool(setup.pageNumbers, true),
    fontFamily: cssValue(setup.fontFamily, fallback.fontFamily) || fallback.fontFamily,
    fontSize: Math.max(6, Math.min(24, num(setup.fontSize, fallback.fontSize))),
    accent: cssValue(setup.accent, fallback.accent) || fallback.accent,
    ink: cssValue(setup.ink, fallback.ink) || fallback.ink,
  };
}

export function normalizeDoc(raw: unknown): NoterDoc | null {
  if (!raw || typeof raw !== "object") return null;
  const input = repaired(raw as Record<string, unknown>);
  const title = str(input.title, "Untitled note") || "Untitled note";

  // Version 1: one canvas, no pages. The drawing becomes a diagram block.
  if (!Array.isArray(input.pages)) {
    if (!Array.isArray(input.elements)) return null;
    const doc = emptyDoc(title);
    const diagram = normalizeDiagram(input);
    doc.pages = [
      newPage(title, [
        {
          kind: "diagram",
          id: newId("dg"),
          caption: "",
          diagram,
        },
      ]),
    ];
    return doc;
  }

  const pages = input.pages.map((page, index) => normalizePage(page, `Page ${index + 1}`));
  return {
    version: DOC_VERSION,
    title,
    print: normalizePrint(input.print),
    pages: pages.length ? pruneGraphs(normalizeLevels(pages)) : [newPage("Page 1")],
  };
}

/* ------------------------------------------------------------------ *
 * Side exports
 * ------------------------------------------------------------------ */

/** One diagram as a standalone .svg, or the first one in the document. */
/**
 * One drawing on its own. Sequences count: they are drawn by a
 * different function but they end up as the same kind of file.
 */
export function toSvg(doc: NoterDoc, blockId?: string): string {
  for (const page of doc.pages) {
    for (const block of page.blocks) {
      if (block.kind === "diagram" && (!blockId || block.id === blockId)) {
        return renderDiagram(block.diagram);
      }
      if (block.kind === "sequence" && (!blockId || block.id === blockId)) {
        return renderSequence(block.sequence);
      }
      // A plugin's block (a plan) only when asked for by name: "the first drawing" means a diagram.
      if (blockId && block.id === blockId && isPluginKind(block)) {
        const svg = kindFormat(block.kind)?.svg;
        if (svg) return svg(block);
      }
    }
  }
  return renderDiagram(emptyDiagram());
}

export function toJson(doc: NoterDoc): string {
  return JSON.stringify(doc, withoutPrinted, 2);
}

export function isNoterFile(name: string): boolean {
  return /\.noter\.html$/i.test(name) || /\.noter\.json$/i.test(name);
}
