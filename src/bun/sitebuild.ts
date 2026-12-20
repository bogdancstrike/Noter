/**
 * Building a site (a knowledge base, a published static site) in the Bun
 * process, from a selection, so the window never builds one: the view
 * sends what was picked and the open notes' live copies; this reads the
 * other notes from disk (`readForImport`, `listVault`), builds, and hands
 * the files to bun/siteserver.ts or bun/publish.ts. No built file crosses
 * the RPC.
 *
 * Two builders, the same output byte for byte (sitebuild.test.ts):
 * - Rust (native/src/site, native/src/render) when the native module is
 *   loaded: the pages rendered, links rewritten, pictures taken out,
 *   backlinks found and the search index written in parallel.
 * - shared/sitebuilder.ts `buildSite` otherwise (NOTER_NATIVE=0, a build
 *   without Rust), and whenever the Rust build fails.
 *
 * What stays in TypeScript for the Rust build, and why: block kinds whose
 * drawing is long and tangled with other modules are drawn here first and
 * passed on as markup (`nativeNote`): diagrams (render.ts), sequence
 * diagrams (sequence.ts), project plans (gantt.ts, project.ts; drawn for
 * both orientations, as an embed on a landscape page draws it landscape),
 * canvases (canvas.ts), graph blocks (graphsvg.ts), analytics
 * (analyticsblock.ts), bases (bases.ts, a query over the note), and code
 * in a language with a grammar (the Lezer parsers of codelangs.ts).
 * Everything else — text, lists, tables, quotes, covers, contents,
 * timelines, pictures, embeds, boards, the whole site around them — is
 * Rust. The graph page's picture (a force layout, `siteGraphSvg`) is drawn
 * here too, from the links Rust found, at most GRAPH_MAX_NODES pages.
 */
import { blockMarkup, type MarkupContext } from "../shared/blocks";
import { CANVAS_PRINT_CSS } from "../shared/canvas";
import { codeTokenCss } from "../shared/codehighlight";
import { languageFor, languageNow, loadLanguage } from "../shared/codelangs";
import { blockSummary } from "../shared/document";
import { pageTrail } from "../shared/embeds";
import { EXPORT_FONT_STACK } from "../shared/exportpresets";
import type { NoteKey } from "../shared/itemref";
import { diagramLanguage } from "../shared/mdinput";
import { richTextCss } from "../shared/richtext";
import { buildSite, localizeNoteLinks, SITE_JS, siteGraphSvg, type SiteManifest, type SiteNote, type SiteOptions } from "../shared/sitebuilder";
import { notesUnder, pagesOf, resolveSiteNotes, titleFor, type SiteReader } from "../shared/sitesources";
import type { Block, DocPage, NoterDoc, SiteBuildOptions, SiteSelection } from "../shared/types";
import { nativeModule } from "./native";
import { listVault, readForImport } from "./vault";

/** A built file as Bun writes or serves it: text or bytes; base64 text for binary files. */
export interface SiteBytes {
  path: string;
  content: string | Uint8Array;
  encoding?: "base64";
}

export interface BuiltBytes {
  files: SiteBytes[];
  manifest: SiteManifest;
  engine: "rust" | "script";
}

/** Where the graph page's picture goes in Rust's graph.html (native/src/site GRAPH_MARK). */
export const GRAPH_MARK = "<!--noter:graph-->";

/** Block kinds Rust draws itself; any other arrives drawn (see the header). */
const RUST_KINDS = new Set<Block["kind"]>(["heading", "paragraph", "list", "table", "quote", "divider", "cover", "contents", "timeline", "image", "embed", "board"]);

/** Code Rust can draw: no grammar to highlight with, no diagram. */
function plainCode(language: string): boolean {
  return !languageFor(language) && !diagramLanguage(language);
}

/**
 * Drawn markup of blocks that only depend on themselves, by their JSON:
 * a served site built again after an edit draws only what changed.
 */
const drawn = new Map<string, string>();
const DRAWN_MAX = 20_000;
const SELF_CONTAINED = new Set<Block["kind"]>(["diagram", "sequence", "canvas", "code", "project"]);

