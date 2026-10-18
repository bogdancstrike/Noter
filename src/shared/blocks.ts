import { ganttPages, renderGantt } from "./gantt";
import { projectStats } from "./project";
import { renderDiagram } from "./render";
import { escapeHtml, sanitizeHtml } from "./richtext";
import { renderSequence } from "./sequence";
import type {
  Block,
  ContentsBlock,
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

  const openList = () => out.push(`<${tag}${depth === 0 ? className : ""}>`);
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
    `<div class="noter-table noter-table--${block.style}">` +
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
 * Blocks
 * ------------------------------------------------------------------ */

export function blockMarkup(block: Block, orientation: Orientation = "portrait"): string {
  switch (block.kind) {
    case "heading": {
      const tag = `h${Math.min(4, block.level + 1)}`;
      return `<${tag} id="${block.id}">${inline(block.html)}</${tag}>`;
    }
    case "paragraph": {
      const html = inline(block.html);
      return html ? `<p>${html}</p>` : "";
    }
    case "list":
      return listMarkup(block);
    case "table":
      return tableMarkup(block);
    case "quote":
      return (
        `<blockquote>${inline(block.html)}` +
        (block.cite ? `<cite>${escapeHtml(block.cite)}</cite>` : "") +
        `</blockquote>`
      );
    case "code":
      return `<pre><code>${escapeHtml(block.text)}</code></pre>`;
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
  }
}

/**
 * One page as a printed section.
 *
 * The role decides which named page it lands on, and so what runs along
 * the top of it and whether it is numbered; the orientation picks the
 * sheet it is turned onto. Both are in the class, and the stylesheet
 * does the rest.
 */
export function pageMarkup(page: DocPage): string {
  const classes = [
    "noter-sheet",
    `noter-sheet--${page.role}`,
    page.orientation === "landscape" ? "noter-sheet--landscape" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const title =
    page.showTitle && page.title
      ? `<h1 class="noter-sheet__title">${escapeHtml(page.title)}</h1>`
      : "";
  return (
    `<section class="${classes}" id="${page.id}">` +
    title +
    `<div class="noter-sheet__body">${page.blocks.map((block) => blockMarkup(block, page.orientation)).join("\n")}</div>` +
    `</section>`
  );
}

export function documentMarkup(doc: NoterDoc): string {
  return doc.pages.map((page) => pageMarkup(page)).join("\n");
}
