import { BLOCK_LABEL, blockSummary, countBlocks, docWordCount, findBlock } from "../shared/document";
import { iconSvg } from "../shared/icons";
import { plainText } from "../shared/richtext";
import {
  PAGE_ROLES,
  PAGE_ROLE_LABEL,
  PAGE_SIZES,
  type AppSettings,
  type BlockKind,
  type DirectoryListing,
  type DocPage,
  type ExportFormat,
} from "../shared/types";
import {
  mountCanvas,
  paintCanvas,
  pasteAnchor,
  setZoom,
  startEditing,
  zoomBy,
  zoomToFit,
} from "./canvas";
import {
  addEntity,
  addLegend,
  addRack,
  clearSelection,
  clipboardHasContent,
  copySelection,
  cutSelection,
  deleteSelected,
  diagram,
  duplicateSelected,
  groupSelected,
  nudge,
  pasteClipboard,
  reorder,
  selectAll,
  ungroupSelected,
} from "./diagramops";
import { clear, field, h, menu, menuAt, modal, select, toast, type MenuEntry } from "./dom";
import { focusBlock, mountEditor, paintDoc } from "./editor";
import { commentsViewEntries } from "./commentsview";
import { mountDnd, startDrag } from "./dnd";
import { mountInspector, paintInspector } from "./inspector";
import { mountPalette, paintPalette } from "./palette";
import {
  blockRange,
  blocks,
  clipboard,
  tableOps,
  tablePick,
  canRedo,
  canUndo,
  currentPage,
  file,
  fileName,
  noteLabel,
  pages,
  paint,
  planner,
  redo,
  renameDoc,
  saveFormat,
  setPrint,
  rpc,
  setLoadedHook,
  setPainter,
  setSaveAsPrompt,
  state,
  plannerOpen,
  studio,
  studioOpen,
  onSystemScheme,
  tabs,
  undo,
  windowChrome,
} from "./state";
import { mountStudio, paintStudio } from "./studio";
import { arrowDelta, nudgeStep } from "../shared/studiogeom";
import { discardDialog, setPlannerHelp, mountPlanner, paintPlanner, plannerKey, setPlanPictureExport, setPlannerExport } from "./planner";
import { PLAN_VIEWS, PLAN_VIEW_LABEL, planPicture, type PlanView } from "../shared/pictures";
import { svgToPng } from "./raster";
import { insertBase } from "./baseview";
import { insertEmbed } from "./embedview";
import { openGraph } from "./graphview";
import { exportCanvasDialog, exportMarkdownFile, exportMarkdownVault, isVaultFileName, openCanvasFile, openDroppedFile, openMarkdownFile, openMarkdownFolder } from "./vaultops";
import type { SequenceTemplateKind, TemplateKind } from "./templates";
import { addMenu, newFolderDialog, newPageDialog, openDailyNote, registerPageKind, setSidebarHooks } from "./sidebar";
import { installPlatform } from "./platform";
import { newCanvasPage } from "../shared/document";
import { defaultNoteChoice, docFor, templateGallery } from "./templategallery";
import { closeSettings, openSettings, setSettingsHooks, settingsOpen } from "./settingsview";
import { practiceNote } from "./docs/practice";
import { closeDocs, docsOpen, openDocs, registerDocsCommands, setDocsHooks } from "./docsview";
import { changeSettings, loadSettings, onSettingsChange, settings } from "./settings";
import { applyCachedTheme, initTheme, setDesktopScheme, setThemePreference, themePreference } from "./theme";
import { applyCachedLook, initLook } from "./personalize";
import { mountResizeGrips, mountSidebarResizer, restoreSidebar, toggleSidebar, trackOverlayFrame } from "./layout";
import { mountSplitView, renderPanes, splitViewEntries, startTabDrag } from "./splitview";
import { restoreDrafts, startDrafts } from "./drafts";
import { restoreSession, startSession } from "./session";
import { paintVault, setExplorerHooks } from "./vaultview";
import "./analyticsactions";
import { openAnalytics } from "./analyticsview";
import { exportNoteDialog, exportSubtreeDialog, importIntoDialog, publishSiteDialog } from "./vaultops";
import { openCommandPalette } from "./commandpalette";
import { registerShellCommands } from "./commands";
import { goToHeading, goToPage, openVaultFile, registerWorkspaceCommands } from "./workspacecommands";
import { startPlugins } from "./plugins/host";
import { uiIcon } from "./uiicons";
import { findNext, findPrevious, openFindBar, openReplaceBar } from "./findbar";
import { openFindInNotes } from "./findinnotes";
import { canUndoReplace, undoLastReplace } from "./replaceacross";
import { registerReplaceActions } from "./replaceactions";
import { attachHoverPreview } from "./hoverpreview";

const titlebar = document.getElementById("titlebar")!;
const tabbar = document.getElementById("tabs")!;
const sidebar = document.getElementById("sidebar")!;
const docHost = document.getElementById("doc")!;
const statusbar = document.getElementById("statusbar")!;

const modKey = navigator.platform.toLowerCase().includes("mac") ? "Cmd" : "Ctrl";

/* ------------------------------------------------------------------ *
 * Menus
 * ------------------------------------------------------------------ */

function fileEntries(): MenuEntry[] {
  const recent: MenuEntry[] = state.recent.slice(0, 6).map((path) => ({
    label: path.split(/[\\/]/).pop() ?? path,
    className: "recent",
    run: () => void file.open(path),
  }));
  return [
    { label: "New note", shortcut: `${modKey} N`, run: () => void newNote() },
    { label: "New note from a template\u2026", shortcut: `${modKey} Alt T`, run: () => newNoteFromTemplate() },
    { label: "Add to this note\u2026", hint: "A page, directory, canvas, plan, daily note", shortcut: `${modKey} Alt N`, run: () => addMenu({ x: 260, y: 90 }) },
    { label: "Today's daily note", shortcut: `${modKey} Alt D`, run: () => openDailyNote() },
    { label: "New project plan", shortcut: `${modKey} ⇧ N`, run: () => void file.newProject() },
    { label: "New project plan from an example", run: () => void file.newProject(true) },
    { label: "Open note", shortcut: `${modKey} O`, run: () => void file.open() },
    { label: "Open a project file (.mpp, .xml, .xlsx, .csv …)", run: () => void file.openProject() },
    { label: "Import an HTML document", run: () => void file.import() },
    { label: "Open a Markdown file (.md) \u2026", run: () => void openMarkdownFile() },
    { label: "Open a folder of Markdown (Obsidian vault) \u2026", run: () => void openMarkdownFolder() },
    { label: "Open a JSON Canvas (.canvas) \u2026", run: () => void openCanvasFile() },
    { label: "Open sample", run: () => void file.sample() },
    { separator: true },
    { label: "Rename note", shortcut: "F2", run: () => renameNote() },
    { label: "Save as a template\u2026", run: () => saveAsTemplateDialog() },
    ...(recent.length ? [{ separator: true }, ...recent] : []),
    { separator: true },
    { label: "Save", shortcut: `${modKey} S`, run: () => void file.save() },
    { label: "Discard changes (revert to saved)", disabled: !state.dirty, run: () => discardDialog() },
    { label: "Save as", shortcut: `${modKey} ⇧ S`, run: () => void saveAsDialog() },
    {
      label: "Save every open note",
      disabled: !tabs.list().some((note) => note.dirty),
      run: () => void file.saveAll(),
    },
    { separator: true },
    { label: "Page setup", run: () => printDialog() },
    { separator: true },
    { label: "Export PDF", run: () => void exportAs("pdf") },
    { label: "Export Word document", run: () => void exportAs("docx") },
    { label: "Export with a preset\u2026", run: () => exportNoteDialog() },
    { label: "Publish as a static site\u2026", run: () => publishSiteDialog([{ path: state.path, noteId: tabs.activeId() }]) },
    { label: "Export SVG of a drawing", run: () => void exportDiagram() },
    { label: "Export as Markdown vault (folder) \u2026", run: () => void exportMarkdownVault() },
    { label: "Export Markdown (single file) \u2026", run: () => void exportMarkdownFile() },
    { label: "Export JSON Canvas of a drawing \u2026", run: () => void exportCanvasDialog() },
    ...(countBlocks(state.doc, "project")
      ? ([
          { separator: true },
          { label: "Export MS Project XML", run: () => void exportPlan("mspdi") },
          { label: "Export Excel workbook", run: () => void exportPlan("xlsx") },
          { label: "Export CSV task list", run: () => void exportPlan("csv") },
          { label: "Export a picture of a plan (PNG, SVG)\u2026", run: () => void exportPlan("picture") },
          { separator: true },
        ] as MenuEntry[])
      : []),
    { label: "Export JSON", run: () => void exportAs("json") },
    {
      label: "Reveal in file manager",
      disabled: !state.path,
      run: () => void rpc.reveal({ path: state.path! }),
    },
    { separator: true },
    { label: "Close note", shortcut: `${modKey} W`, run: () => void file.close() },
    { label: "Close all notes", hint: "Asks to save each unsaved one", run: () => void closeAll() },
    ...(tabs.list().length > 1
      ? [
          {
            label: "Close the other notes",
            run: () => void closeOthers(),
          },
        ]
      : []),
    { label: "Quit", run: () => void windowChrome.control("close") },
  ];
}

