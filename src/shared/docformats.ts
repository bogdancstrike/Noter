/**
 * File formats that plugins add (DOM-free, so the view's export shims
 * and the readers can ask): side exports of a note (File › Export), the
 * formats a note can be saved in besides its own, and the recipes the
 * back end hands the view to make a note of a file it read.
 *
 * The planner plugin adds MS Project XML, Excel and CSV task lists this
 * way, and the recipes that turn a project file into a plan. Without
 * the plugin those formats are not offered, and a recipe nobody builds
 * fails with a word on which plugin reads it.
 */
import type { ZipEntry } from "./docx";
import type { NoterDoc } from "./types";

/** What a side export writes: text, a zip of entries, or MS Project XML (its name put in by the back end). */
export type ExportOutput = { text: string } | { entries: ZipEntry[] } | { mspdi: string };

export interface ExportFormatSpec {
  /** The format's id ("mspdi", "xlsx", "csv"): what `file.export` is asked for. */
  id: string;
  label: string;
  /** The written file's ending, with its dot: ".xml". */
  extension: string;
  /** Renders the note (or the block named, e.g. one plan of several). Throw to refuse with a message. */
  render(doc: NoterDoc, targetId?: string): ExportOutput;
}

/** A format a note can be saved in instead of its own (`SaveFormat`): its whole content written as another file. */
export interface NoteFormatSpec {
  /** The save format's id ("mspdi"). */
  id: string;
  label: string;
  extension: string;
  /** The file's text, or why the note cannot be written in it. */
  write(doc: NoterDoc): { xml: string } | { error: string };
}

/** A note made from what the back end read of a file (shared/importbuild.ts `DocRecipe`). */
export type RecipeBuilder = (recipe: Record<string, unknown> & { kind: string; name: string }) => NoterDoc;

const exportFormats = new Map<string, ExportFormatSpec>();
const noteFormats = new Map<string, NoteFormatSpec>();
const recipes = new Map<string, { build: RecipeBuilder; owner: string }>();

function keep<T>(map: Map<string, T>, id: string, value: T): () => void {
  map.set(id, value);
  return () => {
    if (map.get(id) === value) map.delete(id);
  };
}

export function registerExportFormat(spec: ExportFormatSpec): () => void {
  return keep(exportFormats, spec.id, spec);
}

export function exportFormatSpec(id: string): ExportFormatSpec | undefined {
  return exportFormats.get(id);
}

export function registerNoteFormat(spec: NoteFormatSpec): () => void {
  return keep(noteFormats, spec.id, spec);
}

export function noteFormatSpec(id: string): NoteFormatSpec | undefined {
  return noteFormats.get(id);
}

/** Registers how a recipe kind becomes a note; `owner` names what reads it, for the message when it is off. */
export function registerRecipe(kind: string, build: RecipeBuilder, owner: string): () => void {
  return keep(recipes, kind, { build, owner });
}

export function recipeBuilder(kind: string): RecipeBuilder | undefined {
  return recipes.get(kind)?.build;
}

/** The plugin that reads each recipe kind the back end sends for project files, for the message when it is off. */
const KNOWN_OWNERS: Record<string, string> = { rows: "Project planner", csvPlan: "Project planner", mspdi: "Project planner" };

/** Why a recipe could not be made into a note. */
export function missingReader(kind: string): string {
  const owner = recipes.get(kind)?.owner ?? KNOWN_OWNERS[kind];
  return owner ? `Reading this file needs the ${owner} plugin: turn it on in Settings › Plugins.` : `Noter cannot read this kind of file (${kind}).`;
}
