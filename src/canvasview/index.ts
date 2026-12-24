/**
 * The canvas view: Excalidraw, on its own page.
 *
 * This is a second page of the app (`canvasview/index.html`),
 * loaded in an <iframe> by the editor (`mainview/canvasframe.ts`), so
 * React and Excalidraw never enter the main bundle. It owns nothing: the
 * editor sends a scene in, and every change goes back out as a message
 * (`ToCanvas` / `FromCanvas` in shared/canvas.ts). Fonts are served from
 * this view's own folder (`fonts/`, copied by scripts/app-files.ts) —
 * `EXCALIDRAW_ASSET_PATH` is set in index.html before this loads — so
 * nothing is fetched from the network. See docs/CANVAS.md.
 */
import { createElement as h, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  CaptureUpdateAction,
  Excalidraw,
  MainMenu,
  exportToBlob,
  exportToSvg,
  getSceneVersion,
} from "@excalidraw/excalidraw";
import type {
  AppState,
  BinaryFileData,
  BinaryFiles,
  ExcalidrawImperativeAPI,
  ExcalidrawInitialDataState,
  LibraryItems,
} from "@excalidraw/excalidraw/types";
import {
  CANVAS_APPSTATE_KEYS,
  CANVAS_TAG,
  type CanvasMenuAction,
  type CanvasScene,
  type CanvasTheme,
  type FromCanvas,
  type ToCanvas,
} from "../shared/canvas";
import { restFrames } from "./rest";

restFrames(window);

type Element = { id: string; isDeleted?: boolean; fileId?: string | null };

let api: ExcalidrawImperativeAPI | null = null;

function post(message: FromCanvas): void {
  window.parent.postMessage({ ...message, tag: CANVAS_TAG }, "*");
}

/* ------------------------------------------------------------------ *
 * Scenes in and out
 * ------------------------------------------------------------------ */

/** Excalidraw keeps zoom as `{ value }`; the saved scene keeps a number. */
function toExcalidrawAppState(appState: CanvasScene["appState"]): Partial<AppState> {
  const out: Record<string, unknown> = { ...appState };
  if (typeof appState.zoom === "number") out.zoom = { value: appState.zoom };
  else delete out.zoom;
  return out as Partial<AppState>;
}

function pickAppState(appState: AppState): CanvasScene["appState"] {
  const source = appState as unknown as Record<string, unknown>;
  const out: CanvasScene["appState"] = {};
  for (const key of CANVAS_APPSTATE_KEYS) {
    const value = key === "zoom" ? appState.zoom?.value : source[key];
    if (value === null || ["string", "number", "boolean"].includes(typeof value)) {
      out[key] = value as string | number | boolean | null;
    }
  }
  return out;
}

function sceneOf(elements: readonly Element[], appState: AppState, files: BinaryFiles): CanvasScene {
  const live = elements.filter((element) => !element.isDeleted);
  const wanted = new Set(live.map((element) => element.fileId).filter(Boolean) as string[]);
  const kept: CanvasScene["files"] = {};
  for (const [id, file] of Object.entries(files)) {
    if (!wanted.has(id)) continue;
    kept[id] = { id, mimeType: file.mimeType, dataURL: file.dataURL, created: file.created };
  }
  // A structured clone of Excalidraw's frozen objects, as plain JSON.
  return JSON.parse(JSON.stringify({ elements: live, appState: pickAppState(appState), files: kept })) as CanvasScene;
}

/** What counts as a change: the drawing and its settings, but not where it is scrolled to, nor the name (the note's, handed in). */
function signature(elements: readonly Element[], appState: CanvasScene["appState"], files: object): string {
  const settings = { ...appState };
  delete settings.scrollX;
  delete settings.scrollY;
  delete settings.zoom;
  delete settings.name;
  return `${getSceneVersion(elements as never)}|${elements.length}|${Object.keys(files).sort().join(",")}|${JSON.stringify(settings)}`;
}

/* ------------------------------------------------------------------ *
 * Sending changes, debounced
 * ------------------------------------------------------------------ */

const CHANGE_DELAY = 250;
const SVG_DELAY = 1200;

