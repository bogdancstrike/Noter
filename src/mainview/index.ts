import { noteFocusBeforeMenu, sublimeEditEntries } from "./editmenu";
import { BLOCK_LABEL, blockSummary, countBlocks, docWordCount, findBlock } from "../shared/document";
import { iconSvg } from "../shared/icons";
import { installRasterIcons } from "./iconsets";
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
import { clear, closeMenu, field, h, menu, menuAt, modal, select, toast, type MenuEntry } from "./dom";
import { blockPickerMenuEntries, deleteBlockByKey, focusBlock, growItemPick, historyKey, mountEditor, moveBlockByKey, openBlockPicker, paintDoc, pickedKey } from "./editor";
import { commentsViewEntries } from "./commentsview";
import { mountDnd, startDrag } from "./dnd";
import { mountInspector, paintInspector } from "./inspector";
import { mountPalette, paintPalette } from "./palette";
import {
  blockRange,
  itemRange,
  onNavigate,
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
  setSaveBackConfirm,
  exportWithType,
  setWorkspaceOpener,
  state,
  plannerOpen,
  studio,
  studioOpen,
  onSystemScheme,
  tabs,
  undo,
  windowChrome,
  DOCUMENT_FILE,
  log as logToBackend,
} from "./state";
import { mountStudio, paintStudio } from "./studio";
import { arrowDelta, nudgeStep } from "../shared/studiogeom";
import { discardDialog, setPlannerHelp, mountPlanner, paintPlanner, plannerKey, setPlanPictureExport, setPlannerExport } from "./planner";
import { PLAN_VIEWS, PLAN_VIEW_LABEL, planPicture, type PlanView } from "../shared/pictures";
import { svgToPng } from "./raster";
import { fileStem, fileType, fileTypes, openingType, setFileNameDialog, writingType, type FileType } from "./filetypes";
import { insertBase } from "./baseview";
import { insertEmbed } from "./embedview";
import { openGraph } from "./graphview";
import { exportCanvasDialog, exportMarkdownFile, exportMarkdownVault, isVaultFileName, openCanvasFile, openDroppedFile, openMarkdownFile, openMarkdownFolder } from "./vaultops";
import type { SequenceTemplateKind, TemplateKind } from "./templates";
import { addMenu, focusNewPage, newFolderDialog, newPageDialog, openDailyNote, registerPageKind, setSidebarHooks } from "./sidebar";
import { tabMove } from "./keynav";
import { installPlatform } from "./platform";

// Under the system's window frame (Linux): no window buttons of our own.
void rpc
  .windowFrame({})
  .then(({ native }) => document.documentElement.classList.toggle("native-frame", native))
  .catch(() => {});
import { newCanvasPage } from "../shared/document";
import { defaultNoteChoice, docFor, templateGallery } from "./templategallery";
import { closeSettings, openSettings, setSettingsHooks, settingsOpen } from "./settingsview";
import { practiceNote } from "./docs/practice";
import { closeDocs, docsOpen, openDocs, registerDocsCommands, setDocsHooks } from "./docsview";
import { changeSettings, fontStamp, interfaceSize, loadSettings, NO_ZOOM, onSettingsChange, setInterfaceSize, settings, settingsSaved } from "./settings";
import { applyCachedTheme, initTheme, setDesktopScheme, setThemePreference, themePreference } from "./theme";
import { applyCachedLook, initLook } from "./personalize";
import { applyCachedFontPruning, refreshFontPruning } from "./fontprune";
import { onPageTone } from "./pagetone";
import { mountResizeGrips, mountSidebarResizer, restoreSidebar, toggleSidebar, trackOverlayFrame } from "./layout";
import { mountSplitView, renderPanes, splitViewEntries, startTabDrag } from "./splitview";
import { restoreDrafts, startDrafts } from "./drafts";
import { openWorkspaceFile, restoreSession, saveWorkspaceAs, startSession } from "./session";
import { paintVault, refreshVault, setExplorerHooks } from "./vaultview";
import { startVaultWatch } from "./vaultwatch";
import "./graphactions";
import { exportNoteDialog, exportSubtreeDialog, importIntoDialog } from "./vaultops";
import { openCommandPalette } from "./commandpalette";
import { registerCommand, registerShellCommands, runCommand } from "./commands";
import { contextContributions, menuContributions, onMenusChanged, topMenus } from "./menuregistry";
import { refreshStatus, registerStatusItem, setStatusRefresh, statusItems } from "./statusitems";
import { setSidebarPanelHost } from "./sidebarpanels";
import { goToHeading, goToPage, openVaultFile, registerWorkspaceCommands } from "./workspacecommands";
import { startPlugins } from "./plugins/host";
import { uiIcon } from "./uiicons";
import { findNext, findPrevious, openFindBar, openReplaceBar } from "./findbar";
import { openFindInNotes } from "./findinnotes";
import { canUndoReplace, undoLastReplace } from "./replaceacross";
import { registerReplaceActions } from "./replaceactions";
import { attachHoverPreview } from "./hoverpreview";
import { allKeyCommands, commandForEvent, isExtraKeyCommand, formatShortcut, keyLabel, normalizeAccelerator, onKeymapChange, withKey } from "./keymap";
import { SURFACE_KEYS } from "./surfacekeys";
import { startupRequest } from "./rpcretry";

const titlebar = document.getElementById("titlebar")!;
const tabbar = document.getElementById("tabs")!;
const sidebar = document.getElementById("sidebar")!;
const docHost = document.getElementById("doc")!;
const statusbar = document.getElementById("statusbar")!;

/* ------------------------------------------------------------------ *
 * Menus
 * ------------------------------------------------------------------ */

/**
 * File: what is done most sits at the top level (new, open, save,
 * close); the rest is grouped one level down, so the menu fits a short
 * window without scrolling.
 */
function fileEntries(): MenuEntry[] {
  const several = tabs.list().length > 1;
  return [
    { label: "New note", shortcut: keyLabel("note.new"), run: () => void newNote() },
    { label: "New note from a template\u2026", shortcut: keyLabel("note.template"), run: () => newNoteFromTemplate() },
    { label: "New", submenu: newEntries },
    { separator: true },
    { label: "Open file\u2026", hint: "Notes, Word, PDF, spreadsheets, text and code", shortcut: keyLabel("note.open"), run: () => void file.open() },
    { label: "Open recent", submenu: recentEntries },
    { label: "Open other", submenu: openOtherEntries },
    { label: "Workspace", submenu: workspaceEntries },
    { separator: true },
    { label: "Save", shortcut: keyLabel("note.save"), run: () => void file.save() },
    { label: "Save as\u2026", shortcut: keyLabel("note.saveAs"), run: () => void saveAsDialog() },
    {
      label: "Save every open note",
      disabled: !tabs.list().some((note) => note.dirty),
      run: () => void file.saveAll(),
    },
    { separator: true },
    { label: "This note", submenu: thisNoteEntries },
    { label: "Export", submenu: exportEntries },
    { separator: true },
    { label: "Close note", shortcut: keyLabel("note.close"), run: () => void file.close() },
    { label: "Close all notes", hint: several ? "Asks to save each unsaved one" : undefined, run: () => void closeAll() },
    ...(several ? [{ label: "Close the other notes", run: () => void closeOthers() }] : []),
    { label: "Quit", run: () => void windowChrome.control("close") },
  ];
}

