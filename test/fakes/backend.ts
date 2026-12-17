/**
 * The Bun side of the app, in process, for view tests.
 *
 * A request from the view (through the fake `electrobun/view`) is
 * answered by, in order:
 *   1. an override a test set with `backend.on(name, fn)`;
 *   2. the real handler bun/index.ts declares, loaded on first use with
 *      the native parts faked (test/fakes/electrobun-bun.ts) and the home
 *      folder pointing at a scratch folder (test/preload.ts).
 * Params and replies are copied with structuredClone, as the real RPC
 * copies them through JSON, so neither side can mutate the other's data.
 * Every request is recorded in `backend.calls`.
 */
import { mock } from "bun:test";
import { join } from "node:path";
import { definedRPCs, sendListeners, type CapturedRPC } from "./electrobun-bun";

type Handler = (params: never) => unknown;

const SRC = join(import.meta.dir, "..", "..", "src");

let real: Promise<CapturedRPC> | null = null;

/** Loads bun/index.ts once, with the desktop-appearance watcher stubbed. */
export function realBun(): Promise<CapturedRPC> {
  real ??= (async () => {
    // `gsettings monitor` would outlive the test; the scheme is fixed instead.
    mock.module(join(SRC, "bun", "appearance.ts"), () => ({
      schemeFrom: (text: string) => (text.includes("dark") ? "dark" : text ? "light" : null),
      systemScheme: () => "light",
      watchSystemScheme: () => {},
    }));
    const before = definedRPCs.length;
    await import(join(SRC, "bun", "index.ts"));
    const rpc = definedRPCs[before] ?? definedRPCs[definedRPCs.length - 1];
    if (!rpc) throw new Error("bun/index.ts defined no RPC");
    return rpc;
  })();
  return real;
}

const overrides = new Map<string, Handler>();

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

  async request(name: string, params: unknown): Promise<unknown> {
    const copy = structuredClone(params);
    backend.calls.push({ name, params: copy });
    const override = overrides.get(name);
    if (override) return structuredClone(await override(copy as never));
    const rpc = await realBun();
    const handler = rpc.handlers.requests[name];
    if (!handler) throw new Error(`no RPC handler for ${name}`);
    return structuredClone(await handler(copy as never));
  },
};

/**
 * Relays Bun → view messages (openPaths, systemScheme, command) the way
 * the real transport does, once the view has defined its RPC.
 */
export function relayToView(deliver: (name: string, payload: unknown) => void): void {
  sendListeners.push(deliver);
}