/** The load the scene on screen came from; changes go back under it. */
let currentKey = "";
/** The scene as last told or loaded; null until Excalidraw has said how it reads the one just loaded. */
let lastSignature: string | null = null;
let changeTimer: ReturnType<typeof setTimeout> | null = null;
let svgTimer: ReturnType<typeof setTimeout> | null = null;
let pendingScene: CanvasScene | null = null;
let svgDirty = false;

/** The ids picked last told to the editor, so a pick is sent once. */
let lastPick = "";

/** Tells the editor which elements are picked (it mirrors them into the app's one Selection). */
function sendPick(appState: AppState): void {
  const ids = Object.entries(appState.selectedElementIds ?? {})
    .filter(([, on]) => on)
    .map(([id]) => id)
    .sort();
  const key = ids.join(",");
  if (key === lastPick) return;
  lastPick = key;
  post({ type: "pick", key: currentKey, ids });
}

/** Picks an element and brings it into view: Reveal at a drawing's element. Waits a little for a scene still loading. */
function revealElement(id: string, tries = 0): void {
  const element = api?.getSceneElements().find((entry) => entry.id === id);
  if (!api || !element) {
    if (tries < 40) setTimeout(() => revealElement(id, tries + 1), 100);
    return;
  }
  api.updateScene({ appState: { selectedElementIds: { [id]: true } } as never, captureUpdate: CaptureUpdateAction.NEVER });
  api.scrollToContent(element, { animate: true, duration: 300 });
}

function onChange(elements: readonly Element[], appState: AppState, files: BinaryFiles): void {
  sendPick(appState);
  const picked = pickAppState(appState);
  const live = elements.filter((element) => !element.isDeleted);
  const wanted = Object.fromEntries(
    Object.keys(files)
      .filter((id) => live.some((element) => element.fileId === id))
      .map((id) => [id, true]),
  );
  const sig = signature(elements, picked, wanted);
  const loaded = lastSignature === null;
  if (sig === lastSignature) return;
  lastSignature = sig;
  // The first word after a load is the scene that was loaded, with every setting
  // Excalidraw has and the file did not: not a change.
  if (loaded) return;
  pendingScene = sceneOf(elements, appState, files);
  svgDirty = true;
  if (changeTimer) clearTimeout(changeTimer);
  changeTimer = setTimeout(sendChange, CHANGE_DELAY);
  if (svgTimer) clearTimeout(svgTimer);
  svgTimer = setTimeout(() => void sendSvg(), SVG_DELAY);
}

function sendChange(): void {
  if (changeTimer) clearTimeout(changeTimer);
  changeTimer = null;
  if (!pendingScene) return;
  // Scroll and zoom travel with the next real change.
  if (api) pendingScene.appState = pickAppState(api.getAppState());
  post({ type: "change", key: currentKey, scene: pendingScene });
  pendingScene = null;
}

async function sendSvg(): Promise<void> {
  if (svgTimer) clearTimeout(svgTimer);
  svgTimer = null;
  if (!svgDirty) return;
  svgDirty = false;
  try {
    const key = currentKey;
    post({ type: "svg", key, svg: await drawSvg(false) });
  } catch (error) {
    console.error("canvas: could not draw the SVG", error);
  }
}

async function flush(): Promise<void> {
  sendChange();
  await sendSvg();
}

/* ------------------------------------------------------------------ *
 * Exports
 * ------------------------------------------------------------------ */

/** What an export draws: the scene, or only the elements `ids` names (an export of picked elements). */
function exportInput(dark: boolean, scale = 1, ids?: readonly string[]) {
  if (!api) throw new Error("The canvas is not ready.");
  const only = ids ? new Set(ids) : null;
  return {
    elements: only ? api.getSceneElements().filter((element) => only.has(element.id)) : api.getSceneElements(),
    appState: {
      ...api.getAppState(),
      exportBackground: true,
      exportWithDarkMode: dark,
      exportEmbedScene: false,
      exportScale: scale,
    },
    files: api.getFiles(),
    exportPadding: 16,
  };
}