function editEntries(): MenuEntry[] {
  const inStudio = studioOpen();
  const picked = state.dia.selection.size;
  return [
    { label: "Undo", shortcut: `${modKey} Z`, disabled: !canUndo(), run: undo },
    { label: "Redo", shortcut: `${modKey} ⇧ Z`, disabled: !canRedo(), run: redo },
    { separator: true },
    { label: "Find on this page", shortcut: `${modKey} F`, disabled: inStudio || plannerOpen(), run: () => openFindBar() },
    { label: "Replace on this page", shortcut: `${modKey} H`, disabled: inStudio || plannerOpen(), run: () => openReplaceBar() },
    { label: "Find in notes\u2026", hint: "Everywhere, open notes, this note, a project, a module, a page", shortcut: `${modKey} \u21e7 F`, run: () => openFindInNotes() },
    { label: "Replace across notes\u2026", hint: "Preview every change in scope, then apply with one undo", shortcut: `${modKey} \u21e7 H`, run: () => openFindInNotes(undefined, { replace: true }) },
    { label: "Undo last replace across notes", hint: canUndoReplace() ? "Open notes through their history, files from their backups" : "Files from the newest backup", run: () => void undoLastReplace() },
    ...(inStudio
      ? ([
          { separator: true },
          { label: "Cut", shortcut: `${modKey} X`, disabled: !picked, run: () => cutSelection() },
          { label: "Copy", shortcut: `${modKey} C`, disabled: !picked, run: () => copySelection() },
          {
            label: "Paste",
            shortcut: `${modKey} V`,
            disabled: !clipboardHasContent(),
            run: () => pasteClipboard(pasteAnchor() ?? undefined),
          },
          {
            label: "Duplicate",
            shortcut: `${modKey} D`,
            disabled: !picked,
            run: () => duplicateSelected(),
          },
          { label: "Select all", shortcut: `${modKey} A`, run: () => selectAll() },
          {
            label: "Delete",
            shortcut: "Del",
            className: "danger",
            disabled: !picked,
            run: () => deleteSelected(),
          },
        ] as MenuEntry[])
      : []),
    ...(inStudio
      ? []
      : ([
          { separator: true },
          ...(tablePick.current()
            ? ([
                { label: "Cut picked rows or columns", shortcut: `${modKey} X`, run: () => tableOps.cut() },
                { label: "Copy picked rows or columns", shortcut: `${modKey} C`, run: () => tableOps.copy() },
              ] as MenuEntry[])
            : ([
                { label: "Cut block", shortcut: `${modKey} X`, disabled: !state.blockId, run: () => blocks.cut() },
                { label: "Copy block", shortcut: `${modKey} C`, disabled: !state.blockId, run: () => blocks.copy() },
              ] as MenuEntry[])),
          {
            label: blocks.clipboardHasContent() ? `Paste ${blocks.clipboardLabel()}` : "Paste block",
            shortcut: `${modKey} V`,
            disabled: !blocks.clipboardHasContent(),
            run: () => tableOps.paste() || blocks.paste(),
          },
        ] as MenuEntry[])),
    { separator: true },
    {
      label: "Duplicate block",
      shortcut: inStudio ? undefined : `${modKey} D`,
      disabled: !state.blockId,
      run: () => state.blockId && blocks.duplicate(state.blockId),
    },
    {
      label: "Delete block",
      disabled: !state.blockId,
      className: "danger",
      run: () => state.blockId && blocks.remove(state.blockId),
    },
    { separator: true },
    { label: "Move block up", disabled: !state.blockId, run: () => state.blockId && blocks.move(state.blockId, -1) },
    { label: "Move block down", disabled: !state.blockId, run: () => state.blockId && blocks.move(state.blockId, 1) },
  ];
}

const INSERT_ORDER: BlockKind[] = [
  "paragraph",
  "heading",
  "list",
  "table",
  "quote",
  "code",
  "divider",
  "diagram",
  "project",
];

function insertEntries(): MenuEntry[] {
  return [
    ...INSERT_ORDER.map((kind) => ({
      label: BLOCK_LABEL[kind],
      run: () => {
        const id = blocks.insert(kind, state.blockId);
        if (kind === "diagram") studio.open(id);
        else if (kind === "project") planner.open(id);
        else focusBlock(id);
      },
    })),
    ...(studioOpen()
      ? ([
          { separator: true },
          {
            label: "Legend",
            run: () => {
              const at = pasteAnchor();
              addLegend(at?.x ?? 60, at?.y ?? 60);
            },
          },
          {
            label: "Entity",
            run: () => {
              const at = pasteAnchor();
              const id = addEntity(at?.x ?? 60, at?.y ?? 60);
              if (id) startEditing(id);
            },
          },
          {
            label: "Rack",
            run: () => {
              const at = pasteAnchor();
              addRack(at?.x ?? 60, at?.y ?? 60);
              paint("canvas", "inspector");
            },
          },
        ] as MenuEntry[])
      : []),
    { separator: true },
    { label: "Network diagram", run: () => void insertTemplate("network") },
    { label: "Campus topology", run: () => void insertTemplate("campus") },
    { label: "Business flow", run: () => void insertTemplate("flow") },
    { label: "Cloud architecture", run: () => void insertTemplate("cloud") },
    { label: "Entity relationships", run: () => void insertTemplate("erd") },
    { label: "BPMN process", run: () => void insertTemplate("bpmn") },
    { label: "Server rack", run: () => void insertTemplate("rack") },
    { label: "Row of racks", run: () => void insertTemplate("racks") },
    { separator: true },
    { label: "Sign-in sequence", run: () => void insertSequence("auth") },
    { label: "Write path sequence", run: () => void insertSequence("order") },
    { label: "Retry loop sequence", run: () => void insertSequence("retry") },
    { separator: true },
    { label: "Project plan from a file\u2026", run: () => void insertPlanFromFile() },
    { separator: true },
    { label: "Embed a page or block\u2026", run: () => insertEmbed(state.blockId) },
    { label: "Base (a table of pages)", run: () => insertBase(state.blockId) },
    { separator: true },
    { label: "New page", run: () => pages.add() },
  ];
}

/**
 * Everything about project plans in one place: opening Microsoft Project
 * files, starting a plan, the planner, and writing plans back out.
 */
function projectEntries(): MenuEntry[] {
  const plans = state.doc.pages.flatMap((page) =>
    page.blocks.filter((block) => block.kind === "project").map((block) => ({ page, block })),
  );
  return [
    { label: "New project plan", shortcut: `${modKey} ⇧ N`, run: () => void file.newProject() },
    { label: "New project plan from an example", run: () => void file.newProject(true) },
    { separator: true },
    { label: "Open a Microsoft Project file (.mpp, .xml) …", shortcut: `${modKey} O`, run: () => void file.openProject() },
    { label: "Open an Excel or CSV task list …", run: () => void file.openProject() },
    { separator: true },
    {
      label: "New project plan in this note",
      run: () => {
        const id = blocks.insert("project", state.blockId);
        planner.open(id);
      },
    },
    { label: "Add a plan from a file to this note …", run: () => void insertPlanFromFile() },
    ...(plans.length
      ? ([
          { separator: true },
          ...plans.map((entry) => ({
            label: `Open the planner: ${entry.block.kind === "project" ? entry.block.project.name : ""}`,
            run: () => planner.open(entry.block.id),
          })),
          { separator: true },
          { label: "Save as MS Project XML (opens in Microsoft Project) …", run: () => void saveAsDialog() },
          { label: "Export MS Project XML …", run: () => void exportPlan("mspdi") },
          { label: "Export Excel workbook …", run: () => void exportPlan("xlsx") },
          { label: "Export CSV task list …", run: () => void exportPlan("csv") },
          { label: "Export a picture (PNG, SVG) …", run: () => void exportPlan("picture") },
          { label: "Export PDF …", run: () => void exportAs("pdf") },
        ] as MenuEntry[])
      : []),
    { separator: true },
    { label: "Can Noter open .mpp files here?", run: () => void projectToolsDialog() },
  ];
}

