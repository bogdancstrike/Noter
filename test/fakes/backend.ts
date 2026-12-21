/**
 * The back end of the app, in process, for view tests.
 *
 * A request from the view (through test/fakes/view.ts) is answered by, in
 * order:
 *   1. an override a test set with `backend.on(name, fn)`;
 *   2. the Rust back end (native/src/rpc, loaded as a Node-API module:
 *      test/helpers/native.ts) over the scratch home folder test/preload.ts
 *      made, through the view's shims (shared/rpcshims.ts) as the Tauri
 *      transport sends it (mainview/transport.ts).
 * Params and replies are copied through JSON both ways, as the real IPC
 * carries them. Every request is recorded in `backend.calls`.
 *
 * What the back end asks of the desktop goes through test/fakes/host.ts:
 * the queued panel answers go in before each request, and what it asked
 * of the window, the panels and the view comes out after it (messages to
 * the view are delivered as the app's `noter://message` event would).
 */
import { join } from "node:path";
import { after, before, settle } from "../../src/shared/rpcshims";
import { rpcNative, type RustBackend } from "../helpers/native";
import { clipboard, dialogs, trashed, windowCalls } from "./host";

type Handler = (params: never) => unknown;

const REPO = join(import.meta.dir, "..", "..");

let rust: RustBackend | null = null;
let extraEnv: Record<string, string> = {};

/**
 * Environment variables the back end's programs see over the process's
 * (`Backend::env`: PATH for the outside programs it looks for).
 */
export function backendEnv(env: Record<string, string>): void {
  extraEnv = env;
  rust?.setEnv(JSON.stringify(env));
}
const deliver: ((name: string, payload: unknown) => void)[] = [];
let poller: ReturnType<typeof setInterval> | null = null;

/** The C environment the Rust side reads (`process.env` changes do not reach it). */
function setCEnv(values: Record<string, string>): void {
  if (process.platform !== "linux") return;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { dlopen, FFIType } = require("bun:ffi") as typeof import("bun:ffi");
  const libc = dlopen("libc.so.6", { setenv: { args: [FFIType.cstring, FFIType.cstring, FFIType.i32], returns: FFIType.i32 } });
  for (const [key, value] of Object.entries(values)) libc.symbols.setenv(Buffer.from(`${key}\0`), Buffer.from(`${value}\0`), 1);
  libc.close();
}

/** The Rust back end, made on first use over the test's scratch home. */
export function rustBackend(): RustBackend {
  if (rust) return rust;
  const module = rpcNative();
  if (!module) throw new Error("the Rust back end is not built: bun scripts/build-native.ts (needs Rust: https://rustup.rs)");
  const home = (globalThis as { __testHome?: string }).__testHome ?? process.env.HOME!;
  // Dates in UTC, as `bun test` runs the view's; the index's cache and the rest under the scratch home.
  setCEnv({ TZ: "UTC", HOME: home, XDG_CONFIG_HOME: join(home, ".config"), XDG_CACHE_HOME: join(home, ".cache"), XDG_DATA_HOME: join(home, ".local", "share") });
  const nativeFrame = process.platform === "linux" && process.env.NOTER_FRAME !== "app" && !process.env.NOTER_E2E;
  rust = new module.RpcBackend(JSON.stringify({ home, argv: ["noter"], cwd: REPO, env: extraEnv }), "light", nativeFrame);
  return rust;
}

/** Moves what the back end asked of the host since the last time into the fakes; messages go to the view. */
function drain(): void {
  if (!rust) return;
  const calls = JSON.parse(rust.takeHostCalls()) as { method: string; args: unknown }[];
  for (const { method, args } of calls) {
    if (method === "send") {
      const { name, payload } = args as { name: string; payload: unknown };
      for (const listener of deliver) listener(name, payload);
    } else if (method === "openFileDialog") {
      dialogs.open.shift();
      dialogs.calls.push({ kind: "open", options: args });
    } else if (method === "showMessageBox") {
      dialogs.message.shift();
      dialogs.calls.push({ kind: "message", options: args });
    } else {
      if (method === "moveToTrash") trashed.push(args as string);
      windowCalls.push({ method, args: args === null ? [] : method === "setFrame" && Array.isArray(args) ? args : [args] });
    }
  }
}

/** One request to the Rust back end, as the Tauri transport sends it: shims, the `rpc` command, its steps. */
async function dispatch(name: string, params: unknown): Promise<unknown> {
  const backend = rustBackend();
  drain();
  backend.clearQueues();
  for (const answer of dialogs.open) backend.queueOpen(answer);
  for (const button of dialogs.message) backend.queueMessage(button);
  backend.setClipboard(clipboard.text);
  const send = async (step: string, value: unknown) => {
    const envelope = JSON.parse(backend.dispatch(step, JSON.stringify(value ?? {}))) as { ok: boolean; value?: unknown; error?: string };
    drain();
    if (!envelope.ok) throw new Error(envelope.error ?? `${step} failed`);
    return envelope.value;
  };
  const sent = before(name, params);
  return after(name, await settle(name, sent, await send(name, sent), send));
}

const overrides = new Map<string, Handler>();

const copy = <T>(value: T): T => (value === undefined ? value : JSON.parse(JSON.stringify(value)));

export const backend = {
  /** Requests the view made, oldest first. */
  calls: [] as { name: string; params: unknown }[],

  /** Answers `name` with `fn` until `reset` (or `off`). */
  on(name: string, fn: (params: any) => unknown): void {
    overrides.set(name, fn as Handler);
  },
  off(name: string): void {
    overrides.delete(name);
  },
  reset(): void {
    overrides.clear();
    backend.calls.length = 0;
  },
  /** The params of every call to `name`. */
  callsTo(name: string): any[] {
    return backend.calls.filter((call) => call.name === name).map((call) => call.params);
  },

  /** Requests still being answered. */
  inFlight: 0,

  /**
   * Resolves once no request is being answered and none started for a few
   * turns (a reply often starts the next request); fails after `ms`. For
   * tests whose work goes through real files, which a busy machine slows.
   */
  async idle(ms = 5000): Promise<void> {
    const started = performance.now();
    let quiet = 0;
    while (quiet < 3) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      quiet = backend.inFlight === 0 ? quiet + 1 : 0;
      if (performance.now() - started > ms) throw new Error(`backend still busy after ${ms} ms (${backend.inFlight} requests)`);
    }
  },

  /** What the Rust back end answers, whatever the overrides (for an override that changes its answer). */
  async real(name: string, params: unknown = {}): Promise<any> {
    return copy(await dispatch(name, copy(params)));
  },

  async request(name: string, params: unknown): Promise<unknown> {
    const sent = structuredClone(params);
    backend.calls.push({ name, params: sent });
    backend.inFlight += 1;
    try {
      // A turn first, as a request over IPC never answers in the same one.
      await Promise.resolve();
      const override = overrides.get(name);
      if (override) return structuredClone(await override(structuredClone(sent) as never));
      return copy(await dispatch(name, copy(sent)));
    } finally {
      backend.inFlight -= 1;
    }
  },
};

/**
 * Relays back end → view messages (openPaths, systemScheme, command,
 * vaultChanged) the way the app's `noter://message` event does. The
 * watchers send theirs from their own threads: those are picked up
 * every few milliseconds.
 */
export function relayToView(listener: (name: string, payload: unknown) => void): void {
  deliver.push(listener);
  poller ??= setInterval(drain, 20);
  (poller as { unref?: () => void }).unref?.();
}
