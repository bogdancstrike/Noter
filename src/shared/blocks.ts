import { pluginBlockHtml } from "./pluginblocks";
import { canvasMarkup, sanitizeCanvasSvg, svgDataUri } from "./canvas";
import { DIAGRAM_LANGUAGE_LABEL, diagramLanguage } from "./mdinput";
import { fieldLabel, runBase } from "./bases";
import { embedTitle, pageTrail, resolveEmbed, type EmbedResolution } from "./embeds";
import { ganttPages, renderGantt } from "../plugins/planner/gantt";
import { projectStats } from "../plugins/planner/project";
import { renderDiagram } from "./render";
import { escapeHtml, sanitizeHtml } from "./richtext";
import { highlightCodeHtml } from "./codehighlight";
import { renderSequence } from "./sequence";
import { graphSvg } from "./graphsvg";
import { cardDone, columnCards, subtaskProgress } from "./kanban";
import type {
  BaseBlock,
  Block,
  BoardBlock,
  ContentsBlock,
  GraphBlock,
  EmbedBlock,
  CoverBlock,
  DocPage,
  ImageBlock,
  ListBlock,
  ListItem,
  NoterDoc,
  Orientation,
  ProjectBlock,
  TableBlock,
  TimelineBlock,
} from "./types";

/**
 * Blocks as HTML, for the file a note saves to.
 *
 * The app draws its own DOM while editing; this is the quieter version
 * that goes in the file: semantic tags, no editing hooks, and the same
 * SVG the canvas was showing.
 */

function inline(html: string): string {
  return sanitizeHtml(html) || "";
}

/* ------------------------------------------------------------------ *
 * Lists
 *
 * Items carry an indent rather than nesting, because that is what an
 * editor can move around with Tab. Saving turns the indents back into
 * proper nested lists.
 * ------------------------------------------------------------------ */

function listMarkup(block: ListBlock): string {
  const tag = block.style === "ordered" ? "ol" : "ul";
  const className =
    block.style === "todo" ? ' class="noter-todo"' : block.style === "plain" ? ' class="noter-plain"' : "";
  const out: string[] = [];
  let depth = 0;

  // The id names the outermost list only (a nested one opens while depth is still 0, so it cannot go by depth).
  let named = false;
  const openList = () => {
    out.push(`<${tag}${depth === 0 ? className : ""}${named ? "" : ` id="${block.id}"`}>`);
    named = true;
  };
  const closeList = () => out.push(`</${tag}>`);

  const itemMarkup = (item: ListItem): string => {
    if (block.style !== "todo") return `<li>${inline(item.html)}</li>`;
    return (
      `<li class="${item.done ? "done" : ""}">` +
      `<span class="noter-tick" aria-hidden="true">${item.done ? "✓" : ""}</span>` +
      `<span>${inline(item.html)}</span></li>`
    );
  };

  openList();
  for (const item of block.items) {
    const indent = Math.max(0, Math.min(3, item.indent));
    while (indent > depth) {
      openList();
      depth += 1;
    }
    while (indent < depth) {
      closeList();
      depth -= 1;
    }
    out.push(itemMarkup(item));
  }
  while (depth > 0) {
    closeList();
    depth -= 1;
  }
  closeList();
  return out.join("");
}

/* ------------------------------------------------------------------ *
 * Tables
 * ------------------------------------------------------------------ */

function tableMarkup(block: TableBlock): string {
  const [first, ...rest] = block.rows;
  const body = block.header ? rest : block.rows;
  const head =
    block.header && first
      ? `<thead><tr>${first.cells.map((cell) => `<th>${inline(cell.html)}</th>`).join("")}</tr></thead>`
      : "";
  const rows = body
    .map((row) => `<tr>${row.cells.map((cell) => `<td>${inline(cell.html)}</td>`).join("")}</tr>`)
    .join("");
  return (
    `<div class="noter-table noter-table--${block.style}" id="${block.id}">` +
    `<table>${head}<tbody>${rows}</tbody></table></div>`
  );
}

/* ------------------------------------------------------------------ *
 * Front matter
 * ------------------------------------------------------------------ */

