/**
 * The planner's ways in and out, through the plugin API: starting a
 * plan, opening project files (the back end's `openProject`), dropping
 * one on the window, a plan from a file into the note, the side exports
 * and pictures, Reveal on a task, and the Project menu.
 */
import type { PluginMenuItem } from "../../mainview/plugins/api";
import { findBlock } from "../../shared/document";
import type { Block, NoterDoc, ProjectBlock } from "../../shared/types";
import { activeProject, canRedo, canUndo, connected, h, modal, paint, planner, pluginApi, select, state, stillHere, svgToPng, toast } from "./bridge";
import { dateNotice } from "./limits";
import { PLAN_VIEWS, PLAN_VIEW_LABEL, planPicture, type PlanView } from "./pictures";
import { plansOf, projectBlock, projectDoc } from "./planblock";
import { blankProject, starterProject } from "./project";

interface Opened {
  doc?: NoterDoc;
  path?: string | null;
  format?: string;
  message?: string;
  cancelled?: boolean;
}

/** A new plan in a tab of its own, opened straight in the planner: empty (one task to type over), or the worked example. */
export function newPlan(example = false): void {
  const doc = projectDoc(example ? starterProject() : blankProject());
  pluginApi().workspace.openNote(doc);
  const block = doc.pages[0]!.blocks[0]!;
  planner.open(block.id);
  state.plan.selection = [block.kind === "project" ? (block.project.tasks[0]?.id ?? "") : ""].filter(Boolean);
  paint("planner");
  toast(example ? "A new plan from the example. Save it to keep it." : "A new plan. Rename it in the bar, and press Insert to add tasks.", "ok");
}

/**
 * A project file: .mpp and friends, MS Project XML, a CSV task list.
 * With no path the panel asks, filtered to the kinds it can read.
 */
export async function openProjectFile(path?: string): Promise<void> {
  toast("Reading the plan\u2026", "info");
  const result = await pluginApi().backend.request<Opened>("openProject", path ? { path } : {});
  if (result.doc) pluginApi().workspace.openNote(result.doc, { path: result.path ?? null, format: result.format ?? "mspdi", message: result.message ?? "" });
  else if (result.message) toast(result.message, "error");
}

/** The bytes of a dropped file, as base64 (the back end's way to take them). */
async function base64Of(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(binary);
}

/** A plan dropped on the window: it has no path, so its bytes make the trip. */
export async function dropProject(file: File): Promise<void> {
  toast(`Reading ${file.name}\u2026`, "info");
  const result = await pluginApi().backend.request<Opened>("openProject", { bytes: await base64Of(file), name: file.name });
  if (result.doc) pluginApi().workspace.openNote(result.doc, { path: null, format: "mspdi", message: result.message ?? "" });
  else toast(result.message || `Could not read ${file.name}`, "error");
}

/** A plan read from a project file, put into the note at the caret rather than opened as a note of its own. */
export async function insertPlanFromFile(): Promise<void> {
  const result = await stillHere(pluginApi().backend.request<Opened>("openProject", {}));
  if (!result) return toast("Another note came to the front while the file was read, so its plan was not put in. Insert it again.", "error");
  const plan = result.doc?.pages[0]?.blocks.find((block): block is ProjectBlock => block.kind === "project");
  if (!plan) {
    if (result.message) toast(result.message, result.cancelled ? "error" : "info");
    return;
  }
  pluginApi().document.insertBlocks([projectBlock(plan.project)]);
  const notice = dateNotice([plan.project]);
  toast([`${plan.project.name} added.`, notice].filter(Boolean).join(" "), notice ? "error" : "ok");
}

/** The documents `sayDateChanges` has looked at. */
const lookedAt = new WeakSet<NoterDoc>();

/**
 * Says that dates no plan can hold were changed as the note in front was
 * read, whatever kind of file it came from: once, when it first comes to
 * the front. Called on every paint: a document already looked at costs a
 * look-up. One that undo or redo made was not just opened.
 */
export function sayDateChanges(): void {
  const doc = state.doc;
  if (lookedAt.has(doc)) return;
  lookedAt.add(doc);
  if (canUndo() || canRedo()) return;
  const notice = dateNotice(plansOf(doc).map((block) => block.project), state.path !== null);
  // The kind that stays longest: a save makes the change for good.
  if (notice) toast(notice, "error");
}

/** A new plan (the worked example) in this note, at the caret, opened in the planner. */
export function newPlanInNote(): void {
  const block = projectBlock();
  pluginApi().document.insertBlocks([block as Block]);
  planner.open(block.id);
}