/** File › New: everything else that starts something. */
function newEntries(): MenuEntry[] {
  return [
    { label: "Page or directory in this note\u2026", hint: "A page, directory, canvas, plan, daily note", shortcut: keyLabel("note.add"), run: () => addMenu({ x: 260, y: 90 }) },
    { label: "Today's daily note", shortcut: keyLabel("note.daily"), run: () => openDailyNote() },
    { separator: true },
    { label: "Project plan", shortcut: keyLabel("plan.new"), run: () => void file.newProject() },
    { label: "Project plan from an example", run: () => void file.newProject(true) },
    { separator: true },
    { label: "The sample note", run: () => void file.sample() },
  ];
}

/** File › Open recent: the last ten notes, newest first, and a way to forget them. */
function recentEntries(): MenuEntry[] {
  const recent = state.recent.slice(0, 10);
  if (!recent.length) return [{ label: "No recent notes", disabled: true }];
  return [
    ...recent.map((path) => ({
      label: path.split(/[\\/]/).pop() ?? path,
      hint: path,
      className: "recent",
      run: () => void file.open(path),
    })),
    { separator: true },
    { label: "Clear the list", run: () => void clearRecent() },
  ];
}

/** Forgets the recent notes, here and on disk. */
async function clearRecent(): Promise<void> {
  await rpc.clearRecent({});
  state.recent = [];
  paint("chrome");
  toast("The recent list is clear", "ok");
}

/** File › Open other: files that are not Noter notes. */
function openOtherEntries(): MenuEntry[] {
  return [
    { label: "Markdown file (.md)\u2026", run: () => void openMarkdownFile() },
    { label: "Folder of Markdown (Obsidian vault)\u2026", run: () => void openMarkdownFolder() },
    { label: "JSON Canvas (.canvas)\u2026", run: () => void openCanvasFile() },
    { label: "HTML document\u2026", run: () => void file.import() },
    { label: "Project file (.mpp, .xml, .xlsx, .csv)\u2026", run: () => void file.openProject() },
  ];
}

/** File › Workspace: the open notes kept together in a file, and opened together again. */
function workspaceEntries(): MenuEntry[] {
  return [
    { label: "Open workspace\u2026", run: () => void openWorkspaceDialog() },
    {
      label: "Save the open notes as a workspace\u2026",
      hint: "Each note on its page",
      disabled: !tabs.list().some((note) => note.path),
      run: () => void saveWorkspaceDialog(),
    },
  ];
}

/** Save the open notes as a workspace: the folder browser and a name. */
function saveWorkspaceDialog(): Promise<boolean> {
  return nameDialog(
    "Save workspace",
    "workspace.noter-workspace",
    async (dir, name) => {
      await saveWorkspaceAs(dir, name);
    },
    undefined,
    { hint: "The saved notes that are open, each on its page, as a .noter-workspace file. Unsaved notes are left out." },
  );
}

/** Open workspace: the folder browser, showing workspace files; a click picks one. */
function openWorkspaceDialog(): Promise<boolean> {
  return nameDialog(
    "Open workspace",
    "",
    async (dir, name) => {
      await openWorkspaceFile(/\.noter-workspace$/i.test(name) ? `${dir}/${name}` : `${dir}/${name}.noter-workspace`);
    },
    undefined,
    { accept: "Open", hint: "Pick a .noter-workspace file; its notes open as tabs.", files: "workspaces" },
  );
}

/** File › This note: what concerns the note in front as a file. */
function thisNoteEntries(): MenuEntry[] {
  return [
    { label: "Rename\u2026", shortcut: keyLabel("note.rename"), run: () => renameNote() },
    { label: "Save as a template\u2026", run: () => saveAsTemplateDialog() },
    { label: "Page setup\u2026", run: () => printDialog() },
    { label: "Reveal in file manager", disabled: !state.path, run: () => void rpc.reveal({ path: state.path! }) },
    { separator: true },
    { label: "Discard changes (revert to saved)", disabled: !state.dirty, className: "danger", run: () => discardDialog() },
  ];
}

/** File › Export: every format, then the plan formats when the note has a plan. */
function exportEntries(): MenuEntry[] {
  // Formats plugins write (filetypes.ts): Word, PDF, CSV … — gone with their plugin.
  // PDF and Word first, as File › Export has always had them; then any other plugin's formats.
  const rank = (id: string) => ({ pdf: 0, docx: 1 })[id] ?? 2;
  const typed: MenuEntry[] = fileTypes()
    .filter((type) => type.write && type.exportMenu !== false)
    .sort((a, b) => rank(a.id) - rank(b.id))
    .map((type) => ({ label: type.label, hint: type.extensions[0], run: () => void exportTypeDialog(type) }));
  return [
    ...typed,
    { label: "Markdown (one file)\u2026", run: () => void exportMarkdownFile() },
    { label: "Markdown vault (a folder)\u2026", run: () => void exportMarkdownVault() },
    { label: "JSON", run: () => void exportAs("json") },
    { label: "SVG of a drawing", run: () => void exportDiagram() },
    { label: "JSON Canvas of a drawing\u2026", run: () => void exportCanvasDialog() },
    { separator: true },
    { label: "With a preset\u2026", run: () => exportNoteDialog() },
    ...(countBlocks(state.doc, "project")
      ? ([
          { separator: true },
          { label: "MS Project XML", run: () => void exportPlan("mspdi") },
          { label: "Excel workbook", run: () => void exportPlan("xlsx") },
          { label: "CSV task list", run: () => void exportPlan("csv") },
          { label: "Picture of a plan (PNG, SVG)\u2026", run: () => void exportPlan("picture") },
        ] as MenuEntry[])
      : []),
  ];
}

