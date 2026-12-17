/**
 * A stand-in for `electrobun/view` in tests (wired by test/preload.ts).
 *
 * The real Electroview opens a socket to the Bun process. This one keeps
 * the RPC in memory: every request the view makes goes to `backend`
 * (test/fakes/backend.ts), which answers with plausible defaults and can
 * be overridden per test; every message the view sends is recorded.
 * Messages from "Bun" to the view are delivered with `sendToView`.
 */
import { backend } from "./backend";

type Handlers = {
  requests?: Record<string, (params: unknown) => unknown>;
  messages?: Record<string, (payload: unknown) => void>;
};

let viewHandlers: Handlers = {};

/** Delivers a message from Bun to the view, the way `rpc.send.X` in bun/index.ts does. */
export function sendToView(name: string, payload: unknown): void {
  const handler = viewHandlers.messages?.[name];
  if (!handler) throw new Error(`the view has no handler for message ${name}`);
  handler(payload);
}

/** Messages the view sent to Bun (e.g. logToBun), oldest first. */
export const sentToBun: { name: string; payload: unknown }[] = [];

function requestProxy(): Record<string, (params?: unknown) => Promise<unknown>> {
  return new Proxy(
    {},
    {
      get: (_target, name: string) => (params?: unknown) => backend.request(name, params ?? {}),
    },
  );
}

function sendProxy(): Record<string, (payload?: unknown) => void> {
  return new Proxy(
    {},
    {
      get: (_target, name: string) => (payload?: unknown) => {
        sentToBun.push({ name, payload });
      },
    },
  );
}

export class Electroview<T = unknown> {
  rpc?: T;
  constructor(config: { rpc: T }) {
    this.rpc = config.rpc;
  }

  static defineRPC<Schema>(config: { handlers?: Handlers; maxRequestTime?: number }): {
    request: ReturnType<typeof requestProxy>;
    send: ReturnType<typeof sendProxy>;
    schema?: Schema;
  } {
    viewHandlers = config.handlers ?? {};
    return { request: requestProxy(), send: sendProxy() };
  }
}

export function createRPC(): never {
  throw new Error("createRPC is not available in tests");
}

export default { Electroview };
