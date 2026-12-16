/**
 * Templates people save themselves: ordinary notes kept in
 * ~/Noter/templates, one `.noter.html` per template.
 *
 * Saving a template is saving a note into that folder, so a template can
 * be edited like any note (open it, change it, save), copied to another
 * machine, or kept in Git. The template gallery lists them beside the
 * built-in ones (`shared/notetemplates.ts`); choosing one makes a fresh
 * note from it with its `{{date}}`-style fields filled in.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fromHtml, toHtml } from "../shared/serialize";
import type { NoterDoc, UserTemplateInfo } from "../shared/types";
import { ROOT_DIR } from "./files";

export const TEMPLATES_DIR = join(ROOT_DIR, "templates");

const EXT = ".noter.html";

/** A file name that is safe on every system, from a template's name. */
export function templateFileName(name: string): string {
  const stem = name
    .trim()
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  return `${stem || "Template"}${EXT}`;
}

/** A customised copy of a built-in is saved as `builtin-<id>.noter.html`. */
const OVERRIDE_PREFIX = "builtin-";

export function overrideOf(fileName: string): string {
  return fileName.startsWith(OVERRIDE_PREFIX) ? fileName.slice(OVERRIDE_PREFIX.length, -EXT.length) : "";
}

/** The saved templates, newest first. Unreadable files are left out. */
export function listTemplates(): UserTemplateInfo[] {
  if (!existsSync(TEMPLATES_DIR)) return [];
  const found: (UserTemplateInfo & { mtime: number })[] = [];
  for (const name of readdirSync(TEMPLATES_DIR)) {
    if (!name.toLowerCase().endsWith(EXT)) continue;
    const path = join(TEMPLATES_DIR, name);
    try {
      const doc = fromHtml(readFileSync(path, "utf8"));
      if (!doc) continue;
      found.push({
        path,
        name: doc.title || name.slice(0, -EXT.length),
        pages: doc.pages.length,
        overrides: overrideOf(name),
        mtime: statSync(path).mtimeMs,
      });
    } catch {
      continue;
    }
  }
  return found.sort((a, b) => b.mtime - a.mtime).map(({ mtime: _mtime, ...info }) => info);
}

/** Only files inside the templates folder may be read or removed through here. */
function insideTemplates(path: string): string {
  const full = resolve(path);
  if (!full.startsWith(TEMPLATES_DIR + "/") && !full.startsWith(TEMPLATES_DIR + "\\")) {
    throw new Error("That file is not in the templates folder.");
  }
  return full;
}

export function readTemplate(path: string): NoterDoc {
  const doc = fromHtml(readFileSync(insideTemplates(path), "utf8"));
  if (!doc) throw new Error("That template could not be read.");
  return doc;
}

/**
 * Saves a note as a template under `name`, replacing one of the same
 * name. With `overrides` (a built-in template's id) it is saved as that
 * built-in's customised copy instead.
 */
export function saveTemplate(doc: NoterDoc, name: string, overrides = ""): string {
  mkdirSync(TEMPLATES_DIR, { recursive: true });
  const id = overrides.replace(/[^\w-]/g, "");
  const path = join(TEMPLATES_DIR, id ? `${OVERRIDE_PREFIX}${id}${EXT}` : templateFileName(name));
  writeFileSync(path, toHtml({ ...doc, title: name.trim() || doc.title }), "utf8");
  return path;
}

export function deleteTemplate(path: string): void {
  rmSync(insideTemplates(path), { force: true });
}