function draw(block: Block, orientation: "portrait" | "landscape", context: MarkupContext): string {
  if (!SELF_CONTAINED.has(block.kind)) return blockMarkup(block, orientation, context);
  // Code drawn before its grammar loaded is plain: not the same drawing.
  const grammar = block.kind === "code" && languageNow(block.language) ? "1" : "0";
  const key = `${orientation}${grammar}\u0000${JSON.stringify(block)}`;
  const known = drawn.get(key);
  if (known !== undefined) return known;
  const html = blockMarkup(block, orientation, context);
  if (drawn.size >= DRAWN_MAX) drawn.clear();
  drawn.set(key, html);
  return html;
}

function leanBlock(block: Block, page: DocPage, doc: NoterDoc, landscape: boolean): unknown {
  if (block.kind === "code" ? plainCode(block.language) : RUST_KINDS.has(block.kind)) return block;
  const context: MarkupContext = { doc, host: page, trail: pageTrail(page) };
  const pre: Record<string, unknown> = {
    kind: "pre",
    id: block.id,
    of: block.kind,
    html: draw(block, "portrait", context),
    sum: blockSummary(block),
    title: block.kind === "base" ? block.title : "",
  };
  // A plan embedded on a landscape page is drawn landscape.
  if (block.kind === "project" && landscape) pre.htmlL = draw(block, "landscape", context);
  return pre;
}

/** A note as the Rust builder reads it: JSON, heavy blocks already drawn. */
export function nativeNote(note: SiteNote): string {
  const doc = note.doc;
  const landscape = doc.pages.some((page) => page.orientation === "landscape");
  return JSON.stringify({
    title: note.title,
    doc: {
      title: doc.title,
      pages: doc.pages.map((page) => ({
        id: page.id,
        title: page.title,
        role: page.role,
        orientation: page.orientation,
        level: page.level,
        blocks: page.blocks.map((block) => leanBlock(block, page, doc, landscape)),
      })),
    },
  });
}

/** Loads the grammars of the code in the notes, so code is highlighted however the note arrived. */
export async function loadGrammars(notes: readonly SiteNote[]): Promise<void> {
  const languages = new Set<string>();
  for (const note of notes) for (const page of note.doc.pages) for (const block of page.blocks) if (block.kind === "code" && block.language) languages.add(block.language);
  await Promise.all([...languages].map((language) => loadLanguage(language).catch(() => null)));
}

/** The site options from the RPC's: the date back to a Date. */
export function siteOptions(options: SiteBuildOptions, title: string): SiteOptions {
  return {
    title,
    theme: options.theme,
    accent: options.accent,
    headingFont: options.headingFont,
    bodyFont: options.bodyFont,
    description: options.description,
    builtAt: options.builtAt ? new Date(options.builtAt) : undefined,
    knowledgeBase: options.knowledgeBase,
  };
}

/** A file's content as text. */
export function textOf(content: string | Uint8Array): string {
  return typeof content === "string" ? content : Buffer.from(content.buffer, content.byteOffset, content.byteLength).toString("utf8");
}

