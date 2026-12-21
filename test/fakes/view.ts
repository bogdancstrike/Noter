/**
 * The view's transport in tests (wired by test/preload.ts). In the app,
 * transport.ts sends each request over Tauri's IPC to the Rust back end;
 * here `__noterTransport` hands it to `backend` (test/fakes/backend.ts),
 * which answers with the Rust back end in process unless a test overrides
 * the request. Messages from the back end reach the view with `sendToView`.
 */
import type { MessageHandlers, Transport } from "../../src/mainview/transport";
import { backend } from "./backend";

let viewHandlers: Partial<MessageHandlers> = {};

/** Delivers a message from the back end to the view (openPaths, systemScheme, command, vaultChanged). */
export function sendToView(name: string, payload: unknown): void {
  const handler = (viewHandlers as Record<string, ((payload: unknown) => void) | undefined>)[name];
  if (!handler) throw new Error(`the view has no handler for message ${name}`);
  handler(payload);
}

/** Messages the view sent to the back end (`log`), oldest first. */
export const sentToBackend: { name: string; payload: unknown }[] = [];

export function testTransport(messages: MessageHandlers): Transport {
  viewHandlers = messages;
  const request = new Proxy({} as Transport["request"], {
    get: (_target, name: string) => (params?: unknown) => backend.request(name, params ?? {}),
  });
  return {
    kind: "tauri",
    request,
    log: (msg) => void sentToBackend.push({ name: "log", payload: { msg } }),
  };
}

(globalThis as { __noterTransport?: unknown }).__noterTransport = testTransport;
