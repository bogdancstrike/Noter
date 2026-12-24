/**
 * A request, whole: the window's part of it and the back end's.
 *
 * The Rust back end reads and writes files; it neither draws a note nor
 * reads one that will be edited (both are shared/serialize.ts's, so a
 * note has one reader and one writer). `completeRequest` does the
 * window's part around the crossing, in the order it must happen:
 * picture icons loaded, pages and exports drawn, the request sent (in
 * steps where the back end hands work back: Replace across notes), notes
 * made of the files that came back, and the outcome put in words.
 *
 * Callers give a way to send one step and know nothing else: the app's
 * over Tauri (mainview/transport.ts), the tests' in process
 * (test/fakes/backend.ts). What crosses is declared in shared/wire.ts.
 * DOM-free.
 */
import { sanitizeCanvasSvg } from "./canvas";
import { emptyDoc } from "./document";
import { rasterArtFor } from "./iconraster";
import { renderCanvasExport, renderExport, renderMarkdownExport, renderNoteFormat } from "./exportrender";
import { buildDoc, type DocRecipe } from "./importbuild";
import { safeFileName } from "./markdown";
import { planFileMoves, planPageRename, type RenameSource } from "./renameplan";
import { applyChanges, planDocReplace, planMarkdownReplace, type NoteEdit, type PlanRenameParams, type PlannedNote, type PlanReplaceParams, type PlanReplaceResult, type ReplaceFilesResult } from "./replaceplan";
import { compilePattern } from "./search";
import { fromHtml, normalizeDoc, toHtml } from "./serialize";
import type { AppRPC, DraftRecord, NoterDoc } from "./types";
import type { FoundNote, NoteText, OpenedFile, OpenedOne, PlanPart, RequestName, SentSource, Wire } from "./wire";

type Requests = AppRPC["backend"]["requests"];
type Params<K extends RequestName> = Requests[K]["params"];
type Response<K extends RequestName> = Requests[K]["response"];

/** Sends one step to the back end. */
export type Send = (method: string, params: unknown) => Promise<unknown>;

/** The window's part of a request: what is sent for the params asked, and the response made of the answer. */
interface Part<K extends keyof Wire> {
  /** Draws notes (a page, an export): the icons that are pictures are loaded first, or their placeholder is what is written. */
  draws?: boolean;
  send?(params: Params<K>): Wire[K]["params"];
  finish?(answer: Wire[K]["answer"], params: Params<K>, more: (params: Wire[K]["params"]) => Promise<Wire[K]["answer"]>): Response<K> | Promise<Response<K>>;
}

/* ------------------------------------------------------------------ *
 * Notes going out
 * ------------------------------------------------------------------ */

/** A note as it is written: its page, or its text in another format. The note itself stays here; only its title goes along. */
function written<P extends { doc: NoterDoc; format?: string; rendered?: unknown }>(params: P): Omit<P, "doc"> & { doc: { title: string }; html?: string; mspdi?: NoteText } {
  const sent = { ...params, doc: { title: params.doc.title } };
  // A plugin's file type rendered it already (mainview/filetypes.ts): that is what is written.
  if (params.rendered) return sent;
  // A note saved in another format (a plan as MS Project XML, docformats.ts): the text, its name left for the back end to put in.
  return params.format && params.format !== "noter" ? { ...sent, mspdi: renderNoteFormat(params.doc, params.format) } : { ...sent, html: toHtml(params.doc) };
}

/** An export's params with what it writes rendered, and the note itself left behind. */
function rendered<P extends { doc: NoterDoc }>(params: P, render: (params: P) => unknown): Omit<P, "doc"> & { doc: { title: string }; rendered: unknown } {
  return { ...params, doc: { title: params.doc.title }, rendered: render(params) };
}

/* ------------------------------------------------------------------ *
 * Files coming back
 * ------------------------------------------------------------------ */

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

type Made = { doc: NoterDoc; source?: string; meta?: Response<"openFile">["meta"] };

/** The note of what a file held. Throws with the reason a file does not read. */
function noteOf(found: FoundNote): Made {
  if (found.build) {
    const { source, meta } = found.build;
    // Where an import came from, and what its reader found out: a file type may save back to it.
    return { doc: buildDoc(found.build), ...(source ? { source } : {}), ...(meta ? { meta } : {}) };
  }
  const doc = typeof found.docText === "string" ? fromHtml(found.docText) : null;
  if (!doc) throw new Error("The file does not carry a Noter document.");
  return { doc };
}

/** One opened file: its note, or why there is none. */
function opened(answer: OpenedFile): Response<"openFile"> {
  const { docText, build, ...rest } = answer;
  // Nothing was chosen, or the back end could not read it and said why.
  if (docText === undefined && !build) return { ...rest, doc: null };
  try {
    return { ...rest, ...noteOf(answer) };
  } catch (error) {
    return { cancelled: true, path: null, doc: null, message: errorText(error) };
  }
}