async function drawSvg(dark: boolean, ids?: readonly string[]): Promise<string> {
  if (!api || !api.getSceneElements().length) return "";
  const input = exportInput(dark, 1, ids);
  if (!input.elements.length) return "";
  const svg = await exportToSvg(input);
  return new XMLSerializer().serializeToString(svg);
}

async function drawPng(dark: boolean, ids?: readonly string[]): Promise<string | null> {
  if (!api || !api.getSceneElements().length) return null;
  const input = exportInput(dark, 2, ids);
  if (!input.elements.length) return null;
  const blob = await exportToBlob({ ...input, mimeType: "image/png" });
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/* ------------------------------------------------------------------ *
 * The library: the shapes a person keeps, shared by every canvas
 * ------------------------------------------------------------------ */

const LIBRARY_KEY = "noter.canvas.library";

function readLibrary(): LibraryItems {
  try {
    const raw = localStorage.getItem(LIBRARY_KEY);
    const items = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(items) ? (items as LibraryItems) : [];
  } catch {
    return [];
  }
}

function writeLibrary(items: LibraryItems): void {
  try {
    localStorage.setItem(LIBRARY_KEY, JSON.stringify(items));
  } catch {
    /* storage full or unavailable: the library lasts for this session */
  }
}

/* ------------------------------------------------------------------ *
 * The page
 * ------------------------------------------------------------------ */

interface Loaded {
  scene: CanvasScene;
  theme: CanvasTheme;
  name: string;
  closable: boolean;
}

/** A load that arrived before React drew the page, or before Excalidraw handed over its API. */
let queued: Loaded | null = null;
let deferredScene: CanvasScene | null = null;

let setLoaded: ((loaded: Loaded) => void) | null = null;
let setTheme: ((theme: CanvasTheme) => void) | null = null;
let setName: ((name: string) => void) | null = null;
let setClosable: ((closable: boolean) => void) | null = null;

function initialData(scene: CanvasScene): ExcalidrawInitialDataState {
  return {
    elements: scene.elements as never,
    appState: toExcalidrawAppState(scene.appState),
    files: scene.files as unknown as BinaryFiles,
    libraryItems: readLibrary(),
    scrollToContent: typeof scene.appState.scrollX !== "number",
  };
}

function menuItem(label: string, action: CanvasMenuAction) {
  return h(MainMenu.Item, { key: action, onSelect: () => post({ type: "menu", action }), children: label });
}

function App() {
  const [loaded, load] = useState<Loaded | null>(() => queued);
  const [theme, themeTo] = useState<CanvasTheme>(() => queued?.theme ?? "light");
  const [name, nameTo] = useState(() => queued?.name ?? "Canvas");
  const [closable, closableTo] = useState(() => queued?.closable ?? false);
  setLoaded = load;
  setTheme = themeTo;
  setName = nameTo;
  setClosable = closableTo;

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  if (!loaded) return null;
  return h(
    Excalidraw,
    {
      initialData: initialData(loaded.scene),
      excalidrawAPI: (instance: ExcalidrawImperativeAPI) => {
        api = instance;
        if (deferredScene) {
          const scene = deferredScene;
          deferredScene = null;
          setTimeout(() => replaceScene(scene), 0);
        }
      },
      onChange: onChange as never,
      onLibraryChange: writeLibrary,
      theme,
      name,
      autoFocus: true,
      // The AI features call excalidraw.com; Mermaid and charts stay.
      aiEnabled: false,
      handleKeyboardGlobally: true,
      UIOptions: {
        canvasActions: {
          // Files are Noter's business: the note saves the scene, and the
          // menu below exports through the app.
          loadScene: false,
          saveToActiveFile: false,
          export: false,
          saveAsImage: false,
          // The theme follows the app's.
          toggleTheme: null,
        },
      },
    },
    h(
      MainMenu,
      null,
      closable ? menuItem("Back to the note", "close") : null,
      menuItem("Actions for the selection…", "actions"),
      h(MainMenu.Separator, null),
      menuItem("Export as PNG…", "export-png"),
      menuItem("Export as SVG…", "export-svg"),
      menuItem("Export as HTML…", "export-html"),
      menuItem("Export as PDF…", "export-pdf"),
      h(MainMenu.Separator, null),
      h(MainMenu.DefaultItems.CommandPalette, null),
      h(MainMenu.DefaultItems.SearchMenu, null),
      h(MainMenu.DefaultItems.Help, null),
      h(MainMenu.DefaultItems.ClearCanvas, null),
      h(MainMenu.Separator, null),
      h(MainMenu.DefaultItems.ChangeCanvasBackground, null),
    ),
  );
}

/** A second scene for a canvas that is already showing: undo in the note, say. */
function replaceScene(scene: CanvasScene): void {
  if (!api) return;
  lastSignature = null;
  const files = Object.values(scene.files) as unknown as BinaryFileData[];
  if (files.length) api.addFiles(files);
  api.updateScene({
    elements: scene.elements as never,
    appState: toExcalidrawAppState(scene.appState) as never,
    captureUpdate: CaptureUpdateAction.NEVER,
  });
  api.history.clear();
}

let mounted = false;

async function receive(message: ToCanvas): Promise<void> {
  switch (message.type) {
    case "load": {
      // Anything still waiting belongs to the scene on screen: send it first.
      if (api) await flush();
      currentKey = message.key;
      // Whatever arrives was not drawn here, so it is not a change to report.
      lastSignature = null;
      pendingScene = null;
      svgDirty = false;
      lastPick = "";
      if (!setLoaded) {
        // React has not drawn yet; App starts from this one.
        queued = message;
        mounted = true;
        return;
      }
      setTheme?.(message.theme);
      setName?.(message.name);
      setClosable?.(message.closable);
      if (mounted && api) replaceScene(message.scene);
      else if (mounted) deferredScene = message.scene;
      else {
        mounted = true;
        setLoaded(message);
      }
      return;
    }
    case "theme":
      if (queued) queued = { ...queued, theme: message.theme };
      setTheme?.(message.theme);
      return;
    case "export": {
      try {
        const data = message.format === "svg" ? await drawSvg(message.dark, message.ids) : await drawPng(message.dark, message.ids);
        post({ type: "exported", id: message.id, data });
      } catch (error) {
        post({ type: "exported", id: message.id, data: null, error: error instanceof Error ? error.message : String(error) });
      }
      return;
    }
    case "flush":
      await flush();
      post({ type: "flushed", id: message.id });
      return;
    case "reveal":
      revealElement(message.id);
      return;
  }
}

window.addEventListener("message", (event: MessageEvent) => {
  if (event.source !== window.parent) return;
  const data = event.data as (ToCanvas & { tag?: string }) | null;
  if (!data || data.tag !== CANVAS_TAG) return;
  void receive(data);
});

/* Focus: the editor takes one undo step per spell of drawing, and a spell ends here. */
window.addEventListener("focus", () => post({ type: "focus" }));
window.addEventListener("blur", () => {
  void flush().then(() => post({ type: "blur" }));
});

/*
 * Keys typed here never reach the editor's window, so the app's own
 * shortcuts — save, open, new, close, switch note, the command palette and
 * Go to page (Ctrl Shift P, Ctrl P) — are passed up, after any waiting
 * change, so a save writes what is on screen. (Under Tauri the canvas page
 * shares the app's origin and keeps the keyboard once clicked.)
 */
const APP_KEYS = new Set(["s", "o", "n", "w", "p", "tab", "1", "2", "3", "4", "5", "6", "7", "8", "9"]);
window.addEventListener(
  "keydown",
  (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
    const key = event.key.toLowerCase();
    if (!APP_KEYS.has(key)) return;
    event.preventDefault();
    event.stopPropagation();
    const forward = {
      type: "key" as const,
      key: event.key,
      ctrlKey: event.ctrlKey,
      shiftKey: event.shiftKey,
      metaKey: event.metaKey,
      altKey: event.altKey,
    };
    void flush().then(() => post(forward));
  },
  true,
);

createRoot(document.getElementById("root")!).render(h(App));
post({ type: "ready" });