/** The Rust build, or null without the module (or when it fails: the script builds instead). */
export function buildSiteRust(notes: readonly SiteNote[], options: SiteOptions): BuiltBytes | null {
  const native = nativeModule();
  if (!native?.buildSite) return null;
  const meta = {
    options: {
      title: options.title,
      theme: options.theme,
      accent: options.accent,
      headingFont: options.headingFont,
      bodyFont: options.bodyFont,
      description: options.description,
      builtAt: options.builtAt?.toISOString(),
      knowledgeBase: options.knowledgeBase ?? false,
    },
    builtAt: (options.builtAt ?? new Date()).toISOString(),
    assets: { siteJs: SITE_JS, codeCss: codeTokenCss("pre"), richCss: richTextCss(), canvasCss: CANVAS_PRINT_CSS, fonts: EXPORT_FONT_STACK },
  };
  let built: ReturnType<NonNullable<typeof native.buildSite>>;
  const timing = process.env.NOTER_SITE_TIMING === "1";
  const t0 = performance.now();
  let t1 = t0;
  try {
    // The same links between notes made page links as the script builder makes them.
    const lean = localizeNoteLinks(notes).map(nativeNote);
    t1 = performance.now();
    built = native.buildSite(lean, JSON.stringify(meta));
  } catch (error) {
    console.warn(`site build: the Rust builder failed (${error instanceof Error ? error.message : String(error)}); building in script`);
    return null;
  }
  const t2 = performance.now();
  const base64 = new Set(built.base64);
  const files: SiteBytes[] = built.paths.map((path, index) => (base64.has(index) ? { path, content: built.contents[index]!.toString("latin1"), encoding: "base64" } : { path, content: built.contents[index]! }));
  const manifest = JSON.parse(textOf(files[files.length - 1]!.content)) as SiteManifest;
  const graph = files.find((file) => file.path === "graph.html");
  if (graph) {
    const edges: [number, number][] = [];
    for (let at = 0; at + 1 < built.edges.length; at += 2) edges.push([built.edges[at]!, built.edges[at + 1]!]);
    const svg = siteGraphSvg(manifest.pages.map((page) => ({ title: page.title, url: page.path })), built.tops, edges);
    graph.content = textOf(graph.content).replace(GRAPH_MARK, () => svg);
  }
  if (timing) console.error(`site build: notes drawn and to JSON ${Math.round(t1 - t0)} ms, Rust ${Math.round(t2 - t1)} ms, graph and the rest ${Math.round(performance.now() - t2)} ms`);
  return { files, manifest, engine: "rust" };
}

/** Builds a site: Rust when it can, else the script; the same files either way. */
export function buildSiteBytes(notes: readonly SiteNote[], options: SiteOptions): BuiltBytes {
  const rust = buildSiteRust(notes, options);
  if (rust) return rust;
  const site = buildSite([...notes], options);
  return { files: site.files, manifest: site.manifest, engine: "script" };
}

/** Reads a selection on this side: open notes from their live copies, the rest from disk; `warnings` collects the notes that could not be read. */
export function bunReader(selection: SiteSelection, warnings: string[] = []): SiteReader {
  const open = selection.open ?? [];
  const live = (note: NoteKey) => open.find((entry) => (note.noteId && entry.noteId === note.noteId) || (note.path && entry.path === note.path))?.doc ?? null;
  const read = (path: string | null): NoterDoc | null => {
    if (!path) return null;
    try {
      return readForImport(path).doc;
    } catch (error) {
      warnings.push(`Could not read ${path}: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  };
  return {
    pages: async (note, ids) => {
      const doc = live(note) ?? read(note.path);
      return doc ? pagesOf(doc, ids) : null;
    },
    note: async (note) => live(note) ?? read(note.path),
    folder: async (path) => notesUnder(listVault(path).tree),
    openAt: (path) => open.find((entry) => entry.path === path)?.noteId ?? "",
  };
}

/** A selection's notes, title and sources. */
export async function selectionNotes(selection: SiteSelection): Promise<{ notes: SiteNote[]; sources: string[]; title: string; warnings: string[] }> {
  const refs = selection.refs ?? [];
  const warnings: string[] = [];
  const given = (selection.notes ?? []).map((note) => ({ title: note.title, doc: note.doc }));
  const resolved = refs.length ? await resolveSiteNotes(refs, bunReader(selection, warnings)) : { notes: [], sources: new Set<string>() };
  const notes = [...given, ...resolved.notes];
  return { notes, sources: [...resolved.sources], title: refs.length ? titleFor(refs, notes) : given[0]?.title || "Documentation", warnings };
}

/** Builds a selection: notes read, grammars loaded, the site built (null when the selection has no notes). */
export async function buildSelection(
  selection: SiteSelection,
  given: SiteBuildOptions,
): Promise<{ built: BuiltBytes | null; title: string; sources: string[]; warnings: string[]; ms: number }> {
  const started = performance.now();
  const { notes, sources, title, warnings } = await selectionNotes(selection);
  if (!notes.length) return { built: null, title, sources, warnings, ms: 0 };
  await loadGrammars(notes);
  const options = siteOptions(given, given.title?.trim() || title);
  const built = buildSiteBytes(notes, options);
  return { built, title: options.title, sources, warnings, ms: Math.round(performance.now() - started) };
}