/** Several opened files, and one message for them all: what opened, and what did not (with the reason, where that helps). */
function openedMany(answer: { cancelled: boolean; opened: OpenedOne[] }): Response<"openFiles"> {
  if (answer.cancelled) return { cancelled: true, opened: [], message: "" };
  const notes: Response<"openFiles">["opened"] = [];
  const failures: string[] = [];
  let single = "";
  for (const { name, saysWhy, message, error, docText, build, path, ...rest } of answer.opened) {
    try {
      if (error !== undefined) throw new Error(error);
      notes.push({ ...rest, path: path ?? null, ...noteOf({ docText, build }) });
      single = message ?? "";
    } catch (why) {
      failures.push(saysWhy ? `${name} (${errorText(why)})` : name);
    }
  }
  if (!notes.length) return { cancelled: false, opened: notes, message: `Could not read ${failures.join(", ")}` };
  const what = notes.length > 1 ? `Opened ${notes.length} notes` : single || `Opened ${notes[0]!.doc.title}`;
  return { cancelled: false, opened: notes, message: failures.length ? `${what} \u00b7 could not read ${failures.join(", ")}` : what };
}

/** What a file held as a note to use, not to open: null with the reason. */
function forUse(answer: FoundNote & { message: string; stamp?: string }, unread?: string): { doc: NoterDoc | null; message: string; stamp?: string } {
  if (answer.docText === undefined && !answer.build) return { doc: null, message: answer.message };
  try {
    return { ...noteOf(answer), message: answer.message, ...(answer.stamp ? { stamp: answer.stamp } : {}) };
  } catch (error) {
    return { doc: null, message: unread ?? errorText(error) };
  }
}

/** A draft file read: none when it is not one (native/src/rpc/wp2/drafts.rs writes them). */
function draftOf(text: string): DraftRecord[] {
  try {
    const raw = JSON.parse(text) as Partial<DraftRecord>;
    const doc = normalizeDoc(raw.doc);
    if (!doc || typeof raw.key !== "string") return [];
    return [{ key: raw.key, path: typeof raw.path === "string" ? raw.path : null, format: typeof raw.format === "string" && /^[a-z0-9][a-z0-9._-]{0,63}$/.test(raw.format) ? raw.format : "noter", savedAt: typeof raw.savedAt === "string" ? raw.savedAt : "", doc, ...(typeof raw.seen === "string" ? { seen: raw.seen } : {}) }];
  } catch {
    return [];
  }
}

/* ------------------------------------------------------------------ *
 * Replace and rename across notes
 * ------------------------------------------------------------------ */

/** Matches planned at most, across files (native/src/rpc/library/replace.rs). */
const MAX_MATCHES = 5000;

function docOf(source: { docText?: string }): NoterDoc | null {
  return typeof source.docText === "string" ? fromHtml(source.docText) : null;
}

/** `planReplaceInRecords` over the parts Rust sends: the notes with a match, in order. */
async function planReplace(answer: PlanReplaceResult | { $plan: PlanPart }, params: PlanReplaceParams, more: (params: { $continue: { token: number; from: number } }) => Promise<PlanReplaceResult | { $plan: PlanPart }>): Promise<PlanReplaceResult> {
  if (!("$plan" in answer)) return answer;
  let part = answer.$plan;
  const out: PlanReplaceResult = { notes: [], fileCount: 0, truncated: false };
  let total = 0;
  // A pattern JavaScript cannot read either is told in its own words, by the planner below.
  if (part.error && !("error" in compilePattern(params.spec.query, params.spec.options))) return { ...out, error: part.error };
  for (;;) {
    if (part.gaveUp) out.gaveUp = [...(out.gaveUp ?? []), ...part.gaveUp];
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
    const next = await more({ $continue: { token: part.token, from: part.next } });
    if (!("$plan" in next) || "lost" in next.$plan) return { ...out, fileCount: part.next };
    part = next.$plan;
  }
}

/** `planRenameInLibrary` over the notes Rust picked. */
function planRename(answer: Wire["planRenameInFiles"]["answer"], params: PlanRenameParams): Response<"planRenameInFiles"> {
  if (!("$rename" in answer)) return answer;
  const sent = answer.$rename;
  const sources: RenameSource[] = [];
  for (const source of sent.sources) {
    const base = { note: { path: source.path, noteId: "" }, path: source.path, mtime: source.mtime, title: source.title };
    if (source.markdown !== undefined) sources.push({ ...base, markdown: source.markdown });
    else {
      const doc = docOf(source);
      if (doc) sources.push({ ...base, doc });
    }
  }
  if (params.kind === "page") return { edits: planPageRename(sources, { ...params.target, vault: sent.vault }, params.oldTitle, params.newTitle), vault: sent.vault };
  return { edits: planFileMoves(sources, params.moves) };
}

