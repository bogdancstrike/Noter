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
 * - `AFTER[method](answer)` finishes the answer (`docText` → `doc`);
 * - `CONTINUE[method](params, answer, call)` finishes a request the Rust
 *   back end answers in steps: Replace across notes plans its matches
 *   with the view's planners (`shared/replaceplan.ts`,
 *   `shared/renameplan.ts`) over the notes Rust picked and read, asking
 *   for the next part as it goes, and a replace has the view change and
 *   write out the Noter notes it touches (`applyChanges`, `toHtml`)
 *   before Rust writes them, backed up, to disk.
 *
 * The parity tests (src/bun/rpcparity.test.ts) send requests through
 * these very functions, so what they compare is what the app does.
 * DOM-free: imported by the view, the Bun tests and nothing else.
 */
import { planFileMoves, planPageRename, type RenameSource } from "./renameplan";
import { applyChanges, planDocReplace, planMarkdownReplace, type NoteEdit, type PlanRenameParams, type PlannedNote, type PlanReplaceParams, type PlanReplaceResult } from "./replaceplan";
import { compilePattern } from "./search";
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
  // A pattern that does not compile is reported with the script engine's own words.
  searchLibrary: (params: Requests["searchLibrary"]["params"]) => {
    const compiled = params.query ? compilePattern(params.query, params.options ?? {}) : null;
    return compiled && "error" in compiled ? { ...params, patternError: compiled.error } : params;
  },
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

/* ------------------------------------------------------------------ *
 * Requests answered in steps (Replace across notes)
 * ------------------------------------------------------------------ */

/** Sends one more step of a request to the Rust back end. */
export type Call = (method: string, params: unknown) => Promise<unknown>;

/** Matches planned at most, across files (bun/replacerpc.ts). */
const MAX_MATCHES = 5000;

/** A note Rust read for the planners: a Markdown file's text, or a Noter note's document (`docText`: for `fromHtml`). */
interface SentSource {
  at?: number;
  path: string;
  mtime?: number;
  title: string;
  markdown?: string;
  doc?: NoterDoc;
  docText?: string;
  pageIds?: string[];
}

interface PlanPart {
  token: number;
  total: number;
  next: number | null;
  sources: SentSource[];
}

function docOf(source: { doc?: NoterDoc | null; docText?: string }): NoterDoc | null {
  if (source.doc) return source.doc;
  return typeof source.docText === "string" ? fromHtml(source.docText) : null;
}

/** `planReplaceInRecords` (bun/replacerpc.ts) over the parts Rust sends: the notes with a match, in order. */
async function planReplace(params: PlanReplaceParams, answer: unknown, call: Call): Promise<unknown> {
  let part = (answer as { $plan?: PlanPart })?.$plan;
  if (!part) return answer;
  const out: PlanReplaceResult = { notes: [], fileCount: 0, truncated: false };
  let total = 0;
  for (;;) {
    for (const source of part.sources) {
      const pageIds = source.pageIds ? new Set(source.pageIds) : null;
      let fields;
      if (source.markdown !== undefined) {
        if (pageIds) continue; // part of a Markdown file is not a scope we can replace in
        fields = planMarkdownReplace(source.markdown, params.spec, source.title);
      } else {
        const doc = docOf(source);
        if (!doc) continue;
        fields = planDocReplace(doc, params.spec, pageIds);
      }
      if ("error" in fields) return { ...out, fileCount: (source.at ?? 0) + 1, error: fields.error };
      if (!fields.length) continue;
      const count = fields.reduce((sum, field) => sum + field.matches.length, 0);
      const note: PlannedNote = {
        note: { path: source.path, noteId: "" },
        path: source.path,
        ...(source.mtime !== undefined ? { mtime: source.mtime } : {}),
        format: source.markdown !== undefined ? "md" : "doc",
        title: source.title,
        open: false,
        fields,
        count,
      };
      out.notes.push(note);
      total += count;
      if (total >= MAX_MATCHES) return { ...out, fileCount: (source.at ?? 0) + 1, truncated: true };
    }
    if (part.next === null) return { ...out, fileCount: part.total };
    const next = (await call("planReplaceInFiles", { $continue: { token: part.token, from: part.next } })) as { $plan?: PlanPart };
    if (!next?.$plan || "lost" in next.$plan) return { ...out, fileCount: part.next };
    part = next.$plan;
  }
}

/** `planRenameInLibrary` (bun/replacerpc.ts) over the notes Rust picked. */
function planRename(params: PlanRenameParams, answer: unknown): unknown {
  const sent = (answer as { $rename?: { sources: SentSource[] } })?.$rename;
  if (!sent) return answer;
  const sources: RenameSource[] = [];
  for (const source of sent.sources) {
    const base = { note: { path: source.path, noteId: "" }, path: source.path, mtime: source.mtime, title: source.title };
    if (source.markdown !== undefined) sources.push({ ...base, markdown: source.markdown });
    else {
      const doc = docOf(source);
      if (doc) sources.push({ ...base, doc });
    }
  }
  if (params.kind === "page") return { edits: planPageRename(sources, params.target, params.oldTitle, params.newTitle) };
  return { edits: planFileMoves(sources, params.moves) };
}

/** A Noter note a replace changes: its document, changed and written out here (bun/replacefiles.ts `plan`). */
async function replaceFiles(params: { edits: NoteEdit[]; label?: string }, answer: unknown, call: Call): Promise<unknown> {
  const render = (answer as { $render?: (SentSource & { index: number; stamp: string })[] })?.$render;
  if (!render) return answer;
  const rendered = render.map(({ index, stamp, ...source }) => {
    const doc = docOf(source);
    if (!doc) return { index, stamp, reason: "The file does not carry a Noter document." };
    const result = applyChanges(doc, params.edits[index]!.changes);
    if (!result.ok) return { index, stamp, reason: "Some of the text changed since the preview." };
    return { index, stamp, html: toHtml(doc) };
  });
  return call("replaceInFiles", { ...params, $rendered: rendered });
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Continuation = (params: any, answer: unknown, call: Call) => unknown;

export const CONTINUE: Partial<Record<RequestName, Continuation>> = {
  planReplaceInFiles: planReplace,
  planRenameInFiles: planRename,
  replaceInFiles: replaceFiles,
};

/** The answer to a request once its steps are done (`params`: as the view sent them). */
export async function settle(method: string, params: unknown, answer: unknown, call: Call): Promise<unknown> {
  const next = CONTINUE[method as RequestName];
  return next ? next(params, answer, call) : answer;
}
