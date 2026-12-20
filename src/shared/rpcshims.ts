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
import { emptyDoc } from "./document";
import { safeFileName } from "./markdown";
import { fromHtml, normalizeDoc, toHtml } from "./serialize";
import type { AppRPC, DraftRecord, NoterDoc } from "./types";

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
  /** A new note in the explorer: the blank note's page, under the name bun/vault.ts `createInVault` gives it. */
  vaultCreate: (params: Requests["vaultCreate"]["params"]) => {
    if (params.kind === "folder" || typeof params.name !== "string") return params;
    const name = safeFileName(params.name.replace(/\.noter\.html$/i, "")) || (params.kind === "note" ? "Untitled note" : "New folder");
    return { ...params, html: toHtml(emptyDoc(name)) };
  },
  /** A template's page: the note under the template's name (bun/usertemplates.ts `saveTemplate`). */
  saveTemplate: (params: Requests["saveTemplate"]["params"]) =>
    params.doc && typeof params.name === "string" ? { ...params, html: toHtml({ ...params.doc, title: params.name.trim() || params.doc.title }) } : params,
};

/** An opened note the Rust reader left to the view: `docText` is its JSON, read here as `fromHtml` reads it. */
export function readDocText<T extends { doc?: NoterDoc | null; docText?: string }>(answer: T): T {
  if (typeof answer?.docText !== "string") return answer;
  const { docText, ...rest } = answer;
  return { ...rest, doc: fromHtml(docText) } as T;
}

type TemplateInfo = Requests["listTemplates"]["response"]["templates"][number] & { docText?: string };
type DraftAnswer = DraftRecord & { docText?: string; fileText?: string };

/** A draft file read as bun/drafts.ts reads it: none when it is not one. */
function draftFromText(text: string): DraftRecord[] {
  try {
    const raw = JSON.parse(text) as Partial<DraftRecord>;
    const doc = normalizeDoc(raw.doc);
    if (!doc || typeof raw.key !== "string") return [];
    return [{ key: raw.key, path: typeof raw.path === "string" ? raw.path : null, format: raw.format === "mspdi" ? "mspdi" : "noter", savedAt: typeof raw.savedAt === "string" ? raw.savedAt : "", doc }];
  } catch {
    return [];
  }
}

export const AFTER: Partial<Record<RequestName, Shim>> = {
  openFile: readDocText,
  openSample: readDocText,
  readTemplate: (answer: Requests["readTemplate"]["response"] & { docText?: string }) => {
    if (typeof answer?.docText !== "string") return answer;
    const doc = fromHtml(answer.docText);
    return { doc, message: doc ? "" : "That template could not be read." };
  },
  /** Templates the Rust reader left to the view: named and counted from their document, left out without one. */
  listTemplates: (answer: Requests["listTemplates"]["response"]) => ({
    ...answer,
    templates: (answer.templates as TemplateInfo[]).flatMap(({ docText, ...info }) => {
      if (typeof docText !== "string") return [info];
      const doc = fromHtml(docText);
      return doc ? [{ ...info, name: doc.title || info.name, pages: doc.pages.length }] : [];
    }),
  }),
  /**
   * Drafts the Rust reader left to the view, as bun/drafts.ts `listDrafts` reads them: `docText` is a
   * draft's document to normalise, `fileText` a whole draft file (a lone surrogate, which Rust cannot hold).
   */
  listDrafts: (answer: Requests["listDrafts"]["response"]) => {
    let whole = false;
    const drafts = (answer.drafts as DraftAnswer[]).flatMap(({ docText, fileText, ...draft }): DraftRecord[] => {
      if (typeof fileText === "string") {
        whole = true;
        return draftFromText(fileText);
      }
      if (typeof docText !== "string") return [draft];
      const doc = fromHtml(docText);
      return doc ? [{ ...draft, doc }] : [];
    });
    return { ...answer, drafts: whole ? drafts.sort((a, b) => a.savedAt.localeCompare(b.savedAt)) : drafts };
  },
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
