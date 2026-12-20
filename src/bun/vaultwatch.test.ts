/** bun/vaultwatch.ts: the folders the explorer shows, watched for files coming and going. */
import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FolderWatch, MAX_FOLDERS, ignoredName, listable } from "./vaultwatch";

const made: string[] = [];
const watches: FolderWatch[] = [];
afterEach(() => {
  for (const watch of watches.splice(0)) watch.close();
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function folder(): string {
  const dir = mkdtempSync(join(tmpdir(), "noter-watch-"));
  made.push(dir);
  return dir;
}

function watcher(debounce = 40): { watch: FolderWatch; count: () => number; next: (ms?: number) => Promise<boolean> } {
  let count = 0;
  let wake: (() => void) | null = null;
  const watch = new FolderWatch(() => {
    count += 1;
    wake?.();
  }, debounce);
  watches.push(watch);
  const next = (ms = 1500) =>
    new Promise<boolean>((resolve) => {
      const start = count;
      const timer = setTimeout(() => resolve(count > start), ms);
      wake = () => {
        clearTimeout(timer);
        resolve(true);
      };
    });
  return { watch, count: () => count, next };
}

test("a file added, renamed or removed in a watched folder is told once per burst", async () => {
  const root = folder();
  const { watch, count, next } = watcher();
  expect(watch.set([root], root)).toBe(1);
  let told = next();
  for (let i = 0; i < 5; i++) writeFileSync(join(root, `note ${i}.md`), "# hi\n");
  expect(await told).toBe(true);
  await Bun.sleep(150);
  // Five files in a burst: one word to the view.
  expect(count()).toBe(1);
  told = next();
  renameSync(join(root, "note 0.md"), join(root, "renamed.md"));
  expect(await told).toBe(true);
  told = next();
  rmSync(join(root, "renamed.md"));
  expect(await told).toBe(true);
});

test("only the folders asked for: an inner folder is watched once it is shown, and let go after", async () => {
  const root = folder();
  mkdirSync(join(root, "inner"));
  const { watch, next } = watcher();
  watch.set([root], root);
  // A change two levels down is not the root's.
  let told = next(400);
  writeFileSync(join(root, "inner", "deep.md"), "x");
  expect(await told).toBe(false);
  expect(watch.set([root, join(root, "inner")], root)).toBe(2);
  told = next();
  writeFileSync(join(root, "inner", "deeper.md"), "x");
  expect(await told).toBe(true);
  // An empty list stops everything (the window went to the back).
  expect(watch.set([], root)).toBe(0);
  told = next(400);
  writeFileSync(join(root, "late.md"), "x");
  expect(await told).toBe(false);
});

test("folders outside the vault, missing ones and more than the cap are not watched", () => {
  const root = folder();
  const other = folder();
  const { watch } = watcher();
  expect(watch.set([other, join(root, "missing"), `${root}-sibling`], root)).toBe(0);
  const many = Array.from({ length: MAX_FOLDERS + 20 }, (_, i) => {
    const dir = join(root, `f${i}`);
    mkdirSync(dir);
    return dir;
  });
  expect(watch.set(many, root)).toBe(MAX_FOLDERS);
  watch.close();
  expect(watch.folders()).toEqual([]);
});

test("hidden, swap and partial files are not changes", async () => {
  expect(["." + "x.md", "a.md~", "a.swp", "b.tmp", "#a#", "c.part"].every(ignoredName)).toBe(true);
  expect(["a.md", "Folder", "x.noter.html", null].some((name) => ignoredName(name))).toBe(false);
  const root = folder();
  const { watch, next } = watcher();
  watch.set([root], root);
  const told = next(400);
  writeFileSync(join(root, ".hidden"), "x");
  writeFileSync(join(root, "draft.md.swp"), "x");
  expect(await told).toBe(false);
});

test("only what the explorer lists counts: the app's own settings and session files in the vault folder do not", async () => {
  const root = folder();
  mkdirSync(join(root, "Sub.folder"));
  expect(listable(root, "a.md")).toBe(true);
  expect(listable(root, "x.noter.html")).toBe(true);
  expect(listable(root, "b.canvas")).toBe(true);
  expect(listable(root, "Sub.folder")).toBe(true);
  expect(listable(root, "Gone folder")).toBe(true);
  expect(listable(root, "settings.json")).toBe(false);
  expect(listable(root, "session.json")).toBe(false);
  const { watch, next } = watcher();
  watch.set([root], root);
  let told = next(400);
  writeFileSync(join(root, "settings.json"), "{}");
  writeFileSync(join(root, "picture.png"), "x");
  expect(await told).toBe(false);
  told = next();
  mkdirSync(join(root, "New folder"));
  expect(await told).toBe(true);
});

test("a folder with a dot in its name that goes is a change, as one made while watched", async () => {
  const root = folder();
  mkdirSync(join(root, "v1.2"));
  expect(listable(root, "gone.v2")).toBe(false);
  expect(listable(root, "gone.v2", new Set(["gone.v2"]))).toBe(true);
  const { watch, next } = watcher();
  watch.set([root], root);
  let told = next();
  rmSync(join(root, "v1.2"), { recursive: true });
  expect(await told).toBe(true);
  told = next();
  mkdirSync(join(root, "made.later"));
  expect(await told).toBe(true);
  await Bun.sleep(100);
  told = next();
  rmSync(join(root, "made.later"), { recursive: true });
  expect(await told).toBe(true);
  // A file with the same kind of name still is not.
  writeFileSync(join(root, "data.v3"), "x");
  await Bun.sleep(100);
  told = next(400);
  rmSync(join(root, "data.v3"));
  expect(await told).toBe(false);
});

test("a watched folder that is deleted lets its watch go", async () => {
  const root = folder();
  mkdirSync(join(root, "Old.notes"));
  const { watch, next } = watcher();
  expect(watch.set([root, join(root, "Old.notes")], root)).toBe(2);
  const told = next();
  rmSync(join(root, "Old.notes"), { recursive: true });
  expect(await told).toBe(true);
  await Bun.sleep(100);
  expect(watch.folders()).toEqual([root]);
  expect(watch.set([root, join(root, "Old.notes")], root)).toBe(1);
});