function editEntries(): MenuEntry[] {
  const inStudio = studioOpen();
  const picked = state.dia.selection.size;
  return [
    { label: "Undo", shortcut: keyLabel("undo"), disabled: !canUndo(), run: undo },
    { label: "Redo", shortcut: keyLabel("redo"), disabled: !canRedo(), run: redo },
    { separator: true },
    { label: "Find on this page", shortcut: keyLabel("find"), disabled: inStudio || plannerOpen(), run: () => openFindBar() },
    { label: "Replace on this page", shortcut: keyLabel("replace"), disabled: inStudio || plannerOpen(), run: () => openReplaceBar() },
    { label: "Find in notes\u2026", hint: "Everywhere, open notes, this note, a project, a module, a page", shortcut: keyLabel("find.notes"), run: () => openFindInNotes() },
    { label: "Replace across notes\u2026", hint: "Preview every change in scope, then apply with one undo", shortcut: keyLabel("replace.notes"), run: () => openFindInNotes(undefined, { replace: true }) },
    { label: "Undo last replace across notes", hint: canUndoReplace() ? "Open notes through their history, files from their backups" : "Files from the newest backup", run: () => void undoLastReplace() },
    ...(inStudio
      ? ([
          { separator: true },
          { label: "Cut", shortcut: keyLabel("edit.cut"), disabled: !picked, run: () => cutSelection() },
          { label: "Copy", shortcut: keyLabel("edit.copy"), disabled: !picked, run: () => copySelection() },
          {
            label: "Paste",
            shortcut: keyLabel("edit.paste"),
            disabled: !clipboardHasContent(),
            run: () => pasteClipboard(pasteAnchor() ?? undefined),
          },
          {
            label: "Duplicate",
            shortcut: keyLabel("edit.duplicate"),
            disabled: !picked,
            run: () => duplicateSelected(),
          },
          { label: "Select all", shortcut: keyLabel("edit.selectAll"), run: () => selectAll() },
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
                { label: "Cut picked rows or columns", shortcut: keyLabel("edit.cut"), run: () => tableOps.cut() },
                { label: "Copy picked rows or columns", shortcut: keyLabel("edit.copy"), run: () => tableOps.copy() },
              ] as MenuEntry[])
            : ([
                { label: "Cut block", shortcut: keyLabel("edit.cut"), disabled: !state.blockId, run: () => blocks.cut() },
                { label: "Copy block", shortcut: keyLabel("edit.copy"), disabled: !state.blockId, run: () => blocks.copy() },
              ] as MenuEntry[])),
          {
            label: blocks.clipboardHasContent() ? `Paste ${blocks.clipboardLabel()}` : "Paste block",
            shortcut: keyLabel("edit.paste"),
            disabled: !blocks.clipboardHasContent(),
            run: () => tableOps.paste() || blocks.paste(),
          },
        ] as MenuEntry[])),
    { separator: true },
    {
      label: "Duplicate block",
      shortcut: inStudio ? undefined : keyLabel("edit.duplicate"),
      disabled: !state.blockId,
      run: () => state.blockId && blocks.duplicate(state.blockId),
    },
    {
      label: "Delete block",
      shortcut: inStudio ? undefined : keyLabel("block.delete"),
      disabled: !state.blockId,
      className: "danger",
      run: () => state.blockId && blocks.remove(state.blockId),
    },
    { separator: true },
    { label: "Move block up", shortcut: inStudio ? undefined : keyLabel("block.up"), disabled: !state.blockId, run: () => state.blockId && blocks.move(state.blockId, -1) },
    { label: "Move block down", shortcut: inStudio ? undefined : keyLabel("block.down"), disabled: !state.blockId, run: () => state.blockId && blocks.move(state.blockId, 1) },
    { separator: true },
    ...sublimeEditEntries(),
  ];
}

function insertEntries(): MenuEntry[] {
  return [
    // Every block there is, searchable by name: the same picker as "+" and "/".
    { label: "Find a block\u2026", hint: "Search every block by name", shortcut: "/", run: () => openBlockPicker() },
    { separator: true },
    ...blockPickerMenuEntries(),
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
    { label: "New project plan", shortcut: keyLabel("plan.new"), run: () => void file.newProject() },
    { label: "New project plan from an example", run: () => void file.newProject(true) },
    { separator: true },
    // Not Ctrl O: that opens a note (one key, one command).
    { label: "Open a Microsoft Project file (.mpp, .xml) …", run: () => void file.openProject() },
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
          { label: "Export PDF …", run: () => exportViaType("pdf", "PDF") },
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
    { label: "Go to", submenu: goToEntries },
    ...(notes.length > 1
      ? ([
          { separator: true },
          { label: "Next note", shortcut: keyLabel("tabs.next"), run: () => tabs.step(1) },
          { label: "Previous note", shortcut: keyLabel("tabs.previous"), run: () => tabs.step(-1) },
          ...notes.slice(0, 9).map((note, index) => ({
            label: `${index + 1}  ${noteLabel(note)}${note.dirty ? " *" : ""}`,
            className: note.id === tabs.activeId() ? "on" : "",
            run: () => tabs.select(note.id),
          })),
        ] as MenuEntry[])
      : []),
    { separator: true },
    {
      label: "Diagram zoom",
      disabled: !studioOpen(),
      submenu: () => [
        { label: "Zoom in", shortcut: formatShortcut("Mod+="), run: () => zoomBy(1.1) },
        { label: "Zoom out", shortcut: formatShortcut("Mod+-"), run: () => zoomBy(1 / 1.1) },
        { label: "Actual size", shortcut: formatShortcut("Mod+0"), run: () => setZoom(1) },
        { label: "Fit diagram to window", shortcut: formatShortcut("Mod+1"), run: zoomToFit },
      ],
    },
    { separator: true },
    // One level down, so the View menu fits a short window without scrolling.
    { label: "Split view", submenu: splitViewEntries },
    { label: "Comments", submenu: commentsViewEntries },
    { separator: true },
    { label: "Graph view", shortcut: keyLabel("graph"), disabled: studioOpen() || plannerOpen(), run: () => openGraph({ local: false }) },
    { label: "Local graph", shortcut: keyLabel("graph.local"), disabled: studioOpen() || plannerOpen(), run: () => openGraph({ local: true }) },
    { separator: true },
    { label: "Theme", hint: THEME_LABEL[themePreference()], submenu: themeEntries },
    { separator: true },
    { label: "Command palette", shortcut: keyLabel("palette"), run: () => openCommandPalette() },
    { label: "Show or hide the sidebar", shortcut: keyLabel("sidebar"), run: () => toggleSidebar() },
    {
      label: "Interface size",
      hint: `${Math.round(settings().uiZoom * 100)}%`,
      submenu: () => [
        { label: "Bigger", shortcut: keyLabel("zoom.in"), run: () => zoomInterface(0.1) },
        { label: "Smaller", shortcut: keyLabel("zoom.out"), run: () => zoomInterface(-0.1) },
        { label: "100%", shortcut: keyLabel("zoom.reset"), run: () => zoomInterface(0) },
      ],
    },
    { separator: true },
    { label: "Keyboard shortcuts", shortcut: keyLabel("shortcuts"), run: () => shortcutSheet() },
    { label: "Planner keyboard shortcuts", hint: `${keyLabel("shortcuts") ?? "F1"} inside the planner`, run: () => shortcutSheet(true) },
  ];
}

/** View › Go to: the quick pickers (the palette's "Go to" commands), then a page at a time. */
function goToEntries(): MenuEntry[] {
  return [
    { label: "Page\u2026", shortcut: keyLabel("go.page"), run: () => void goToPage() },
    { label: "Heading on this page\u2026", shortcut: keyLabel("go.heading"), disabled: studioOpen() || plannerOpen(), run: () => void goToHeading() },
    { label: "File in the vault\u2026", shortcut: keyLabel("go.file"), run: () => void openVaultFile() },
    { separator: true },
    { label: "Next page", run: () => stepPage(1) },
    { label: "Previous page", run: () => stepPage(-1) },
  ];
}

const THEME_LABEL = { light: "Light", dark: "Dark", system: "System" } as const;

/** View › Theme: the three choices, the one in use ticked (the palette lists them as "View: Theme › Light"). */
function themeEntries(): MenuEntry[] {
  return (["light", "dark", "system"] as const).map((pref) => ({
    label: THEME_LABEL[pref],
    hint: pref === "system" ? "Follows the desktop" : undefined,
    checked: themePreference() === pref,
    keywords: "theme appearance colour scheme mode",
    run: () => void changeSettings({ theme: pref }),
  }));
}