/** The notes a replace changes: each document changed and written out here (the back end backs it up and writes it). */
async function replaceFiles(answer: Wire["replaceInFiles"]["answer"], params: { edits: NoteEdit[]; label?: string }, more: (params: Wire["replaceInFiles"]["params"]) => Promise<Wire["replaceInFiles"]["answer"]>): Promise<ReplaceFilesResult> {
  if (!("$render" in answer)) return answer;
  const docs = answer.$render.map(docOf);
  await rasterArtFor(docs);
  const $rendered = answer.$render.map(({ index, stamp }, at) => {
    const doc = docs[at];
    if (!doc) return { index, stamp, reason: "The file does not carry a Noter document." };
    const result = applyChanges(doc, params.edits[index]!.changes);
    if (!result.ok) return { index, stamp, reason: "Some of the text changed since the preview." };
    return { index, stamp, html: toHtml(doc) };
  });
  return (await more({ ...params, $rendered })) as ReplaceFilesResult;
}

/* ------------------------------------------------------------------ *
 * The requests the window has a part in
 * ------------------------------------------------------------------ */

const PARTS: { [K in keyof Wire]?: Part<K> } = {
  openFile: { finish: opened },
  openFiles: { finish: openedMany },
  openSample: { finish: opened },
  importFile: { finish: opened },
  openDocument: { finish: opened },
  openProject: { finish: opened },
  readForImport: { finish: (answer) => forUse(answer) },
  readTemplate: { finish: (answer) => forUse(answer, "That template could not be read.") },
  // Oldest first, so the last one worked on ends up in front.
  listDrafts: { finish: ({ files }) => ({ drafts: files.flatMap(draftOf).sort((a, b) => a.savedAt.localeCompare(b.savedAt)) }) },

  // A note with no file yet is not drawn: the answer is that it needs Save as.
  saveFile: { draws: true, send: (params) => (params.path ? written(params) : { ...params, doc: { title: params.doc.title } }) },
  saveFileAs: { draws: true, send: written },
  writeNoteFile: { draws: true, send: ({ doc, ...params }) => (doc ? { ...params, html: toHtml(doc) } : params) },
  exportFile: { draws: true, send: (params) => rendered(params, renderExport) },
  exportMarkdown: { draws: true, send: (params) => rendered(params, renderMarkdownExport) },
  exportCanvas: { draws: true, send: (params) => rendered(params, renderCanvasExport) },
  // A new note in the explorer: the blank note's page, under the name native/src/rpc/wp2/vaultops.rs gives it.
  vaultCreate: {
    draws: true,
    send: (params) => {
      if (params.kind === "folder" || typeof params.name !== "string") return params;
      const name = safeFileName(params.name.replace(/\.noter\.html$/i, "")) || (params.kind === "note" ? "Untitled note" : "New folder");
      return { ...params, html: toHtml(emptyDoc(name)) };
    },
  },
  // A template's page: the note under the template's name (native/src/rpc/wp2/templates.rs `save_template`).
  saveTemplate: {
    draws: true,
    send: ({ doc, ...params }) => {
      if (!doc || typeof params.name !== "string") return { ...params, doc: null };
      const title = params.name.trim() || doc.title;
      return { ...params, doc: { title }, html: toHtml({ ...doc, title }) };
    },
  },

  // A pattern that does not compile is reported with the script engine's own words.
  searchLibrary: {
    send: (params) => {
      const compiled = params.query ? compilePattern(params.query, params.options ?? {}) : null;
      return compiled && "error" in compiled ? { ...params, patternError: compiled.error } : params;
    },
  },
  planReplaceInFiles: { finish: planReplace },
  planRenameInFiles: { finish: planRename },
  replaceInFiles: { finish: replaceFiles },
  // The SVG cleaned (as for any picture drawn outside the page); an empty one is no picture.
  renderPlantUml: {
    finish: (answer) => {
      if (typeof answer.svg !== "string") return answer;
      const svg = sanitizeCanvasSvg(answer.svg);
      return svg ? { ...answer, svg } : { svg: null, message: "PlantUML did not return a picture." };
    },
  },
};

/** Does a request whole: `params` as the window asks, the response as the window wants it. */
export async function completeRequest<K extends RequestName>(method: K, params: Params<K>, send: Send): Promise<Response<K>> {
  // The table says which parts go with which request; past it they are any request's.
  const part = (PARTS as Record<string, Part<never> | undefined>)[method] as Part<keyof Wire> | undefined;
  if (!part) return (await send(method, params)) as Response<K>;
  if (part.draws) await rasterArtFor(params);
  const sent = part.send ? part.send(params as never) : params;
  const answer = await send(method, sent);
  return (part.finish ? await part.finish(answer as never, params as never, (more) => send(method, more) as never) : answer) as Response<K>;
}
