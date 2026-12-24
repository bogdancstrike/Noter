/**
 * How plans read, print and export, DOM-free: everything the note
 * reader, the saved file, Markdown, Word, the side exports and the file
 * readers ask of a plan, registered while the planner plugin is on
 * (index.ts; `installPlanFormats` for tests). Without it a plan is kept as it was read and
 * prints as a placeholder (shared/pluginblocks.ts).
 */
import {
  registerExportFormat,
  registerNoteFormat,
  registerRecipe,
  registerTextOpener,
  type ExportFormatSpec,
  type NoteFormatSpec,
  type RecipeBuilder,
  type TextOpenerSpec,
} from "../../shared/docformats";
import { MSPDI_NAME_TOKEN } from "../../shared/exportrender";
import { registerKindFormat, type KindBlockFormat } from "../../shared/pluginblocks";
import { escapeHtml } from "../../shared/richtext";
import type { Block, ProjectBlock } from "../../shared/types";
import { ganttPages, projectRasterId, renderGantt } from "./gantt";
import { looksLikeMspdi, projectFromMspdi, toMspdi } from "./mspdi";
import { normalizeProjectBlock } from "./normalize";
import { dateNotice, stoppedText } from "./limits";
import { pickProject, plansOf, projectDoc } from "./planblock";
import { projectXlsxEntries } from "./planxlsx";
import { formatDate, formatPredecessors, formatResources, outline, projectFromCsv, projectFromRows, projectStats, projectToCsv, renameProject, schedule } from "./project";

/** Rows per printed run, which the sheet's shape decides. */
const PLAN_ROWS: Record<"portrait" | "landscape", number> = { landscape: 26, portrait: 40 };

/**
 * The same chart the planner draws, a page-sized run of rows at a time:
 * a plan of sixty tasks scaled onto one sheet would be unreadable. Each
 * run repeats the dates across the top and is kept whole.
 */
export function planHtml(block: ProjectBlock, orientation: "portrait" | "landscape"): string {
  const project = block.project;
  const { stopped } = schedule(project, false);
  const stats = projectStats(project);
  const runs = ganttPages(project, PLAN_ROWS[orientation], { first: PLAN_ROWS[orientation] - 7 });
  const charts = runs
    .map(([from, to]) => `<div class="noter-plan__run">${renderGantt(project, { rows: [from, to] }).svg}</div>`)
    .join("");
  const facts =
    `<p class="noter-plan__facts">${escapeHtml(project.name)} · ${stats.tasks} tasks · ` +
    `${escapeHtml(stats.start)} → ${escapeHtml(stats.finish)} · ${stats.workdays} working days` +
    (stats.percent ? ` · ${stats.percent}% complete` : "") +
    (stopped.length ? ` · ${escapeHtml(stoppedText(stopped.length))}` : "") +
    `</p>`;
  return (
    `<figure class="noter-figure noter-plan" id="${escapeHtml(block.id)}">` +
    facts +
    charts +
    (block.caption ? `<figcaption>${escapeHtml(block.caption)}</figcaption>` : "") +
    `</figure>`
  );
}

/** The chart runs Word shows, as the PDF prints them: each a picture rasterised in the view. */
function planPictures(block: ProjectBlock): { id: string; svg: string }[] {
  return ganttPages(block.project, 26).map(([from, to], run) => ({ id: projectRasterId(block.id, run), svg: renderGantt(block.project, { rows: [from, to] }).svg }));
}

const plan = (block: Block): ProjectBlock => block as ProjectBlock;

/** The "project" kind's format: the reader, print, Markdown, Word, pictures, copies. */
export const PLAN_FORMAT: KindBlockFormat = {
  type: "project",
  label: "Project plan",
  normalize: (raw, id) => normalizeProjectBlock(raw, id),
  text: (block) => plan(block).caption || plan(block).project.name,
  html: (block, page) => planHtml(plan(block), page.orientation),
  markdown(block, md) {
    const { project, caption } = plan(block);
    const name = caption || project.name || "Project plan";
    const rows = project.tasks.map((task) => [`${"&nbsp;".repeat(task.level * 2)}${md.cell(task.name)}`, task.start, task.finish, `${task.duration}d`, `${task.percent}%`]);
    return `${md.drawing(renderGantt(project, { folding: false }).svg, name)}\n\n${md.table(["Task", "Start", "Finish", "Duration", "Done"], rows)}`;
  },
  /**
   * A plan in Word: the chart as pictures, a page-sized run of rows each,
   * the same runs the PDF prints, then the task list as a real table that
   * can be edited and sorted in Word.
   */
  docx(block, word) {
    const { id, project, caption } = plan(block);
    const charts = planPictures(plan(block))
      .map((picture) => word.figure(picture.id, picture.svg, ""))
      .join("");
    const out = outline(project.tasks);
    const indent = (level: number) => "\u00a0\u00a0\u00a0".repeat(Math.max(0, level - 1));
    const escape = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const rows = [
      ["ID", "WBS", "Task", "Duration", "Start", "Finish", "Predecessors", "Resources", "%"],
      ...project.tasks.map((task, i) => [
        String(i + 1),
        out.wbs[i]!,
        `${indent(task.level)}${out.summary[i] ? `<b>${escape(task.name)}</b>` : escape(task.name)}`,
        `${task.milestone ? 0 : task.duration}d`,
        formatDate(task.start),
        formatDate(task.finish),
        formatPredecessors(project, task),
        escape(formatResources(project, task)),
        `${task.percent}%`,
      ]),
    ];
    return charts + word.table(rows, { header: true, id: `${id}-tasks` }) + (caption ? word.paragraph(caption, { italic: true }) : "");
  },
  pictures: (block) => planPictures(plan(block)),
  svg: (block) => renderGantt(plan(block).project, { folding: false }).svg,
  renew: (block) => renameProject(plan(block).project),
};