/** Interface zoom by a step; 0 resets to 100%. */
function zoomInterface(step: number): void {
  const next = step === 0 ? 1 : Math.round((interfaceSize() + step) * 100) / 100;
  void setInterfaceSize(next);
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
    { label: "Save", shortcut: keyLabel("note.save"), run: () => { tabs.select(id); void file.save(); } },
    { label: "Save as\u2026", run: () => { tabs.select(id); void saveAsDialog(); } },
    { separator: true },
    { label: "Copy the file path", disabled: !path, run: () => void navigator.clipboard.writeText(path ?? "").then(() => toast("Path copied", "ok")) },
    { label: "Reveal in file manager", disabled: !path, run: () => void rpc.reveal({ path: path! }) },
    { separator: true },
    { label: "Close", shortcut: keyLabel("note.close"), run: () => void tabs.close(id) },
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
    // What plugins add to a tab's menu.
    ...contextContributions("tab", { path, noteId: id, pageId: notes[at]?.pageId ?? null, blockId: null, block: null, selection: "" }),
  ];
}

/**
 * The document tabs: a `tablist` of the open notes (A16). Each tab is a
 * `role="tab"` button with `aria-selected`; its close button is a
 * sibling, not inside it. The tabs share one tab stop (the note in
 * front); ← → Home End move between them and bring that note to the
 * front, Delete closes one; Ctrl Tab cycles from anywhere (the keydown
 * handler). The tooltip is the name and the path, and the unsaved state
 * is the dot, named for screen readers on the tab itself.
 */
function paintTabs(): void {
  const hadFocus = tabbar.contains(document.activeElement);
  clear(tabbar);
  const notes = tabs.list();
  if (notes.length < 2) {
    tabbar.removeAttribute("role");
    return;
  }
  tabbar.setAttribute("role", "tablist");
  tabbar.setAttribute("aria-label", "Open notes");

  notes.forEach((note, at) => {
    const on = note.id === tabs.activeId();
    const name = noteLabel(note);
    const tab = h(
      "button.tab__main",
      {
        role: "tab",
        "aria-selected": on ? "true" : "false",
        "aria-label": note.dirty ? `${name}, unsaved changes` : name,
        tabindex: on ? "0" : "-1",
        title: `${name}\n${note.path ?? "Not saved to a file yet"}`,
        dataset: { note: note.id },
        onClick: () => tabs.select(note.id),
        onKeydown: (event: KeyboardEvent) => {
          if (event.key === "Delete") {
            event.preventDefault();
            void tabs.close(note.id);
            return;
          }
          const to = tabMove(event.key, notes.length, at);
          if (to === null || event.ctrlKey || event.altKey || event.metaKey) return;
          event.preventDefault();
          tabs.select(notes[to]!.id);
        },
      },
      note.dirty ? h("span.tab__dot", { "aria-hidden": "true", title: "Unsaved changes" }) : null,
      h("span.tab__name", { text: name }),
    );
    const close = h("button.tab__close", {
      text: "\u00d7",
      title: `Close ${name}`,
      "aria-label": `Close ${name}`,
      tabindex: "-1",
      onClick: (event: MouseEvent) => {
        event.stopPropagation();
        void tabs.close(note.id);
      },
    });
    tabbar.appendChild(
      h(
        "div.tab",
        {
          role: "presentation",
          class: on ? "tab--on" : "",
          // Dragged onto the document area, it opens beside the page (splitview.ts).
          draggable: "true",
          onDragstart: (event: DragEvent) => startTabDrag(event, note.id),
          onContextmenu: (event: MouseEvent) => {
            event.preventDefault();
            menuAt(event.clientX, event.clientY, tabMenuEntries(note.id, note.path));
          },
        },
        tab,
        close,
      ),
    );
  });
  tabbar.appendChild(
    h("button.tabs__new", {
      text: "+",
      title: "New note",
      "aria-label": "New note",
      onClick: () => void file.new().then(() => focusNewPage()),
    }),
  );
  // ← → repaint the tabs: the keyboard stays on the one in front.
  if (hadFocus) tabbar.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
  // With more tabs than fit, the one in front is scrolled into the bar.
  showFrontTab();
}

/** Scrolls the tab bar so the tab in front is in view (the nearest edge, no jump when it already is). */
function showFrontTab(): void {
  const front = tabbar.querySelector<HTMLElement>(".tab--on");
  if (!front || tabbar.scrollWidth <= tabbar.clientWidth) return;
  const plus = tabbar.querySelector<HTMLElement>(".tabs__new")?.offsetWidth ?? 0;
  const left = front.offsetLeft;
  const right = left + front.offsetWidth;
  if (left < tabbar.scrollLeft) tabbar.scrollLeft = Math.max(0, left - 6);
  else if (right > tabbar.scrollLeft + tabbar.clientWidth - plus) tabbar.scrollLeft = right - tabbar.clientWidth + plus + 6;
}

