import { isWebAddress } from "../shared/textops";
import { projectDoc } from "../plugins/planner/planblock";
import { installRasterArt } from "../shared/iconraster";
import { RASTER_ART } from "../shared/iconrasterdata";
import { BrowserView, BrowserWindow, Screen } from "electrobun/bun";
import { handleE2EMessage, openFileDialog, showMessageBox, startE2E } from "./e2e";
import { existsSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import {
  fileInfo,
  clearRecent,
  getSettings,
  homeDirectory,
  updateSettings,
  importDoc,
  imageExtensions,
  listDirectory,
  markSeen,
  readDoc,
  dialogFilter,
  readImage,
  rememberRecent,
  samplePath,
  withExtension,
  writeDoc,
  writeExport,
} from "./files";
import { exportRendered } from "./rendered";
import {
  isProjectFile,
  mppProjectDir,
  openProject,
  PROJECT_EXTENSIONS,
  readProjectBytes,
  writeProject,
} from "./projectfiles";
import { DOCUMENT_EXTENSIONS, importBytes, importMessage, importPath, isImportable, TABLE_EXTENSIONS } from "./importfile";
import { MIN_WINDOW } from "../shared/windowframe";
import { takeOpenRequests, watchOpenRequests } from "./openqueue";
import { systemScheme, watchSystemScheme } from "./appearance";
import { fontStamp } from "./fonts";
import { afterRefresh, library, refreshingHandlers, searchLibrary } from "./library";
import { discardDraft, listDrafts, saveDraft } from "./drafts";
import { loadSession, openWorkspace, saveSession, saveWorkspace } from "./session";
import { deleteTemplate, listTemplates, readTemplate, saveTemplate, TEMPLATES_DIR } from "./usertemplates";
import { listPlugins } from "./plugins";
import { isVaultSource, readVaultSource } from "./vault";
import { vaultHandlers } from "./vaultrpc";
import { clipboardHandlers } from "./clipboard";
import { FolderWatch } from "./vaultwatch";
import { FRESH_MS, workspaceHandlers } from "./workspacerpc";
import { replaceHandlers } from "./replacerpc";
import { normalizePreset, type ExportPreset } from "../shared/exportpresets";
import { renderPlantUml } from "./plantuml";
import type {
  AppRPC,
  DirectoryListing,
  DiscardChoice,
  ExportFormat,
  FileInfo,
  NoterDoc,
  OpenManyResult,
  OpenResult,
  PickImageResult,
  SaveFormat,
  RenderedFile,
  SaveResult,
  WindowAction,
} from "../shared/types";

// The raster icon sets' pictures, for every note, PDF and Word file this
// process writes (bundled, it cannot read them on demand: shared/iconraster.ts).
installRasterArt(RASTER_ART);

const APP_NAME = "Noter";

function reveal(path: string): boolean {
  const command =
    process.platform === "darwin"
      ? ["open", path]
      : process.platform === "win32"
        ? ["explorer", path.replace(/\//g, "\\")]
        : ["xdg-open", path];
  try {
    Bun.spawn(command, { stdout: "ignore", stderr: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function titleFor(path: string | null, dirty = false): string {
  if (!path) return APP_NAME;
  return `${APP_NAME}  ${basename(path)}${dirty ? " *" : ""}`;
}

/** What the Open panel shows: notes, documents it reads into a note, and every kind of plan Noter reads. */
const OPENABLE = [
  ".noter.html",
  ".noter",
  ".html",
  ".htm",
  ".noter.json",
  ".json",
  ".md",
  ".markdown",
  ".canvas",
  ...DOCUMENT_EXTENSIONS,
  ...TABLE_EXTENSIONS,
  ...PROJECT_EXTENSIONS,
  ".xml",
];

/** What the "open a project file" panel shows. */
const PLAN_FILES = [...PROJECT_EXTENSIONS, ".xml", ".xlsx", ".xlsm", ".csv"];

/**
 * The Open panel: notes and plans, with "All files" one click away. On
 * macOS and Windows the panel is left unfiltered, since their filters
 * cannot say `.noter.html` and hide plain `.html`.
 */
async function pickNotes(multiple: boolean): Promise<string[]> {
  const picked = await openFileDialog({
    startingFolder: homeDirectory(),
    allowedFileTypes: process.platform === "linux" ? dialogFilter(OPENABLE) : "*",
    canChooseFiles: true,
    canChooseDirectory: false,
    allowsMultipleSelection: multiple,
  });
  return picked.filter(Boolean);
}

async function pickFolder(): Promise<string | null> {
  const picked = await openFileDialog({
    startingFolder: homeDirectory(),
    canChooseFiles: false,
    canChooseDirectory: true,
    allowsMultipleSelection: false,
  });
  return picked.filter(Boolean)[0] ?? null;
}

/**
 * Opens whatever was chosen: a note, or a project file as a note holding
 * its plan. MS Project XML keeps its path, so saving writes it back; a
 * binary plan does not, since `.mpp` cannot be written.
 */
async function readAny(
  path: string,
  planOnly = false,
): Promise<{ path: string | null; doc: NoterDoc; format?: SaveFormat; message?: string }> {
  const full = resolve(path);
  // Markdown, a JSON Canvas or a whole folder of Markdown (bun/vault.ts):
  // read into a new note with no path, so saving never writes over them.
  if (isVaultSource(full)) return { path: null, doc: readVaultSource(full).doc };
  // Word, RTF, PDF, CSV and Excel (bun/importfile.ts): a new note with no
  // path, or a plan when a sheet's columns are a task list. The
  // "Project file" panel keeps to plans and skips this.
  if (!planOnly && isImportable(full)) {
    const imported = await importPath(full);
    rememberRecent(full);
    return { path: null, doc: imported.doc, format: imported.format, message: importMessage(basename(full), imported) };
  }
  if (isProjectFile(full)) {
    const doc = await openProject(full);
    const keepsPath = /\.xml$/i.test(full);
    rememberRecent(full);
    return { path: keepsPath ? full : null, doc, format: "mspdi" };
  }
  return { path: full, doc: readDoc(full) };
}

function failed(message: string): SaveResult {
  return { cancelled: true, path: null, message };
}

let maximized = false;

/**
 * Declared here and assigned below: the RPC handlers need the window and
 * the window needs the handlers, so one of the two is a forward reference.
 */
let win: BrowserWindow;

/** The explorer's live refresh (bun/vaultwatch.ts): the folders it shows, while the window is in front. */
const vaultWatch = new FolderWatch(() => {
  try {
    rpc.send.vaultChanged({});
  } catch {
    /* the view is gone: nothing to tell */
  }
});
process.on("exit", () => vaultWatch.close());

type LibrarySearchParams = AppRPC["bun"]["requests"]["searchLibrary"]["params"];

/**
 * Start-up timing: with NOTER_TIMING=1 the app prints when each step of
 * its start was reached, in milliseconds since the Bun process started
 * (the view's steps arrive as `STARTUP <step>` log lines).
 */
const TIMING = process.env.NOTER_TIMING === "1";
function startupMark(step: string): void {
  if (TIMING) console.log(`[startup] ${performance.now().toFixed(0).padStart(6)} ms  ${step}`);
}
startupMark("bun: code loaded");

/**
 * With NOTER_TIMING=1, every request of the first 20 seconds that takes
 * 20 ms or more is printed too (when it was asked, how long it took), so a
 * slow start can be traced to the request that held the Bun process up.
 */
function timedRequests<T>(requests: T): T {
  if (!TIMING) return requests;
  const out: Record<string, (...args: never[]) => unknown> = {};
  for (const [name, handler] of Object.entries(requests as Record<string, (...args: never[]) => unknown>)) {
    out[name] = (...args: never[]) => {
      const asked = performance.now();
      const report = () => {
        const took = performance.now() - asked;
        if (took >= 20 && asked < 20_000) startupMark(`request ${name}: ${took.toFixed(0)} ms (asked at ${asked.toFixed(0)})`);
      };
      const result = handler(...args);
      if (result instanceof Promise) return result.finally(report);
      report();
      return result;
    };
  }
  return out as T;
}

const rpc = BrowserView.defineRPC<AppRPC>({
  maxRequestTime: 60_000,
  handlers: {
    requests: timedRequests({
      fileInfo: (): FileInfo => fileInfo(),
      clearRecent: () => {
        clearRecent();
        return { ok: true };
      },

      /* ------------------------------ open ------------------------------ */

      openFile: async ({ path }: { path?: string }): Promise<OpenResult> => {
        const chosen = path ?? (await pickNotes(false))[0];
        if (!chosen) return { cancelled: true, path: null, doc: null, message: "" };
        try {
          const { path: full, doc, format, message } = await readAny(chosen);
          win.setTitle(titleFor(full));
          return { cancelled: false, path: full, doc, format, message: message ?? `Opened ${basename(chosen)}` };
        } catch (error) {
          return {
            cancelled: true,
            path: null,
            doc: null,
            message: error instanceof Error ? error.message : String(error),
          };
        }
      },

      /**
       * The Open command proper. The panel takes as many files as are
       * selected, and every one of them that reads opens in its own
       * tab; the ones that do not are named in the message rather than
       * stopping the rest.
       */
      openFiles: async ({ paths }: { paths?: string[] }): Promise<OpenManyResult> => {
        const chosen = paths?.length ? paths : await pickNotes(true);
        if (!chosen.length) return { cancelled: true, opened: [], message: "" };

        const opened: { path: string | null; doc: NoterDoc; format?: SaveFormat }[] = [];
        const failures: string[] = [];
        let single = "";
        for (const candidate of chosen) {
          try {
            const { message: said, ...read } = await readAny(candidate);
            opened.push(read);
            if (said) single = said;
          } catch (error) {
            // A project file or a document says why: Java, tools/mpp, a missing converter.
            const why = (isProjectFile(candidate) || isImportable(candidate)) && error instanceof Error ? ` (${error.message})` : "";
            failures.push(`${basename(candidate)}${why}`);
          }
        }
        if (opened.length) win.setTitle(titleFor(opened[opened.length - 1]!.path));

        const message = opened.length
          ? (opened.length === 1 && single ? single : `Opened ${opened.length === 1 ? opened[0]!.doc.title : `${opened.length} notes`}`) +
            (failures.length ? ` \u00b7 could not read ${failures.join(", ")}` : "")
          : `Could not read ${failures.join(", ")}`;
        return { cancelled: false, opened, message };
      },

      importFile: async ({ path }: { path?: string }): Promise<OpenResult> => {
        const chosen = path ?? (await pickNotes(false))[0];
        if (!chosen) return { cancelled: true, path: null, doc: null, message: "" };
        try {
          const doc = importDoc(chosen);
          // An import is a new note: it keeps no path, so the first save
          // asks where to put it and the source file is left alone.
          win.setTitle(titleFor(null));
          return {
            cancelled: false,
            path: null,
            doc,
            message: `Imported ${basename(chosen)}. Save it to keep it.`,
          };
        } catch (error) {
          return {
            cancelled: true,
            path: null,
            doc: null,
            message: error instanceof Error ? error.message : String(error),
          };
        }
      },

      openProject: async ({
        path,
        bytes,
        name,
      }: {
        path?: string;
        bytes?: string;
        name?: string;
      }): Promise<OpenResult> => {
        try {
          if (bytes !== undefined) {
            const project = await readProjectBytes(bytes, name ?? "plan.mpp");
            return {
              cancelled: false,
              path: null,
              doc: projectDoc(project),
              format: "mspdi",
              message: `Opened ${name ?? "the plan"}. Saving writes MS Project XML.`,
            };
          }
          const chosen =
            path ??
            (
              await openFileDialog({
                startingFolder: homeDirectory(),
                allowedFileTypes: dialogFilter(PLAN_FILES),
                canChooseFiles: true,
                canChooseDirectory: false,
                allowsMultipleSelection: false,
              })
            ).filter(Boolean)[0];
          if (!chosen) return { cancelled: true, path: null, doc: null, message: "" };
          const { message: _said, ...opened } = await readAny(chosen, true);
          win.setTitle(titleFor(opened.path));
          return {
            cancelled: false,
            ...opened,
            message: opened.path
              ? `Opened ${basename(chosen)}`
              : `Opened ${basename(chosen)}. Saving writes MS Project XML beside it.`,
          };
        } catch (error) {
          return {
            cancelled: true,
            path: null,
            doc: null,
            message: error instanceof Error ? error.message : String(error),
          };
        }
      },

      /**
       * A document dropped on the window — Word, RTF, PDF, CSV, Excel —
       * as a new note (or a plan, for a task list). It comes with no
       * path, so its bytes make the trip.
       */
      openDocument: async ({ bytes, name }: { bytes: string; name: string }): Promise<OpenResult> => {
        try {
          const imported = await importBytes(new Uint8Array(Buffer.from(bytes, "base64")), basename(name));
          return { cancelled: false, path: null, doc: imported.doc, format: imported.format, message: importMessage(basename(name), imported) };
        } catch (error) {
          return { cancelled: true, path: null, doc: null, message: error instanceof Error ? error.message : String(error) };
        }
      },

      openSample: (): OpenResult => {
        const path = samplePath();
        if (!path) {
          return { cancelled: true, path: null, doc: null, message: "No sample is bundled." };
        }
        try {
          // The sample opens as an untitled note so nobody writes over it.
          const doc = readDoc(path, false);
          markSeen();
          win.setTitle(titleFor(null));
          return {
            cancelled: false,
            path: null,
            doc,
            message: "Sample note loaded. Save it to keep your changes.",
          };
        } catch (error) {
          return {
            cancelled: true,
            path: null,
            doc: null,
            message: error instanceof Error ? error.message : String(error),
          };
        }
      },

      /* ------------------------------ save ------------------------------ */

      saveFile: ({ doc, path, format }: { doc: NoterDoc; path: string | null; format?: SaveFormat }): SaveResult => {
        // Never invent a file name: an unsaved note goes through Save as.
        if (!path) return { cancelled: true, path: null, message: "", needsSaveAs: true };
        try {
          const written = format === "mspdi" ? writeProject(doc, path, "mspdi") : writeDoc(doc, path);
          win.setTitle(titleFor(written));
          return { cancelled: false, path: written, message: `Saved ${basename(written)}` };
        } catch (error) {
          return failed(error instanceof Error ? error.message : String(error));
        }
      },

      saveFileAs: async ({
        doc,
        directory,
        filename,
        format,
      }: {
        doc: NoterDoc;
        directory?: string;
        filename?: string;
        format?: SaveFormat;
      }): Promise<SaveResult> => {
        const folder = directory ?? (await pickFolder());
        if (!folder) return { cancelled: true, path: null, message: "" };
        const name = (filename ?? "").trim() || `${doc.title || "note"}`;
        try {
          const written =
            format === "mspdi"
              ? writeProject(doc, join(folder, `${name.replace(/\.(noter\.html|html|xml|mpp)$/i, "")}.xml`), "mspdi")
              : writeDoc(doc, withExtension(join(folder, name)));
          if (format === "mspdi") rememberRecent(written);
          win.setTitle(titleFor(written));
          return { cancelled: false, path: written, message: `Saved ${basename(written)}` };
        } catch (error) {
          return failed(error instanceof Error ? error.message : String(error));
        }
      },

      exportFile: async ({
        doc,
        format,
        directory,
        filename,
        diagramId,
        rasters,
        preset,
        project,
      }: {
        doc: NoterDoc;
        format: ExportFormat;
        directory?: string;
        filename?: string;
        diagramId?: string;
        rasters?: Record<string, string>;
        preset?: ExportPreset;
        project?: string;
      }): Promise<SaveResult> => {
        const folder = directory ?? (await pickFolder());
        if (!folder) return { cancelled: true, path: null, message: "" };
        const stem = ((filename ?? "").trim() || doc.title || "note").replace(
          /\.(noter\.)?(html|svg|json|pdf|docx|xml|xlsx|csv)$/i,
          "",
        );
        const SUFFIX: Record<ExportFormat, string> = {
          html: ".noter.html",
          svg: ".svg",
          pdf: ".pdf",
          docx: ".docx",
          json: ".noter.json",
          mspdi: ".xml",
          xlsx: ".xlsx",
          csv: ".csv",
        };
        const suffix = SUFFIX[format];
        try {
          // A preset from the view is checked like one read from disk.
          const checked = preset ? normalizePreset(preset, preset.id) : undefined;
          const written = await writeExport(doc, join(folder, `${stem}${suffix}`), format, diagramId, rasters, checked, project);
          return { cancelled: false, path: null, message: `Exported ${basename(written)}` };
        } catch (error) {
          return failed(error instanceof Error ? error.message : String(error));
        }
      },

      exportRendered: (params: { rendered: RenderedFile; extension: string; filename: string; directory?: string }): Promise<SaveResult> =>
        exportRendered(params, pickFolder),

      exportImage: async ({
        data,
        format,
        directory,
        filename,
        markdown,
      }: {
        data: string;
        format: "svg" | "png" | "html";
        directory?: string;
        filename?: string;
        markdown?: string;
      }): Promise<SaveResult> => {
        const folder = directory ?? (await pickFolder());
        if (!folder) return { cancelled: true, path: null, message: "" };
        const stem = ((filename ?? "").trim() || "plan").replace(/\.(svg|png|html?)$/i, "");
        const target = join(folder, `${stem}.${format}`);
        try {
          if (format === "html") {
            writeFileSync(target, data, "utf8");
          } else if (format === "svg") {
            writeFileSync(target, data.startsWith("<?xml") ? data : `<?xml version="1.0" encoding="UTF-8"?>\n${data}`, "utf8");
          } else {
            const base64 = /^data:image\/png;base64,(.*)$/s.exec(data)?.[1];
            if (!base64) return failed("The picture could not be drawn.");
            writeFileSync(target, new Uint8Array(Buffer.from(base64, "base64")));
          }
          // The Markdown beside the picture (picked shapes and elements: their labels and links).
          if (markdown !== undefined) {
            const notes = join(folder, `${stem}.md`);
            writeFileSync(notes, markdown, "utf8");
            return { cancelled: false, path: null, message: `Exported ${basename(target)} and ${basename(notes)}` };
          }
          return { cancelled: false, path: null, message: `Exported ${basename(target)}` };
        } catch (error) {
          return failed(error instanceof Error ? error.message : String(error));
        }
      },

      takeOpenRequests: (): { paths: string[] } => ({ paths: takeOpenRequests(true) }),

      // Drawn locally by plantuml.jar under Java; the jar is fetched once (plantuml.ts).
      renderPlantUml: ({ source, dark }: { source: string; dark: boolean }) => renderPlantUml(source, dark),

      projectTools: () => {
        const folder = mppProjectDir();
        return {
          java: Bun.which("java") !== null,
          reader: !!folder && existsSync(join(folder, ".venv")),
          uv: Bun.which("uv") !== null,
          folder,
        };
      },

      /* ---------------------------- prompting ---------------------------- */

      confirmDiscard: async ({
        action,
        detail,
      }: {
        action: string;
        detail?: string;
      }): Promise<{ choice: DiscardChoice }> => {
        const { response } = await showMessageBox({
          type: "question",
          title: "Unsaved changes",
          message: `Save this note before ${action}?`,
          // The view says which note this is: it can have several open.
          detail: detail || "This note has never been saved.",
          buttons: ["Save", "Discard", "Cancel"],
          defaultId: 0,
          cancelId: 2,
        });
        return { choice: response === 0 ? "save" : response === 1 ? "discard" : "cancel" };
      },

      /**
       * A picture, read into the note rather than linked. The panel is
       * filtered here — unlike notes, pictures do have extensions a
       * native filter can express.
       */
      pickImage: async ({ path }: { path?: string }): Promise<PickImageResult> => {
        const chosen =
          path ??
          (
            await openFileDialog({
              startingFolder: homeDirectory(),
              allowedFileTypes: dialogFilter(imageExtensions()),
              canChooseFiles: true,
              canChooseDirectory: false,
              allowsMultipleSelection: false,
            })
          ).filter(Boolean)[0];
        if (!chosen) return { cancelled: true, src: "", name: "", message: "" };
        try {
          const { src, name } = readImage(chosen);
          return { cancelled: false, src, name, message: `Added ${name}` };
        } catch (error) {
          return {
            cancelled: true,
            src: "",
            name: "",
            message: error instanceof Error ? error.message : String(error),
          };
        }
      },

      pickFolder: async (): Promise<{ path: string | null }> => ({ path: await pickFolder() }),

      listDirectory: ({ path, kind }: { path?: string; kind?: "notes" | "workspaces" }): DirectoryListing => listDirectory(path, kind),

      homeDirectory: (): { path: string } => ({ path: homeDirectory() }),

      reveal: ({ path }: { path: string }): { ok: boolean } => ({ ok: reveal(path) }),
      windowFrame: (): { native: boolean } => ({ native: nativeFrame }),
      openUrl: ({ url }: { url: string }): { ok: boolean } => ({ ok: isWebAddress(url) && reveal(url) }),

      setTitle: ({ title }: { title: string }): { ok: boolean } => {
        win.setTitle(title || APP_NAME);
        return { ok: true };
      },

      /* -------------------------- window chrome -------------------------- */

      windowControl: ({ action }: { action: WindowAction }): { maximized: boolean } => {
        if (action === "minimize") {
          win.minimize();
        } else if (action === "toggleMaximize") {
          maximized = !isMaximized();
          if (maximized) win.maximize();
          else win.unmaximize();
        } else {
          win.close();
          // The window is the app: closing it should end the process too.
          setTimeout(() => process.exit(0), 60);
        }
        return { maximized };
      },

      /* Settings and appearance */
      settings: () => ({ settings: getSettings(), system: systemScheme(), fontStamp: fontStamp() }),
      updateSettings: (change) => ({ settings: updateSettings(change) }),

      /* Saved templates */
      listTemplates: () => ({ templates: listTemplates(), folder: TEMPLATES_DIR }),
      /* User plugins */
      listPlugins: () => listPlugins(),
      readTemplate: ({ path }) => {
        try {
          return { doc: readTemplate(path), message: "" };
        } catch (error) {
          return { doc: null, message: errorMessage(error) };
        }
      },
      saveTemplate: ({ doc, name, overrides }) => {
        try {
          const path = saveTemplate(doc, name, overrides);
          return { path, message: `Saved the template "${name}"` };
        } catch (error) {
          return { path: null, message: errorMessage(error) };
        }
      },
      deleteTemplate: ({ path }) => {
        try {
          deleteTemplate(path);
          return { ok: true, message: "Template removed" };
        } catch (error) {
          return { ok: false, message: errorMessage(error) };
        }
      },

      /* Drafts */
      saveDraft: (draft) => {
        try {
          saveDraft(draft);
          return { ok: true };
        } catch (error) {
          console.error(`Could not write a draft: ${errorMessage(error)}`);
          return { ok: false };
        }
      },
      discardDraft: ({ key }) => {
        try {
          discardDraft(key);
          return { ok: true };
        } catch {
          return { ok: false };
        }
      },
      listDrafts: () => ({ drafts: listDrafts() }),

      /* Sessions: the tabs to reopen next time (see session.ts) */
      saveSession: ({ session }) => {
        try {
          saveSession(session);
          return { ok: true };
        } catch (error) {
          console.error(`Could not write the session: ${errorMessage(error)}`);
          return { ok: false };
        }
      },
      loadSession: () => loadSession(),
      saveWorkspace: ({ directory, filename, session }) => {
        try {
          const path = saveWorkspace(directory, filename, session);
          return { ok: true, path, message: `Saved the workspace ${basename(path)}` };
        } catch (error) {
          return { ok: false, path: null, message: `Could not save the workspace: ${errorMessage(error)}` };
        }
      },
      openWorkspace: ({ path }) => openWorkspace(path),

      /* Resizing from the window's edges, and the interface zoom */
      // The view tracks the pointer (layout.ts) and sends each new frame;
      // Electrobun has a native move but no native resize-drag.
      windowResizeStart: () => ({ ...win.getFrame(), maximized: isMaximized() }),
      windowSetFrame: ({ x, y, width, height }) => {
        if (isMaximized()) return { ok: false };
        win.setFrame(
          Math.round(x),
          Math.round(y),
          Math.max(MIN_WINDOW.width, Math.round(width)),
          Math.max(MIN_WINDOW.height, Math.round(height)),
        );
        return { ok: true };
      },
      setPageZoom: ({ zoom }) => {
        const wanted = Math.min(1.6, Math.max(0.7, zoom));
        try {
          win.setPageZoom(wanted);
          // Electrobun's Linux (GTK) webview has no page zoom: the call does
          // nothing and the zoom reads 1 whatever was asked. Say so, rather
          // than let the setting claim a size the window does not have.
          const got = typeof win.getPageZoom === "function" ? win.getPageZoom() : wanted;
          return { ok: Math.abs(got - wanted) < 0.01 };
        } catch {
          return { ok: false };
        }
      },

      /* Find in Notes, over the notes saved on disk */
      searchLibrary: afterRefresh(({ query, options, exclude, limit, mask, refs }: LibrarySearchParams) => searchLibrary(query, options, exclude, limit, mask, refs)),

      /* Markdown vaults and JSON Canvas */
      ...vaultHandlers,

      /* The clipboard for the menus' Paste (bun/clipboard.ts) */
      ...clipboardHandlers,

      /* The explorer's live refresh: the folders it shows, [] when the window is in the back */
      watchVault: ({ folders }: { folders: string[] }) => ({
        watching: vaultWatch.set(Array.isArray(folders) ? folders : [], getSettings().vaultFolder),
      }),

      /* The workspace index */
      ...refreshingHandlers(
        workspaceHandlers,
        ["workspaceGraph", "workspaceOccurrences", "workspacePages", "workspaceSearch", "workspaceRelated"],
        FRESH_MS,
      ),

      /* Replace across notes and link-safe rename, on disk */
      ...refreshingHandlers(replaceHandlers, ["planReplaceInFiles", "planRenameInFiles"]),
    }),
    messages: {
      logToBun: ({ msg }: { msg: string }) => {
        if (handleE2EMessage(msg)) return;
        if (msg.startsWith("STARTUP ")) return startupMark(`view: ${msg.slice(8)}`);
        console.log(`[view] ${msg}`);
      },
    },
  },
});

/**
 * The first window: most of the main screen (80%, at most 1600×1000),
 * centred, so a note has room from the start. Falls back to 1600×1000
 * when the screen cannot be read. A restored session may move or resize it afterwards.
 */
function startFrame(): { width: number; height: number; x: number; y: number } {
  let area = { x: 0, y: 0, width: 0, height: 0 };
  try {
    area = Screen.getPrimaryDisplay().workArea;
  } catch {
    // No screen information: use the fallback below.
  }
  if (!area.width || !area.height) return { width: 1600, height: 1000, x: 60, y: 40 };
  // Capped: on a desktop spread over several monitors the "work area" can
  // be all of them together, and a window that big is no use.
  const width = Math.min(area.width, Math.max(1100, Math.min(1600, Math.round(area.width * 0.8))));
  const height = Math.min(area.height, Math.max(760, Math.min(1000, Math.round(area.height * 0.85))));
  return {
    width,
    height,
    x: area.x + Math.max(0, Math.round((area.width - width) / 2)),
    y: area.y + Math.max(0, Math.round((area.height - height) / 2)),
  };
}

/**
 * On Linux the system draws the window's frame: moving, resizing from
 * the edges, snapping and the title bar's double-click are then the
 * desktop's own, which a frameless window cannot have under Wayland
 * (its moves go through X11 calls Wayland ignores, and it has no edges
 * to resize by). The app's bar stays under it, for the menus and tabs,
 * without its own window buttons. NOTER_FRAME=app draws the bar alone,
 * as on the other systems; test runs (NOTER_E2E) always do.
 */
const nativeFrame = process.platform === "linux" && process.env.NOTER_FRAME !== "app" && !process.env.NOTER_E2E;

win = new BrowserWindow({
  title: APP_NAME,
  url: "views://mainview/index.html",
  frame: startFrame(),
  // The window bar is drawn by the app itself, in the view; on Linux under the system's frame.
  titleBarStyle: nativeFrame ? "default" : "hidden",
  rpc,
});

startupMark("bun: window created");

// Only in a test run (NOTER_E2E): drives the app with real input (bun/e2e.ts).
startE2E(win);

// A file double-clicked while Noter is open comes in through the queue.
watchOpenRequests((paths) => {
  rpc.send.openPaths({ paths });
  try {
    win.activate();
  } catch {
    /* bringing the window forward is a nicety */
  }
});

/** Maximised by the title bar button, or by the desktop (a keyboard shortcut, a snap). */
function isMaximized(): boolean {
  try {
    return win.isMaximized();
  } catch {
    return maximized;
  }
}

/** An error's message, whatever was thrown. */
function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// The workspace index is read (or read back from ~/.cache/noter/index) in
// the background soon after start, so the first search, graph or
// rename finds it ready.
setTimeout(() => void library.refreshAsync().catch(() => {}), 1500).unref?.();

// The "System" theme follows the desktop while the window is open.
watchSystemScheme((scheme) => rpc.send.systemScheme({ scheme }));

console.log(`${APP_NAME} ready. Notes live wherever you save them.`);

export { win };
