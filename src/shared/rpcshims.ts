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
 * The back end's replay tests (native/tests/rpc_replay.rs) were recorded
 * through these very functions, so what they check is what the app does.
 * DOM-free: imported by the view, its tests and nothing else.
 */
import { sanitizeCanvasSvg } from "./canvas";
import { emptyDoc } from "./document";
import { rasterArtFor } from "./iconraster";
import { renderCanvasExport, renderExport, renderMarkdownExport, renderNoteFormat } from "./exportrender";
import { buildDoc, type DocRecipe } from "./importbuild";
import { safeFileName } from "./markdown";
import { planFileMoves, planPageRename, type RenameSource } from "./renameplan";
import { applyChanges, planDocReplace, planMarkdownReplace, type NoteEdit, type PlanRenameParams, type PlannedNote, type PlanReplaceParams, type PlanReplaceResult } from "./replaceplan";
import { compilePattern } from "./search";
import { fromHtml, normalizeDoc, toHtml } from "./serialize";
import type { AppRPC, DraftRecord, NoterDoc } from "./types";

type Requests = AppRPC["backend"]["requests"];
export type RequestName = keyof Requests;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Shim = (value: any) => any;

/** A note's page for the Rust writer to put on disk, unless the request is one it does not write a note for. */
function withPage<P extends { doc: NoterDoc; format?: string; rendered?: unknown }>(params: P): P & { html?: string } {
  // A plugin's file type rendered it already (mainview/filetypes.ts): that is what is written; the note stays here.
  if (params.rendered) return { ...params, doc: { title: params.doc.title } as NoterDoc };
  // A note saved in another format (a plan as MS Project XML, docformats.ts): the text, its name left for the back end to put in.
  return params.format && params.format !== "noter" ? { ...params, mspdi: renderNoteFormat(params.doc, params.format) } : { ...params, html: toHtml(params.doc) };
}

/** An export's params with what it writes rendered, and the note itself left behind (only its title is read). */
function rendered<P extends { doc: NoterDoc }>(params: P, render: (params: P) => unknown): Omit<P, "doc"> & { doc: { title: string }; rendered: unknown } {
  return { ...params, doc: { title: params.doc.title }, rendered: render(params) };
}