/** What reading .mpp needs, what this machine has, and how to add what is missing. */
async function projectToolsDialog(): Promise<void> {
  const tools = await rpc.projectTools({});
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

function viewEntries(): MenuEntry[] {
  const notes = tabs.list();
  return [
    { label: "Next page", run: () => stepPage(1) },
    { label: "Previous page", run: () => stepPage(-1) },
    ...(notes.length > 1
      ? ([
          { separator: true },
          { label: "Next note", shortcut: `${modKey} ⇥`, run: () => tabs.step(1) },
          { label: "Previous note", shortcut: `${modKey} ⇧ ⇥`, run: () => tabs.step(-1) },
          ...notes.slice(0, 9).map((note, index) => ({
            label: `${index + 1}  ${noteLabel(note)}${note.dirty ? " *" : ""}`,
            className: note.id === tabs.activeId() ? "on" : "",
            run: () => tabs.select(note.id),
          })),
        ] as MenuEntry[])
      : []),
    { separator: true },
    { label: "Zoom in (diagram)", disabled: !studioOpen(), run: () => zoomBy(1.1) },
    { label: "Zoom out (diagram)", disabled: !studioOpen(), run: () => zoomBy(1 / 1.1) },
    { label: "Actual size", disabled: !studioOpen(), run: () => setZoom(1) },
    { label: "Fit diagram to window", disabled: !studioOpen(), run: zoomToFit },
    { separator: true },
    { group: "Split view" },
    ...splitViewEntries(),
    { separator: true },
    ...commentsViewEntries(),
    { separator: true },
    { label: "Graph view", shortcut: `${modKey}+G`, disabled: studioOpen() || plannerOpen(), run: () => openGraph({ local: false }) },
    { label: "Analytics", run: () => openAnalytics() },
    { label: "Local graph", shortcut: `${modKey}+\u21e7+G`, disabled: studioOpen() || plannerOpen(), run: () => openGraph({ local: true }) },
    { separator: true },
    { group: "Theme" },
    ...(["system", "light", "dark"] as const).map((pref) => ({
      label: pref === "system" ? "System" : pref === "light" ? "Light" : "Dark",
      className: themePreference() === pref ? "on" : "",
      run: () => void changeSettings({ theme: pref }),
    })),
    { separator: true },
    { label: "Command palette", shortcut: `${modKey} \u21e7 P`, run: () => openCommandPalette() },
    { label: "Show or hide the sidebar", shortcut: `${modKey} \\`, run: () => toggleSidebar() },
    { label: "Bigger interface", shortcut: `${modKey} +`, run: () => zoomInterface(0.1) },
    { label: "Smaller interface", shortcut: `${modKey} \u2212`, run: () => zoomInterface(-0.1) },
    { label: "Interface at 100%", shortcut: `${modKey} 0`, run: () => zoomInterface(0) },
    { separator: true },
    { label: "Keyboard shortcuts", shortcut: "?", run: () => shortcutSheet() },
    { label: "Planner keyboard shortcuts", shortcut: "F1 in the planner", run: () => shortcutSheet(true) },
  ];
}

/** Interface zoom by a step; 0 resets to 100%. */
function zoomInterface(step: number): void {
  const next = step === 0 ? 1 : Math.round((settings().uiZoom + step) * 100) / 100;
  void changeSettings({ uiZoom: Math.min(1.6, Math.max(0.7, next)) });
}

/** Ctrl N: a note from the default template (Blank unless Settings says otherwise). */
async function newNote(): Promise<void> {
  if (settings().defaultTemplate === "blank") return file.new();
  const doc = await docFor(await defaultNoteChoice());
  if (doc) file.openDoc(doc);
  else await file.new();
}

/** File › New note from a template: the gallery, then a new tab. */
function newNoteFromTemplate(): void {
  templateGallery({
    mode: "note",
    title: "New note",
    onChoose: async (choice, _name, makeDefault) => {
      const doc = await docFor(choice);
      if (!doc) return;
      file.openDoc(doc);
      if (makeDefault) {
        const id = choice.kind === "builtin" ? choice.template.id : choice.base?.id ?? choice.info.path;
        await changeSettings({ defaultTemplate: id });
        toast("New notes start from this template now (Settings \u203a Templates to change)", "ok");
      }
    },
  });
}

/** Saves the note in front as one of the person's templates. */
function saveAsTemplateDialog(): void {
  askForName(
    "Save as a template",
    "Template name",
    state.doc.title || "My template",
    async (name) => {
      const result = await rpc.saveTemplate({ doc: state.doc, name });
      toast(result.path ? `Saved the template \u201c${name}\u201d. It is in the gallery under Yours.` : result.message, result.path ? "ok" : "error");
    },
    "Save template",
  );
}

function stepPage(delta: number): void {
  const at = state.doc.pages.findIndex((page) => page.id === state.pageId);
  const next = state.doc.pages[at + delta];
  if (next) pages.select(next.id);
}

/* ------------------------------------------------------------------ *
 * Title bar
 * ------------------------------------------------------------------ */

function windowButton(
  label: string,
  path: string,
  action: "minimize" | "toggleMaximize" | "close",
  extra = "",
): HTMLElement {
  return h("button.tb__win", {
    class: extra,
    title: label,
    "aria-label": label,
    html: `<svg viewBox="0 0 10 10" aria-hidden="true">${path}</svg>`,
    onClick: () => void windowChrome.control(action),
  });
}

/* ------------------------------------------------------------------ *
 * Tabs
 *
 * One button per open note. The bar hides itself when there is only
 * one, so a single note looks exactly as it did before notes could be
 * opened side by side.
 * ------------------------------------------------------------------ */

async function closeOthers(): Promise<void> {
  const keep = tabs.activeId();
  for (const note of [...tabs.list()]) {
    if (note.id === keep) continue;
    if (!(await tabs.close(note.id))) return;
  }
  tabs.select(keep);
}

/**
 * Closes every open note, like Sublime: each one with unsaved changes is
 * shown in turn and asks Save / Don't save / Cancel. Cancel stops there
 * and leaves the rest open. One empty note is left when all are closed.
 */
async function closeAll(): Promise<void> {
  for (const note of [...tabs.list()]) {
    if (!(await tabs.close(note.id))) return;
  }
}

/** A tab's right-click menu. */
function tabMenuEntries(id: string, path: string | null): MenuEntry[] {
  const notes = tabs.list();
  const at = notes.findIndex((note) => note.id === id);
  return [
    { label: "Save", shortcut: `${modKey} S`, run: () => { tabs.select(id); void file.save(); } },
    { label: "Save as\u2026", run: () => { tabs.select(id); void saveAsDialog(); } },
    { separator: true },
    { label: "Copy the file path", disabled: !path, run: () => void navigator.clipboard.writeText(path ?? "").then(() => toast("Path copied", "ok")) },
    { label: "Reveal in file manager", disabled: !path, run: () => void rpc.reveal({ path: path! }) },
    { separator: true },
    { label: "Close", shortcut: `${modKey} W`, run: () => void tabs.close(id) },
    { label: "Close the others", disabled: notes.length < 2, run: () => { tabs.select(id); void closeOthers(); } },
    {
      label: "Close all",
      hint: notes.some((note) => note.dirty) ? "Asks to save each unsaved note" : undefined,
      run: () => void closeAll(),
    },
    {
      label: "Close the ones to the right",
      disabled: at === notes.length - 1,
      run: async () => {
        for (const note of notes.slice(at + 1)) if (!(await tabs.close(note.id))) return;
      },
    },
  ];
}

function paintTabs(): void {
  clear(tabbar);
  const notes = tabs.list();
  if (notes.length < 2) return;

  for (const note of notes) {
    const on = note.id === tabs.activeId();
    const close = h("button.tab__close", {
      text: "\u00d7",
      title: "Close this note",
    });
    close.addEventListener("click", (event) => {
      event.stopPropagation();
      void tabs.close(note.id);
    });
    tabbar.appendChild(
      h(
        "button.tab",
        {
          class: on ? "tab--on" : "",
          title: note.path ?? "Not saved yet",
          // Dragged onto the document area, it opens beside the page (splitview.ts).
          draggable: "true",
          onDragstart: (event: DragEvent) => startTabDrag(event, note.id),
          onClick: () => tabs.select(note.id),
          onContextmenu: (event: MouseEvent) => {
            event.preventDefault();
            menuAt(event.clientX, event.clientY, tabMenuEntries(note.id, note.path));
          },
        },
        note.dirty ? h("span.tab__dot", { title: "Unsaved changes" }) : null,
        h("span.tab__name", { text: noteLabel(note) }),
        close,
      ),
    );
  }
  tabbar.appendChild(
    h("button.tabs__new", { text: "+", title: "New note", onClick: () => void file.new() }),
  );
}

/**
 * The menu bar shows one item as current: the menu that is open, or
 * Settings while its page is showing and no menu is open.
 */
function markOpenMenu(button: HTMLElement): void {
  for (const other of titlebar.querySelectorAll(".tb__item.is-open")) other.classList.remove("is-open");
  button.classList.add("is-open");
  button.setAttribute("aria-expanded", "true");
  const watch = () => {
    if (document.querySelector(".pop")) {
      requestAnimationFrame(watch);
      return;
    }
    button.classList.remove("is-open");
    button.setAttribute("aria-expanded", "false");
  };
  requestAnimationFrame(watch);
}

function paintChrome(): void {
  paintTabs();
  clear(titlebar);

  const menuBar = h("div.tb__menu", {});
  const menus: [string, () => MenuEntry[]][] = [
    ["File", fileEntries],
    ["Edit", editEntries],
    ["Insert", insertEntries],
    ["Project", projectEntries],
    ["View", viewEntries],
  ];
  const toggleDocs = () => docsOpen() ? closeDocs() : openDocs();
  const toggleSettings = () => settingsOpen() ? closeSettings() : openSettings();
  // Narrow tiles still need room for dragging and the window controls.
  const compactMenu = (): MenuEntry[] => [
    ...menus.map(([label, submenu]) => ({ label, submenu })),
    { label: "Documentation", shortcut: "F1", run: toggleDocs },
    { label: "Settings", shortcut: `${modKey} ,`, run: toggleSettings },
  ];
  const menuButton = (label: string, entries: () => MenuEntry[]) => {
    const button = h("button.tb__item", { text: label, "aria-haspopup": "menu" });
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      menu(button, entries());
      markOpenMenu(button);
    });
    return button;
  };
  const compact = menuButton("Menu", compactMenu);
  compact.classList.add("tb__compact");
  menuBar.append(compact, ...menus.map(([label, entries]) => menuButton(label, entries)));
  // Documentation and Settings open directly from the full menu bar.
  menuBar.append(
    h("button.tb__item", {
      text: "Documentation",
      title: "Documentation (F1)",
      class: docsOpen() ? "is-on" : "",
      onClick: (event: MouseEvent) => {
        event.stopPropagation();
        toggleDocs();
      },
    }),
    h("button.tb__item", {
      text: "Settings",
      title: `Settings (${modKey} ,)`,
      class: settingsOpen() ? "is-on" : "",
      onClick: (event: MouseEvent) => {
        event.stopPropagation();
        toggleSettings();
      },
    }),
  );

  // Let the desktop own the move so window managers and Tiling Shell
  // receive a native drag. The note title stays a rename button.
  const noteTitle = h("button.tb__title.electrobun-webkit-app-region-no-drag", {
    text: state.doc.title || "Untitled note",
    title: "Rename this note (F2)",
  });
  noteTitle.addEventListener("click", (event) => {
    event.stopPropagation();
    renameNote();
  });

  const drag = h(
    "div.tb__drag.electrobun-webkit-app-region-drag",
    {},
    noteTitle,
    h("span.tb__path", { text: fileName() }),
    state.dirty ? h("span.tb__dirty", { title: "Unsaved changes" }) : null,
  );
  drag.addEventListener("mousedown", (event) => {
    // Electrobun listens on document for presses of any mouse button.
    if (event.button !== 0) event.stopPropagation();
  });
  drag.addEventListener("dblclick", () => void windowChrome.control("toggleMaximize"));

  titlebar.append(
    h("div.tb__brand", {}, h("span.tb__mark", { html: iconSvg("lucide:file-text", 15) }), "Noter"),
    menuBar,
    drag,
    h(
      "div.tb__controls",
      {},
      windowButton("Minimise", `<path d="M2 5h6" stroke="currentColor" stroke-width="1.2"/>`, "minimize"),
      windowButton(
        "Maximise",
        `<rect x="2.2" y="2.2" width="5.6" height="5.6" fill="none" stroke="currentColor" stroke-width="1.2"/>`,
        "toggleMaximize",
      ),
      windowButton(
        "Close",
        `<path d="M2.4 2.4l5.2 5.2M7.6 2.4l-5.2 5.2" stroke="currentColor" stroke-width="1.2"/>`,
        "close",
        "tb__win--close",
      ),
    ),
  );

  paintStatus();
}