/** The side exports of a plan (File › Export, the planner's Export): MS Project XML, Excel, CSV. */
export const PLAN_EXPORTS: ExportFormatSpec[] = [
  {
    id: "mspdi",
    label: "MS Project XML",
    extension: ".xml",
    render: (doc, target) => ({ mspdi: toMspdi(pickProject(doc, target).project, MSPDI_NAME_TOKEN) }),
  },
  {
    id: "xlsx",
    label: "Excel workbook",
    extension: ".xlsx",
    render: (doc, target) => ({ entries: projectXlsxEntries(pickProject(doc, target).project) }),
  },
  {
    id: "csv",
    label: "CSV task list",
    extension: ".csv",
    render: (doc, target) => ({ text: `\uFEFF${projectToCsv(pickProject(doc, target).project)}` }),
  },
];

/** A note saved as MS Project XML: its (first) plan, nothing else. */
export const PLAN_NOTE_FORMAT: NoteFormatSpec = {
  id: "mspdi",
  label: "MS Project XML",
  extension: ".xml",
  hint: "opens in Microsoft Project",
  available: (doc) => plansOf(doc).length > 0,
  write(doc) {
    try {
      return { xml: toMspdi(pickProject(doc).project, MSPDI_NAME_TOKEN) };
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  },
  /** MS Project XML holds one plan and nothing else, so a note with more in it says so. */
  warn(doc) {
    const blocks = doc.pages.flatMap((page) => page.blocks);
    const plans = blocks.filter((block) => block.kind === "project").length;
    const other = blocks.filter((block) => block.kind !== "project" && !(block.kind === "paragraph" && !block.html.trim())).length;
    if (plans > 1) return "MS Project XML holds one plan: the first one is written. Save as a note to keep the rest.";
    if (other) return "Only the plan goes into the MS Project XML. Save as a note to keep the rest of the page.";
    return null;
  },
};

/** What the back end sends for a project file it read (an Excel task list, a CSV, MS Project XML), as a note. */
export const PLAN_RECIPES: [string, RecipeBuilder][] = [
  ["rows", (recipe) => projectDoc(projectFromRows(recipe.rows as string[][], recipe.name, recipe.levels as number[] | undefined))],
  ["csvPlan", (recipe) => projectDoc(projectFromCsv(String(recipe.text), recipe.name))],
  ["mspdi", (recipe) => projectDoc(projectFromMspdi(String(recipe.xml), recipe.name))],
];

/** A plan dropped on the window as text: MS Project XML, or a CSV task list. */
export const PLAN_TEXT_OPENER: TextOpenerSpec = {
  test: (name, text) => (/\.xml$/i.test(name) && looksLikeMspdi(text)) || /\.csv$/i.test(name),
  open(text, name) {
    const stem = name.replace(/\.[^.]+$/, "");
    const xml = /\.xml$/i.test(name);
    const project = xml ? projectFromMspdi(text, stem) : projectFromCsv(text, stem);
    const message = xml ? `Opened ${name}. Save to give it a home.` : `Read ${name} as a plan. Save to keep it.`;
    return { doc: projectDoc(project), format: xml ? "mspdi" : "noter", message: [message, dateNotice(project)].filter(Boolean).join(" ") };
  },
};

/**
 * Everything plans need outside the editor, registered straight into the
 * shared registries: for tests and headless use (the plugin registers
 * the same through its API, index.ts). Returns the undo. Counted: test
 * files share the registries, so they stay until the last one lets go.
 */
let installs = 0;
let uninstall: (() => void) | null = null;

export function installPlanFormats(): () => void {
  installs += 1;
  if (installs === 1) {
    const undo = [
      registerKindFormat(PLAN_FORMAT),
      ...PLAN_EXPORTS.map((spec) => registerExportFormat(spec)),
      registerNoteFormat(PLAN_NOTE_FORMAT),
      registerTextOpener(PLAN_TEXT_OPENER),
      ...PLAN_RECIPES.map(([kind, build]) => registerRecipe(kind, build, "Project planner")),
    ];
    uninstall = () => {
      for (const step of undo.reverse()) step();
    };
  }
  let done = false;
  return () => {
    if (done) return;
    done = true;
    installs -= 1;
    if (installs === 0) {
      uninstall?.();
      uninstall = null;
    }
  };
}
