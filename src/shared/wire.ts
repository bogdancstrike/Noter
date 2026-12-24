/**
 * What really crosses to the Rust back end, where that differs from what
 * the window asks and gets (`AppRPC` in types.ts).
 *
 * `AppRPC` is the window's contract: notes in, notes out. The back end
 * neither draws a note nor reads one that will be edited, so for the
 * requests here the window does a part (shared/requests.ts): it sends the
 * page already drawn, and is handed files' contents to make notes of.
 * A request that is not here crosses as `AppRPC` declares it. The Rust
 * handlers are in native/src/rpc; change both sides together.
 */
import type { DocRecipe } from "./importbuild";
import type { TitleInVault } from "./renameplan";
import type { PlanReplaceResult, ReplaceFilesResult } from "./replaceplan";
import type { AppRPC, SaveFormat } from "./types";

type Requests = AppRPC["backend"]["requests"];
export type RequestName = keyof Requests;
type Params<K extends RequestName> = Requests[K]["params"];

/** A note named but not sent: only its title is read. */
interface TitleOnly {
  doc: { title: string };
}

/** What a file held: a Noter note's document as its JSON text, or what a reader found in another format. Neither: no note. */
export interface FoundNote {
  docText?: string;
  build?: DocRecipe;
}

/** A note in another text format, or why it cannot be (shared/docformats.ts). */
export type NoteText = { xml: string } | { error: string };

/** A note to write: its page (`html`), its text in another format (`mspdi`), or a file type's own bytes (`rendered`). */
type Written<P> = Omit<P, "doc"> & { doc: { title: string }; html?: string; mspdi?: NoteText };

export type OpenedFile = FoundNote & { cancelled: boolean; path: string | null; format?: SaveFormat; message: string; stamp?: string };

/** One of several files opened, in the order asked for: what it held, or `error`. */
export type OpenedOne = FoundNote & {
  name: string;
  /** The reason belongs in the message (a missing converter, a password), not only the file's name. */
  saysWhy: boolean;
  path?: string | null;
  format?: SaveFormat;
  /** What to say when it is the only one. */
  message?: string;
  stamp?: string;
  error?: string;
};

/** A note on disk that a replace or rename plans over or changes: a Markdown file's text, or a note's document. */
export interface SentSource {
  at?: number;
  path: string;
  mtime?: number;
  title: string;
  markdown?: string;
  docText?: string;
  pageIds?: string[];
}

/** One part of a plan over many files; `next` asks for the following one. */
export interface PlanPart {
  token: number;
  total: number;
  next: number | null;
  sources: SentSource[];
  /** The back end no longer has this plan (another began). */
  lost?: boolean;
  /** Notes the pattern was too slow for, by path: not searched to the end, so not sent. */
  gaveUp?: string[];
  /** Why the back end cannot search for a pattern JavaScript reads. */
  error?: string;
}

/** The requests whose crossing differs: `params` and `answer` as Rust has them. A request in steps has several of each. */
export interface Wire {
  openFile: { params: Params<"openFile">; answer: OpenedFile };
  openFiles: { params: Params<"openFiles">; answer: { cancelled: boolean; opened: OpenedOne[] } };
  openSample: { params: Params<"openSample">; answer: OpenedFile };
  importFile: { params: Params<"importFile">; answer: OpenedFile };
  openDocument: { params: Params<"openDocument">; answer: OpenedFile };
  openProject: { params: Params<"openProject">; answer: OpenedFile };
  readForImport: { params: Params<"readForImport">; answer: FoundNote & { message: string; stamp?: string } };
  writeNoteFile: { params: Omit<Params<"writeNoteFile">, "doc"> & { html?: string }; answer: Requests["writeNoteFile"]["response"] };
  readTemplate: { params: Params<"readTemplate">; answer: FoundNote & { message: string } };
  /** Every draft file, as text. */
  listDrafts: { params: Params<"listDrafts">; answer: { files: string[] } };

  saveFile: { params: Written<Params<"saveFile">>; answer: Requests["saveFile"]["response"] };
  saveFileAs: { params: Written<Params<"saveFileAs">>; answer: Requests["saveFileAs"]["response"] };
  saveTemplate: { params: Omit<Params<"saveTemplate">, "doc"> & { doc: { title: string } | null; html?: string }; answer: Requests["saveTemplate"]["response"] };
  vaultCreate: { params: Params<"vaultCreate"> & { html?: string }; answer: Requests["vaultCreate"]["response"] };
  exportFile: { params: Omit<Params<"exportFile">, "doc"> & TitleOnly & { rendered: unknown }; answer: Requests["exportFile"]["response"] };
  exportMarkdown: { params: Omit<Params<"exportMarkdown">, "doc"> & TitleOnly & { rendered: unknown }; answer: Requests["exportMarkdown"]["response"] };
  exportCanvas: { params: Omit<Params<"exportCanvas">, "doc"> & TitleOnly & { rendered: unknown }; answer: Requests["exportCanvas"]["response"] };

  /** `patternError`: the script engine's own words for a pattern that does not compile. */
  searchLibrary: { params: Params<"searchLibrary"> & { patternError?: string }; answer: Requests["searchLibrary"]["response"] };

  /** In steps: the plan's first part, then the following ones by `$continue`. Without `$plan` the answer is final. */
  planReplaceInFiles: { params: Params<"planReplaceInFiles"> | { $continue: { token: number; from: number } }; answer: PlanReplaceResult | { $plan: PlanPart } };
  planRenameInFiles: { params: Params<"planRenameInFiles">; answer: Requests["planRenameInFiles"]["response"] | { $rename: { sources: SentSource[]; vault?: TitleInVault } } };
  /** In two steps: the notes to change come back (`$render`) and are sent again written out (`$rendered`). */
  replaceInFiles: {
    params: Params<"replaceInFiles"> & { $rendered?: ({ index: number; stamp: string } & ({ html: string } | { reason: string }))[] };
    answer: ReplaceFilesResult | { $render: { index: number; stamp: string; docText?: string }[] };
  };
  renderPlantUml: { params: Params<"renderPlantUml">; answer: Requests["renderPlantUml"]["response"] };
}
