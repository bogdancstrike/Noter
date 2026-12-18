/**
 * A stand-in for `electrobun/bun` in tests (wired by test/preload.ts).
 *
 * No native window, no FFI: `BrowserView.defineRPC` keeps the request
 * handlers bun/index.ts declares so tests (and the view's fake backend,
 * test/fakes/backend.ts) can call them directly; the window records what
 * was asked of it; the native dialogs answer from queues a test fills.
 */

type RequestHandler = (params: never) => unknown;

export interface CapturedRPC {
  handlers: { requests: Record<string, RequestHandler>; messages?: Record<string, (payload: never) => void> };
  /** Messages Bun sent to the view (`rpc.send.X`), oldest first. */
  sent: { name: string; payload: unknown }[];
  send: Record<string, (payload: unknown) => void>;
}

/** Every RPC bun/index.ts (or anyone) defined, newest last. */
export const definedRPCs: CapturedRPC[] = [];

/** Listeners for Bun → view messages, so the in-process app can relay them. */
export const sendListeners: ((name: string, payload: unknown) => void)[] = [];

export class BrowserView {
  static defineRPC<Schema>(config: { handlers: CapturedRPC["handlers"]; maxRequestTime?: number }): CapturedRPC & { schema?: Schema } {
    const sent: CapturedRPC["sent"] = [];
    const send = new Proxy({} as Record<string, (payload: unknown) => void>, {
      get: (_target, name: string) => (payload: unknown) => {
        sent.push({ name, payload });
        for (const listener of sendListeners) listener(name, payload);
      },
    });
    const captured: CapturedRPC = { handlers: config.handlers, sent, send };
    definedRPCs.push(captured);
    return captured;
  }
}

/** What the fake window was asked to do, oldest first. */
export const windowCalls: { method: string; args: unknown[] }[] = [];

export const windowState = {
  frame: { x: 10, y: 20, width: 1200, height: 800 },
  maximized: false,
  /** Make isMaximized() throw, as it can on some desktops. */
  maximizedThrows: false,
  /** The page zoom WebKit reports. */
  zoom: 1 as number | undefined,
  /** False: setPageZoom does nothing, as in Electrobun's Linux webview. */
  zoomWorks: true,
};

export class BrowserWindow {
  options: unknown;
  webview = {
    executeJavascript: (script: string) => void windowCalls.push({ method: "executeJavascript", args: [script] }),
    on: (event: string, _handler: () => void) => void windowCalls.push({ method: "webview.on", args: [event] }),
  };
  constructor(options: unknown) {
    this.options = options;
    windowCalls.push({ method: "constructor", args: [options] });
  }
  private record(method: string, ...args: unknown[]): void {
    windowCalls.push({ method, args });
  }
  setTitle(title: string): void {
    this.record("setTitle", title);
  }
  minimize(): void {
    this.record("minimize");
  }
  maximize(): void {
    windowState.maximized = true;
    this.record("maximize");
  }
  unmaximize(): void {
    windowState.maximized = false;
    this.record("unmaximize");
  }
  isMaximized(): boolean {
    if (windowState.maximizedThrows) throw new Error("not supported");
    return windowState.maximized;
  }
  close(): void {
    this.record("close");
  }
  activate(): void {
    this.record("activate");
  }
  getFrame(): { x: number; y: number; width: number; height: number } {
    return { ...windowState.frame };
  }
  setFrame(x: number, y: number, width: number, height: number): void {
    windowState.frame = { x, y, width, height };
    this.record("setFrame", x, y, width, height);
  }
  setPageZoom(zoom: number): void {
    this.record("setPageZoom", zoom);
    if (windowState.zoomWorks !== false) windowState.zoom = zoom;
  }
  /** As WebKit reports it; stays 1 when `windowState.zoomWorks` is false (Electrobun's Linux webview). */
  getPageZoom(): number {
    return windowState.zoom ?? 1;
  }
}

export const screenState = {
  workArea: { x: 0, y: 0, width: 1920, height: 1080 } as { x: number; y: number; width: number; height: number },
  throws: false,
};

export const Screen = {
  getPrimaryDisplay() {
    if (screenState.throws) throw new Error("no screen");
    return { workArea: { ...screenState.workArea }, bounds: { ...screenState.workArea } };
  },
};

/**
 * The native dialogs. Each `openFileDialog` takes the next answer from
 * `dialogs.open` (an empty list, "cancelled", when none is queued); each
 * `showMessageBox` the next from `dialogs.message` (0 when none is queued).
 */
export const dialogs = {
  open: [] as string[][],
  message: [] as number[],
  /** The options each dialog was opened with, oldest first. */
  calls: [] as { kind: "open" | "message"; options: unknown }[],
  reset(): void {
    dialogs.open.length = 0;
    dialogs.message.length = 0;
    dialogs.calls.length = 0;
  },
};

/** Paths sent to the Trash, oldest first. */
export const trashed: string[] = [];

let clipboard = "";

export const Utils = {
  async openFileDialog(options: unknown): Promise<string[]> {
    dialogs.calls.push({ kind: "open", options });
    return dialogs.open.shift() ?? [""];
  },
  async showMessageBox(options: unknown): Promise<{ response: number; checkboxChecked: boolean }> {
    dialogs.calls.push({ kind: "message", options });
    return { response: dialogs.message.shift() ?? 0, checkboxChecked: false };
  },
  moveToTrash(path: string): void {
    trashed.push(path);
  },
  openPath(_path: string): boolean {
    return true;
  },
  openExternal(_url: string): boolean {
    return true;
  },
  showItemInFolder(_path: string): void {},
  clipboardReadText: (): string | null => clipboard || null,
  clipboardWriteText: (text: string): void => {
    clipboard = text;
  },
  quit(): void {},
  paths: {},
};

export const PATHS = {};
export function defineElectrobunRPC(): never {
  throw new Error("defineElectrobunRPC is not available in tests");
}
export const createRPC = defineElectrobunRPC;

export default { BrowserView, BrowserWindow, Screen, Utils, PATHS };
