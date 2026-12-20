/**
 * The last step of opening a file Noter did not write: the note made
 * from what a reader found. The readers themselves (native/src/import*.rs,
 * the plan readers, the folder walk) run in the back end; what they find
 * comes to the view as a *recipe* (`DocRecipe`) when the Rust back end
 * answers (Tauri), and `buildDoc` makes the note with the same factories
 * the Bun process uses, so ids are made the same way (shared/rpcshims.ts).
 */
import { defaultPrint, divider, heading, image, list, listItem, newPage, paragraph, quote, table, tableRow } from "./document";
import { docFromHtml } from "./import";
import { missingReader, recipeBuilder } from "./docformats";
import { escapeHtml } from "./richtext";
import { base64Bytes, readViewFile } from "./filereaders";
import { DOC_VERSION, type Block, type ListStyle, type NoterDoc } from "./types";
import { readBundle, type VaultBundle } from "./vaultread";

/** "Report.final.docx" → "Report.final". */
export function stemOf(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? name;
  return base.replace(/\.[^.]+$/, "") || base || "Imported";
}

/** A new note of one page, titled after the file, holding `blocks`. */
export function noteOf(name: string, blocks: Block[]): NoterDoc {
  const title = stemOf(name);
  return {
    version: DOC_VERSION,
    title,
    print: defaultPrint(),
    pages: [newPage(title, blocks.length ? blocks : [paragraph()])],
  };
}

/** Plain text as a note, a paragraph per line. */
export function textNote(text: string, name: string): NoterDoc {
  const lines = text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  return noteOf(name, lines.map((line) => paragraph(escapeHtml(line))));
}

/**
 * A block as a native reader (native/src/importcommon.rs) describes it:
 * everything but the id, which the same factories as the script readers'
 * then make.
 */
export type NativeBlock =
  | { k: "p"; html: string }
  | { k: "h"; html: string; level: 1 | 2 | 3 }
  | { k: "q"; html: string }
  | { k: "l"; style: ListStyle; items: [string, number][] }
  | { k: "t"; rows: string[][] }
  | { k: "i"; mime: string; alt: string }
  | { k: "hr" };

/**
 * A native reader's answer made into the editor's blocks; `picture(i)` is
 * the i-th picture's bytes in base64 (pictures travel beside the JSON).
 */
export function nativeBlocks(json: string, picture: (index: number) => string): { blocks: Block[]; notes: string[] } {
  const out = JSON.parse(json) as { blocks: NativeBlock[]; notes: string[] };
  const blocks: Block[] = [];
  let pictures = 0;
  for (const spec of out.blocks) {
    switch (spec.k) {
      case "p":
        blocks.push(paragraph(spec.html));
        break;
      case "h":
        blocks.push(heading(spec.html, spec.level));
        break;
      case "q":
        blocks.push(quote(spec.html));
        break;
      case "l": {
        const block = list(spec.style, []);
        block.items = spec.items.map(([html, indent]) => listItem(html, indent));
        blocks.push(block);
        break;
      }
      case "t": {
        const block = table(0, 0, "grid");
        block.rows = spec.rows.map((row) => tableRow(row));
        blocks.push(block);
        break;
      }
      case "i":
        blocks.push(image(`data:${spec.mime};base64,${picture(pictures++)}`, spec.alt));
        break;
      case "hr":
        blocks.push(divider());
        break;
    }
  }
  return { blocks, notes: out.notes };
}

/** What a reader in the Rust back end found, for the view to make the note of. */
export type DocRecipe = (
  /** A document reader's blocks (Word, RTF, PDF, CSV, Excel): a note titled after `name`. */
  | { kind: "blocks"; name: string; json: string; pictures?: string[] }
  /** A file a plugin's file type reads in the view (shared/filereaders.ts): its bytes. */
  | { kind: "file"; name: string; base64: string }
  /** Plain text (catdoc): a paragraph per line. */
  | { kind: "text"; name: string; text: string }
  /** A task list's rows (a CSV or a workbook's task sheet): a plan named `name`. */
  | { kind: "rows"; name: string; rows: string[][]; levels?: number[] }
  /** A CSV plan file read as text (the "Project file" panel). */
  | { kind: "csvPlan"; name: string; text: string }
  /** MS Project XML (as found, or from MPXJ). */
  | { kind: "mspdi"; name: string; xml: string }
  /** An HTML page Noter did not write. */
  | { kind: "html"; name: string; title: string; html: string }
  /** Markdown, a canvas or a folder of them. */
  | { kind: "vault"; bundle: VaultBundle }
) & {
  /** The file it was read from (an import's: it has no path of its own). */
  source?: string;
  /** What the reader found out about the file (a CSV's delimiter). */
  meta?: Record<string, import("./types").JsonValue>;
};

/** The note a recipe makes. Throws (with a message to show) where the Bun process's reader would. */
export function buildDoc(recipe: DocRecipe): NoterDoc {
  switch (recipe.kind) {
    case "blocks":
      return noteOf(recipe.name, nativeBlocks(recipe.json, (i) => recipe.pictures?.[i] ?? "").blocks);
    case "text":
      return textNote(recipe.text, recipe.name);
    case "file":
      return readViewFile(recipe.name, recipe.source ?? null, base64Bytes(recipe.base64));
    // Plans: read by the planner plugin (shared/docformats.ts). Without it
    // a task list is still a table; a project file says what reads it.
    case "rows":
    case "csvPlan":
    case "mspdi": {
      const build = recipeBuilder(recipe.kind);
      if (build) return build(recipe);
      if (recipe.kind === "rows") {
        const sheet = table(0, 0, "grid");
        sheet.rows = recipe.rows.map((cells) => tableRow(cells.map(escapeHtml)));
        return noteOf(recipe.name, [sheet]);
      }
      throw new Error(missingReader(recipe.kind));
    }
    case "html": {
      const doc = docFromHtml(recipe.html, { title: recipe.title });
      if (!doc.pages.length) throw new Error(`${recipe.name} has nothing in it to read.`);
      return doc;
    }
    case "vault":
      return readBundle(recipe.bundle);
  }
}
