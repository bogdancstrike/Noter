/**
 * The canvas view's message bridge (src/canvasview/index.ts), with
 * Excalidraw replaced by a recording fake (test/helpers/canvasview.ts).
 * The tests run in order against one page: React draws first, then the
 * editor loads scenes, the person draws, exports, presses keys.
 * The case where a scene arrives before React draws is in
 * index.queued.test.ts (a fresh page).
 */
import { afterEach, beforeAll, describe, expect, jest, test } from "bun:test";
import { fake, installExcalidraw, posted, recordPosts, send, tick, until } from "../../test/helpers/canvasview";
import { CANVAS_TAG } from "../shared/canvas";
import type { CanvasScene } from "../shared/types";

const LIBRARY_KEY = "noter.canvas.library";

function scene(partial: Partial<CanvasScene> = {}): CanvasScene {
  return { elements: [], appState: { viewBackgroundColor: "#ffffff" }, files: {}, ...partial };
}

function load(key: string, s: CanvasScene, extra: Partial<{ theme: string; name: string; closable: boolean }> = {}) {
  send({ tag: CANVAS_TAG, type: "load", key, scene: s, theme: "light", name: "Board", closable: false, ...extra });
}

function take(): Record<string, any>[] {
  return posted.splice(0, posted.length);
}

const PNG_FILE = { id: "f1", mimeType: "image/png", dataURL: "data:image/png;base64,AAAA", created: 5 };

beforeAll(async () => {
  document.body.innerHTML = '<div id="root"></div>';
  localStorage.setItem(LIBRARY_KEY, JSON.stringify([{ id: "lib1", elements: [] }]));
  recordPosts();
  installExcalidraw();
  await import("./index");
});

afterEach(() => {
  jest.useRealTimers();
});