function paintStatus(): void {
  clear(statusbar);
  const words = docWordCount(state.doc);
  statusbar.append(
    h("span.status__file", { text: state.path ?? "Not saved yet" }),
    h("span.status__spacer"),
    h("span.status__hint", {
      text: plannerOpen()
        ? "Drag a bar to move it · its right end to stretch it · its dot onto another bar to link them · Insert adds · Alt Shift \u2192 indents"
        : studioOpen()
        ? "Drag a node's dot to link it · drag a link's hollow dot to bend it · space-drag pans"
        : `${state.doc.pages.length} page${state.doc.pages.length === 1 ? "" : "s"} · ${words} words · ${countBlocks(state.doc, "diagram") + countBlocks(state.doc, "sequence")} diagrams` +
          (countBlocks(state.doc, "project") ? ` · ${countBlocks(state.doc, "project")} plan${countBlocks(state.doc, "project") === 1 ? "" : "s"}` : ""),
    }),
  );
}

/* ------------------------------------------------------------------ *
 * Sidebar: the explorer (vaultview.ts): vault folders › notes › pages
 * ------------------------------------------------------------------ */

function paintSidebar(): void {
  // The body is kept across paints, so the explorer can see what had the focus (the filter, the pages) and keep it.
  const kept = sidebar.querySelector<HTMLElement>(":scope > .side__body");
  if (kept) {
    paintVault(kept);
    return;
  }
  clear(sidebar);
  const body = h("div.side__body");
  sidebar.append(
    body,
    // Shown only while the sidebar is hidden (CSS): a slim strip where it
    // was, with the way back to it.
    h(
      "div.side__rail",
      {},
      h("button.side__btn", {
        html: uiIcon("panel-left", 15),
        title: `Show the sidebar (${modKey} \\)`,
        "aria-label": "Show the sidebar",
        onClick: () => toggleSidebar(false),
      }),
    ),
  );
  paintVault(body);
}

/* ------------------------------------------------------------------ *
 * Page setup
 *
 * A note that prints has a page: a size, margins, and what runs along
 * the top of every sheet. It belongs to the document rather than to
 * whatever printer sees it last, so it is edited here and saved with
 * the note.
 * ------------------------------------------------------------------ */

function printDialog(): void {
  const setup = state.doc.print;
  const draft = { ...setup, margin: { ...setup.margin } };

  const number = (
    label: string,
    value: number,
    apply: (value: number) => void,
    step = 1,
  ): HTMLElement => {
    const el = h("input.dlg__input", {
      type: "number",
      value: String(value),
      step: String(step),
    }) as HTMLInputElement;
    el.addEventListener("input", () => apply(Number(el.value)));
    return field(label, el);
  };

  const text = (label: string, value: string, apply: (value: string) => void): HTMLElement => {
    const el = h("input.dlg__input", { value }) as HTMLInputElement;
    el.addEventListener("input", () => apply(el.value));
    return field(label, el);
  };

  modal("Page setup", (close) => [
    h(
      "div.modal__body.setup",
      {},
      h(
        "div.setup__row",
        {},
        field(
          "Paper",
          select(
            PAGE_SIZES.map((size) => ({ value: size, label: size })),
            draft.size,
            (value) => {
              draft.size = value as (typeof PAGE_SIZES)[number];
            },
          ),
        ),
        number("Body size (pt)", draft.fontSize, (value) => {
          draft.fontSize = value;
        }, 0.5),
      ),
      h("h4.setup__head", { text: "Margins, in millimetres" }),
      h(
        "div.setup__row",
        {},
        number("Top", draft.margin.top, (value) => {
          draft.margin.top = value;
        }),
        number("Right", draft.margin.right, (value) => {
          draft.margin.right = value;
        }),
        number("Bottom", draft.margin.bottom, (value) => {
          draft.margin.bottom = value;
        }),
        number("Left", draft.margin.left, (value) => {
          draft.margin.left = value;
        }),
      ),
      h("h4.setup__head", { text: "Running head" }),
      h(
        "div.setup__row",
        {},
        text("Left", draft.headerLeft, (value) => {
          draft.headerLeft = value;
        }),
        text("Right", draft.headerRight, (value) => {
          draft.headerRight = value;
        }),
      ),
      h("h4.setup__head", { text: "Type" }),
      text("Font stack", draft.fontFamily, (value) => {
        draft.fontFamily = value;
      }),
      h(
        "div.setup__row",
        {},
        field(
          "Page numbers",
          select(
            [
              { value: "yes", label: "Along the bottom" },
              { value: "no", label: "None" },
            ],
            draft.pageNumbers ? "yes" : "no",
            (value) => {
              draft.pageNumbers = value === "yes";
            },
          ),
        ),
        (() => {
          const el = h("input.dlg__input", { type: "color", value: draft.accent }) as HTMLInputElement;
          el.addEventListener("input", () => {
            draft.accent = el.value;
          });
          return field("Accent", el);
        })(),
      ),
      h("p.hint", {
        text: "A cover prints with no head and no number, and the body is numbered from the first page after the front matter.",
      }),
    ),
    h(
      "div.modal__foot",
      {},
      h("button.btn", { text: "Cancel", onClick: close }),
      h("button.btn.btn--primary", {
        text: "Apply",
        onClick: () => {
          setPrint(draft);
          close();
          toast("Page setup saved with the note", "ok");
        },
      }),
    ),
  ]);
}

/** One little dialog behind every rename in the app. */
function askForName(
  heading: string,
  label: string,
  current: string,
  apply: (value: string) => void,
  action = "Rename",
): void {
  modal(heading, (close) => {
    const input = h("input", { value: current }) as HTMLInputElement;
    const accept = () => {
      apply(input.value.trim() || current);
      close();
    };
    input.addEventListener("keydown", (event) => {
      if ((event as KeyboardEvent).key === "Enter") accept();
    });
    setTimeout(() => input.select(), 20);
    return [
      h("div.modal__body", {}, h("div.field", {}, h("label", { text: label }), input)),
      h(
        "div.modal__foot",
        {},
        h("button.btn.btn--quiet", { text: "Cancel", onClick: close }),
        h("button.btn.btn--primary", { text: action, onClick: accept }),
      ),
    ];
  });
}


/**
 * The note's own title: what the window bar shows, what the saved HTML
 * file is headed with, and what Save as offers as a file name.
 */
function renameNote(): void {
  askForName("Rename note", "Title", state.doc.title || "Untitled note", renameDoc);
}

/* ------------------------------------------------------------------ *
 * Save as / export dialogs
 *
 * Electrobun has no native save panel, so the app asks for the folder
 * through the open panel and takes the name here.
 * ------------------------------------------------------------------ */

/** A "save as type" choice: each option names the extension it writes. */
interface TypeChoice {
  options: { value: string; label: string; extension: string }[];
  value: string;
}

function nameDialog(
  title: string,
  suggestion: string,
  onAccept: (directory: string, filename: string, type?: string) => Promise<void>,
  types?: TypeChoice,
): Promise<boolean> {
  return new Promise((resolve) => {
    let listing: DirectoryListing = { path: "", parent: null, entries: [] };
    let done = false;

    modal(
      title,
      (close) => {
        const nameInput = h("input", { value: suggestion, id: "save-name" }) as HTMLInputElement;
        let type = types?.value;
        // Switching the type swaps the extension, as a native Save panel does.
        const typePicker = types
          ? select(
              types.options.map((option) => ({ value: option.value, label: option.label })),
              types.value,
              (value) => {
                const from = types.options.find((option) => option.value === type);
                const to = types.options.find((option) => option.value === value);
                type = value;
                if (!from || !to) return;
                const name = nameInput.value;
                nameInput.value = name.toLowerCase().endsWith(from.extension)
                  ? `${name.slice(0, -from.extension.length)}${to.extension}`
                  : `${name.replace(/\.[^.]*$/, "")}${to.extension}`;
              },
            )
          : null;
        const pathLabel = h("div.browser__path", { text: "" });
        const list = h("div.browser__list", {});

        const show = async (path?: string) => {
          listing = await rpc.listDirectory(path ? { path } : {});
          pathLabel.textContent = listing.path;
          clear(list);
          if (listing.parent) {
            list.appendChild(
              h("button.browser__row.browser__row--up", {
                text: "..",
                onClick: () => void show(listing.parent!),
              }),
            );
          }
          for (const entry of listing.entries) {
            list.appendChild(
              h("button.browser__row", {
                class: entry.isDirectory ? "browser__row--dir" : "",
                text: entry.name,
                onClick: () => {
                  if (entry.isDirectory) void show(entry.path);
                  else nameInput.value = entry.name;
                },
              }),
            );
          }
        };
        void show();

        const accept = async () => {
          const name = nameInput.value.trim();
          if (!name) return;
          done = true;
          close();
          await onAccept(listing.path, name, type);
          resolve(true);
        };

        nameInput.addEventListener("keydown", (event) => {
          if ((event as KeyboardEvent).key === "Enter") void accept();
        });

        return [
          h(
            "div.modal__body",
            {},
            h("div.browser", {}, pathLabel, list),
            h(
              "div.field",
              {},
              h("label", { text: "File name" }),
              nameInput,
              typePicker ? null : h("p.hint", { text: "Saved as a .noter.html file unless you are exporting." }),
            ),
            typePicker ? h("div.field", {}, h("label", { text: "Save as type" }), typePicker) : null,
            h(
              "div.row",
              {},
              h("button.btn.btn--quiet", {
                text: "Browse for folder",
                onClick: async () => {
                  const picked = await rpc.pickFolder({});
                  if (picked.path) void show(picked.path);
                },
              }),
            ),
          ),
          h(
            "div.modal__foot",
            {},
            h("button.btn.btn--quiet", { text: "Cancel", onClick: close }),
            h("button.btn.btn--primary", { text: "Save", onClick: () => void accept() }),
          ),
        ];
      },
      () => {
        if (!done) resolve(false);
      },
    );
  });
}