export const BEFORE: Partial<Record<RequestName, Shim>> = {
  saveFile: (params: Requests["saveFile"]["params"]) => (params.path ? withPage(params) : params),
  saveFileAs: (params: Requests["saveFileAs"]["params"]) => withPage(params),
  exportFile: (params: Requests["exportFile"]["params"]) => rendered(params, renderExport),
  exportMarkdown: (params: Requests["exportMarkdown"]["params"]) => rendered(params, renderMarkdownExport),
  exportCanvas: (params: Requests["exportCanvas"]["params"]) => rendered(params, renderCanvasExport),
  /** A new note in the explorer: the blank note's page, under the name native/src/rpc/wp2/vaultops.rs gives it. */
  vaultCreate: (params: Requests["vaultCreate"]["params"]) => {
    if (params.kind === "folder" || typeof params.name !== "string") return params;
    const name = safeFileName(params.name.replace(/\.noter\.html$/i, "")) || (params.kind === "note" ? "Untitled note" : "New folder");
    return { ...params, html: toHtml(emptyDoc(name)) };
  },
  /** A template's page: the note under the template's name (native/src/rpc/wp2/templates.rs `save_template`). */
  saveTemplate: (params: Requests["saveTemplate"]["params"]) =>
    params.doc && typeof params.name === "string" ? { ...params, html: toHtml({ ...params.doc, title: params.name.trim() || params.doc.title }) } : params,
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

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A file the back end read but the view makes the note of (`build`, shared/importbuild.ts). Throws with the reason a file does not read. */
function built<T extends { doc?: NoterDoc | null; docText?: string; build?: DocRecipe }>(answer: T): Omit<T, "build"> {
  if (!answer?.build) return readDocText(answer);
  const { build, ...rest } = answer;
  // Where an import came from, and what its reader found out: a file type may save back to it.
  const from = { ...(build.source ? { source: build.source } : {}), ...(build.meta ? { meta: build.meta } : {}) };
  return { ...rest, doc: buildDoc(build), ...from } as Omit<T, "build">;
}

/** An `OpenResult` with its note made; a note that does not read is the open's failure. */
function openAnswer(answer: Requests["openFile"]["response"] & { build?: DocRecipe }): Requests["openFile"]["response"] {
  try {
    return built(answer);
  } catch (error) {
    return { cancelled: true, path: null, doc: null, message: errorText(error) };
  }
}

type OpenedEntry = Requests["openFiles"]["response"]["opened"][number] & {
  build?: DocRecipe;
  docText?: string;
  name?: string;
  saysWhy?: boolean;
  fails?: boolean;
  said?: string;
};

/**
 * `openFiles` with its notes made. Where the back end sent recipes it also sent `messageParts`
 * (its failures, each with how many entries came before it): a recipe that does not build joins
 * the failures in its place, and the message is worded again as a whole (`Could not open …`).
 */
function openManyAnswer(answer: Requests["openFiles"]["response"] & { messageParts?: { failures: [number, string][] } }): Requests["openFiles"]["response"] {
  const parts = answer.messageParts;
  if (!parts) return { ...answer, opened: answer.opened.map(readDocText) };
  const opened: Requests["openFiles"]["response"]["opened"] = [];
  const failures: string[] = [];
  let single = "";
  const entries = answer.opened as OpenedEntry[];
  const failuresAt = (index: number) => parts.failures.filter(([at]) => at === index).forEach(([, text]) => failures.push(text));
  entries.forEach((entry, index) => {
    failuresAt(index);
    const { name, saysWhy, fails: _fails, said, ...rest } = entry;
    try {
      const made = built(rest);
      opened.push(made as (typeof opened)[number]);
      if (said) single = said;
    } catch (error) {
      failures.push(saysWhy ? `${name} (${errorText(error)})` : `${name}`);
    }
  });
  failuresAt(entries.length);
  const message = opened.length
    ? (opened.length === 1 && single ? single : `Opened ${opened.length === 1 ? opened[0]!.doc.title : `${opened.length} notes`}`) +
      (failures.length ? ` \u00b7 could not read ${failures.join(", ")}` : "")
    : `Could not read ${failures.join(", ")}`;
  const { messageParts: _parts, ...rest } = answer;
  return { ...rest, opened, message };
}

type TemplateInfo = Requests["listTemplates"]["response"]["templates"][number] & { docText?: string };
type DraftAnswer = DraftRecord & { docText?: string; fileText?: string };

/** A draft file read: none when it is not one (native/src/rpc/wp2/drafts.rs). */
function draftFromText(text: string): DraftRecord[] {
  try {
    const raw = JSON.parse(text) as Partial<DraftRecord>;
    const doc = normalizeDoc(raw.doc);
    if (!doc || typeof raw.key !== "string") return [];
    return [{ key: raw.key, path: typeof raw.path === "string" ? raw.path : null, format: typeof raw.format === "string" && /^[a-z0-9][a-z0-9._-]{0,63}$/.test(raw.format) ? raw.format : "noter", savedAt: typeof raw.savedAt === "string" ? raw.savedAt : "", doc }];
  } catch {
    return [];
  }
}

export const AFTER: Partial<Record<RequestName, Shim>> = {
  openFile: openAnswer,
  openFiles: openManyAnswer,
  importFile: openAnswer,
  openDocument: openAnswer,
  openProject: openAnswer,
  readForImport: (answer: Requests["readForImport"]["response"] & { build?: DocRecipe }) => {
    try {
      return built(answer);
    } catch (error) {
      return { doc: null, message: errorText(error) };
    }
  },
  // The SVG cleaned (as for any picture drawn outside the page); an empty one is no picture.
  renderPlantUml: (answer: Requests["renderPlantUml"]["response"]) => {
    if (typeof answer?.svg !== "string") return answer;
    const svg = sanitizeCanvasSvg(answer.svg);
    return svg ? { ...answer, svg } : { svg: null, message: "PlantUML did not return a picture." };
  },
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
   * Drafts the Rust reader left to the view, (native/src/rpc/wp2/drafts.rs `list_drafts`): `docText` is a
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
};

/** `params` as the Rust back end wants them. */
/** Whether the view renders something for this request before sending it (`BEFORE`). */
export function needsPage(method: string): boolean {
  return !!BEFORE[method as RequestName];
}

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

/** Matches planned at most, across files (native/src/rpc/library/replace.rs). */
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

/** `planReplaceInRecords` over the parts Rust sends: the notes with a match, in order. */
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

/** `planRenameInLibrary` over the notes Rust picked. */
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

/** A Noter note a replace changes: its document, changed and written out here (Rust backs it up and writes it). */
async function replaceFiles(params: { edits: NoteEdit[]; label?: string }, answer: unknown, call: Call): Promise<unknown> {
  const render = (answer as { $render?: (SentSource & { index: number; stamp: string })[] })?.$render;
  if (!render) return answer;
  const docs = render.map((source) => docOf(source));
  // Their raster icons drawn as they are, not the placeholder of pictures still loading.
  await rasterArtFor(docs);
  const rendered = render.map(({ index, stamp, ...source }, at) => {
    const doc = docs[at];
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
