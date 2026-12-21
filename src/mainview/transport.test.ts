/**
 * The view's transport (transport.ts) over a fake Tauri: what
 * @tauri-apps/api's `invoke` and `listen` reach for is
 * `window.__TAURI_INTERNALS__`, so the fake stands there, answers the
 * `rpc` command and the event plugin, and can emit an event.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { emptyDoc, newPage, paragraph } from "../shared/document";
import { toHtml } from "../shared/serialize";
import { isAppPage, isTauri, viewUrl } from "../shared/viewurl";
import { createTransport, TAURI_MESSAGE_COMMAND, TAURI_MESSAGE_EVENT, TAURI_RPC_COMMAND, type MessageHandlers } from "./transport";

type Invoke = { cmd: string; args: Record<string, unknown> };

function fakeTauri(answer: (call: Invoke) => unknown) {
  const calls: Invoke[] = [];
  const callbacks = new Map<number, (event: unknown) => void>();
  let next = 1;
  const listeners = new Map<string, number[]>();
  const internals = {
    invoke: async (cmd: string, args: Record<string, unknown> = {}) => {
      calls.push({ cmd, args });
      if (cmd === "plugin:event|listen") {
        const ids = listeners.get(args.event as string) ?? [];
        ids.push(args.handler as number);
        listeners.set(args.event as string, ids);
        return ids.length;
      }
      return answer({ cmd, args });
    },
    transformCallback: (callback: (event: unknown) => void) => {
      const id = next++;
      callbacks.set(id, callback);
      return id;
    },
  };
  (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = internals;
  return {
    calls,
    /** What Rust's `emit(event, payload)` delivers to the page. */
    emit(event: string, payload: unknown) {
      for (const id of listeners.get(event) ?? []) callbacks.get(id)?.({ event, id, payload });
    },
  };
}

afterEach(() => {
  delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
});

const noMessages: MessageHandlers = { command: () => {}, openPaths: () => {}, vaultChanged: () => {}, systemScheme: () => {} };
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("the transport over Tauri", () => {
  test("a request is the one `rpc` command, with its name and params; the answer comes back as it is", async () => {
    const tauri = fakeTauri(({ args }) => (args.method === "fileInfo" ? { recent: ["/a.noter.html"], firstRun: false } : null));
    const transport = createTransport(noMessages);
    expect(transport.kind).toBe("tauri");
    expect(await transport.request.fileInfo({})).toEqual({ recent: ["/a.noter.html"], firstRun: false });
    expect(tauri.calls.find((call) => call.cmd === TAURI_RPC_COMMAND)).toEqual({ cmd: "rpc", args: { method: "fileInfo", params: {} } });
  });

  test("a request the back end refuses rejects, as an Electrobun request whose handler throws", async () => {
    fakeTauri(() => Promise.reject("not ported: workspaceGraph"));
    const transport = createTransport(noMessages);
    await expect(transport.request.workspaceGraph({ refs: [] } as never)).rejects.toBe("not ported: workspaceGraph");
  });

  test("saving sends the page the view renders; a note without a path or a plan does not", async () => {
    const tauri = fakeTauri(() => ({ cancelled: false, path: "/x.noter.html", message: "Saved x.noter.html" }));
    const transport = createTransport(noMessages);
    const doc = emptyDoc("Shim");
    doc.pages = [newPage("P", [paragraph("text")])];
    await transport.request.saveFile({ doc, path: "/x.noter.html" });
    await transport.request.saveFile({ doc, path: null });
    await transport.request.saveFileAs({ doc, directory: "/d", format: "mspdi" });
    const sent = tauri.calls.filter((call) => call.cmd === "rpc").map((call) => call.args.params as { html?: string });
    // Same page as the Bun side writes, the minute it was saved aside.
    expect(sent[0]!.html!.replace(/\d{4}-\d\d-\d\d \d\d:\d\d/, "")).toBe(toHtml(doc).replace(/\d{4}-\d\d-\d\d \d\d:\d\d/, ""));
    expect(sent[1]!.html).toBeUndefined();
    expect(sent[2]!.html).toBeUndefined();
  });

  test("a note the Rust reader left to the view arrives read", async () => {
    const doc = emptyDoc("Plan");
    doc.pages = [newPage("Only", [paragraph("x")])];
    fakeTauri(({ args }) =>
      args.method === "openFile"
        ? { cancelled: false, path: "/p.noter.html", message: "Opened p.noter.html", docText: JSON.stringify(doc) }
        : { cancelled: false, opened: [{ path: "/p.noter.html", docText: JSON.stringify(doc) }, { path: "/q.noter.html", doc }], message: "Opened 2 notes" },
    );
    const transport = createTransport(noMessages);
    const one = await transport.request.openFile({ path: "/p.noter.html" });
    expect(one.doc?.title).toBe("Plan");
    expect("docText" in one).toBe(false);
    const many = await transport.request.openFiles({ paths: [] });
    expect(many.opened.map((entry) => entry.doc.title)).toEqual(["Plan", "Plan"]);
  });

  test("the back end's messages reach the view's handlers; the view's go out as `rpc_message`", async () => {
    const tauri = fakeTauri(() => null);
    const got: unknown[] = [];
    const transport = createTransport({ command: (p) => got.push(["command", p]), openPaths: (p) => got.push(["openPaths", p]), vaultChanged: (p) => got.push(["vaultChanged", p]), systemScheme: (p) => got.push(["systemScheme", p]) });
    await tick();
    expect(tauri.calls.some((call) => call.cmd === "plugin:event|listen" && call.args.event === TAURI_MESSAGE_EVENT)).toBe(true);
    tauri.emit(TAURI_MESSAGE_EVENT, { name: "openPaths", payload: { paths: ["/a.noter.html"] } });
    tauri.emit(TAURI_MESSAGE_EVENT, { name: "systemScheme", payload: { scheme: "dark" } });
    tauri.emit(TAURI_MESSAGE_EVENT, { name: "unknown", payload: {} });
    expect(got).toEqual([["openPaths", { paths: ["/a.noter.html"] }], ["systemScheme", { scheme: "dark" }]]);
    transport.log("hello");
    expect(tauri.calls.at(-1)).toEqual({ cmd: TAURI_MESSAGE_COMMAND, args: { name: "log", payload: { msg: "hello" } } });
  });
});

