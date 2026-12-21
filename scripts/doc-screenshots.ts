/**
 * The pictures the in-app Documentation shows, and only those, go into
 * the app bundle. docs/screenshots also holds the README's pictures and
 * the UX audit's before/after shots (several MB) that the app never
 * shows, so scripts/app-files.ts copies the files this lists instead of
 * the whole folder.
 *
 * A Documentation section names its picture as `screenshot: { name: "x", … }`
 * (src/mainview/docs/types.ts), which is docs/screenshots/x.png. The
 * sources are read as text, so the build does not have to load the view's
 * modules; src/mainview/docs/shipped.test.ts checks the list against the
 * chapters themselves.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const CONTENT = join("src", "mainview", "docs", "content");
const NAMED = /screenshot:\s*\{\s*name:\s*"([a-z0-9-]+)"/g;

/** The screenshot names the Documentation uses, sorted, each once. */
export function docScreenshotNames(root: string): string[] {
  const names = new Set<string>();
  const folder = join(root, CONTENT);
  for (const file of readdirSync(folder)) {
    if (!file.endsWith(".ts") || file.endsWith(".test.ts")) continue;
    for (const match of readFileSync(join(folder, file), "utf8").matchAll(NAMED)) names.add(match[1]!);
  }
  return [...names].sort();
}

/** Copies (scripts/app-files.ts `COPIES`): each picture to views/mainview/screenshots/, where docsview.ts loads it. */
export function docScreenshotCopies(root: string): Record<string, string> {
  return Object.fromEntries(
    docScreenshotNames(root).map((name) => [`docs/screenshots/${name}.png`, `views/mainview/screenshots/${name}.png`]),
  );
}