/** What reading .mpp needs, what this machine has, and how to add what is missing. */
export async function projectToolsDialog(): Promise<void> {
  const tools = await pluginApi().backend.request<{ java: boolean; reader: boolean; folder?: string | null; uv?: boolean }>("projectTools", {});
  const ok = tools.java && tools.reader;
  const line = (good: boolean, text: string) => h("p", { text: `${good ? "\u2713" : "\u2717"}  ${text}` });
  modal(ok ? "Ready to open .mpp files" : "Opening .mpp files needs a one-time setup", (close) => [
    h(
      "div.modal__body",
      {},
      line(tools.java, tools.java ? "Java is installed." : "Java is missing: install a JDK or JRE 11 or newer (for example: sudo apt install default-jre)."),
      line(
        tools.reader,
        tools.reader
          ? "The project-file reader is set up."
          : tools.folder
            ? `The reader is not set up yet: run  cd ${tools.folder} && uv sync${tools.uv ? "" : "  (install uv first: https://docs.astral.sh/uv/)"}`
            : "The reader (tools/mpp) is not next to the app.",
      ),
      h("p.hint", { text: "MS Project XML, Excel and CSV plans open without any of this. Saving always writes MS Project XML, which Microsoft Project opens." }),
    ),
    h("div.modal__foot", {}, h("button.btn.btn--primary", { text: "OK", onClick: close })),
  ]);
}

/* ---------- exports and pictures ---------- */

