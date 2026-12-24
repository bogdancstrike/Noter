/**
 * The project planner, a built-in plugin (docs/PLUGINS.md, "The planner:
 * a big plugin"): project plans as blocks of the note (saved as
 * `{ kind: "project", … }`, as before plugins), the planner over the
 * whole window (a mode: Gantt chart, network, calendar, resources,
 * usage), MS Project files in and out, Excel and CSV task lists, and the
 * Project menu. Everything it does goes through the plugin API (the
 * bridge, bridge.ts); turned off in Settings › Plugins, its menus,
 * commands and block leave, and the plans in notes stay as placeholders,
 * kept exactly as they were, until it is turned on again.
 */
import { definePlugin, type PluginAPI } from "../../mainview/plugins/api";
import type { ProjectBlock } from "../../shared/types";
import { newPage } from "../../shared/document";
import type { DocPage } from "../../shared/types";
import { connect, forgetNotes, planner, setModePainter, state } from "./bridge";
import { renderPlanBlock } from "./blockview";
import { isBinaryPlan, PROJECT_EXTENSIONS } from "./extensions";
import { PLAN_EXPORTS, PLAN_FORMAT, PLAN_NOTE_FORMAT, PLAN_RECIPES, PLAN_TEXT_OPENER } from "./formats";
import {
  dropProject,
  exportMenu,
  exportNoteAs,
  exportPicture,
  exportPlanAs,
  insertPlanFromFile,
  newPlan,
  openProjectFile,
  pictureDialog,
  plannerShowing,
  projectMenu,
  revealTask,
} from "./glue";
import { dateNotice } from "./limits";
import { plansOf, projectBlock } from "./planblock";
import { mountPlanner, paintPlanner, plannerKey, setPlannerHelp, setPlanPictureExport, setPlannerExport } from "./planner";
import css from "./planner.css" with { type: "text" };
import { blankProject, schedule, starterProject } from "./project";
import { PLANNER_SHORTCUTS } from "./shortcuts";

/** What the status bar says while the planner is open. */
const HINT = "Drag a bar to move it · its right end to stretch it · its dot onto another bar to link them · Insert adds · Alt Shift \u2192 indents";

/** The practice note's launch schedule (Documentation › Try it). */
function practicePlan() {
  const project = starterProject("2027-01-04");
  project.name = "Checkout launch";
  const names = ["Discovery", "Confirm scope", "Map order flow", "Delivery", "Build checkout", "Run pilot", "Launch"];
  project.tasks.forEach((task, i) => {
    task.name = names[i]!;
    task.percent = [0, 100, 100, 0, 60, 25, 0][i]!;
  });
  schedule(project);
  return project;
}

/** A page holding a new plan, printed landscape, its title left to the plan. */
function planPage(title: string, project = blankProject(title)): DocPage {
  const page = newPage(title, [projectBlock(project)]);
  page.orientation = "landscape";
  page.showTitle = false;
  return page;
}