function safeName(value: string): string {
  return (value || "note").replace(/[\\/:*?"<>|]/g, "-");
}

/**
 * Save as. A note holding a plan can also be saved as MS Project XML;
 * one that came from a project file starts on that choice.
 */
async function saveAsDialog(): Promise<boolean> {
  const hasPlan = countBlocks(state.doc, "project") > 0;
  const format = hasPlan ? saveFormat() : "noter";
  const extension = format === "mspdi" ? ".xml" : ".noter.html";
  return nameDialog(
    "Save note as",
    `${safeName(state.doc.title)}${extension}`,
    async (dir, name, type) => {
      await file.saveAs(dir, name, type === "mspdi" ? "mspdi" : "noter");
    },
    hasPlan
      ? {
          value: format,
          options: [
            { value: "noter", label: "Noter note (.noter.html) — everything in the note", extension: ".noter.html" },
            { value: "mspdi", label: "MS Project XML (.xml) — opens in Microsoft Project", extension: ".xml" },
          ],
        }
      : undefined,
  );
}

const EXPORT_TITLE: Partial<Record<ExportFormat, string>> = {
  docx: "Export Word document",
  mspdi: "Export MS Project XML",
  xlsx: "Export Excel workbook",
  csv: "Export CSV task list",
};

const EXPORT_EXTENSION: Record<ExportFormat, string> = {
  html: "noter.html",
  json: "noter.json",
  svg: "svg",
  pdf: "pdf",
  docx: "docx",
  mspdi: "xml",
  xlsx: "xlsx",
  csv: "csv",
};

async function exportAs(format: ExportFormat, diagramId?: string): Promise<void> {
  await nameDialog(
    EXPORT_TITLE[format] ?? `Export ${format.toUpperCase()}`,
    `${safeName(state.doc.title)}.${EXPORT_EXTENSION[format]}`,
    async (dir, name) => {
      await file.export(format, dir, name, diagramId);
    },
  );
}

/**
 * A picture of a plan's view, PNG or SVG. The Gantt chart is the whole
 * plan as it is shown — its zoom, columns, folding, critical path — and
 * the planner's filter when that plan is open in it.
 */
async function exportPicture(blockId: string, view: PlanView, format: "png" | "svg"): Promise<void> {
  const site = findBlock(state.doc, blockId);
  if (!site || site.block.kind !== "project") return;
  const project = site.block.project;
  const open = state.plan.blockId === blockId;
  const svg = planPicture(project, view, { filter: open ? state.plan.filter : "", month: open ? state.plan.month : null });
  await nameDialog(
    `Export ${PLAN_VIEW_LABEL[view].toLowerCase()} as ${format.toUpperCase()}`,
    `${safeName(project.name)} - ${PLAN_VIEW_LABEL[view]}.${format}`,
    async (dir, name) => {
      const data = format === "svg" ? svg : await svgToPng(svg, 2);
      if (!data) {
        toast("The picture could not be drawn.", "error");
        return;
      }
      const result = await rpc.exportImage({ data, format, directory: dir, filename: name });
      toast(result.message || "Export cancelled", result.cancelled ? "info" : "ok");
    },
  );
}

/** Which view, which format: then the file name. */
function pictureDialog(blockId: string): void {
  let view: PlanView = "gantt";
  let format: "png" | "svg" = "png";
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

/** The plan formats: which plan, when the note holds more than one. */
async function exportPlan(format: "mspdi" | "xlsx" | "csv" | "svg" | "picture"): Promise<void> {
  const found = state.doc.pages.flatMap((page) =>
    page.blocks.filter((block) => block.kind === "project").map((block) => ({ page, block })),
  );
  if (!found.length) {
    toast("This note has no project plan. Insert one, or open a project file.", "error");
    return;
  }
  const preferred = found.find((entry) => entry.block.id === state.plan.blockId) ?? (found.length === 1 ? found[0] : null);
  const run = (blockId: string) => (format === "picture" ? pictureDialog(blockId) : void exportAs(format, blockId));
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
          text: `${entry.page.title} — ${blockSummary(entry.block)}`,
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

/** Which drawing to write out, when the note has more than one. */
async function exportDiagram(): Promise<void> {
  const found = state.doc.pages.flatMap((page) =>
    page.blocks
      .filter((block) => block.kind === "diagram" || block.kind === "sequence")
      .map((block) => ({ page, block })),
  );
  if (!found.length) {
    toast("This note has no diagrams yet", "error");
    return;
  }
  if (found.length === 1) {
    await exportAs("svg", found[0]!.block.id);
    return;
  }
  modal("Export a drawing", (close) => [
    h(
      "div.modal__body",
      {},
      ...found.map((entry) =>
        h("button.browser__row", {
          text: `${entry.page.title} — ${blockSummary(entry.block) || BLOCK_LABEL[entry.block.kind]}`,
          onClick: () => {
            close();
            void exportAs("svg", entry.block.id);
          },
        }),
      ),
    ),
    h("div.modal__foot", {}, h("button.btn.btn--quiet", { text: "Cancel", onClick: close })),
  ]);
}

setSaveAsPrompt(saveAsDialog);

/* ------------------------------------------------------------------ *
 * Starter diagrams
 * ------------------------------------------------------------------ */

async function insertTemplate(kind: TemplateKind): Promise<void> {
  const { template } = await import("./templates");
  const { fitCanvas } = await import("../shared/diagram");
  const id = blocks.insert("diagram", state.blockId);
  const site = findBlock(state.doc, id);
  if (!site || site.block.kind !== "diagram") return;
  const block = site.block;
  const elements = template(kind);
  block.diagram.elements.push(...elements);
  fitCanvas(block.diagram);
  paint("doc", "sidebar");
  const named: Record<TemplateKind, string> = {
    campus: "Campus topology",
    flow: "Business flow",
    cloud: "Cloud architecture",
    erd: "Entity relationship",
    network: "Network",
    bpmn: "BPMN process",
    rack: "Server rack",
    racks: "Rack row",
  };
  toast(`${named[kind]} diagram added`, "ok");
}

/**
 * A starter conversation. A sequence block is its own kind rather than
 * a diagram, so this drops the block and fills it rather than pushing
 * elements onto a canvas.
 */
async function insertSequence(kind: SequenceTemplateKind): Promise<void> {
  const { sequenceTemplate, SEQUENCE_TEMPLATES } = await import("./templates");
  const id = blocks.insert("sequence", state.blockId);
  const site = findBlock(state.doc, id);
  if (!site || site.block.kind !== "sequence") return;
  site.block.sequence = sequenceTemplate(kind);
  paint("doc", "sidebar");
  const named = SEQUENCE_TEMPLATES.find((entry) => entry.id === kind);
  toast(`${named?.label ?? "Sequence"} added`, "ok");
}

/**
 * A plan read from a project file, dropped into the note at the caret
 * rather than opened as a note of its own.
 */
async function insertPlanFromFile(): Promise<void> {
  const result = await rpc.openProject({});
  const plan = result.doc?.pages[0]?.blocks.find((block) => block.kind === "project");
  if (!plan || plan.kind !== "project") {
    if (result.message) toast(result.message, result.cancelled ? "error" : "info");
    return;
  }
  const id = blocks.insert("project", state.blockId);
  const site = findBlock(state.doc, id);
  if (!site || site.block.kind !== "project") return;
  site.block.project = plan.project;
  paint("doc", "sidebar");
  toast(`${plan.project.name} added`, "ok");
}

/* ------------------------------------------------------------------ *
 * Keyboard
 *
 * Two layers. File commands work wherever the caret is. Everything
 * else about the diagram waits until the caret is out of a text field,
 * so Ctrl A in a node's heading selects the heading rather than every
 * element on the page, and Ctrl C copies the words rather than the box
 * they sit in.
 * ------------------------------------------------------------------ */

/** True when every word of the text field in focus is picked. */
function fieldAllPicked(): boolean {
  const active = document.activeElement;
  if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) return false;
  if (!(active instanceof HTMLElement) || !active.isContentEditable) return false;
  const text = (active.textContent ?? "").trim();
  const picked = (window.getSelection()?.toString() ?? "").trim();
  return !text || picked === text;
}

function typing(): boolean {
  const active = document.activeElement;
  return (
    active instanceof HTMLInputElement ||
    active instanceof HTMLTextAreaElement ||
    active instanceof HTMLSelectElement ||
    (active instanceof HTMLElement && active.isContentEditable)
  );
}

/** The whole list, and the source of the shortcut sheet under View. */
const SHORTCUTS: { group: string; rows: [string, string][]; planner?: boolean }[] = [
  {
    group: "Anywhere",
    rows: [
      [`${modKey} ⇧ P`, "Command palette: every command by name"],
      [`${modKey} P`, "Go to a page, by name or directory"],
      [`${modKey} R`, "Go to a heading on this page"],
      [`${modKey} Alt P`, "Open a file from the vault"],
      [`${modKey} ,`, "Settings"],
      [`${modKey} F / ${modKey} H`, "Find, or find and replace, on this page"],
      ["F3 / ⇧ F3", "Next or previous match"],
      [`${modKey} ⇧ F`, "Find in notes: everywhere, a note, a project, a module, a page"],
      [`${modKey} ⇧ H`, "Replace across notes: a preview of every change, then one undo"],
      [`${modKey} \\`, "Show or hide the sidebar"],
      [`${modKey} Alt \\`, "Split view: the page again, on the right"],
      [`${modKey} Alt W`, `Close the active pane (${modKey} W closes the note)`],
      [`${modKey} Alt ← / →`, "Previous or next pane"],
      ["Drag a page or tab onto the page", "Split view: drop on an edge, the centre, or a layout at the top"],
      [`${modKey} + / ${modKey} − / ${modKey} 0`, "Bigger, smaller, or 100% interface"],
      [`${modKey} Alt N`, "Add to this note: page, directory, canvas, plan, daily note"],
      [`${modKey} Alt T`, "New note from a template"],
      [`${modKey} Alt D`, "Today's daily note"],
      [`${modKey} G / ${modKey} ⇧ G`, "Graph view, or this page's local graph"],
      [`${modKey} Alt M / ${modKey} Alt ↓ ↑ / F6`, "Add a comment on the selection; next or previous comment; page ↔ comments"],
      [`${modKey} + hover`, "Preview a link: a page link, @mention or backlink (Esc closes)"],
      ["F1", "Documentation: how everything works, searchable"],
      ["/ on an empty line", "Pick a block to put there"],
      ["Alt ⇧ ← → ↑ ↓ (page tree)", "Outdent, indent, move a page"],
    ],
  },
  {
    group: "Markdown",
    rows: [
      ["# / ## / ### then space", "Heading 1, 2, 3 (in a heading: change its level)"],
      ["- / 1. / [ ] / > then space", "Bulleted, numbered or to-do list, quote"],
      ["``` or ```lang, then Enter", "Code block (```mermaid, ```plantuml or ```c4 draws a diagram)"],
      ["--- / | a | b |, then Enter", "Divider, or a table with that header"],
      ["**b** *i* `c` ~~s~~ ==h==", "Bold, italic, code, strike, highlight"],
      ["[text](https://…)", "A link"],
      [`${modKey} Z right after`, "Back to the typed characters"],
      ["Backspace at the start", "A heading, quote or list item back to text"],
      [`${modKey} ⇧ V`, "Paste as plain text"],
    ],
  },
  {
    group: "Planner: tasks",
    planner: true,
    rows: [
      ["Insert", "New task below the picked one"],
      ["⇧ Insert", "New milestone below the picked one"],
      ["Del / Backspace", "Delete the picked tasks (with their subtasks), or the picked link"],
      ["F2, Enter, or just type", "Edit the picked task's name"],
      ["Double-click a cell", "Edit that cell; dates drop a calendar down"],
      ["↑ / ↓", "Pick the task above or below"],
      ["⇧ ↑ / ⇧ ↓", "Extend the pick"],
      ["Home / End", "Pick the first or last task"],
      [`${modKey} click / ⇧ click`, "Add a task to the pick, or pick a run"],
      [`${modKey} A`, "Pick every task on show"],
      [`${modKey} D`, "Duplicate the picked tasks, subtasks and all"],
      [`${modKey} C / ${modKey} X / ${modKey} V`, "Copy, cut, paste tasks after the pick"],
      ["Menu key / ⇧ F10", "The picked task's menu"],
      ["Esc", "Disarm Split, drop the pick, then close the planner"],
    ],
  },
  {
    group: "Planner: outline",
    planner: true,
    rows: [
      ["Alt ⇧ → / Alt ⇧ ←", "Indent, outdent"],
      ["Alt ⇧ ↑ / Alt ⇧ ↓", "Move among its siblings, subtasks and all"],
      ["Alt → / Alt ←", "Unfold, fold the picked summary"],
      ["Alt ⇧ −", "Fold the picked summaries"],
      ["Alt ⇧ =", "Unfold the picked summaries, all levels"],
      ["Alt ⇧ *", "Unfold everything"],
      ["Drag a row", "Move it before or after a task, or onto one to put it inside"],
      ["Pick rows, then drag", "Move them together, in order; Esc gives up"],
    ],
  },
  {
    group: "Planner: links",
    planner: true,
    rows: [
      [`${modKey} F2`, "Link the picked tasks, in the order picked"],
      [`${modKey} ⇧ F2`, "Remove their links"],
      ["Drag a bar's dot onto a task", "Link them, finish to start"],
      ["Click a link", "Pick it (Del removes it)"],
      ["Double-click a link", "Set its type and lag"],
    ],
  },
  {
    group: "Planner: editing a cell",
    planner: true,
    rows: [
      ["Enter / ⇧ Enter", "Save, and go to the row below or above"],
      ["Tab / ⇧ Tab", "Save, and edit the next or previous column"],
      ["Esc", "Leave the cell as it was"],
      ["Alt ↓ in Start or Finish", "Into the calendar beside the cell"],
      ["Duration", "5, 5d, 2w, 1.5d, 4h, 90m, 0 for a milestone"],
      ["Start, Finish", "2026-10-19, 19.10.2026, 2026-10-19 13:00"],
      ["Predecessors", "3, 5SS+2d, 7FF-4h — rows by number"],
      ["Resource Names", "Ana, Dan[50%] — new names become resources"],
    ],
  },
  {
    group: "Planner: chart (mouse)",
    planner: true,
    rows: [
      ["Drag a bar", "Move the task (an auto task gets start no earlier than)"],
      ["Drag a bar's right or left end", "Change its finish or its start, and so its duration"],
      ["Drag the handle at a bar's foot", "Set its % complete"],
      ["Split, then click a bar", "Pause the task there"],
      ["Double-click a bar", "Open its details"],
      ["Right-click a row or a bar", "The task menu (a link, a heading or empty space have their own)"],
      ["Click the Timeline strip", "Scroll the chart there"],
    ],
  },
  {
    group: "Planner: views and files",
    planner: true,
    rows: [
      [`${modKey} + / ${modKey} −`, "Zoom in, zoom out (Day, Week, Month)"],
      [`${modKey} F`, "Filter the tasks"],
      [`${modKey} Z / ${modKey} ⇧ Z`, "Undo, redo"],
      [`${modKey} S / ${modKey} ⇧ S`, "Save, save as (Noter note or MS Project XML)"],
      [`${modKey} ⇧ N`, "New project plan"],
      ["Date picker: arrows", "A day, or a week up and down"],
      ["Date picker: Page Up / Page Down", "A month back or on"],
      ["Date picker: Home / End", "Monday, Sunday of the week"],
      ["Date picker: Enter / Esc", "Pick, close"],
      ["? or F1", "This list"],
      ["Tab, ← / →", "Between the toolbars, then along one; Enter or Space presses"],
    ],
  },
  {
    group: "Notes",
    rows: [
      [`${modKey} N`, "New note"],
      [`${modKey} O`, "Open a note"],
      [`${modKey} S`, "Save"],
      [`${modKey} ⇧ S`, "Save as"],
      [`${modKey} W`, "Close the note"],
      [`${modKey} ⇥ / ${modKey} ⇧ ⇥`, "Next note, previous note"],
      [`${modKey} 1 … 9`, "Jump to a note by number"],
      ["F2", "Rename the note"],
      [`${modKey} Z / ${modKey} ⇧ Z`, "Undo, redo"],
      [`${modKey} G / ${modKey} ⇧ G`, "Graph view, local graph"],
    ],
  },
  {
    group: "Blocks",
    rows: [
      [`${modKey} C / ${modKey} X`, "Copy, cut the block the caret is in"],
      [`${modKey} V`, "Paste blocks below it — any open note"],
      [`${modKey} ⇧ V`, "Paste blocks while typing"],
      [`${modKey} D`, "Duplicate the block"],
      ["Drag ⠿", "Move a block; drop it on a page in the sidebar to send it there"],
      [`${modKey}-drag`, "Copy instead of move — blocks, rows, columns, pages"],
      ["Drag across blocks", "Pick every block from there to here; ⇧ click extends"],
      [`${modKey} A`, "Pick every block (twice while typing)"],
      [`${modKey} C / X / V / D`, "Copy, cut, paste over, duplicate the picked blocks"],
      ["Del / Esc", "Delete the picked blocks, drop the pick"],
      ["Right-click", "What the block, the words or the page offer"],
    ],
  },
  {
    group: "Timelines",
    rows: [
      ["Drag a bar", "Slide it along its row, or into another row"],
      ["Drag a bar's end", "Stretch or shrink it"],
      ["Drag across a row", "Draw a new bar; double-click drops a one-column one"],
      [`${modKey}-drag a bar`, "Put down a copy"],
      ["Drag ⠇", "Move the row"],
      ["Esc", "Give the drag up"],
    ],
  },
  {
    group: "Table rows and columns",
    rows: [
      ["Click a grip", "Pick the row or column; ⇧ click extends"],
      [`${modKey} C / ${modKey} X / ${modKey} V`, "Copy, cut, paste after the pick"],
      [`${modKey} D / Del`, "Duplicate, delete the pick"],
      ["Drag a grip", "Reorder, or drop into another table, a list, between blocks"],
      [`${modKey} V in a cell`, "Copied rows land below it; spreadsheet cells fill from it"],
    ],
  },
  {
    group: "Text",
    rows: [
      [`${modKey} B / I / U`, "Bold, italic, underline"],
      ["Select words", "The toolbar: colour, highlight, tags, links"],
    ],
  },
  {
    group: "Diagram tools",
    rows: [
      ["V N E R T Z L H", "Select, node, entity, rack, text, zone, link, pan"],
      ["C", "Wire with a cable: the last one picked, or automatic"],
      ["Double-click", "Edit a heading"],
      ["⇧ double-click", "Edit a node's body text"],
      ["Enter", "Edit what is selected"],
      ["Drag a blue dot", "Draw a link from that side"],
      ["Drag with the link tool", "A line between nodes, or floating free"],
      ["Drag a device in a picked rack", "Move it to another slot, or into another rack"],
      ["Double-click a device", "Name it"],
    ],
  },
  {
    group: "Diagram editing",
    rows: [
      [`${modKey} C / ${modKey} X / ${modKey} V`, "Copy, cut, paste elements"],
      [`${modKey} D`, "Duplicate"],
      [`${modKey} A`, "Select everything"],
      [`${modKey} G / ${modKey} ⇧ G`, "Group, ungroup"],
      ["Del", "Delete"],
      ["[ / ]", "Send to back, bring to front"],
      ["Arrows", "Nudge by one grid step"],
      ["⇧ arrows", "Nudge by five"],
      ["Alt arrows", "Nudge by one unit"],
      ["Esc", "Drop the selection, then close the diagram"],
    ],
  },
  {
    group: "While dragging",
    rows: [
      ["Alt", "Ignore the grid and the alignment guides"],
      ["⇧ click", "Add to or remove from the selection"],
    ],
  },
  {
    group: "Getting around",
    rows: [
      ["Space-drag, middle-drag", "Pan"],
      [`${modKey} wheel`, "Zoom"],
      [`${modKey} 0 / ${modKey} 1`, "Actual size, fit to window"],
      ["G", "Show or hide the grid"],
      ["?", "This list"],
    ],
  },
];

/** The shortcut sheet: everything, or (from the planner) the planner's keys first. */
function shortcutSheet(onlyPlanner = false): void {
  const sections = onlyPlanner ? SHORTCUTS.filter((section) => section.planner) : [...SHORTCUTS.filter((s) => !s.planner), ...SHORTCUTS.filter((s) => s.planner)];
  modal(onlyPlanner ? "Planner keyboard shortcuts" : "Keyboard shortcuts", (close) => [
    h(
      "div.modal__body.shortcuts",
      {},
      ...sections.map((section) =>
        h(
          "section.shortcuts__group",
          {},
          h("h4", { text: section.group }),
          h(
            "dl",
            {},
            ...section.rows.flatMap(([keys, what]) => [
              h("dt", {}, h("kbd", { text: keys })),
              h("dd", { text: what }),
            ]),
          ),
        ),
      ),
    ),
    h(
      "div.modal__foot",
      {},
      onlyPlanner
        ? h("button.btn.btn--quiet", {
            text: "All of Noter's shortcuts",
            onClick: () => {
              close();
              shortcutSheet(false);
            },
          })
        : null,
      h("button.btn.btn--primary", { text: "Close", onClick: close }),
    ),
  ]);
}

setPlannerHelp(() => shortcutSheet(true));

/**
 * Copy, cut, paste and duplicate for whole blocks: what the studio
 * does for diagram elements, out here in the document. The clipboard
 * spans the open notes, so this is how a block crosses from one file
 * to another. Returns true when handled.
 *
 * A text field outranks them while something is selected in it — a
 * copy is then about the words. With nothing selected there is nothing
 * to copy but the block the caret is in, so that is what is taken. A
 * paste always belongs to the field while the caret is in text, which
 * is why blocks land there with Shift held.
 */
function blockModKey(event: KeyboardEvent, key: string, inText: boolean): boolean {
  // Select-all out of a field, or again once the field is all picked,
  // picks every block on the page.
  if (key === "a" && (!inText || fieldAllPicked())) {
    blockRange.all();
    return true;
  }
  // A run of whole blocks outranks the one block in hand.
  if (!inText && blockRange.active()) {
    switch (key) {
      case "c":
        return blockRange.copy();
      case "x":
        return blockRange.cut();
      case "v":
        if (!blocks.clipboardHasContent()) return false;
        return blockRange.paste();
      case "d":
        return blockRange.duplicate();
    }
  }
  // Rows or columns picked in a table outrank the block they sit in.
  if (!inText && tablePick.current()) {
    switch (key) {
      case "c":
        return tableOps.copy();
      case "x":
        return tableOps.cut();
      case "v":
        return tableOps.paste() || (blocks.paste(), true);
      case "d":
        return tableOps.duplicate();
    }
  }
  const wordsPicked = inText && !!window.getSelection()?.toString();
  switch (key) {
    case "c":
      if (wordsPicked || !state.blockId) return false;
      return blocks.copy();
    case "x":
      if (wordsPicked || !state.blockId) return false;
      blocks.cut();
      return true;
    case "v":
      if ((inText && !event.shiftKey) || !blocks.clipboardHasContent()) return false;
      blocks.paste();
      return true;
    case "d":
      if (!state.blockId) return false;
      blocks.duplicate(state.blockId);
      return true;
    default:
      return false;
  }
}

/** Diagram shortcuts that carry a modifier. Returns true when handled. */
function studioModKey(event: KeyboardEvent, key: string): boolean {
  switch (key) {
    case "g":
      if (event.shiftKey) ungroupSelected();
      else groupSelected();
      return true;
    case "a":
      selectAll();
      return true;
    case "c":
      copySelection();
      return true;
    case "x":
      cutSelection();
      return true;
    case "v":
      // Shift pastes where the copy came from; otherwise it lands
      // under the pointer, or nudged off the original.
      pasteClipboard(event.shiftKey ? undefined : (pasteAnchor() ?? undefined));
      return true;
    case "d":
      duplicateSelected();
      return true;
    case "=":
    case "+":
      zoomBy(1.1);
      return true;
    case "-":
      zoomBy(1 / 1.1);
      return true;
    case "0":
      setZoom(1);
      return true;
    case "1":
      zoomToFit();
      return true;
    default:
      return false;
  }
}

/** Diagram shortcuts with no modifier. Returns true when handled. */
function studioPlainKey(event: KeyboardEvent): boolean {
  if (event.key === "Escape") {
    if (state.dia.selection.size) clearSelection();
    else studio.close();
    return true;
  }
  if (event.key === "Delete" || event.key === "Backspace") {
    deleteSelected();
    return true;
  }
  if (event.key === "Enter") {
    const first = [...state.dia.selection][0];
    if (!first) return false;
    startEditing(first);
    return true;
  }
  if (event.key === "[" || event.key === "]") {
    if (!state.dia.selection.size) return false;
    reorder(event.key === "]" ? "front" : "back");
    return true;
  }
  if (event.key === "?") {
    shortcutSheet();
    return true;
  }

  const tools: Record<string, typeof state.dia.tool> = {
    v: "select",
    n: "node",
    e: "entity",
    r: "rack",
    t: "text",
    z: "zone",
    l: "link",
    h: "pan",
  };
  // C wires with the last cable picked, or lets the ends choose one.
  if (event.key.toLowerCase() === "c") {
    state.dia.cable = state.dia.cable ?? "auto";
    state.dia.tool = "link";
    paint("palette", "canvas");
    return true;
  }

  const tool = tools[event.key.toLowerCase()];
  if (tool) {
    state.dia.tool = tool;
    paint("palette", "canvas");
    return true;
  }

  if (event.key.toLowerCase() === "g") {
    const d = diagram();
    if (!d) return false;
    d.canvas.showGrid = !d.canvas.showGrid;
    paint("canvas", "inspector");
    return true;
  }

  if (event.key.startsWith("Arrow") && state.dia.selection.size) {
    const d = diagram();
    if (!d) return false;
    // A grid step (Shift: five) while snapping, else 1 px (Shift: 10); Alt 1 px.
    const delta = arrowDelta(event.key, nudgeStep({ shift: event.shiftKey, alt: event.altKey }, d.canvas));
    if (delta) nudge(delta.x, delta.y);
    return true;
  }

  return false;
}

// Ctrl Shift P opens the command palette from anywhere: caught before
// any field or editor sees the key, and by the physical key, so a
// keyboard layout or Caps Lock cannot change it.
document.addEventListener(
  "keydown",
  (event) => {
    if ((event.ctrlKey || event.metaKey) && event.shiftKey && !event.altKey && (event.code === "KeyP" || event.key.toLowerCase() === "p")) {
      event.preventDefault();
      event.stopPropagation();
      openCommandPalette();
      return;
    }
    // Ctrl P: go to a page (Sublime's Goto Anything); Ctrl Alt P: a file in the vault.
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.code === "KeyP") {
      event.preventDefault();
      event.stopPropagation();
      if (event.altKey) void openVaultFile();
      else void goToPage();
    }
  },
  true,
);

document.addEventListener("keydown", (event) => {
  const mod = event.metaKey || event.ctrlKey;
  const inText = typing();

  // Ctrl-Tab walks the open notes wherever the caret is.
  if (event.key === "Tab" && mod) {
    event.preventDefault();
    tabs.step(event.shiftKey ? -1 : 1);
    return;
  }

  if (mod) {
    const key = event.key.toLowerCase();
    // App-wide commands: wherever the caret is, whatever mode is open.
    if (key === ",") {
      event.preventDefault();
      if (settingsOpen()) closeSettings();
      else openSettings();
      return;
    }
    // Search every note (IntelliJ's Find in Files), from anywhere.
    if (key === "f" && event.shiftKey) {
      event.preventDefault();
      openFindInNotes();
      return;
    }
    // Replace across notes: Find in Notes with Replace shown.
    if (key === "h" && event.shiftKey) {
      event.preventDefault();
      openFindInNotes(undefined, { replace: true });
      return;
    }
    // The find bar is the document's; the planner has its own Ctrl F.
    if (!plannerOpen() && !studioOpen() && (key === "f" || key === "h")) {
      event.preventDefault();
      if (key === "h") openReplaceBar();
      else openFindBar();
      return;
    }
    // Ctrl R: go to a heading on this page (and never reload the window).
    if (key === "r" && !event.shiftKey) {
      event.preventDefault();
      if (!plannerOpen() && !studioOpen()) void goToHeading();
      return;
    }
    if (key === "\\") {
      event.preventDefault();
      toggleSidebar();
      return;
    }
    if (event.altKey && (key === "n" || key === "d" || key === "t")) {
      event.preventDefault();
      if (key === "n") addMenu({ x: 260, y: 90 });
      else if (key === "d") openDailyNote();
      else newNoteFromTemplate();
      return;
    }
    // File commands answer wherever the caret is.
    if (key === "s") {
      event.preventDefault();
      void (event.shiftKey ? saveAsDialog() : file.save());
      return;
    }
    if (key === "n" && !event.shiftKey) {
      event.preventDefault();
      void newNote();
      return;
    }
    if (key === "n" && event.shiftKey) {
      event.preventDefault();
      void file.newProject();
      return;
    }
    if (key === "o") {
      event.preventDefault();
      void file.open();
      return;
    }
    if (key === "w") {
      event.preventDefault();
      void file.close();
      return;
    }
    // Ctrl-1..9 picks a note; Ctrl-Tab steps through them. Inside the
    // studio the digits are zoom commands, so they only mean notes out
    // here in the document.
    if (!studioOpen() && /^[1-9]$/.test(event.key)) {
      event.preventDefault();
      tabs.at(Number(event.key) - 1);
      return;
    }
    if (key === "z" && !inText) {
      event.preventDefault();
      if (event.shiftKey) redo();
      else undo();
      return;
    }
    if (key === "y" && !inText) {
      event.preventDefault();
      redo();
      return;
    }
    // The planner has keys of its own: Ctrl F2, Ctrl F, Ctrl +/−.
    if (plannerOpen()) {
      if (plannerKey(event, inText)) event.preventDefault();
      return;
    }
    // Anything below is about the drawing, and a text field outranks it.
    if (studioOpen()) {
      if (!inText && studioModKey(event, key)) event.preventDefault();
      return;
    }
    // Ctrl + / − / 0: the whole interface's size (the planner and the
    // studio zoom their own canvas with these, above).
    if (key === "=" || key === "+" || key === "-" || (key === "0" && !inText)) {
      event.preventDefault();
      zoomInterface(key === "0" ? 0 : key === "-" ? -0.1 : 0.1);
      return;
    }
    // Ctrl+G: the graph view (Ctrl+Shift+G: local graph); in the studio it groups.
    if (key === "g") {
      event.preventDefault();
      openGraph({ local: event.shiftKey });
      return;
    }
    if (blockModKey(event, key, inText)) event.preventDefault();
    return;
  }

  if (plannerOpen()) {
    if (plannerKey(event, inText)) event.preventDefault();
    return;
  }

  if (event.key === "F3" && !studioOpen()) {
    event.preventDefault();
    if (event.shiftKey) findPrevious();
    else findNext();
    return;
  }

  // F1 is help: the documentation (the shortcut sheet is ? and View › Keyboard shortcuts;
  // in the planner, F1 is its own key list, handled above).
  if (event.key === "F1") {
    event.preventDefault();
    if (docsOpen()) closeDocs();
    else openDocs();
    return;
  }

  if (event.key === "F2" && !inText && !studioOpen()) {
    event.preventDefault();
    renameNote();
    return;
  }

  if (studioOpen()) {
    if (inText) return;
    if (event.key === "F2") {
      const first = [...state.dia.selection][0];
      if (first) {
        event.preventDefault();
        startEditing(first);
      }
      return;
    }
    if (studioPlainKey(event)) event.preventDefault();
    return;
  }

  if (inText) return;

  if (event.key === "?") {
    event.preventDefault();
    shortcutSheet();
    return;
  }

  if (blockRange.active()) {
    if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      blockRange.remove();
      return;
    }
    if (event.key === "Escape") {
      blockRange.clear();
      return;
    }
    if (event.shiftKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      event.preventDefault();
      const page = currentPage();
      const ids = page.blocks.map((block) => block.id);
      const anchor = blockRange.anchor()!;
      const head = state.blockId && ids.includes(state.blockId) ? state.blockId : anchor;
      const next = ids[ids.indexOf(head) + (event.key === "ArrowUp" ? -1 : 1)];
      if (next) blockRange.set(anchor, next);
      return;
    }
  }

  if (tablePick.current()) {
    if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      tableOps.remove();
      return;
    }
    if (event.key === "Escape") {
      tablePick.set(null);
      return;
    }
  }

  if (event.key === "Escape") {
    state.blockId = null;
    paint("doc");
  }
});

