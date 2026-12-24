/**
 * A stand-in for Excalidraw, for the canvas view's tests
 * (src/canvasview/*.test.ts). Call `installExcalidraw()` before importing
 * src/canvasview/index.ts: the fake component records the props it was
 * given, draws its main menu as buttons, and hands over a fake imperative
 * API only when a test calls `fake.giveApi()` (or at once with `autoApi`).
 * Like Excalidraw, it reports every scene it is given through `onChange`,
 * with all of its settings and not only those the scene had.
 * `posted` collects what the view sends to its parent frame.
 */
import { mock } from "bun:test";
import { createElement as h, useEffect, type ReactNode } from "react";
import { CANVAS_TAG } from "../../src/shared/canvas";

export interface FakeApi {
  elements: { id: string; isDeleted?: boolean; fileId?: string | null }[];
  appState: Record<string, unknown>;
  files: Record<string, unknown>;
  calls: { method: string; args: unknown[] }[];
  getSceneElements(): unknown[];
  getAppState(): Record<string, unknown>;
  getFiles(): Record<string, unknown>;
  addFiles(files: unknown[]): void;
  updateScene(scene: unknown): void;
  history: { clear(): void };
}

export function makeApi(): FakeApi {
  const api: FakeApi = {
    elements: [],
    appState: { viewBackgroundColor: "#fff", zoom: { value: 1 }, scrollX: 0, scrollY: 0 },
    files: {},
    calls: [],
    getSceneElements: () => api.elements,
    getAppState: () => api.appState,
    getFiles: () => api.files,
    addFiles: (files) => void api.calls.push({ method: "addFiles", args: [files] }),
    updateScene: (scene) => {
      api.calls.push({ method: "updateScene", args: [scene] });
      const { elements, appState } = scene as { elements?: FakeApi["elements"]; appState?: Record<string, unknown> };
      if (elements) queueMicrotask(() => reportScene(elements, appState));
    },
    history: { clear: () => void api.calls.push({ method: "history.clear", args: [] }) },
  };
  return api;
}

/** What Excalidraw says of a scene it was just given: its own settings under the scene's. */
function reportScene(elements: FakeApi["elements"], appState: Record<string, unknown> = {}): void {
  fake.props?.onChange(elements, { ...EXCALIDRAW_SETTINGS, ...appState }, {});
}

const EXCALIDRAW_SETTINGS = { viewBackgroundColor: "#ffffff", currentItemStrokeColor: "#1e1e1e", gridSize: 20, zoom: { value: 1 }, scrollX: 0, scrollY: 0 };

export const fake = {
  /** The props of the latest Excalidraw render. */
  props: null as Record<string, any> | null,
  renders: 0,
  api: makeApi(),
  /** Hand the API over on the first render. */
  autoApi: false,
  given: false,
  giveApi(): void {
    fake.given = true;
    fake.props?.excalidrawAPI?.(fake.api);
  },
  svgCalls: [] as unknown[],
  blobCalls: [] as unknown[],
  svgThrows: null as Error | null,
  blobThrows: null as unknown,
};

/** What the view posted to its parent, oldest first (the tag stripped). */
export const posted: Record<string, any>[] = [];

/** Replaces window.postMessage (window.parent is window under happy-dom) with a recorder. */
export function recordPosts(): void {
  window.postMessage = ((message: Record<string, unknown>) => {
    if (message?.tag === CANVAS_TAG) {
      const { tag: _tag, ...rest } = message;
      posted.push(rest);
    }
  }) as typeof window.postMessage;
}

export function installExcalidraw(): void {
  const Item = ({ onSelect, children }: { onSelect: () => void; children: ReactNode }) =>
    h("button", { className: "menu-item", onClick: onSelect }, children);
  const named = (name: string) => () => h("span", { className: "default-item" }, name);
  const MainMenu = Object.assign(({ children }: { children: ReactNode }) => h("nav", { className: "main-menu" }, children), {
    Item,
    Separator: () => h("hr"),
    DefaultItems: {
      CommandPalette: named("CommandPalette"),
      SearchMenu: named("SearchMenu"),
      Help: named("Help"),
      ClearCanvas: named("ClearCanvas"),
      ChangeCanvasBackground: named("ChangeCanvasBackground"),
    },
  });
  const Excalidraw = (props: Record<string, any>) => {
    fake.props = props;
    fake.renders += 1;
    if (fake.autoApi && !fake.given) {
      fake.given = true;
      props.excalidrawAPI(fake.api);
    }
    useEffect(() => reportScene(props.initialData.elements, props.initialData.appState), []);
    return h("div", { className: "excalidraw", "data-theme": props.theme, "data-name": props.name }, props.children);
  };
  mock.module("@excalidraw/excalidraw", () => ({
    CaptureUpdateAction: { NEVER: "NEVER", IMMEDIATELY: "IMMEDIATELY", EVENTUALLY: "EVENTUALLY" },
    Excalidraw,
    MainMenu,
    getSceneVersion: (elements: { version?: number }[]) => elements.reduce((sum, el) => sum + (el.version ?? 1), 0),
    exportToSvg: async (input: unknown) => {
      fake.svgCalls.push(input);
      if (fake.svgThrows) throw fake.svgThrows;
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("data-count", String((input as { elements: unknown[] }).elements.length));
      return svg;
    },
    exportToBlob: async (input: unknown) => {
      fake.blobCalls.push(input);
      if (fake.blobThrows) throw fake.blobThrows;
      return new Blob(["png!"], { type: "image/png" });
    },
  }));
}

/** Sends a message to the canvas view as its parent frame would. */
export function send(data: unknown, source: unknown = window.parent): void {
  window.dispatchEvent(new MessageEvent("message", { data, source: source as Window }));
}

export const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

export async function until(check: () => unknown, ms = 1000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("until: timed out");
    await tick(2);
  }
}