function register(api: PluginAPI): void {
  api.registerStyle(css);

  // The block: drawn on the page, opened in the planner, read, printed and exported.
  api.registerBlock<ProjectBlock>({
    id: "project",
    kind: "project",
    title: "Project plan",
    icon: "lucide:calendar-clock",
    hint: "Gantt chart, opens the planner",
    keywords: "gantt schedule tasks ms project",
    group: "Planning",
    create: () => projectBlock(),
    render: (ctx) => renderPlanBlock(ctx),
    open: (ctx) => planner.open(ctx.id),
    normalize: (raw, id) => PLAN_FORMAT.normalize!(raw, id) as ProjectBlock,
    text: (block) => PLAN_FORMAT.text!(block),
    html: (block, page) => PLAN_FORMAT.html!(block, page ?? { orientation: "portrait" }),
    markdown: (block, md) => (md ? PLAN_FORMAT.markdown!(block, md) : block.caption || block.project.name),
    docx: (block, word) => PLAN_FORMAT.docx!(block, word),
    pictures: (block) => PLAN_FORMAT.pictures!(block),
    svg: (block) => PLAN_FORMAT.svg!(block),
    renew: (block) => PLAN_FORMAT.renew!(block),
    noun: "plan",
  });

  // The planner over the whole window, one per note.
  setModePainter((now) => paintPlanner(now));
  // A save paints the bars of the window, not the modes: the unsaved dot and Discard are the planner's own.
  api.events.on("save", () => {
    if (plannerShowing()) paintPlanner();
  });
  api.registerMode({
    id: "planner",
    title: "Project planner",
    mount(root) {
      root.id = "planner";
      const bar = document.createElement("header");
      bar.id = "planner-bar";
      const body = document.createElement("div");
      body.id = "planner-body";
      root.append(bar, body);
      mountPlanner(root, bar, body);
    },
    isOpen: () => plannerShowing(),
    paint() {
      // A plan undone away, or the note replaced: the planner shuts.
      if (state.plan.blockId !== null && !plannerShowing()) state.plan = { ...state.plan, blockId: null, selection: [], link: null };
      paintPlanner();
    },
    close() {
      const ui = state.plan;
      ui.blockId = null;
      ui.selection = [];
      ui.link = null;
      paintPlanner();
    },
    key: (event, inText) => plannerKey(event, inText),
    hint: () => HINT,
  });
  setPlannerExport((format, blockId) => {
    if (format === "pdf" || format === "docx") exportNoteAs(format);
    else if (format === "mspdi" || format === "xlsx" || format === "csv") exportPlanAs(format, blockId);
  });
  setPlannerHelp(() => api.ui.showShortcuts("planner"));
  setPlanPictureExport((blockId, view, format) => {
    if (view && format) void exportPicture(blockId, view, format);
    else pictureDialog(blockId);
  });

  // Saving, exporting and reading plans.
  for (const spec of PLAN_EXPORTS) api.registerExportFormat(spec);
  api.registerNoteFormat(PLAN_NOTE_FORMAT);
  api.registerTextOpener(PLAN_TEXT_OPENER);
  for (const [kind, build] of PLAN_RECIPES) {
    api.registerFileRecipe(kind, (recipe) => {
      const doc = build(recipe);
      // Dates no plan can hold were changed on the way in: said once, here.
      const notice = plansOf(doc).map((block) => dateNotice(block.project)).find(Boolean);
      if (notice) api.ui.toast(notice, "info");
      return doc;
    });
  }
  api.registerFileType({ id: "msproject", label: "Project file", extensions: [".mpp", ...PROJECT_EXTENSIONS.filter((ext) => ext !== ".mpp"), ".xml"], open: "native", exportMenu: false, saveAs: false });
  api.registerFileDrop({ test: (name) => isBinaryPlan(name), open: (file) => dropProject(file) });

  // Commands, menus, keys.
  api.registerCommand({
    id: "new",
    title: "New project plan",
    category: "Project",
    keywords: "gantt schedule plan ms project",
    icon: "lucide:calendar-clock",
    keys: "Mod+Shift+N",
    run: () => newPlan(),
  });
  api.registerCommand({ id: "new-example", title: "New project plan from an example", category: "Project", keywords: "gantt sample", run: () => newPlan(true) });
  api.registerCommand({ id: "open-file", title: "Open a project file (.mpp, .xml, .xlsx, .csv)…", category: "Project", keywords: "microsoft project mpp import", run: () => openProjectFile() });
  api.registerMenu({ id: "project", title: "Project", before: "view", items: () => projectMenu() });
  api.registerMenuItem("file.new", { label: "Project plan", command: "planner.new" });
  api.registerMenuItem("file.new", { label: "Project plan from an example", run: () => newPlan(true) });
  api.registerMenuItem("file.open", { label: "Project file (.mpp, .xml, .xlsx, .csv)\u2026", run: () => openProjectFile() });
  api.registerMenuItem("file.export", () => exportMenu());
  api.registerMenuItem("insert", { label: "Project plan from a file\u2026", run: () => insertPlanFromFile() });
  api.registerMenuItem("page.new", {
    label: "Project plan",
    hint: "Gantt: tasks, links, resources",
    icon: "lucide:calendar-clock",
    run: async () => {
      const title = await api.ui.prompt({ title: "New project plan", label: "Name", value: "Plan", ok: "Create" });
      if (title === null) return;
      api.workspace.addPages([planPage(title.trim() || "Plan")]);
    },
  });
  for (const group of PLANNER_SHORTCUTS) api.registerShortcuts(group);
  api.registerCommand({ id: "shortcuts", title: "Planner keyboard shortcuts", category: "Help", keywords: "keys hotkeys gantt", icon: "lucide:keyboard", run: () => api.ui.showShortcuts("planner") });
  api.registerMenuItem("view", { label: "Planner keyboard shortcuts", hint: "F1 inside the planner", command: "planner.shortcuts" });
  api.registerItemReveal("project", revealTask);
  api.registerPracticePage("Launch schedule", () => {
    const page = newPage("Launch schedule", [projectBlock(practicePlan())]);
    page.orientation = "landscape";
    return page;
  });
}

let undoConnect: (() => void) | null = null;

export default definePlugin({
  id: "planner",
  name: "Project planner",
  version: "1.0.0",
  description:
    "Project plans in your notes: a Gantt chart block, the planner over the whole window (tasks, links, resources, calendar, network, usage), Microsoft Project files (.mpp, MS Project XML) in and out, Excel and CSV task lists, and the Project menu.",
  author: "Noter",
  core: true,
  apiVersion: 4,
  activate(api) {
    undoConnect = connect(api);
    register(api);
  },
  // What it registered goes with the API's disposers (the mode shuts first); its own state goes here.
  deactivate() {
    forgetNotes();
    undoConnect?.();
    undoConnect = null;
  },
});
