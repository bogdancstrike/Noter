/**
 * Writing a static site (shared/sitebuilder.ts builds it; the view
 * sends the files) into a folder.
 *
 * Safety rules:
 * - Every path must be relative, "/"-separated and free of "..": a file
 *   is never written outside the folder (`isSafeSitePath`).
 * - A folder that has files but no `site.json` (so it is not a site
 *   Noter published before) is not written to unless the person
 *   confirmed (`overwrite`). An empty or new folder needs no question.
 * - Publishing again over an earlier site removes the files the earlier
 *   `site.json` listed that the new build no longer has (renamed or
 *   deleted pages), and nothing else.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { isSafeSitePath, type SiteFile } from "../shared/sitebuilder";
import type { PublishResult } from "../shared/types";

/** What an earlier publish left: the files its site.json listed, or null when there is none. */
export function previousSite(folder: string): string[] | null {
  const manifest = join(folder, "site.json");
  if (!existsSync(manifest)) return null;
  try {
    const parsed = JSON.parse(readFileSync(manifest, "utf8"));
    if (parsed?.generator !== "Noter") return null;
    return Array.isArray(parsed.files) ? parsed.files.filter((path: unknown): path is string => typeof path === "string") : [];
  } catch {
    return null;
  }
}

function isEmptyFolder(folder: string): boolean {
  if (!existsSync(folder)) return true;
  return readdirSync(folder).filter((name) => name !== ".DS_Store").length === 0;
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

function sizeText(bytes: number): string {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** A file to write: built in script (text, base64 for binary files) or in Rust (bytes). */
export interface WrittenFile {
  path: string;
  content: string | Uint8Array;
  encoding?: "base64";
}

/** Whether writing into `folder` must be confirmed first: it has files and is not a site Noter published. */
export function needsConfirm(folder: string): boolean {
  const root = resolve(folder);
  if (existsSync(root) && !statSync(root).isDirectory()) return false;
  return previousSite(root) === null && !isEmptyFolder(root);
}

/** Writes the site into `folder`. See the rules above. */
export function writeSite(files: readonly (SiteFile | WrittenFile)[], folder: string, overwrite = false): PublishResult {
  const root = resolve(folder);
  const empty = { cancelled: true, folder: root, files: 0, bytes: 0, removed: 0 };
  if (existsSync(root) && !statSync(root).isDirectory()) return { ...empty, message: `${root} is a file, not a folder` };
  const bad = files.find((file) => !isSafeSitePath(file.path));
  if (bad) return { ...empty, message: `Refused an unsafe path in the site: ${bad.path}` };
  const previous = previousSite(root);
  if (!overwrite && previous === null && !isEmptyFolder(root)) {
    return { ...empty, needsConfirm: true, message: "The folder has files that are not a Noter site" };
  }

  mkdirSync(root, { recursive: true });
  let bytes = 0;
  for (const file of files) {
    const target = join(root, ...file.path.split("/"));
    if (!target.startsWith(root + sep)) return { ...empty, message: `Refused an unsafe path in the site: ${file.path}` };
    mkdirSync(dirname(target), { recursive: true });
    const data = typeof file.content !== "string" ? file.content : file.encoding === "base64" ? new Uint8Array(Buffer.from(file.content, "base64")) : file.content;
    writeFileSync(target, data);
    bytes += typeof data === "string" ? Buffer.byteLength(data) : data.byteLength;
  }

  // Files the last build had and this one does not: pages renamed or removed.
  let removed = 0;
  const now = new Set(files.map((file) => file.path));
  for (const old of previous ?? []) {
    if (now.has(old) || !isSafeSitePath(old)) continue;
    const target = join(root, ...old.split("/"));
    if (!existsSync(target)) continue;
    rmSync(target, { force: true });
    removed += 1;
    // Folders the removal left empty go too, up to the site's root.
    for (let dir = dirname(target); dir.startsWith(root + sep) && isEmptyFolder(dir); dir = dirname(dir)) rmSync(dir, { recursive: true, force: true });
  }

  return {
    cancelled: false,
    folder: root,
    files: files.length,
    bytes,
    removed,
    message: `Published ${plural(files.length, "file")} (${sizeText(bytes)})${removed ? `, removed ${plural(removed, "old file")}` : ""}`,
  };
}