/* ------------------------------------------------------------------ *
 * Dropping a file on the window
 * ------------------------------------------------------------------ */

/** The project formats only MPXJ reads: see `PROJECT_EXTENSIONS` in bun/projectfiles.ts. */
const BINARY_PLAN = /\.(mpp|mpt|mpx|xer|pmxml|pp|pod|gan|planner|sdef|fts|prx|ppx|cdpx|cdpz|xlsx|xlsm)$/i;

window.addEventListener("dragover", (event) => event.preventDefault());
window.addEventListener("drop", (event) => {
  event.preventDefault();
  const dropped = [...(event.dataTransfer?.files ?? [])];
  if (!dropped.length) return;
  // Several files at once: each opens in its own tab, in the order they
  // were dropped.
  // A binary plan (.mpp and the rest) goes to the Bun process as bytes;
  // everything else, plan XML and CSV included, reads as text here.
  void (async () => {
    for (const item of dropped) {
      if (BINARY_PLAN.test(item.name)) await file.dropProject(item);
      else if (isVaultFileName(item.name)) await openDroppedFile(item);
      else await file.openText(await item.text(), item.name);
    }
  })();
});

/* ------------------------------------------------------------------ *
 * Boot
 * ------------------------------------------------------------------ */

applyCachedTheme();
applyCachedLook();
restoreSidebar();
trackOverlayFrame(docHost);
mountEditor(docHost);
mountDnd(docHost, sidebar);
mountSplitView(docHost);
mountPalette(document.getElementById("palette")!);
mountCanvas(document.getElementById("canvas")!);
mountInspector(document.getElementById("inspector")!);
mountStudio(document.getElementById("studio")!, document.getElementById("studio-bar")!);
mountPlanner(
  document.getElementById("planner")!,
  document.getElementById("planner-bar")!,
  document.getElementById("planner-body")!,
);
setPlanPictureExport((blockId, view, format) => {
  if (view && format) void exportPicture(blockId, view, format);
  else pictureDialog(blockId);
});
setPlannerExport((format, blockId) => {
  if (format === "pdf" || format === "docx") void exportAs(format);
  else void exportAs(format, blockId);
});