describe("the canvas view", () => {
  test("says it is ready, and draws nothing until a scene arrives", async () => {
    expect(take()).toEqual([{ type: "ready" }]);
    await until(() => document.documentElement.dataset.theme === "light");
    expect(fake.renders).toBe(0);
    expect(document.querySelector(".excalidraw")).toBeNull();
  });

  test("ignores messages from elsewhere, untagged or empty", async () => {
    send({ tag: CANVAS_TAG, type: "theme", theme: "dark" }, {});
    send({ type: "theme", theme: "dark" });
    send(null);
    await tick(10);
    expect(document.documentElement.dataset.theme).toBe("light");
  });

  test("follows the app's theme before anything is loaded", async () => {
    send({ tag: CANVAS_TAG, type: "theme", theme: "dark" });
    await until(() => document.documentElement.dataset.theme === "dark");
  });

  test("the first scene mounts Excalidraw with the scene, the library and the menu", async () => {
    load(
      "k1",
      scene({
        elements: [{ id: "a", type: "rectangle" }],
        appState: { viewBackgroundColor: "#eee", zoom: 2 },
        files: {},
      }),
      { theme: "dark", name: "My board", closable: true },
    );
    await until(() => fake.props);
    const props = fake.props!;
    expect(props.theme).toBe("dark");
    expect(props.name).toBe("My board");
    expect(props.aiEnabled).toBe(false);
    expect(props.UIOptions.canvasActions.export).toBe(false);
    expect(props.initialData.elements).toEqual([{ id: "a", type: "rectangle" }]);
    // The saved number becomes Excalidraw's `{ value }`.
    expect(props.initialData.appState).toEqual({ viewBackgroundColor: "#eee", zoom: { value: 2 } });
    expect(props.initialData.libraryItems).toEqual([{ id: "lib1", elements: [] }]);
    // No saved scroll: Excalidraw scrolls to the content.
    expect(props.initialData.scrollToContent).toBe(true);

    const items = [...document.querySelectorAll(".menu-item")].map((el) => el.textContent);
    expect(items).toEqual(["Back to the note", "Actions for the selection…", "Export as PNG…", "Export as SVG…", "Export as HTML…", "Export as PDF…"]);
    expect(document.querySelectorAll(".default-item")).toHaveLength(5);
    // Loading is not a change: nothing goes back.
    expect(take()).toEqual([]);
  });

  test("menu entries are passed up as menu actions", () => {
    const buttons = [...document.querySelectorAll<HTMLButtonElement>(".menu-item")];
    for (const button of buttons) button.click();
    expect(take()).toEqual([
      { type: "menu", action: "close" },
      { type: "menu", action: "actions" },
      { type: "menu", action: "export-png" },
      { type: "menu", action: "export-svg" },
      { type: "menu", action: "export-html" },
      { type: "menu", action: "export-pdf" },
    ]);
  });

  test("a second scene before Excalidraw hands over its API waits for it, then replaces the scene", async () => {
    load(
      "k2",
      scene({
        elements: [{ id: "b", type: "image", fileId: "f1" }],
        appState: { viewBackgroundColor: "#fff", scrollX: 3, scrollY: 4 },
        files: { f1: PNG_FILE },
      }),
      { closable: false, name: "Renamed" },
    );
    await until(() => fake.props?.name === "Renamed");
    // Not closable any more: the "Back" entry is gone.
    expect(document.querySelector(".menu-item")?.textContent).toBe("Actions for the selection…");
    expect(fake.api.calls).toEqual([]);

    fake.giveApi();
    await until(() => fake.api.calls.length === 3);
    expect(fake.api.calls[0]).toEqual({ method: "addFiles", args: [[PNG_FILE]] });
    expect(fake.api.calls[1]!.method).toBe("updateScene");
    expect(fake.api.calls[1]!.args[0]).toEqual({
      elements: [{ id: "b", type: "image", fileId: "f1" }],
      appState: { viewBackgroundColor: "#fff", scrollX: 3, scrollY: 4 },
      captureUpdate: "NEVER",
    });
    expect(fake.api.calls[2]!.method).toBe("history.clear");
  });

  test("with the API, a new scene replaces the old in place (no files, no addFiles)", async () => {
    fake.api.calls.length = 0;
    load("k3", scene({ elements: [{ id: "c", type: "ellipse" }] }));
    await until(() => fake.api.calls.length === 2);
    expect(fake.api.calls.map((call) => call.method)).toEqual(["updateScene", "history.clear"]);
  });

  test("a scene put back by Undo in the note is not a change either, whatever settings its file lacks; the next stroke is", async () => {
    load("k3a", scene({ elements: [] }));
    await tick(5);
    send({ tag: CANVAS_TAG, type: "flush", id: 70 });
    await until(() => posted.some((m) => m.type === "flushed"));
    expect(take()).toEqual([{ type: "flushed", id: 70 }]);
    // The name is the note's: Excalidraw says it back a moment after a load.
    const settings = { viewBackgroundColor: "#ffffff", currentItemStrokeColor: "#1e1e1e", gridSize: 20, zoom: { value: 1 } };
    fake.props!.onChange([], { ...settings, name: "Board" }, {});
    fake.props!.onChange([{ id: "s", type: "line", version: 2 }], { ...settings, name: "Board" }, {});
    send({ tag: CANVAS_TAG, type: "flush", id: 71 });
    await until(() => posted.some((m) => m.type === "flushed"));
    expect(take().map((m) => [m.type, m.key])).toEqual([["change", "k3a"], ["svg", "k3a"], ["flushed", undefined]]);
    load("k3", scene({ elements: [{ id: "c", type: "ellipse" }] }));
    await tick(5);
    take();
  });

  test("a drawing change is sent (debounced) under the scene's key, then the SVG", async () => {
    jest.useFakeTimers();
    fake.api.elements = [
      { id: "c", type: "ellipse" } as never,
      { id: "d", type: "image", fileId: "f2" } as never,
      { id: "gone", isDeleted: true, fileId: "f3" },
    ];
    fake.api.appState = { viewBackgroundColor: "#abc", zoom: { value: 1.5 }, scrollX: 10, scrollY: 20, name: null, openMenu: { x: 1 } };
    const files = {
      f2: { id: "f2", mimeType: "image/png", dataURL: "data:image/png;base64,BB", created: 1, extra: "dropped" },
      f3: { id: "f3", mimeType: "image/png", dataURL: "data:image/png;base64,CC", created: 2 },
    };
    fake.api.files = files;
    fake.props!.onChange(fake.api.elements, fake.api.appState, files);
    // Again before the delay: the timers restart, and the same drawing is not a second change.
    fake.props!.onChange(fake.api.elements, { ...fake.api.appState, viewBackgroundColor: "#abd" }, files);
    fake.props!.onChange(fake.api.elements, { ...fake.api.appState, viewBackgroundColor: "#abd" }, files);
    // Only the scroll moved: not a change.
    fake.props!.onChange(fake.api.elements, { ...fake.api.appState, viewBackgroundColor: "#abd", scrollX: 99 }, files);
    expect(take()).toEqual([]);

    jest.advanceTimersByTime(260);
    const [change] = take();
    expect(change!.type).toBe("change");
    expect(change!.key).toBe("k3");
    expect(change!.scene.elements.map((el: { id: string }) => el.id)).toEqual(["c", "d"]);
    // Only pictures a live element points at, as plain data.
    expect(change!.scene.files).toEqual({ f2: { id: "f2", mimeType: "image/png", dataURL: "data:image/png;base64,BB", created: 1 } });
    // Scroll and zoom come from the API at send time; non-plain values are dropped.
    expect(change!.scene.appState).toEqual({ viewBackgroundColor: "#abc", zoom: 1.5, scrollX: 10, scrollY: 20, name: null });

    // The SVG follows later.
    jest.advanceTimersByTime(1300);
    jest.useRealTimers();
    await until(() => posted.length > 0);
    const [svg] = take();
    expect(svg!.type).toBe("svg");
    expect(svg!.key).toBe("k3");
    expect(svg!.svg).toContain("<svg");
    expect(svg!.svg).toContain('data-count="3"');
    const input = fake.svgCalls.at(-1) as Record<string, any>;
    expect(input.appState.exportWithDarkMode).toBe(false);
    expect(input.appState.exportScale).toBe(1);
    expect(input.exportPadding).toBe(16);
  });

  test("flush sends what waits, then answers flushed; with nothing waiting, just flushed", async () => {
    fake.props!.onChange([{ id: "e", type: "line", version: 7 }], fake.api.appState, {});
    send({ tag: CANVAS_TAG, type: "flush", id: 7 });
    await until(() => posted.some((m) => m.type === "flushed"));
    expect(take().map((m) => m.type)).toEqual(["change", "svg", "flushed"]);
    send({ tag: CANVAS_TAG, type: "flush", id: 8 });
    await until(() => posted.length);
    expect(take()).toEqual([{ type: "flushed", id: 8 }]);
  });

  test("a new load sends the old scene's waiting change first, under the old key", async () => {
    fake.props!.onChange([{ id: "f", type: "line", version: 9 }], fake.api.appState, {});
    load("k4", scene({ elements: [{ id: "g", type: "text" }] }));
    await until(() => posted.length >= 2);
    const sent = take();
    expect(sent.map((m) => [m.type, m.key])).toEqual([
      ["change", "k3"],
      ["svg", "k3"],
    ]);
  });

  test("a failed SVG is logged, not sent", async () => {
    const errors: unknown[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => void errors.push(args);
    try {
      fake.svgThrows = new Error("draw failed");
      fake.props!.onChange([{ id: "h", type: "line", version: 11 }], fake.api.appState, {});
      send({ tag: CANVAS_TAG, type: "flush", id: 9 });
      await until(() => posted.some((m) => m.type === "flushed"));
      expect(take().map((m) => m.type)).toEqual(["change", "flushed"]);
      expect(String((errors[0] as unknown[])[0])).toContain("could not draw the SVG");
    } finally {
      fake.svgThrows = null;
      console.error = original;
    }
  });

  test("exports: SVG and PNG as asked, dark or light", async () => {
    // happy-dom's FileReader takes only its own Blob; Excalidraw's is the platform's.
    const original = globalThis.FileReader;
    let failRead = false;
    class Reader {
      result: string | null = null;
      error: Error | null = null;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      readAsDataURL(blob: Blob): void {
        void blob.arrayBuffer().then((bytes) => {
          if (failRead) {
            this.error = new Error("unreadable");
            this.onerror?.();
            return;
          }
          this.result = `data:${blob.type};base64,${Buffer.from(bytes).toString("base64")}`;
          this.onload?.();
        });
      }
    }
    globalThis.FileReader = Reader as unknown as typeof FileReader;
    try {
      fake.api.elements = [{ id: "x", type: "rectangle" } as never];
      send({ tag: CANVAS_TAG, type: "export", id: 1, format: "svg", dark: true });
      await until(() => posted.length);
      const [svg] = take();
      expect(svg).toMatchObject({ type: "exported", id: 1 });
      expect(svg!.data).toContain("<svg");
      expect((fake.svgCalls.at(-1) as Record<string, any>).appState.exportWithDarkMode).toBe(true);

      send({ tag: CANVAS_TAG, type: "export", id: 2, format: "png", dark: false });
      await until(() => posted.length);
      const [png] = take();
      expect(png).toEqual({ type: "exported", id: 2, data: `data:image/png;base64,${btoa("png!")}` });
      const input = fake.blobCalls.at(-1) as Record<string, any>;
      expect(input.mimeType).toBe("image/png");
      expect(input.appState.exportScale).toBe(2);

      failRead = true;
      send({ tag: CANVAS_TAG, type: "export", id: 21, format: "png", dark: false });
      await until(() => posted.length);
      expect(take()).toEqual([{ type: "exported", id: 21, data: null, error: "unreadable" }]);
    } finally {
      globalThis.FileReader = original;
    }
  });

  test("exports of an empty canvas are empty; a failed one says why", async () => {
    fake.api.elements = [];
    send({ tag: CANVAS_TAG, type: "export", id: 3, format: "svg", dark: false });
    send({ tag: CANVAS_TAG, type: "export", id: 4, format: "png", dark: false });
    await until(() => posted.length === 2);
    expect(take()).toEqual([
      { type: "exported", id: 3, data: "" },
      { type: "exported", id: 4, data: null },
    ]);

    fake.api.elements = [{ id: "x", type: "rectangle" } as never];
    fake.blobThrows = new Error("too big");
    send({ tag: CANVAS_TAG, type: "export", id: 5, format: "png", dark: false });
    await until(() => posted.length);
    expect(take()).toEqual([{ type: "exported", id: 5, data: null, error: "too big" }]);
    fake.blobThrows = "plain string";
    send({ tag: CANVAS_TAG, type: "export", id: 6, format: "png", dark: false });
    await until(() => posted.length);
    expect(take()).toEqual([{ type: "exported", id: 6, data: null, error: "plain string" }]);
    fake.blobThrows = null;
  });

  test("the theme message reaches the page and Excalidraw", async () => {
    send({ tag: CANVAS_TAG, type: "theme", theme: "light" });
    await until(() => fake.props?.theme === "light");
    expect(document.documentElement.dataset.theme).toBe("light");
  });

  test("the shape library is kept in local storage, and survives a full storage", () => {
    fake.props!.onLibraryChange([{ id: "lib2" }]);
    expect(JSON.parse(localStorage.getItem(LIBRARY_KEY)!)).toEqual([{ id: "lib2" }]);
    const original = localStorage.setItem;
    const full = () => {
      throw new Error("full");
    };
    Object.defineProperty(localStorage, "setItem", { value: full, configurable: true, writable: true });
    try {
      expect(() => fake.props!.onLibraryChange([{ id: "lib3" }])).not.toThrow();
      expect(JSON.parse(localStorage.getItem(LIBRARY_KEY)!)).toEqual([{ id: "lib2" }]);
    } finally {
      Object.defineProperty(localStorage, "setItem", { value: original, configurable: true, writable: true });
    }
  });

  test("focus and blur are passed up; blur after any waiting change", async () => {
    window.dispatchEvent(new Event("focus"));
    expect(take()).toEqual([{ type: "focus" }]);
    fake.props!.onChange([{ id: "i", type: "line", version: 13 }], fake.api.appState, {});
    window.dispatchEvent(new Event("blur"));
    await until(() => posted.some((m) => m.type === "blur"));
    expect(take().map((m) => m.type)).toEqual(["change", "svg", "blur"]);
  });

  test("the app's shortcuts are passed up; other keys stay here", async () => {
    const press = (init: KeyboardEventInit) => {
      const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
      window.dispatchEvent(event);
      return event;
    };
    expect(press({ key: "s" }).defaultPrevented).toBe(false);
    expect(press({ key: "s", ctrlKey: true, altKey: true }).defaultPrevented).toBe(false);
    expect(press({ key: "z", ctrlKey: true }).defaultPrevented).toBe(false);
    await tick(5);
    expect(take()).toEqual([]);

    expect(press({ key: "S", ctrlKey: true, shiftKey: true }).defaultPrevented).toBe(true);
    expect(press({ key: "Tab", metaKey: true }).defaultPrevented).toBe(true);
    // The command palette and Go to page.
    expect(press({ key: "P", ctrlKey: true, shiftKey: true }).defaultPrevented).toBe(true);
    await until(() => posted.length === 3);
    expect(take()).toEqual([
      { type: "key", key: "S", ctrlKey: true, shiftKey: true, metaKey: false, altKey: false },
      { type: "key", key: "Tab", ctrlKey: false, shiftKey: false, metaKey: true, altKey: false },
      { type: "key", key: "P", ctrlKey: true, shiftKey: true, metaKey: false, altKey: false },
    ]);
  });
});
