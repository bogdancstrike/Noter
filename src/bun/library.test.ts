/**
 * Find in Notes over the notes on disk (bun/library.ts): the vault folder
 * and ~/Noter of the scratch home, the recent list, never the templates.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { emptyDoc, newPage, paragraph } from "../shared/document";
import { DEFAULT_OPTIONS } from "../shared/search";
import { toHtml } from "../shared/serialize";
import type { DocPage } from "../shared/types";
import { rememberRecent, updateSettings } from "./files";
import { library, searchLibrary } from "./library";

const NOTER = join(homedir(), "Noter");
const vault = mkdtempSync(join(tmpdir(), "noter-library-vault-"));
const elsewhere = mkdtempSync(join(tmpdir(), "noter-library-recent-"));
afterAll(() => [vault, elsewhere].forEach((dir) => rmSync(dir, { recursive: true, force: true })));

function save(path: string, title: string, pages: DocPage[]): string {
  const doc = emptyDoc(title);
  doc.pages = pages;
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, toHtml(doc));
  return path;
}

const first = newPage("Ideas", [paragraph("a kumquat tree")]);
const second = newPage("Plans", [paragraph("plant the kumquat, then another kumquat")]);
const A = join(NOTER, "a.noter.html");
const B = join(vault, "deep", "b.noter.html");
const C = join(elsewhere, "c.noter.html");
const T = join(NOTER, "templates", "t.noter.html");

beforeAll(() => {
  save(A, "Alpha", [first, second]);
  save(B, "Beta", [newPage("Only", [paragraph("kumquat jam")])]);
  save(C, "Recent", [newPage("Recent page", [paragraph("kumquat from the recent list")])]);
  save(T, "Template", [newPage("T", [paragraph("kumquat in a template")])]);
  updateSettings({ vaultFolder: vault });
  rememberRecent(C);
});


describe("searching the library", () => {
  test("finds every match in the vault, ~/Noter and the recent list; never in templates", () => {
    const result = searchLibrary("kumquat", DEFAULT_OPTIONS, []);
    expect(result.fileCount).toBe(3);
    expect(result.matchCount).toBe(5);
    expect(result.truncated).toBe(false);
    expect(new Set(result.rows.map((row) => row.path))).toEqual(new Set([A, B, C]));
    expect(result.rows.find((row) => row.path === B)).toMatchObject({ noteTitle: "Beta", pageTitle: "Only", source: B });
    expect(library.records().some((record) => record.path === T)).toBe(false);
  });

  test("open notes (searched by the view) and masked files are left out", () => {
    const result = searchLibrary("kumquat", DEFAULT_OPTIONS, [A], 500, { include: ["**/deep/**"], exclude: [] });
    expect(result.rows.map((row) => row.path)).toEqual([B]);
    expect(result.fileCount).toBe(1);
  });

  test("a scope of pages narrows the search; notes outside it are not counted", () => {
    const result = searchLibrary("kumquat", DEFAULT_OPTIONS, [], 500, null, [{ kind: "page", note: { path: A, noteId: "" }, pageId: second.id }]);
    expect(result.fileCount).toBe(1);
    expect(result.matchCount).toBe(2);
    expect(new Set(result.rows.map((row) => row.pageTitle))).toEqual(new Set(["Plans"]));
  });

  test("the limit stops the rows and says the list is cut", () => {
    const result = searchLibrary("kumquat", DEFAULT_OPTIONS, [], 2);
    expect(result.rows.length).toBeLessThanOrEqual(2);
    expect(result.truncated).toBe(true);
  });

  test("a bad regular expression is reported, not thrown", () => {
    const result = searchLibrary("(", { ...DEFAULT_OPTIONS, regex: true }, []);
    expect(result.error).toBeTruthy();
    expect(result.rows).toEqual([]);
  });
});