describe("the transport in process", () => {
  test("without Tauri, a page's own maker answers (the window's tests); with Tauri, Tauri does", () => {
    expect(isTauri()).toBe(false);
    const own = { kind: "tauri" as const, request: {} as never, log: () => {} };
    expect(createTransport(noMessages, { __noterTransport: () => own })).toBe(own);
    fakeTauri(() => null);
    expect(createTransport(noMessages, { __noterTransport: () => own, __TAURI_INTERNALS__: {} })).not.toBe(own);
  });
});

describe("the app's own pages", () => {
  test("views:// under Electrobun, the page's own origin under Tauri", () => {
    expect(viewUrl("canvasview/index.html", {})).toBe("views://canvasview/index.html");
    const tauri = { __TAURI_INTERNALS__: {}, location: { protocol: "tauri:", host: "localhost" } };
    expect(viewUrl("/canvasview/index.html", tauri)).toBe("tauri://localhost/canvasview/index.html");
    expect(viewUrl("canvasview/index.html", { __TAURI_INTERNALS__: {}, location: { protocol: "http:", host: "tauri.localhost" } })).toBe("http://tauri.localhost/canvasview/index.html");
    expect(isAppPage({ location: { protocol: "views:" } })).toBe(true);
    expect(isAppPage(tauri)).toBe(true);
    expect(isAppPage({ location: { protocol: "http:" } })).toBe(false);
  });
});

describe("a note written over Tauri with raster icons (row 130.8)", () => {
  test("the save waits for the icon sets, so the page carries the pictures, never the placeholder", async () => {
    const { resetRasterArtForTests, setRasterLoader, PENDING_ART } = await import("../shared/iconraster");
    const { RASTER_ART } = await import("../shared/iconrasterdata");
    const { diagramBlock } = await import("../shared/document");
    const { makeNode } = await import("../shared/diagram");
    // As the window: the pictures not loaded yet, and a loader that takes a while.
    resetRasterArtForTests(true);
    let loads = 0;
    setRasterLoader(async () => {
      loads += 1;
      await new Promise((resolve) => setTimeout(resolve, 20));
      return RASTER_ART;
    });
    try {
      const tauri = fakeTauri(() => ({ ok: true, path: "/n.noter.html" }));
      const transport = createTransport(noMessages);
      const doc = emptyDoc("Devices");
      const diagram = diagramBlock();
      diagram.diagram.elements = [makeNode({ label: "R", icon: "classic:router" })];
      doc.pages = [newPage("Devices", [diagram])];
      await transport.request.saveFile({ doc, path: "/n.noter.html", format: "noter" } as never);
      const sent = tauri.calls.find((call) => call.cmd === TAURI_RPC_COMMAND)!.args.params as { html: string };
      expect(loads).toBe(1);
      expect(sent.html).toContain(RASTER_ART["classic:router"]!.body.slice(0, 120));
      expect(sent.html).not.toContain(PENDING_ART);
      // A request with nothing to render does not load them.
      resetRasterArtForTests(true);
      await transport.request.fileInfo({});
      expect(loads).toBe(1);
    } finally {
      resetRasterArtForTests(false);
    }
  });
});
