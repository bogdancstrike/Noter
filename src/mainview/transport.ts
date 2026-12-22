/**
 * How the view talks to its back end, the Rust one in the Tauri app
 * (desktop/, native/src/rpc): one `rpc` command that answers every
 * request (`Backend::dispatch`), `rpc_message` for the view's messages,
 * and the `noter://message` event for the back end's. The view's own part
 * of a request (drawing pages, reading notes) is shared/requests.ts.
 *
 * state.ts makes one with `createTransport` and the rest of the view only
 * sees `rpc.<request>(params)` and `log(msg)`.
 */
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { completeRequest } from "../shared/requests";
import { isTauri } from "../shared/viewurl";

export { isAppPage, isTauri, viewUrl } from "../shared/viewurl";
import type { AppRPC } from "../shared/types";

type Requests = AppRPC["backend"]["requests"];
type ViewMessages = AppRPC["webview"]["messages"];

/** `rpc.<request>(params)`: each request a function of its params. */
export type RequestProxy = { [K in keyof Requests]: (params: Requests[K]["params"]) => Promise<Requests[K]["response"]> };

/** What the back end may send the view. */
export type MessageHandlers = { [K in keyof ViewMessages]: (payload: ViewMessages[K]) => void };

export interface Transport {
  kind: "tauri";
  request: RequestProxy;
  /** A message to the back end (`log`: printed as `[view] …`). */
  log(msg: string): void;
}

/** The Tauri command and event names, shared with desktop/src/main.rs. */
export const TAURI_RPC_COMMAND = "rpc";
export const TAURI_MESSAGE_COMMAND = "rpc_message";
export const TAURI_MESSAGE_EVENT = "noter://message";

/** The view's requests over Tauri's IPC. */
export function tauriTransport(messages: MessageHandlers): Transport {
  const request = new Proxy({} as RequestProxy, {
    get: (_target, method: string) => (params?: unknown) => completeRequest(method as keyof Requests, (params ?? {}) as never, (step, sent) => invoke(TAURI_RPC_COMMAND, { method: step, params: sent })),
  });
  void listen<{ name: keyof ViewMessages; payload: never }>(TAURI_MESSAGE_EVENT, (event) => {
    const handler = messages[event.payload.name] as ((payload: unknown) => void) | undefined;
    handler?.(event.payload.payload);
  });
  return {
    kind: "tauri",
    request,
    log: (msg) => void invoke(TAURI_MESSAGE_COMMAND, { name: "log", payload: { msg } }).catch(() => {}),
  };
}

/**
 * The transport for the page: Tauri's. A page that runs the view in
 * process (the window's unit tests, test/fakes/view.ts) puts its own
 * maker at `__noterTransport` first.
 */
export function createTransport(messages: MessageHandlers, scope: object = globalThis): Transport {
  const own = (scope as { __noterTransport?: (messages: MessageHandlers) => Transport }).__noterTransport;
  if (!isTauri(scope) && own) return own(messages);
  return tauriTransport(messages);
}
