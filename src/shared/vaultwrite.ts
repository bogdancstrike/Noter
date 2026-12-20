/**
 * Writing a note out as Markdown or JSON Canvas, as plans of files: what
 * to write where, worked out from the note alone. The Bun process
 * (bun/vault.ts) and the Rust back end (native/src/rpc/wp3.rs, through
 * shared/rpcshims.ts) carry a plan out on the disk; only the folder or
 * file name that is not taken yet (`Name`, `Name 2`, …) is the disk's to
 * decide.
 */
import { canvasJson, diagramToCanvas } from "./jsoncanvas";
import { noteToMarkdown, pageToMarkdown, safeFileName } from "./markdown";
import { hasChildren, isFolder } from "./pagetree";
import { basename, dirname, join } from "./posixpath";
import { isBlank } from "./richtext";
import type { DocPage, NoterDoc } from "./types";

/** One step of writing a vault, paths relative to the vault's folder. */
export type VaultWriteOp =
  | { op: "mkdir"; path: string }
  | { op: "write"; path: string; text: string }
  | { op: "attachment"; name: string; text?: string; base64?: string };

export interface VaultWritePlan {
  /** The vault folder's name, before a free one is found. */
  name: string;
  ops: VaultWriteOp[];
  files: number;
  attachments: number;
}

/** A name not yet used in a folder (compared case-insensitively). */
function uniqueIn(used: Set<string>, wanted: string): string {
  const base = wanted || "Untitled";
  let name = base;
  for (let n = 2; used.has(name.toLowerCase()); n += 1) name = `${base} ${n}`;
  used.add(name.toLowerCase());
  return name;
}

function pageIsEmpty(page: DocPage): boolean {
  return !page.properties.length && page.blocks.every((block) => block.kind === "paragraph" && isBlank(block.html));
}

function stemOf(path: string): string {
  return basename(path).replace(/\.(md|markdown|canvas)$/i, "");
}

/**
 * The note as a folder of Markdown. Directories, and pages with pages
 * under them, become folders with a folder note of the same name; a
 * directory's kind goes in its folder note's front matter as `kind:`.
 * Every picture and drawing goes in `attachments/`.
 */
export function planMarkdownVault(doc: NoterDoc): VaultWritePlan {
  const folder = ".";
  const pages = doc.pages;
  // One page at the top, named as the export (a branch exported on its
  // own): its folder is the export's folder, not a second one inside it
  // (R21 Project/R21 Module, not R21 Project/R21 Project/R21 Module).
  const tops = pages.filter((page) => (page.level ?? 0) === 0);
  const rootIsFolder =
    tops.length === 1 && pages[0] === tops[0] && safeFileName(pages[0]!.title) === safeFileName(doc.title) && (hasChildren(pages, 0) || isFolder(pages[0]!));

  // Plan every file first, so links can name the file their page lands in.
  const used = new Map<string, Set<string>>();
  const usedIn = (dir: string) => used.get(dir) ?? used.set(dir, new Set(dir === folder ? ["attachments"] : [])).get(dir)!;
  const plan: { page: DocPage; file: string; asFolder: boolean }[] = [];
  const dirAt: string[] = [];
  pages.forEach((page, index) => {
    const level = Math.max(0, Math.min(page.level ?? 0, dirAt.length));
    const dir = level === 0 ? folder : dirAt[level - 1]!;
    const name = uniqueIn(usedIn(dir), safeFileName(page.title) || "Untitled");
    const asFolder = hasChildren(pages, index) || isFolder(page);
    dirAt.length = level;
    if (asFolder && rootIsFolder && index === 0) {
      dirAt[0] = folder;
      plan.push({ page, file: join(folder, `${name}.md`), asFolder });
    } else if (asFolder) {
      const inner = join(dir, name);
      dirAt[level] = inner;
      usedIn(inner).add(name.toLowerCase());
      plan.push({ page, file: join(inner, `${name}.md`), asFolder });
    } else {
      plan.push({ page, file: join(dir, `${name}.md`), asFolder });
    }
  });

  // A link is the file name, or the path from the vault when two files share it.
  const stems = new Map<string, number>();
  for (const entry of plan) stems.set(stemOf(entry.file).toLowerCase(), (stems.get(stemOf(entry.file).toLowerCase()) ?? 0) + 1);
  const linkOf = new Map(plan.map((entry) => [entry.page.id, stems.get(stemOf(entry.file).toLowerCase())! > 1 ? entry.file.replace(/\.md$/, "") : stemOf(entry.file)]));

  const ops: VaultWriteOp[] = [];
  const usedNames = new Set<string>();
  let files = 0;
  let attachments = 0;
  for (const { page, file, asFolder } of plan) {
    const result = pageToMarkdown(doc, page, {
      attachments: "files",
      linkName: (id) => linkOf.get(id) ?? null,
      usedNames,
      extraFrontMatter: isFolder(page) ? { kind: page.folderKind } : undefined,
    });
    ops.push({ op: "mkdir", path: dirname(file) });
    // An empty folder note says nothing a folder does not (a plain
    // "Folder" directory, or a page that only holds pages): leave it out.
    if (asFolder && pageIsEmpty(page) && (!isFolder(page) || page.folderKind === "Folder")) continue;
    ops.push({ op: "write", path: file, text: result.markdown });
    files += 1;
    for (const attachment of result.attachments) {
      ops.push({ op: "attachment", name: attachment.name, ...(attachment.text !== undefined ? { text: attachment.text } : { base64: attachment.base64 ?? "" }) });
      attachments += 1;
    }
  }
  return { name: safeFileName(doc.title) || "Note", ops, files, attachments };
}

/** The whole note as one Markdown text, pictures and drawings inline. */
export function markdownFileText(doc: NoterDoc): string {
  return noteToMarkdown(doc).markdown;
}

/** One drawing of the note as a `.canvas` file's text. */
export function canvasFileText(doc: NoterDoc, blockId: string | undefined): string {
  const block = doc.pages.flatMap((page) => page.blocks).find((entry) => entry.kind === "diagram" && (!blockId || entry.id === blockId));
  if (!block || block.kind !== "diagram") throw new Error("This note has no drawing to export.");
  return canvasJson(diagramToCanvas(block.diagram));
}

/** The name an export's file starts from (`exportTarget` finds the first free one). */
export function exportStem(name: string, extension: string): string {
  return safeFileName(name.replace(new RegExp(`\\${extension}$`, "i"), "")) || "note";
}