setPainter("chrome", paintChrome);
setPainter("sidebar", paintSidebar);
setPainter("doc", () => {
  renderPanes(); // first, so #doc is in the active pane when the editor draws
  paintDoc();
  paintStudio();
});
setPainter("canvas", () => {
  paintStudio();
  paintCanvas();
});
setPainter("palette", paintPalette);
setPainter("planner", paintPlanner);
setPainter("inspector", paintInspector);

// The shared services' app side (platform.ts): core actions, the palette's "Selection" group.
installPlatform({ exportPages: (ids) => exportSubtreeDialog(ids) });
// The explorer's head ends with the way to hide the sidebar.
setExplorerHooks({
  headExtras: () => [
    h("button.side__btn", {
      html: uiIcon("panel-left", 14),
      title: `Hide the sidebar (${modKey} \\)`,
      "aria-label": "Hide the sidebar",
      onClick: () => toggleSidebar(true),
    }),
  ],
});
setSidebarHooks({
  pageEntries: (page) => [
    { group: "Export and import" },
    {
      label: page.folderKind ? `Export this ${page.folderKind.toLowerCase()}\u2026` : "Export this page and its sub-pages\u2026",
      icon: iconSvg("lucide:external-link", 14),
      hint: "Markdown folder, one file, a note, PDF or Word",
      run: () => exportSubtreeDialog(page.id),
    },
    { label: "Import into it\u2026", icon: iconSvg("lucide:folder-open", 14), hint: "Markdown, a vault folder, a note, JSON Canvas", run: () => importIntoDialog(page.id) },
  ],
});
// The "+" menu offers a canvas page (Excalidraw; canvaspage.ts).
registerPageKind({
  label: "Drawing",
  hint: "Excalidraw whiteboard: sketch, shapes, arrows, Mermaid, images",
  icon: iconSvg("lucide:pen-line", 15),
  make: () => [newCanvasPage("Drawing", 0)],
});
setSettingsHooks({
  shortcuts: () => shortcutSheet(),
  saveAsTemplate: () => saveAsTemplateDialog(),
  // Settings and Documentation take the same place: one opening closes the other.
  changed: () => {
    if (settingsOpen()) closeDocs();
    paint("chrome");
  },
});
setDocsHooks({
  shortcuts: () => SHORTCUTS,
  openPractice: () => file.openDoc(practiceNote()),
  beforeOpen: () => closeSettings(),
  changed: () => paint("chrome"),
});
registerDocsCommands();
registerReplaceActions();
// Every menu entry is a command in the palette (Ctrl Shift P).
registerShellCommands({ File: fileEntries, Edit: editEntries, Insert: insertEntries, Project: projectEntries, View: viewEntries });
registerWorkspaceCommands({
  showExplorer: () => {
    toggleSidebar(false);
    paint("sidebar");
    document.querySelector<HTMLElement>("#sidebar .explorer__filter")?.focus();
  },
});
onSystemScheme(setDesktopScheme);