function coverMarkup(block: CoverBlock): string {
  const stripe = block.stripe
    ? `<div class="noter-cover__stripe" style="background:${escapeHtml(block.stripe)}"></div>`
    : "";
  const fields = block.fields
    .filter((field) => field.label || field.value)
    .map(
      (field) =>
        `<span><strong>${escapeHtml(field.label)}</strong><br />${escapeHtml(field.value)}</span>`,
    )
    .join("");
  return (
    `<div class="noter-cover" id="${block.id}">${stripe}` +
    `<div class="noter-cover__body">` +
    `<h1>${inline(block.title)}</h1>` +
    (block.subtitle ? `<p class="noter-cover__subtitle">${escapeHtml(block.subtitle)}</p>` : "") +
    (fields ? `<div class="noter-cover__meta">${fields}</div>` : "") +
    `</div></div>`
  );
}

/**
 * A contents list. An entry with no page number of its own asks the
 * printer for one — `target-counter` fills it in from wherever the
 * anchor lands, which is the only way to be right about it.
 */
function contentsMarkupBlock(block: ContentsBlock): string {
  const rows = block.entries
    .map((entry) => {
      const inner =
        `<span class="noter-toc__num">${escapeHtml(entry.number)}</span>` +
        `<span class="noter-toc__title">${escapeHtml(entry.text)}</span>` +
        (entry.page ? `<span class="noter-toc__page">${escapeHtml(entry.page)}</span>` : "");
      const className = `noter-toc__entry${entry.page ? "" : " noter-toc__entry--auto"}`;
      const body = entry.target
        ? `<a class="${className}" href="#${escapeHtml(entry.target)}">${inner}</a>`
        : `<span class="${className}">${inner}</span>`;
      return `<li class="lvl${Math.max(0, Math.min(3, entry.level))}">${body}</li>`;
    })
    .join("");
  return (
    `<nav class="noter-toc" id="${block.id}">` +
    (block.title ? `<h1 class="noter-toc__heading">${escapeHtml(block.title)}</h1>` : "") +
    `<ol>${rows}</ol></nav>`
  );
}

/* ------------------------------------------------------------------ *
 * Timelines
 *
 * A grid: one column per period, one row per stream. Bars are placed
 * by grid line, so a bar is always exactly as wide as the periods it
 * covers, whatever the page is.
 * ------------------------------------------------------------------ */

function timelineMarkup(block: TimelineBlock): string {
  const columns = block.columns.length;
  if (!columns) return "";
  const head =
    `<div class="noter-gantt__row noter-gantt__row--head">` +
    `<div class="noter-gantt__label"></div>` +
    block.columns.map((column) => `<span>${escapeHtml(column)}</span>`).join("") +
    `</div>`;
  const lines =
    `<div class="noter-gantt__row noter-gantt__row--lines" aria-hidden="true">` +
    `<span></span>` +
    Array.from({ length: columns }, (_, index) =>
      index === block.marker ? `<span class="marker"></span>` : `<span></span>`,
    ).join("") +
    `</div>`;
  const rows = block.rows
    .map((row) => {
      const bars = row.bars
        .map((bar) => {
          const from = Math.max(0, Math.min(columns - 1, bar.from));
          const to = Math.max(from, Math.min(columns - 1, bar.to));
          return (
            `<li style="grid-column:${from + 1}/${to + 2};background:${escapeHtml(bar.color)}">` +
            `${escapeHtml(bar.label)}</li>`
          );
        })
        .join("");
      return (
        `<div class="noter-gantt__row">` +
        `<div class="noter-gantt__label">${escapeHtml(row.label)}</div>` +
        `<ul class="noter-gantt__bars">${bars}</ul></div>`
      );
    })
    .join("");
  return (
    `<div class="noter-gantt" id="${block.id}" ` +
    `style="--gantt-cols:${columns};--gantt-label:${Math.round(block.labelWidth)}px">` +
    head +
    lines +
    rows +
    `</div>`
  );
}

/* ------------------------------------------------------------------ *
 * Project plans
 *
 * The same chart the planner draws, a page-sized run of rows at a time:
 * a plan of sixty tasks scaled onto one sheet would be unreadable. Each
 * run repeats the dates across the top and is kept whole.
 * ------------------------------------------------------------------ */

/** Rows per printed run, which the sheet's shape decides. */
const PLAN_ROWS: Record<Orientation, number> = { landscape: 26, portrait: 40 };