function fileSafe(value: string): string {
  return (value || "plan").replace(/[\\/:*?"<>|]/g, "-");
}

/**
 * A picture of a plan's view, PNG or SVG. The Gantt chart is the whole
 * plan as it is shown — its zoom, columns, folding, critical path — and
 * the planner's filter when that plan is open in it.
 */
export async function exportPicture(blockId: string, view: PlanView, format: "png" | "svg"): Promise<void> {
  const site = findBlock(state.doc, blockId);
  if (!site || site.block.kind !== "project") return;
  const project = site.block.project;
  const open = state.plan.blockId === blockId;
  const svg = planPicture(project, view, { filter: open ? state.plan.filter : "", month: open ? state.plan.month : null });
  // A PNG is drawn once the name is chosen (when it cannot be, the person is told).
  await pluginApi().files.saveImage(format === "svg" ? svg : () => svgToPng(svg, 2), {
    format,
    title: `Export ${PLAN_VIEW_LABEL[view].toLowerCase()} as ${format.toUpperCase()}`,
    filename: `${fileSafe(project.name)} - ${PLAN_VIEW_LABEL[view]}.${format}`,
  });
}

/** Which view, which format: then the file name. */
export function pictureDialog(blockId: string): void {
  let view: PlanView = "gantt";
  let format: "png" | "svg" = "png";
  const field = (label: string, control: HTMLElement) => h("div.field", {}, h("label", { text: label }), control);
  modal("Export a picture of the plan", (close) => [
    h(
      "div.modal__body",
      {},
      field("View", select(PLAN_VIEWS.map((entry) => ({ value: entry, label: PLAN_VIEW_LABEL[entry] })), view, (value) => (view = value as PlanView))),
      field(
        "Format",
        select(
          [
            { value: "png", label: "PNG — a picture for slides, mail and chat" },
            { value: "svg", label: "SVG — a drawing that stays sharp at any size" },
          ],
          format,
          (value) => (format = value === "svg" ? "svg" : "png"),
        ),
      ),
      h("p.hint", { text: "The Gantt chart comes out as it is shown: its zoom, columns, folding and critical path." }),
    ),
    h(
      "div.modal__foot",
      {},
      h("button.btn.btn--quiet", { text: "Cancel", onClick: close }),
      h("button.btn.btn--primary", {
        text: "Next",
        onClick: () => {
          close();
          void exportPicture(blockId, view, format);
        },
      }),
    ),
  ]);
}

/** A side export of one plan (MS Project XML, Excel, CSV): the folder and name, then the back end writes it. */
export function exportPlanAs(format: "mspdi" | "xlsx" | "csv", blockId: string): void {
  const site = findBlock(state.doc, blockId);
  const name = site?.block.kind === "project" ? site.block.project.name || state.doc.title : state.doc.title;
  const extension = format === "mspdi" ? ".xml" : `.${format}`;
  const title = format === "mspdi" ? "Export MS Project XML" : format === "xlsx" ? "Export Excel workbook" : "Export CSV task list";
  void pluginApi().files.exportFormat(format, { target: blockId, title, filename: `${fileSafe(name)}${extension}` });
}

/** The plan formats: which plan, when the note holds more than one. */
export function exportPlan(format: "mspdi" | "xlsx" | "csv" | "picture"): void {
  const found = state.doc.pages.flatMap((page) => page.blocks.filter((block) => block.kind === "project").map((block) => ({ page, block })));
  if (!found.length) {
    toast("This note has no project plan. Insert one, or open a project file.", "error");
    return;
  }
  const preferred = found.find((entry) => entry.block.id === state.plan.blockId) ?? (found.length === 1 ? found[0] : null);
  const run = (blockId: string) => (format === "picture" ? pictureDialog(blockId) : exportPlanAs(format, blockId));
  if (preferred) {
    run(preferred.block.id);
    return;
  }
  modal("Export which plan?", (close) => [
    h(
      "div.modal__body",
      {},
      ...found.map((entry) =>
        h("button.browser__row", {
          text: `${entry.page.title} — ${entry.block.kind === "project" ? entry.block.caption || entry.block.project.name : ""}`,
          onClick: () => {
            close();
            run(entry.block.id);
          },
        }),
      ),
    ),
    h("div.modal__foot", {}, h("button.btn.btn--quiet", { text: "Cancel", onClick: close })),
  ]);
}

/** File › Export of a format no longer the planner's (PDF, Word of the note): what the app's file types write. */
export function exportNoteAs(type: "pdf" | "docx"): void {
  const api = pluginApi();
  if (api.files.types().some((entry) => entry.id === type && entry.writes)) void api.files.export(type);
  else toast(`Turn on the ${type === "pdf" ? "PDF" : "Word"} plugin in Settings › Plugins to export ${type === "pdf" ? "a PDF" : "a Word document"}.`, "error");
}

/* ---------- Reveal on a task ---------- */

/** Reveal on a task: the plan opens in the planner with the task picked and in view. */
export function revealTask(blockId: string, item: string): boolean {
  const site = findBlock(state.doc, blockId);
  if (!site || site.block.kind !== "project" || !site.block.project.tasks.some((task) => task.id === item)) return false;
  if (state.plan.blockId !== blockId) planner.open(blockId);
  state.plan.selection = [item];
  state.plan.filter = "";
  paint("planner");
  requestAnimationFrame(() => {
    const row = document.querySelector<HTMLElement>(`#planner [data-task="${CSS.escape(item)}"]`);
    row?.scrollIntoView({ block: "center" });
  });
  return true;
}

/* ---------- menus ---------- */

/**
 * Everything about project plans in one place: opening Microsoft Project
 * files, starting a plan, the planner, and writing plans back out.
 */
export function projectMenu(): PluginMenuItem[] {
  const plans = state.doc.pages.flatMap((page) => page.blocks.filter((block) => block.kind === "project").map((block) => ({ page, block })));
  return [
    { label: "New project plan", command: "planner.new" },
    { label: "New project plan from an example", run: () => newPlan(true) },
    { separator: true },
    // Not Ctrl O: that opens a note (one key, one command).
    { label: "Open a Microsoft Project file (.mpp, .xml) …", run: () => openProjectFile() },
    { label: "Open an Excel or CSV task list …", run: () => openProjectFile() },
    { separator: true },
    { label: "New project plan in this note", run: () => newPlanInNote() },
    { label: "Add a plan from a file to this note …", run: () => insertPlanFromFile() },
    ...(plans.length
      ? ([
          { separator: true },
          ...plans.map((entry) => ({
            label: `Open the planner: ${entry.block.kind === "project" ? entry.block.project.name : ""}`,
            run: () => planner.open(entry.block.id),
          })),
          { separator: true },
          { label: "Save as MS Project XML (opens in Microsoft Project) …", run: () => void pluginApi().files.saveNoteAs("mspdi") },
          { label: "Export MS Project XML …", run: () => exportPlan("mspdi") },
          { label: "Export Excel workbook …", run: () => exportPlan("xlsx") },
          { label: "Export CSV task list …", run: () => exportPlan("csv") },
          { label: "Export a picture (PNG, SVG) …", run: () => exportPlan("picture") },
          { label: "Export PDF …", run: () => exportNoteAs("pdf") },
        ] as PluginMenuItem[])
      : []),
    { separator: true },
    { label: "Can Noter open .mpp files here?", run: () => projectToolsDialog() },
  ];
}

/** File › Export's plan formats, when the note holds a plan. */
export function exportMenu(): PluginMenuItem[] {
  if (!plansOf(state.doc).length) return [];
  return [
    { label: "MS Project XML", run: () => exportPlan("mspdi") },
    { label: "Excel workbook", run: () => exportPlan("xlsx") },
    { label: "CSV task list", run: () => exportPlan("csv") },
    { label: "Picture of a plan (PNG, SVG)\u2026", run: () => exportPlan("picture") },
  ];
}

/** Whether the planner is open over a plan that is really there (a note replaced or a block undone away shuts it). */
export function plannerShowing(): boolean {
  // Turned off: nothing is showing (the mode is taken away after the plugin lets go of the app).
  if (!connected()) return false;
  return state.plan.blockId !== null && activeProject() !== null;
}