/** What a settings change means for the window. */
function applySettings(next: AppSettings, previous: AppSettings | null): void {
  if (!previous || next.theme !== previous.theme) setThemePreference(next.theme);
  if (!previous ? next.uiZoom !== 1 : next.uiZoom !== previous.uiZoom) void rpc.setPageZoom({ zoom: next.uiZoom });
  document.body.classList.toggle("page-paper", next.pageWidth === "paper");
  if (previous) paint();
}
onSettingsChange((next, previous) => applySettings(next, previous));

setLoadedHook(() => {
  const page = currentPage();
  state.blockId = page.blocks[0]?.id ?? null;
});

// The frameless window's edges and corners resize it (layout.ts).
mountResizeGrips();
mountSidebarResizer(document.getElementById("sidebar")!);
attachHoverPreview(); // Ctrl + hover over a link previews its page (hoverpreview.ts).
paint();

// First run gets the sample note so the app opens with something to
// look at; after that it starts on a blank page.
void (async () => {
  try {
    const system = await loadSettings();
    initTheme(settings().theme, system);
    initLook();
    applySettings(settings(), null);
  } catch (error) {
    console.error("Settings could not be read", error);
  }
  void startPlugins().catch((error) => console.error("Plugins failed to start", error));
  // Last time's tabs come back (session.ts), unsaved notes from their
  // drafts (Sublime's hot exit); with sessions off, just the drafts.
  let restored = 0;
  if (settings().drafts) startDrafts();
  if (settings().reopenSession) restored = await restoreSession(settings().drafts).catch(() => 0);
  else if (settings().drafts) restored = await restoreDrafts().catch(() => 0);
  startSession();
  const info = await rpc.fileInfo({});
  // A file opened from the desktop wins over the welcome note.
  const paths = (await rpc.takeOpenRequests({})).paths ?? [];
  if (paths.length) {
    for (const path of paths) await file.open(path);
  } else if (info.firstRun && !restored) await file.sample();
  else paint();
})();