function projectMarkup(block: ProjectBlock, orientation: Orientation): string {
  const project = block.project;
  const stats = projectStats(project);
  const runs = ganttPages(project, PLAN_ROWS[orientation], { first: PLAN_ROWS[orientation] - 7 });
  const charts = runs
    .map(([from, to]) => `<div class="noter-plan__run">${renderGantt(project, { rows: [from, to] }).svg}</div>`)
    .join("");
  const facts =
    `<p class="noter-plan__facts">${escapeHtml(project.name)} · ${stats.tasks} tasks · ` +
    `${escapeHtml(stats.start)} → ${escapeHtml(stats.finish)} · ${stats.workdays} working days` +
    (stats.percent ? ` · ${stats.percent}% complete` : "") +
    `</p>`;
  return (
    `<figure class="noter-figure noter-plan" id="${block.id}">` +
    facts +
    charts +
    (block.caption ? `<figcaption>${escapeHtml(block.caption)}</figcaption>` : "") +
    `</figure>`
  );
}

/* ------------------------------------------------------------------ *
 * Pictures
 *
 * The source is a data URI, so the picture is already in the file; the
 * width is a percentage of the text column, which is the only measure
 * that means the same thing on screen and on paper.
 * ------------------------------------------------------------------ */

function imageMarkup(block: ImageBlock): string {
  if (!block.src) return "";
  const classes = [
    "noter-image",
    `noter-image--${block.align}`,
    block.border ? "noter-image--framed" : "",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    `<figure class="${classes}" id="${block.id}" style="--pic-width:${Math.round(block.width)}%">` +
    `<img src="${escapeHtml(block.src)}" alt="${escapeHtml(block.alt)}" ` +
    `style="border-radius:${Math.round(block.radius)}px" />` +
    (block.caption ? `<figcaption>${escapeHtml(block.caption)}</figcaption>` : "") +
    `</figure>`
  );
}

/* ------------------------------------------------------------------ *
 * Embeds and bases
 *
 * Both show other pages, so both need the note: `MarkupContext` carries
 * it, with the page being drawn and the trail of embeds drawn on the
 * way down (which is how an embed that would show itself is caught).
 * Without a context — a plain-text or HTML copy of a lone block — they
 * fall back to a line saying what they are.
 * ------------------------------------------------------------------ */

export interface MarkupContext {
  doc: NoterDoc;
  /** The page the block sits on. */
  host: DocPage | null;
  /** See `resolveEmbed` in embeds.ts. */
  trail: string[];
}

/** Block ids become `data-embed-of`, so the original keeps the anchor its links and contents name. */
function withoutIds(markup: string, ids: string[]): string {
  let out = markup;
  for (const id of ids) out = out.split(`id="${id}"`).join(`data-embed-of="${id}"`);
  return out;
}

export function embedMarkup(block: EmbedBlock, orientation: Orientation, context?: MarkupContext): string {
  if (!context) return `<p class="noter-embed noter-embed--plain" id="${block.id}">↪ Embedded content</p>`;
  const found = resolveEmbed(context.doc, block, context.trail);
  const title = escapeHtml(embedTitle(context.doc, block));
  const head = (href: string | null) =>
    `<p class="noter-embed__head">` +
    (href ? `<a href="#${escapeHtml(href)}">↪ ${title}</a>` : `↪ ${title}`) +
    `</p>`;
  if (found.status !== "ok") {
    const why =
      found.status === "loop"
        ? "This embed would show itself, so it is not shown."
        : found.status === "too-deep"
          ? "Embedded too deeply to show here."
          : found.status === "unset"
            ? "No page picked to embed."
            : "What this embed showed has been deleted.";
    return (
      `<div class="noter-embed noter-embed--broken" id="${block.id}">` +
      head(null) +
      `<p class="noter-embed__why">${escapeHtml(why)}</p></div>`
    );
  }
  return (
    `<div class="noter-embed" id="${block.id}">` +
    head(found.block ? found.block.id : found.page.id) +
    `<div class="noter-embed__body">${embeddedMarkup(context.doc, found, orientation)}</div></div>`
  );
}

