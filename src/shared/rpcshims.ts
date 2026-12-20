/**
 * The view's share of a request when the Rust back end answers it
 * (docs/TAURI-MIGRATION.md, "view-side shims").
 *
 * Some requests need a pure document transform the TypeScript back end
 * ran itself and the view already carries: writing a note is
 * `toHtml(doc)`, and a note the Rust reader declines (a project plan,
 * values it cannot carry exactly) is read with `fromHtml`. Rather than
 * port those renderers before the switch, the view's transport
 * (mainview/transport.ts) runs them on its side of the request:
 *
 * - `BEFORE[method](params)` adds what Rust needs (`html`: the page);
 * - `AFTER[method](answer)` finishes the answer (`docText` → `doc`).
 *
 * The parity tests (src/bun/rpcparity.test.ts) send requests through
 * these very functions, so what they compare is what the app does.
 * DOM-free: imported by the view, the Bun tests and nothing else.
 */
import { fromHtml, toHtml } from "./serialize";
import type { AppRPC, NoterDoc } from "./types";

type Requests = AppRPC["bun"]["requests"];
export type RequestName = keyof Requests;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Shim = (value: any) => any;

/** A note's page for the Rust writer to put on disk, unless the request is one it does not write a note for. */
function withPage<P extends { doc: NoterDoc; format?: string }>(params: P): P & { html?: string } {
  return params.format === "mspdi" ? params : { ...params, html: toHtml(params.doc) };
}

export const BEFORE: Partial<Record<RequestName, Shim>> = {
  saveFile: (params: Requests["saveFile"]["params"]) => (params.path ? withPage(params) : params),
  saveFileAs: (params: Requests["saveFileAs"]["params"]) => withPage(params),
};

/** An opened note the Rust reader left to the view: `docText` is its JSON, read here as `fromHtml` reads it. */
export function readDocText<T extends { doc?: NoterDoc | null; docText?: string }>(answer: T): T {
  if (typeof answer?.docText !== "string") return answer;
  const { docText, ...rest } = answer;
  return { ...rest, doc: fromHtml(docText) } as T;
}

export const AFTER: Partial<Record<RequestName, Shim>> = {
  openFile: readDocText,
  openFiles: (answer: Requests["openFiles"]["response"]) => ({ ...answer, opened: answer.opened.map(readDocText) }),
};

/** `params` as the Rust back end wants them. */
export function before(method: string, params: unknown): unknown {
  const shim = BEFORE[method as RequestName];
  return shim ? shim(params) : params;
}

/** The Rust back end's answer as the view wants it. */
export function after(method: string, answer: unknown): unknown {
  const shim = AFTER[method as RequestName];
  return shim ? shim(answer) : answer;
}
