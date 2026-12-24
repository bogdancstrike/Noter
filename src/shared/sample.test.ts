import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fromHtml, toHtml } from "./serialize";
import { DOC_VERSION, type BlockKind } from "./types";

/**
 * `examples/sample.noter.html` is the note a first run opens (copied into
 * the app by scripts/app-files.ts, into the smoke test's home by
 * scripts/tauri-smoke.sh). It is written by `bun run sample`
 * (scripts/build-sample.ts); these keep the committed copy loadable and
 * current, so a format or stylesheet change cannot leave it behind.
 */

const PATH = join(import.meta.dir, "..", "..", "examples", "sample.noter.html");
const source = readFileSync(PATH, "utf8");

/** Every block kind the editor has today; a kind not here was removed. */
const KINDS: Record<BlockKind, true> = {
  heading: true, paragraph: true, list: true, table: true, quote: true, code: true,
  divider: true, diagram: true, image: true, sequence: true, cover: true, contents: true,
  timeline: true, project: true, embed: true, base: true, canvas: true, graph: true, board: true, plugin: true,
};

/** The document as stored, before the reader drops or fills anything in. */
function rawDoc(): { version: number; pages: { blocks: { kind: string }[] }[] } {
  const match = /<script type="application\/json" id="noter-document">([\s\S]*?)<\/script>/.exec(source);
  expect(match).not.toBeNull();
  return JSON.parse(match![1]!.replace(/<\\\//g, "</"));
}

function style(html: string): string {
  return /<style[^>]*>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? "";
}

describe("the bundled sample note", () => {
  test("loads as a current-version note with its five pages", () => {
    const doc = fromHtml(source);
    expect(doc).not.toBeNull();
    expect(doc!.version).toBe(DOC_VERSION);
    expect(doc!.title).toBe("Welcome to Noter");
    expect(doc!.pages.length).toBe(5);
  });

  test("stores only block kinds the editor still has (no analytics block, nothing published)", () => {
    const raw = rawDoc();
    expect(raw.version).toBe(DOC_VERSION);
    const kinds = new Set(raw.pages.flatMap((page) => page.blocks.map((block) => block.kind)));
    for (const kind of kinds) expect(KINDS[kind as BlockKind]).toBe(true);
    // The reader drops the kinds Noter no longer has, so the stored and loaded counts agree.
    const loaded = fromHtml(source)!;
    expect(loaded.pages.map((page) => page.blocks.length)).toEqual(raw.pages.map((page) => page.blocks.length));
    expect(source).not.toMatch(/analytics|publish as|static site/i);
  });

  test("carries today's print stylesheet (re-run `bun run sample` after changing serialize.ts)", () => {
    const again = toHtml(fromHtml(source)!, new Date());
    expect(style(source).length).toBeGreaterThan(1000);
    expect(style(source)).toBe(style(again));
  });
});