/** What a resolved embed shows, as markup: the editor's embed view draws this too. */
export function embeddedMarkup(
  doc: NoterDoc,
  found: Extract<EmbedResolution, { status: "ok" }>,
  orientation: Orientation,
): string {
  const inner: MarkupContext = { doc, host: found.page, trail: found.trail };
  const body = found.blocks.map((entry) => blockMarkup(entry, orientation, inner)).join("\n");
  return withoutIds(body, found.blocks.map((entry) => entry.id));
}

export function baseMarkup(block: BaseBlock, context?: MarkupContext): string {
  const title = block.title ? `<p class="noter-base__title">${escapeHtml(block.title)}</p>` : "";
  if (!context) return `<div class="noter-base" id="${block.id}">${title || "<p>Base</p>"}</div>`;
  const result = runBase(context.doc, block, { hostPageId: context.host?.id ?? null });
  const head = `<thead><tr>${result.columns.map((column) => `<th>${escapeHtml(column.label)}</th>`).join("")}</tr></thead>`;
  const table = (rows: (typeof result.groups)[number]["rows"]) =>
    `<div class="noter-table noter-table--grid"><table>${head}<tbody>` +
    rows
      .map(
        (row) =>
          `<tr>${row.cells
            .map((cell, index) =>
              result.columns[index]!.key === "title"
                ? `<td><a href="#${escapeHtml(row.pageId)}">${escapeHtml(row.title)}</a></td>`
                : `<td>${escapeHtml(cell)}</td>`,
            )
            .join("")}</tr>`,
      )
      .join("") +
    `</tbody></table></div>`;
  const grouped = !!block.groupBy;
  const body = result.matched
    ? result.groups
        .map(
          (group) =>
            (grouped
              ? `<p class="noter-base__group">${escapeHtml(fieldLabel(block.groupBy!))}: ` +
                `<strong>${escapeHtml(group.label)}</strong> <span>${group.rows.length}</span></p>`
              : "") + table(group.rows),
        )
        .join("")
    : `<p class="noter-base__empty">No pages match.</p>`;
  return `<div class="noter-base" id="${block.id}">${title}${body}</div>`;
}

/* ------------------------------------------------------------------ *
 * Blocks
 * ------------------------------------------------------------------ */

export function blockMarkup(block: Block, orientation: Orientation = "portrait", context?: MarkupContext): string {
  switch (block.kind) {
    case "heading": {
      const tag = `h${Math.min(4, block.level + 1)}`;
      return `<${tag} id="${block.id}">${inline(block.html)}</${tag}>`;
    }
    case "paragraph": {
      const html = inline(block.html);
      return html ? `<p id="${block.id}">${html}</p>` : "";
    }
    case "list":
      return listMarkup(block);
    case "table":
      return tableMarkup(block);
    case "quote":
      return (
        `<blockquote id="${block.id}">${inline(block.html)}` +
        (block.cite ? `<cite>${escapeHtml(block.cite)}</cite>` : "") +
        `</blockquote>`
      );
    case "code":
      // Mermaid, PlantUML, C4: the picture the editor cached (the source rides in the JSON).
      const diagram = diagramLanguage(block.language);
      if (diagram && block.svg) {
        const svg = sanitizeCanvasSvg(block.svg);
        if (svg) {
          return (
            `<figure class="noter-figure noter-canvas-figure" id="${escapeHtml(block.id)}">` +
            `<img class="noter-canvas-img" alt="${DIAGRAM_LANGUAGE_LABEL[diagram]} diagram" src="${svgDataUri(svg)}" /></figure>`
          );
        }
      }
      return (
        `<pre id="${escapeHtml(block.id)}"${block.language ? ` data-lang="${escapeHtml(block.language)}"` : ""}>` +
        `<code>${highlightCodeHtml(block.text, block.language)}</code></pre>`
      );
    case "divider":
      return `<hr />`;
    case "cover":
      return coverMarkup(block);
    case "contents":
      return contentsMarkupBlock(block);
    case "timeline":
      return timelineMarkup(block);
    case "project":
      return projectMarkup(block, orientation);
    case "diagram":
      return (
        `<figure class="noter-figure" id="${block.id}">` +
        `<div class="noter-canvas">${renderDiagram(block.diagram)}</div>` +
        (block.caption ? `<figcaption>${escapeHtml(block.caption)}</figcaption>` : "") +
        `</figure>`
      );
    case "image":
      return imageMarkup(block);
    case "sequence":
      return (
        `<figure class="noter-figure" id="${block.id}">` +
        `<div class="noter-canvas">${renderSequence(block.sequence)}</div>` +
        (block.caption ? `<figcaption>${escapeHtml(block.caption)}</figcaption>` : "") +
        `</figure>`
      );
    case "embed":
      return embedMarkup(block, orientation, context);
    case "base":
      return baseMarkup(block, context);
    case "canvas":
      return canvasMarkup(block);
    case "graph":
      return graphMarkup(block, context);
    case "board":
      return boardMarkup(block);
    // A plugin's block: as its plugin draws it for print, else its words (shared/pluginblocks.ts).
    case "plugin":
      return pluginBlockHtml(block);
  }
}

