/**
 * How plans read, print and export, DOM-free: everything the note
 * reader, the saved file, Markdown, Word, the side exports and the file
 * readers ask of a plan, registered while the planner plugin is on
 * (`registerPlanFormats`). Without it a plan is kept as it was read and
 * prints as a placeholder (shared/pluginblocks.ts).
 */
import { registerExportFormat, registerNoteFormat, registerRecipe } from "../../shared/docformats";
import { MSPDI_NAME_TOKEN } from "../../shared/exportrender";
import { registerKindFormat, type KindBlockFormat } from "../../shared/pluginblocks";
import { escapeHtml } from "../../shared/richtext";
import type { Block, ProjectBlock } from "../../shared/types";
import { ganttPages, projectRasterId, renderGantt } from "./gantt";
import { projectFromMspdi, toMspdi } from "./mspdi";
import { normalizeProjectBlock } from "./normalize";
import { pickProject, projectDoc } from "./planblock";
import { projectXlsxEntries } from "./planxlsx";
import { formatDate, formatPredecessors, formatResources, outline, projectFromCsv, projectFromRows, projectStats, projectToCsv, renameProject } from "./project";

/** Rows per printed run, which the sheet's shape decides. */
const PLAN_ROWS: Record<"portrait" | "landscape", number> = { landscape: 26, portrait: 40 };

/**
 * The same chart the planner draws, a page-sized run of rows at a time:
 * a plan of sixty tasks scaled onto one sheet would be unreadable. Each
 * run repeats the dates across the top and is kept whole.
 */
export function planHtml(block: ProjectBlock, orientation: "portrait" | "landscape"): string {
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

/**
 * Registers everything plans need outside the editor: the block's
 * format, the side exports (MS Project XML, Excel, CSV), saving a note
 * as MS Project XML, and the readers of project files. Returns the undo.
 */
export function registerPlanFormats(): () => void {
  const undo = [
    registerKindFormat(PLAN_FORMAT),
    registerExportFormat({
      id: "mspdi",
      label: "MS Project XML",
      extension: ".xml",
      render: (doc, target) => ({ mspdi: toMspdi(pickProject(doc, target).project, MSPDI_NAME_TOKEN) }),
    }),
    registerExportFormat({
      id: "xlsx",
      label: "Excel workbook",
      extension: ".xlsx",
      render: (doc, target) => ({ entries: projectXlsxEntries(pickProject(doc, target).project) }),
    }),
    registerExportFormat({
      id: "csv",
      label: "CSV task list",
      extension: ".csv",
      render: (doc, target) => ({ text: `\uFEFF${projectToCsv(pickProject(doc, target).project)}` }),
    }),
    registerNoteFormat({
      id: "mspdi",
      label: "MS Project XML",
      extension: ".xml",
      write(doc) {
        try {
          return { xml: toMspdi(pickProject(doc).project, MSPDI_NAME_TOKEN) };
        } catch (error) {
          return { error: error instanceof Error ? error.message : String(error) };
        }
      },
    }),
    registerRecipe("rows", (recipe) => projectDoc(projectFromRows(recipe.rows as string[][], recipe.name, recipe.levels as number[] | undefined)), "Project planner"),
    registerRecipe("csvPlan", (recipe) => projectDoc(projectFromCsv(String(recipe.text), recipe.name)), "Project planner"),
    registerRecipe("mspdi", (recipe) => projectDoc(projectFromMspdi(String(recipe.xml), recipe.name)), "Project planner"),
  ];
  return () => {
    for (const step of undo.reverse()) step();
  };
}