// A mouse wheel over the tabs scrolls them sideways (a vertical wheel has nowhere else to go there).
tabbar.addEventListener(
  "wheel",
  (event) => {
    if (tabbar.scrollWidth <= tabbar.clientWidth) return;
    const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
    if (!delta) return;
    event.preventDefault();
    tabbar.scrollLeft += event.deltaMode === 1 ? delta * 30 : delta;
  },
  { passive: false },
);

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
  // Each menu ends with what plugins added to it; their own menus follow View (menuregistry.ts).
  const withAdded = (id: string, entries: () => MenuEntry[]) => () => [...entries(), ...menuContributions(id)];
  const menus: [string, () => MenuEntry[]][] = [
    ["File", withAdded("file", fileEntries)],
    ["Edit", withAdded("edit", editEntries)],
    ["Insert", withAdded("insert", insertEntries)],
    ["Project", withAdded("project", projectEntries)],
    ["View", withAdded("view", viewEntries)],
    ...topMenus().map((menu): [string, () => MenuEntry[]] => [menu.title, menu.entries]),
  ];
  const toggleDocs = () => docsOpen() ? closeDocs() : openDocs();
  const toggleSettings = () => settingsOpen() ? closeSettings() : openSettings();
  // Narrow tiles still need room for dragging and the window controls.
  const compactMenu = (): MenuEntry[] => [
    ...menus.map(([label, submenu]) => ({ label, submenu })),
    { label: "Documentation", shortcut: keyLabel("docs.open"), run: toggleDocs },
    { label: "Settings", shortcut: keyLabel("settings"), run: toggleSettings },
  ];
  /** ← → in an open menu: the menu beside it in the bar opens instead (the buttons on show). */
  const across = (id: string) => (step: 1 | -1) => {
    const buttons = [...titlebar.querySelectorAll<HTMLElement>('.tb__item[aria-haspopup="menu"]')].filter((b) => b.offsetParent !== null);
    const at = buttons.findIndex((b) => b.id === id);
    const next = buttons[(at + step + buttons.length) % buttons.length];
    if (!next || at === -1 || next.id === id) return;
    closeMenu();
    next.focus();
    next.click();
  };
  const menuButton = (label: string, entries: () => MenuEntry[]) => {
    // An id, so the focus finds its way back after a repaint of the bar (dom.ts giveFocusBack).
    const id = `tb-menu-${label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
    const button = h("button.tb__item", { id, text: label, "aria-haspopup": "menu", "aria-expanded": "false" });
    // Before the button takes the focus: where the caret was, for Edit's commands.
    button.addEventListener("mousedown", () => {
      if (!titlebar.contains(document.activeElement)) noteFocusBeforeMenu();
    });
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      menu(button, entries(), { onArrowAcross: across(id) });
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
      title: withKey("Documentation", "docs.open"),
      class: docsOpen() ? "is-on" : "",
      onClick: (event: MouseEvent) => {
        event.stopPropagation();
        toggleDocs();
      },
    }),
    h("button.tb__item", {
      text: "Settings",
      title: withKey("Settings", "settings"),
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
    title: withKey("Rename this note", "note.rename"),
  });
  noteTitle.addEventListener("click", (event) => {
    event.stopPropagation();
    renameNote();
  });

  const drag = h(
    "div.tb__drag.electrobun-webkit-app-region-drag",
    // The same under Tauri without the system's frame (NOTER_FRAME=app): its drag script moves
    // the window from anywhere in the bar but the buttons, and a double click maximises.
    { "data-tauri-drag-region": "deep" },
    noteTitle,
    // The file's name, or "Not saved": never a name that could disagree with the title.
    h("span.tb__path", { text: fileName() }),
    // The one unsaved marker: a dot, named for screen readers.
    state.dirty ? h("span.tb__dirty", { role: "img", "aria-label": "Unsaved changes", title: "Unsaved changes" }) : null,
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
  const shown = statusItems();
  const item = (entry: (typeof shown)[number]) =>
    entry.run
      ? h("button.status__item.status__item--button", { type: "button", text: entry.text, title: entry.title, dataset: { status: entry.id }, onClick: () => void entry.run!() })
      : h("span.status__item", { text: entry.text, title: entry.title, dataset: { status: entry.id }, class: entry.id === "core.counts" ? "status__hint" : "" });
  statusbar.append(
    h("span.status__file", { text: state.path ?? "Not saved yet" }),
    ...shown.filter((entry) => entry.align === "left").map(item),
    h("span.status__spacer"),
    ...shown.filter((entry) => entry.align === "right").map(item),
  );
}

setStatusRefresh(() => {
  if (statusbar) paintStatus();
});

/**
 * The bar's own counts (or the planner's and the studio's hint), as an
 * item of the status bar like the ones plugins add: last, at the right.
 */
registerStatusItem({
  id: "core.counts",
  order: 1000,
  text: () => {
    if (plannerOpen()) return "Drag a bar to move it · its right end to stretch it · its dot onto another bar to link them · Insert adds · Alt Shift \u2192 indents";
    if (studioOpen()) return "Drag a node's dot to link it · drag a link's hollow dot to bend it · space-drag pans";
    const words = docWordCount(state.doc);
    const plans = countBlocks(state.doc, "project");
    return (
      `${state.doc.pages.length} page${state.doc.pages.length === 1 ? "" : "s"} · ${words} words · ${countBlocks(state.doc, "diagram") + countBlocks(state.doc, "sequence")} diagrams` +
      (plans ? ` · ${plans} plan${plans === 1 ? "" : "s"}` : "")
    );
  },
});

// A plugin's menu coming or going: the bar is drawn again with it.
onMenusChanged(() => paint("chrome"));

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
  // Plugins' panels, under the explorer (sidebarpanels.ts).
  const panels = h("div.side__panels");
  sidebar.append(
    body,
    panels,
    // Shown only while the sidebar is hidden (CSS): a slim strip where it
    // was, with the way back to it.
    h(
      "div.side__rail",
      {},
      h("button.side__btn", {
        html: uiIcon("panel-left", 15),
        title: withKey("Show the sidebar", "sidebar"),
        "aria-label": "Show the sidebar",
        onClick: () => toggleSidebar(false),
      }),
    ),
  );
  paintVault(body);
  setSidebarPanelHost(panels);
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

/** What else a name dialog can say: its button ("Save"), its hint, and which files it lists (all). */
interface NameDialogText {
  accept?: string;
  hint?: string;
  /** The files listed beside the folders: notes (the default) or workspace files. */
  files?: "notes" | "workspaces";
}

function nameDialog(
  title: string,
  suggestion: string,
  onAccept: (directory: string, filename: string, type?: string) => Promise<void>,
  types?: TypeChoice,
  text: NameDialogText = {},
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
          listing = await rpc.listDirectory({ ...(path ? { path } : {}), ...(text.files ? { kind: text.files } : {}) });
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
        const first = show().catch(() => undefined);

        const accept = async () => {
          const name = nameInput.value.trim();
          if (!name) return;
          done = true;
          close();
          // Enter pressed before the folder was listed: wait for it, or the
          // file would land in the app's working directory ("" + name).
          if (!listing.path) await first;
          if (!listing.path) {
            toast("Could not read the folder to save in. Try again.", "error");
            resolve(false);
            return;
          }
          await onAccept(listing.path, name, type);
          resolve(true);
        };

        nameInput.addEventListener("keydown", (event) => {
          if ((event as KeyboardEvent).key !== "Enter") return;
          // Closing hands the focus back to the opener (a menu bar button when
          // the dialog came from a menu); without this, WebKit delivers the
          // same Enter to that button and the menu opens again.
          event.preventDefault();
          void accept();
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
              typePicker ? null : h("p.hint", { text: text.hint ?? "Saved as a .noter.html file unless you are exporting." }),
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
            h("button.btn.btn--primary", { text: text.accept ?? "Save", onClick: () => void accept() }),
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
  // Formats a plugin saves notes in: Save as offers those that ask to be offered (`saveAs`) and the
  // one the note came from (a .docx opened here), and a note saved so keeps the format.
  const current = saveFormat();
  const typed = fileTypes().filter((type) => type.write && type.id !== "mspdi" && (type.saveAs === true || (type.id === current && type.saveAs !== false && !!type.saveBack)));
  const format = current === "mspdi" ? (hasPlan ? "mspdi" : "noter") : typed.some((type) => type.id === current) ? current : "noter";
  const options = [
    { value: "noter", label: "Noter note (.noter.html) — everything in the note", extension: ".noter.html" },
    ...(hasPlan ? [{ value: "mspdi", label: "MS Project XML (.xml) — opens in Microsoft Project", extension: ".xml" }] : []),
    ...typed.map((type) => ({ value: type.id, label: `${type.label} (${type.extensions[0]})`, extension: type.extensions[0]! })),
  ];
  const extension = options.find((option) => option.value === format)?.extension ?? ".noter.html";
  return nameDialog(
    "Save note as",
    `${safeName(state.doc.title)}${extension}`,
    async (dir, name, type) => {
      // A new file in the folder: the explorer lists it (it is read again
      // only now and then otherwise, or when the window comes to the front).
      const chosen = type && options.some((option) => option.value === type) ? type : "noter";
      if (await file.saveAs(dir, name, chosen)) void refreshVault();
    },
    options.length > 1 ? { value: format, options } : undefined,
  );
}

/** File › Export of a plugin's format: the folder browser and a name, then the type writes. */
async function exportTypeDialog(type: FileType, scope: "note" | "page" = "note"): Promise<void> {
  const title = scope === "page" ? currentPage().title || state.doc.title : state.doc.title;
  await nameDialog(`Export ${type.label}`, `${fileStem(title)}${type.extensions[0]}`, async (dir, name) => {
    await exportWithType(type, { directory: dir, filename: name, scope });
  });
}

/** A format whose plugin is off: say which plugin writes it. */
function exportViaType(id: string, label: string): void {
  const type = writingType(id);
  if (type) void exportTypeDialog(type);
  else toast(`Turn on the ${label} plugin in Settings › Plugins to export ${label === "PDF" ? "a PDF" : `a ${label} document`}.`, "error");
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
setFileNameDialog(
  (title, suggestion) =>
    new Promise((resolve) => {
      let answered = false;
      void nameDialog(title, suggestion, async (directory, filename) => {
        answered = true;
        resolve({ directory, filename });
      }).then(() => {
        if (!answered) resolve(null);
      });
    }),
);
setSaveBackConfirm(
  (type, path) =>
    new Promise((resolve) => {
      const name = path.split(/[\\/]/).pop() ?? path;
      const answer = (choice: "save" | "note" | "cancel", close: () => void) => () => {
        close();
        resolve(choice);
      };
      modal(
        `Save back to ${name}?`,
        (close) => [
          h("div.modal__body", {}, h("p", { text: `Noter writes ${name} again from the note, as ${type.label}.` }), h("p.hint", { text: type.saveBackNote ?? "" })),
          h(
            "div.modal__foot",
            {},
            h("button.btn.btn--quiet", { text: "Cancel", onClick: answer("cancel", close) }),
            h("button.btn", { text: "Save as a Noter note\u2026", onClick: answer("note", close) }),
            h("button.btn.btn--primary", { text: `Save as ${type.extensions[0]}`, onClick: answer("save", close) }),
          ),
        ],
        () => resolve("cancel"),
      );
    }),
);
setWorkspaceOpener(openWorkspaceFile);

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

/** Keys as shown, what they do, and the button or menu entry that does the same (none: exempt). */
type SheetRow = [string, string, string?];
type SheetGroup = { group: string; rows: SheetRow[]; planner?: boolean };

/** The keymap's commands, grouped, with the keys they have now (rebound ones included). */
function keymapGroups(): SheetGroup[] {
  const groups = new Map<string, SheetRow[]>();
  for (const command of allKeyCommands()) {
    const keys = keyLabel(command.id);
    if (!keys) continue;
    if (!groups.has(command.group)) groups.set(command.group, []);
    groups.get(command.group)!.push([keys, command.title, command.button]);
  }
  return [...groups].map(([group, rows]) => ({ group, rows }));
}

/** Every shortcut: the keymap's commands first, then the keys each surface answers on its own. */
function shortcutGroups(): SheetGroup[] {
  return [...keymapGroups(), ...SHORTCUTS];
}

/** Keys that belong to one surface or gesture, beside the keymap's commands (surfacekeys.ts). */
const SHORTCUTS: SheetGroup[] = SURFACE_KEYS.map((group) => ({
  group: group.group,
  planner: group.planner,
  rows: group.rows.map((row): SheetRow => [formatShortcut(row.keys), row.what, row.button]),
}));

/**
 * Words a row of the sheet is found by: its keys as shown, the same keys
 * spelled out ("shift", "ctrl+h"), and what it does.
 */
function sheetHaystack(keys: string, what: string): string {
  const spelled = keys.replace(/⇧/g, "shift").replace(/⇥/g, "tab").replace(/−/g, "-");
  return `${keys} ${spelled} ${spelled.replace(/\s+/g, "+")} ${what}`.toLowerCase();
}

/**
 * The shortcut sheet (F1): everything, or (from the planner) the
 * planner's keys. A filter field at the top, focused on open, narrows it
 * by key or description as you type.
 */
function shortcutSheet(onlyPlanner = false): void {
  const all = shortcutGroups();
  const sections = onlyPlanner ? all.filter((section) => section.planner) : [...all.filter((s) => !s.planner), ...all.filter((s) => s.planner)];
  const rows: { el: HTMLElement[]; hay: string; keys: string[]; section: HTMLElement }[] = [];
  const empty = h("p.shortcuts__empty", { text: "No shortcut matches", hidden: true });
  const status = h("span.sr-only", { role: "status", "aria-live": "polite" });
  const body = h(
    "div.modal__body.shortcuts",
    {},
    ...sections.map((group) => {
      const list = h("dl");
      const section = h("section.shortcuts__group", {}, h("h4", { text: group.group }), list);
      for (const [keys, what] of group.rows) {
        const shown = formatShortcut(keys);
        const pair = [h("dt", {}, h("kbd", { text: shown })), h("dd", { text: what })];
        list.append(...pair);
        rows.push({ el: pair, hay: sheetHaystack(shown, what), keys: shown.toLowerCase().split(/\s+\/\s+/), section });
      }
      return section;
    }),
    empty,
  );
  const filter = h("input.shortcuts__filter", {
    type: "search",
    placeholder: "Filter by key or what it does…",
    "aria-label": "Filter the shortcuts",
    spellcheck: "false",
    autocomplete: "off",
    autofocus: true,
  }) as HTMLInputElement;
  filter.addEventListener("input", () => {
    const words = filter.value.toLowerCase().replace(/\+/g, " ").split(/\s+/).filter(Boolean);
    // A typed chord ("ctrl h", "Ctrl+Shift+F") finds the rows with exactly that key.
    const chord = words.length > 1 ? normalizeAccelerator(filter.value) : "";
    const wanted = chord ? formatShortcut(chord).toLowerCase() : "";
    let shown = 0;
    const open = new Set<HTMLElement>();
    for (const row of rows) {
      const hit = chord ? row.keys.includes(wanted) : words.every((word) => row.hay.includes(word));
      for (const el of row.el) el.hidden = !hit;
      if (hit) {
        shown += 1;
        open.add(row.section);
      }
    }
    for (const section of body.querySelectorAll<HTMLElement>(".shortcuts__group")) section.hidden = !open.has(section);
    empty.hidden = shown > 0;
    status.textContent = words.length ? `${shown} shortcut${shown === 1 ? "" : "s"}` : "";
  });
  modal(onlyPlanner ? "Planner keyboard shortcuts" : "Keyboard shortcuts", (close) => [
    h("div.shortcuts__head", {}, filter, status),
    body,
    h(
      "div.modal__foot",
      {},
      h("button.btn.btn--quiet", {
        text: "Change shortcuts…",
        onClick: () => {
          close();
          openSettings("Keyboard");
        },
      }),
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
  ], undefined, { className: "modal--shortcuts" });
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
  // List items picked by a drag across them.
  if (!inText && itemRange.active()) {
    if (key === "c") return itemRange.copy();
    if (key === "x") {
      const done = itemRange.cut();
      paint("doc");
      return done;
    }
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
      // In a line the paste event decides (Ctrl Shift V too: our own blocks still go in as blocks there).
      if (inText || !blocks.clipboardHasContent()) return false;
      blocks.paste();
      return true;
    case "d":
      if (!state.blockId) return false;
      blocks.duplicate(state.blockId);
      // Writing goes on in the copy (the sheet was rebuilt under the caret).
      if (inText && state.blockId) focusBlock(state.blockId, "end");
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

/**
 * What each rebindable key does; keymap.ts holds the keys themselves
 * (Settings › Keyboard changes them). An action returns false when it
 * has nothing to do where the caret is, and the key then goes on to
 * whatever else would take it (the planner, the diagram, a field).
 */
const KEY_ACTIONS: Record<string, (inText: boolean) => boolean | void> = {
  palette: () => openCommandPalette(),
  "go.page": () => void goToPage(),
  "go.file": () => void openVaultFile(),
  // Always taken, so it never reloads the window; it acts on the document only.
  "go.heading": () => void (!plannerOpen() && !studioOpen() && goToHeading()),
  settings: () => (settingsOpen() ? closeSettings() : openSettings()),
  // In the planner its own list answers (planner.ts); everywhere else, the whole sheet.
  shortcuts: () => (plannerOpen() ? false : shortcutSheet()),
  "docs.open": () => (docsOpen() ? closeDocs() : openDocs()),
  sidebar: () => toggleSidebar(),
  // In the planner and the diagram studio, Ctrl G and Ctrl F are theirs.
  graph: () => (plannerOpen() || studioOpen() ? false : openGraph({ local: false })),
  "graph.local": () => (plannerOpen() || studioOpen() ? false : openGraph({ local: true })),
  find: () => (plannerOpen() || studioOpen() ? false : openFindBar()),
  replace: () => (plannerOpen() || studioOpen() ? false : openReplaceBar()),
  "find.next": () => (plannerOpen() || studioOpen() ? false : findNext()),
  "find.previous": () => (plannerOpen() || studioOpen() ? false : findPrevious()),
  "find.notes": () => openFindInNotes(),
  "replace.notes": () => openFindInNotes(undefined, { replace: true }),
  "note.new": () => void newNote(),
  "note.template": () => newNoteFromTemplate(),
  "note.add": () => addMenu({ x: 260, y: 90 }),
  "note.daily": () => openDailyNote(),
  "plan.new": () => void file.newProject(),
  "note.open": () => void file.open(),
  "note.save": () => void file.save(),
  "note.saveAs": () => void saveAsDialog(),
  "note.close": () => void file.close(),
  // Out of text only: in a field F2 is the field's, in a drawing it edits the picked shape.
  "note.rename": (inText) => (inText || studioOpen() || plannerOpen() ? false : renameNote()),
  // The page's blocks: not in the planner or the studio, which have their own.
  "block.up": () => (plannerOpen() || studioOpen() ? false : moveBlockByKey(-1)),
  "block.down": () => (plannerOpen() || studioOpen() ? false : moveBlockByKey(1)),
  "block.delete": () => (plannerOpen() || studioOpen() ? false : deleteBlockByKey()),
};

/** Keys taken before any field or editor sees them (a code block would keep Ctrl P). */
const EARLY_KEYS = new Set(["palette", "go.page", "go.file"]);

/** Runs the rebindable command bound to the key, if any; true when it took the key. */
function runBoundKey(event: KeyboardEvent, early: boolean): boolean {
  // A key that a field, tree row or view already handled is theirs: the
  // app-wide command must not run as well (F2 on a page row once renamed
  // the page and then opened "Rename the note"). Early keys are caught
  // before anyone else sees them, so this only applies to the late pass.
  if (!early && event.defaultPrevented) return false;
  const id = commandForEvent(event);
  if (!id || EARLY_KEYS.has(id) !== early) return false;
  const action = KEY_ACTIONS[id];
  // A plugin's command with a key of its own: run as the command (commands.ts).
  if (!action && !early && isExtraKeyCommand(id)) {
    event.preventDefault();
    void runCommand(id);
    return true;
  }
  if (!action || action(typing()) === false) return false;
  event.preventDefault();
  if (early) event.stopPropagation();
  return true;
}

// The palette and the go-to pickers answer from anywhere: caught before
// any field or editor sees the key, and by the physical key, so a
// keyboard layout or Caps Lock cannot change it.
document.addEventListener("keydown", (event) => void runBoundKey(event, true), true);

// The keymap changed (Settings › Keyboard): the bar's tooltips and
// anything marked with `data-key-command` show the new key at once.
onKeymapChange(() => {
  paint("chrome");
  for (const el of document.querySelectorAll<HTMLElement>("[data-key-command]")) {
    el.title = withKey(el.dataset.keyLabel ?? el.title, ...el.dataset.keyCommand!.split(","));
  }
});

document.addEventListener("keydown", (event) => {
  const mod = event.metaKey || event.ctrlKey;
  const inText = typing();

  // Ctrl-Tab walks the open notes wherever the caret is. (With Shift too,
  // GTK sends ISO_Left_Tab, which WebKitGTK names "Unidentified": the
  // physical key still says Tab.)
  if ((event.key === "Tab" || event.code === "Tab") && mod) {
    event.preventDefault();
    tabs.step(event.shiftKey ? -1 : 1);
    return;
  }

  // The app's own commands (settings, find, files, the graph…), by the
  // keys in the keymap: wherever the caret is, unless the command says
  // it has nothing to do here.
  if (runBoundKey(event, false)) return;

  if (mod) {
    const key = event.key.toLowerCase();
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
    // In a line of the page: the note's history too (the field's own knew
    // nothing of lines split, joined, moved or deleted).
    if ((key === "z" || (key === "y" && !event.shiftKey)) && !event.altKey && !studioOpen() && !plannerOpen() && historyKey(key === "y" || event.shiftKey)) {
      event.preventDefault();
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
    if (blockModKey(event, key, inText)) event.preventDefault();
    return;
  }

  if (plannerOpen()) {
    if (plannerKey(event, inText)) event.preventDefault();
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

  if (itemRange.active()) {
    if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      itemRange.remove();
      return;
    }
    if (event.key === "Escape") {
      itemRange.clear();
      paint("doc");
      return;
    }
    if (event.shiftKey && !mod && !event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      event.preventDefault();
      growItemPick(event.key === "ArrowUp" ? -1 : 1);
      return;
    }
  }

  if (blockRange.active()) {
    if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      blockRange.remove();
      return;
    }
    // One block picked (Esc in it, or a click beside it): Enter goes back
    // to writing in it, ↑ ↓ pick the block above or below.
    if (!mod && !event.altKey && !event.shiftKey && (event.key === "Enter" || event.key === "ArrowUp" || event.key === "ArrowDown")) {
      if (pickedKey(event.key)) {
        event.preventDefault();
        return;
      }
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
const BINARY_PLAN = /\.(mpp|mpt|mpx|xer|pmxml|pp|pod|gan|planner|sdef|fts|prx|ppx|cdpx|cdpz)$/i;

// Right-clicking where no menu of ours answers showed WebKit's own page
// menu (Back, Forward, Reload, Inspect Element): Reload would start the
// app over. A text field keeps the browser's menu (cut, copy, paste,
// spelling); everything else gets nothing rather than the web page's.
window.addEventListener("contextmenu", (event) => {
  if (event.defaultPrevented) return;
  const target = event.target as Element | null;
  if (target?.closest?.("input, textarea, [contenteditable]:not([contenteditable=false])")) return;
  event.preventDefault();
});

// Back from a file manager or a terminal: the folder may have changed on
// disk, so the explorer reads it again (it otherwise reads it only when
// the sidebar is drawn, and then at most every few seconds).
window.addEventListener("focus", () => void refreshVault());
// …and while it is in front, the folders the explorer shows are watched (vaultwatch.ts).
startVaultWatch();
window.addEventListener("dragover", (event) => event.preventDefault());
// WebKit takes a newly entered element's answer from dragenter, not from a
// dragover after it: a drop let go just after crossing into it would be lost.
window.addEventListener("dragenter", (event) => event.preventDefault());
window.addEventListener("drop", (event) => {
  event.preventDefault();
  const dropped = [...(event.dataTransfer?.files ?? [])];
  if (!dropped.length) return;
  // Several files at once: each opens in its own tab, in the order they
  // were dropped.
  // A binary plan (.mpp and the rest) goes to the Bun process as bytes,
  // and so does a document (Word, RTF, PDF, CSV, Excel), which opens as
  // a new note — or a plan, when a sheet is a task list. Everything
  // else, plan XML included, reads as text here.
  void (async () => {
    for (const item of dropped) {
      if (BINARY_PLAN.test(item.name)) await file.dropProject(item);
      else if (DOCUMENT_FILE.test(item.name) || openingType(item.name)) await file.dropDocument(item);
      else if (isVaultFileName(item.name)) await openDroppedFile(item);
      else await file.openText(await item.text(), item.name);
    }
  })();
});

/* ------------------------------------------------------------------ *
 * Boot
 * ------------------------------------------------------------------ */

applyCachedTheme();
// Font stacks without the families this machine lacks, before the first layout (fontprune.ts).
applyCachedFontPruning();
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
  if (format === "pdf") exportViaType("pdf", "PDF");
  else if (format === "docx") exportViaType("docx", "Word");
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
// The page turned dark or white: its drawings change colour with it (U20).
onPageTone(() => paint("doc"));
// The raster icon sets load on first use; what was drawn without them is drawn again.
installRasterIcons(() => paint());

// The shared services' app side (platform.ts): core actions, the palette's "Selection" group.
installPlatform({ exportPages: (ids) => exportSubtreeDialog(ids) });
// The explorer's head ends with the way to hide the sidebar.
setExplorerHooks({
  headExtras: () => [
    h("button.side__btn", {
      html: uiIcon("panel-left", 14),
      title: withKey("Hide the sidebar", "sidebar"),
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
// A page or note chosen anywhere (explorer, tabs, links) shows: Documentation and Settings step aside.
onNavigate(() => {
  closeDocs();
  closeSettings();
});
setDocsHooks({
  shortcuts: () => shortcutGroups(),
  openPractice: () => file.openDoc(practiceNote()),
  beforeOpen: () => closeSettings(),
  changed: () => paint("chrome"),
});
registerDocsCommands();
registerReplaceActions();
// Every menu entry is a command in the palette (Ctrl Shift P).
registerShellCommands({ File: fileEntries, Edit: editEntries, Insert: insertEntries, Project: projectEntries, View: viewEntries });
// The menu bar's two plain buttons, and the sheet, as palette commands (their keys come from the keymap).
registerCommand({ id: "settings", title: "Settings", keywords: "preferences options configure", icon: "lucide:settings", run: () => openSettings() });
registerCommand({ id: "shortcuts", category: "Help", title: "Keyboard shortcuts", keywords: "keys hotkeys keymap bindings", icon: "lucide:keyboard", run: () => shortcutSheet() });
registerCommand({ id: "keyboard.settings", category: "Help", title: "Change keyboard shortcuts", keywords: "rebind keys hotkeys keymap bindings", icon: "lucide:keyboard", run: () => openSettings("Keyboard") });
registerWorkspaceCommands({
  showExplorer: () => {
    toggleSidebar(false);
    paint("sidebar");
    document.querySelector<HTMLElement>("#sidebar .explorer__filter")?.focus();
  },
});
onSystemScheme(setDesktopScheme);

/**
 * A saved interface size, applied at start (and after a change made
 * elsewhere). A window that cannot zoom goes back to 100%, with a word.
 */
async function applyZoom(zoom: number): Promise<void> {
  const result = await rpc.setPageZoom({ zoom }).catch(() => ({ ok: false }));
  if (result.ok || zoom === 1 || settings().uiZoom !== zoom) return;
  toast(NO_ZOOM, "info");
  await changeSettings({ uiZoom: 1 });
}

/** What a settings change means for the window. */
function applySettings(next: AppSettings, previous: AppSettings | null): void {
  if (!previous || next.theme !== previous.theme) setThemePreference(next.theme);
  if (!previous ? next.uiZoom !== 1 : next.uiZoom !== previous.uiZoom) void applyZoom(next.uiZoom);
  document.body.classList.toggle("page-paper", next.pageWidth === "paper");
  // Another vault folder: the explorer lists it now, not at its next refresh.
  if (previous && next.vaultFolder !== previous.vaultFolder) void settingsSaved().then(() => refreshVault());
  if (previous) paint();
}
onSettingsChange((next, previous) => applySettings(next, previous));

setLoadedHook(() => {
  const page = currentPage();
  state.blockId = page.blocks[0]?.id ?? null;
});

// The frameless window's edges and corners resize it (layout.ts).
logToBackend(`STARTUP script ran (${performance.now().toFixed(0)} ms after the page began loading)`);
mountResizeGrips();
mountSidebarResizer(document.getElementById("sidebar")!);
attachHoverPreview(); // Ctrl + hover over a link previews its page (hoverpreview.ts).
paint();
logToBackend("STARTUP first paint");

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
  logToBackend("STARTUP settings applied");
  void startPlugins().catch((error) => console.error("Plugins failed to start", error));
  // Last time's tabs come back (session.ts), unsaved notes from their
  // drafts (Sublime's hot exit); with sessions off, just the drafts.
  let restored = 0;
  // Always started: it reads the setting at each step, so turning drafts on or off applies at once.
  startDrafts();
  if (settings().reopenSession) restored = await restoreSession(settings().drafts).catch(() => 0);
  else if (settings().drafts) restored = await restoreDrafts().catch(() => 0);
  logToBackend("STARTUP session restored");
  startSession();
  const info = await startupRequest(() => rpc.fileInfo({}));
  // A file opened from the desktop wins over the welcome note.
  const paths = (await startupRequest(() => rpc.takeOpenRequests({}))).paths ?? [];
  if (paths.length) {
    for (const path of paths) await file.open(path);
  } else if (info.firstRun && !restored) await file.sample();
  else paint();
  logToBackend("STARTUP ready (settings, session and files)");
  // Which font families the engine skips, asked again only when the machine's fonts changed.
  refreshFontPruning(fontStamp());
})();