/**
 * A kanban board on paper: its columns side by side (a fixed table
 * layout, which WeasyPrint keeps across a page better than flex), each
 * a heading with its count over the card titles. A card adds its
 * deadline and subtask progress in small type; a card in the last
 * column is struck through as done.
 */
export function boardMarkup(block: BoardBlock): string {
  const title = block.title ? `<p class="noter-board__title">${escapeHtml(block.title)}</p>` : "";
  const columns = block.columns
    .map((column) => {
      const cards = columnCards(block, column.id);
      const items = cards
        .map((card) => {
          const progress = subtaskProgress(card.subtasks);
          const facts = [card.deadline ? `due ${card.deadline}` : "", progress.total ? `${progress.done}/${progress.total}` : ""]
            .filter(Boolean)
            .join(" · ");
          const name = escapeHtml(card.title || "Untitled task");
          return (
            `<li class="noter-board__card">${cardDone(block, card) ? `<s>${name}</s>` : name}` +
            (facts ? `<span class="noter-board__facts">${escapeHtml(facts)}</span>` : "") +
            `</li>`
          );
        })
        .join("");
      return (
        `<div class="noter-board__col"><p class="noter-board__head">${escapeHtml(column.title)} <span>${cards.length}</span></p>` +
        (items ? `<ul>${items}</ul>` : `<p class="noter-board__none">No cards</p>`) +
        `</div>`
      );
    })
    .join("");
  return `<div class="noter-board" id="${escapeHtml(block.id)}">${title}<div class="noter-board__cols">${columns}</div></div>`;
}

/**
 * A graph block: the same static SVG the editor shows (shared/graphsvg.ts),
 * inline, so its dots stay links to the pages. It is drawn from the
 * note, so without one (a block marked up on its own) only the caption
 * is left.
 */
export function graphMarkup(block: GraphBlock, context?: MarkupContext): string {
  const caption = block.caption ? `<figcaption>${escapeHtml(block.caption)}</figcaption>` : "";
  const picture = context
    ? `<div class="noter-canvas">${graphSvg(context.doc, block.pageIds, block.mode, { title: block.caption })}</div>`
    : `<p>${escapeHtml(block.caption || "Graph")}</p>`;
  return `<figure class="noter-figure noter-graph" id="${escapeHtml(block.id)}">${picture}${caption}</figure>`;
}

/**
 * One page as a printed section.
 *
 * The role decides which named page it lands on, and so what runs along
 * the top of it and whether it is numbered; the orientation picks the
 * sheet it is turned onto. Both are in the class, and the stylesheet
 * does the rest.
 */
export function pageMarkup(page: DocPage, doc?: NoterDoc): string {
  const classes = [
    "noter-sheet",
    `noter-sheet--${page.role}`,
    page.orientation === "landscape" ? "noter-sheet--landscape" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const context: MarkupContext | undefined = doc ? { doc, host: page, trail: pageTrail(page) } : undefined;
  const title =
    page.showTitle && page.title
      ? `<h1 class="noter-sheet__title">${escapeHtml(page.title)}</h1>`
      : "";
  return (
    `<section class="${classes}" id="${page.id}">` +
    title +
    `<div class="noter-sheet__body">${page.blocks.map((block) => blockMarkup(block, page.orientation, context)).join("\n")}</div>` +
    `</section>`
  );
}

export function documentMarkup(doc: NoterDoc): string {
  return doc.pages.map((page) => pageMarkup(page, doc)).join("\n");
}
