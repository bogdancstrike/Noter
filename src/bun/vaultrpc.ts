/**
 * The RPC handlers for Markdown vaults and JSON Canvas, kept beside
 * `vault.ts` so `index.ts` only spreads them in. Each is one of the
 * requests declared in `AppRPC` (see `shared/types.ts`).
 */
import { openFileDialog } from "./e2e";
import { basename } from "node:path";
import { dialogFilter, getSettings, homeDirectory } from "./files";
import {
  CANVAS_EXTENSIONS,
  createInVault,
  exportTarget,
  listVault,
  stampedListing,
  MARKDOWN_EXTENSIONS,
  readForImport,
  writeCanvasFile,
  writeMarkdownFile,
  writeMarkdownVault,
  moveInVault,
  renameInVault,
  trashInVault,
} from "./vault";
import type { NoterDoc, SaveResult, VaultListing, VaultPick } from "../shared/types";

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function pickFolder(): Promise<string | null> {
  const picked = await openFileDialog({
    startingFolder: homeDirectory(),
    canChooseFiles: false,
    canChooseDirectory: true,
    allowsMultipleSelection: false,
  });
  return picked.filter(Boolean)[0] ?? null;
}

const PICK_FILTER: Record<Exclude<VaultPick, "folder">, string[]> = {
  markdown: MARKDOWN_EXTENSIONS,
  canvas: CANVAS_EXTENSIONS,
  note: [".noter.html", ".html", ".noter.json"],
  importable: [".noter.html", ".noter.json", ...MARKDOWN_EXTENSIONS, ...CANVAS_EXTENSIONS],
};

export const vaultHandlers = {
  pickVaultSource: async ({ kind }: { kind: VaultPick }): Promise<{ path: string | null }> => {
    if (kind === "folder") return { path: await pickFolder() };
    const picked = await openFileDialog({
      startingFolder: homeDirectory(),
      allowedFileTypes: dialogFilter(PICK_FILTER[kind]),
      canChooseFiles: true,
      canChooseDirectory: false,
      allowsMultipleSelection: false,
    });
    return { path: picked.filter(Boolean)[0] ?? null };
  },

  readForImport: ({ path }: { path: string }): { doc: NoterDoc | null; message: string } => {
    try {
      return readForImport(path);
    } catch (error) {
      return { doc: null, message: errorText(error) };
    }
  },

  exportMarkdown: async ({
    doc,
    mode,
    directory,
    filename,
  }: {
    doc: NoterDoc;
    mode: "vault" | "file";
    directory?: string;
    filename?: string;
  }): Promise<SaveResult> => {
    const folder = directory ?? (await pickFolder());
    if (!folder) return { cancelled: true, path: null, message: "" };
    try {
      if (mode === "file") {
        const written = writeMarkdownFile(doc, exportTarget(folder, filename || doc.title, ".md"));
        return { cancelled: false, path: null, message: `Exported ${basename(written)}` };
      }
      const result = writeMarkdownVault(filename ? { ...doc, title: filename } : doc, folder);
      const extra = result.attachments ? ` and ${result.attachments} attachment${result.attachments === 1 ? "" : "s"}` : "";
      return {
        cancelled: false,
        path: result.folder,
        message: `Exported ${result.files} Markdown file${result.files === 1 ? "" : "s"}${extra} to ${basename(result.folder)}`,
      };
    } catch (error) {
      return { cancelled: true, path: null, message: errorText(error) };
    }
  },

  exportCanvas: async ({
    doc,
    blockId,
    directory,
    filename,
  }: {
    doc: NoterDoc;
    blockId?: string;
    directory?: string;
    filename?: string;
  }): Promise<SaveResult> => {
    const folder = directory ?? (await pickFolder());
    if (!folder) return { cancelled: true, path: null, message: "" };
    try {
      const written = writeCanvasFile(doc, blockId, exportTarget(folder, filename || doc.title, ".canvas"));
      return { cancelled: false, path: null, message: `Exported ${basename(written)}` };
    } catch (error) {
      return { cancelled: true, path: null, message: errorText(error) };
    }
  },

  listVault: ({ path, stamp }: { path?: string; stamp?: string }): VaultListing => stampedListing(listVault(path || getSettings().vaultFolder), stamp),

  vaultCreate: ({
    folder,
    kind,
    name,
  }: {
    folder: string;
    kind: "note" | "folder";
    name: string;
  }): { path: string | null; message: string } => {
    try {
      const path = createInVault(getSettings().vaultFolder, folder, kind, name);
      return { path, message: kind === "note" ? `Created ${basename(path)}` : `Created the folder ${basename(path)}` };
    } catch (error) {
      return { path: null, message: errorText(error) };
    }
  },

  vaultMove: ({ path, folder }: { path: string; folder: string }): { path: string | null; message: string } => {
    try {
      const moved = moveInVault(getSettings().vaultFolder, path, folder);
      return { path: moved, message: `Moved ${basename(moved)} to ${basename(folder)}` };
    } catch (error) {
      return { path: null, message: errorText(error) };
    }
  },

  vaultRename: ({ path, name }: { path: string; name: string }): { path: string | null; message: string } => {
    try {
      const renamed = renameInVault(getSettings().vaultFolder, path, name);
      return { path: renamed, message: `Renamed to ${basename(renamed)}` };
    } catch (error) {
      return { path: null, message: errorText(error) };
    }
  },

  vaultTrash: ({ path }: { path: string }): { ok: boolean; message: string } => {
    try {
      trashInVault(getSettings().vaultFolder, path);
      return { ok: true, message: `Moved ${basename(path)} to the Trash` };
    } catch (error) {
      return { ok: false, message: errorText(error) };
    }
  },
};
