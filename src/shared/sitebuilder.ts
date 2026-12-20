/**
 * "Publish as a static site": a documentation site, much like MkDocs,
 * built from notes or a branch of the page tree.
 *
 * The contract
 * ------------
 * - Pure: `buildSite(notes, options)` takes notes (each `{ title, doc }`)
 *   and returns files (`{ path, content, encoding? }`, paths relative to
 *   the output folder, "/"-separated, never absolute or with ".."). The
 *   Bun process writes them (`bun/publish.ts`); nothing here touches a
 *   disk or a DOM, so it is tested on its own (sitebuilder.test.ts).
 * - Layout: `index.html` is the home page; every page of the tree is
 *   `<folders>/<slug>/index.html`, where the folders are its parents'
 *   slugs, so the directory structure of the notes is the site's. With
 *   several notes, each note is a top-level section of its own.
 * - Every page has a left navigation tree (the page tree), an "On this
 *   page" list of its headings on the right, breadcrumbs, and previous
 *   and next links in reading order.
 * - Links: a page link (`href="#pg…"`) becomes a relative URL to that
 *   page; a heading or block link goes to its page with the anchor; a
 *   link to a page not published loses its href (the text stays).
 *   URLs always name `index.html`, so the site also works opened from
 *   disk (file://), where a folder URL would not open its index.
 * - Pictures carried in the notes as data URIs (pictures, Excalidraw
 *   drawings' stored SVG, the cached SVG of Mermaid, PlantUML and C4
 *   diagrams) are written once each to `assets/media/<hash>.<ext>`.
 *   Diagrams Noter draws itself are inline SVG and stay inline.
 * - Search: `assets/search-index.js` (the index as JSON, assigned to a
 *   global so it loads from file:// too, where fetch() of a local file is
 *   refused) and a small search box in `assets/site.js`.
 * - Light and dark: follows the system, with a toggle that is
 *   remembered (localStorage). Themes: Docs (default), Book, Minimal.
 * - `site.json` is a manifest: title, theme, build time, pages and
 *   every file written. Publishing again into a folder checks for it
 *   (it is what marks the folder as a site Noter may overwrite) and
 *   removes the files the previous build listed that this one does not.
 * - Self-contained: no CDN, no fonts fetched, no trackers.
 * - Big sites: past NAV_INLINE_MAX pages the navigation tree is written
 *   once, to assets/nav.js, not into every page; the graph page draws the
 *   GRAPH_MAX_NODES most linked pages.
 * - Rust builds the same site byte for byte (native/src/site, called by
 *   bun/sitebuild.ts, held to this file by bun/sitebuild.test.ts): a change
 *   here is a change there.
 */
import { pageMarkup } from "./blocks";
import { CANVAS_PRINT_CSS } from "./canvas";
import { codeTokenCss } from "./codehighlight";
import { EXPORT_FONT_STACK, type ExportFont, type ExportPreset } from "./exportpresets";
import { GRAPH_PALETTE, layoutGraph, layoutSvg, type GraphDataEdge, type GraphDataNode } from "./graphsvg";
import { contentRelations, pageTerms } from "./kbcontent";
import { escapeHtml, plainText, richTextCss } from "./richtext";
import type { DocPage, NoterDoc } from "./types";

export type SiteThemeId = "docs" | "book" | "minimal";
export const SITE_THEMES: SiteThemeId[] = ["docs", "book", "minimal"];
export const SITE_THEME_LABEL: Record<SiteThemeId, string> = {
  docs: "Docs: navigation, search and contents (default)",
  book: "Book: serif reading column, warm paper",
  minimal: "Minimal: black on white, no chrome",
};

export interface SiteNote {
  title: string;
  doc: NoterDoc;
}

export interface SiteOptions {
  title: string;
  theme?: SiteThemeId;
  /** #rrggbb; the theme's own when absent. */
  accent?: string;
  headingFont?: ExportFont;
  bodyFont?: ExportFont;
  /** A line under the title on the home page. */
  description?: string;
  builtAt?: Date;
  /**
   * A knowledge base: each page lists the pages that link to it ("Linked
   * from"), and graph.html draws the pages and their links (each dot opens
   * its page), linked from the home page and the top bar.
   */
  knowledgeBase?: boolean;
}

export interface SiteFile {
  /** Relative to the output folder, "/"-separated. */
  path: string;
  content: string;
  /** Binary files travel as base64. */
  encoding?: "base64";
}

export interface SiteManifest {
  generator: "Noter";
  format: 1;
  title: string;
  theme: SiteThemeId;
  builtAt: string;
  pages: { title: string; path: string }[];
  files: string[];
}

export interface BuiltSite {
  files: SiteFile[];
  manifest: SiteManifest;
}

/** A site theme and look from an export preset: its accent and fonts, Academic as a book. */
export function siteOptionsFromPreset(preset: ExportPreset): Pick<SiteOptions, "theme" | "accent" | "headingFont" | "bodyFont"> {
  return {
    theme: preset.theme === "academic" ? "book" : preset.theme === "minimal" ? "minimal" : "docs",
    accent: preset.accent,
    headingFont: preset.fonts.heading,
    bodyFont: preset.fonts.body,
  };
}

/* ------------------------------------------------------------------ *
 * The tree
 * ------------------------------------------------------------------ */

interface SiteHeading {
  id: string;
  text: string;
  level: number;
}

interface SiteNode {
  title: string;
  /** Root-relative, e.g. "guide/install/index.html". */
  url: string;
  page: DocPage | null;
  doc: NoterDoc;
  parent: SiteNode | null;
  children: SiteNode[];
  headings: SiteHeading[];
}

/** A URL-safe name: lower case, accents dropped, words joined by "-". */
export function slugify(title: string): string {
  const slug = title
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "");
  return slug || "page";
}

function uniqueSlug(title: string, taken: Set<string>): string {
  const base = slugify(title);
  let slug = base;
  for (let n = 2; taken.has(slug); n += 1) slug = `${base}-${n}`;
  taken.add(slug);
  return slug;
}

/** The folder of a node's URL, with a trailing "/" ("" at the root). */
function dirOf(url: string): string {
  return url.replace(/[^/]*$/, "");
}

/** From the page at `from` to `to`, both root-relative. */
export function relativeUrl(from: string, to: string): string {
  const depth = from.split("/").length - 1;
  return "../".repeat(depth) + to;
}

function headingsOf(page: DocPage): SiteHeading[] {
  const out: SiteHeading[] = [];
  for (const block of page.blocks) {
    if (block.kind !== "heading") continue;
    const text = plainText(block.html).trim();
    if (text) out.push({ id: block.id, text, level: block.level });
  }
  return out;
}

/** Places a run of pages (flat, by level) under `parent`, as `parent.children`. */
function placePages(pages: DocPage[], doc: NoterDoc, parent: SiteNode | null, top: SiteNode[], reserved: Set<string>): void {
  const stack: SiteNode[] = [];
  const taken = new Map<SiteNode | null, Set<string>>();
  // A loop, not Math.min(...levels): a note of 100k pages would overflow the argument list.
  let base = pages.length ? Infinity : 0;
  for (const page of pages) base = Math.min(base, page.level ?? 0);
  for (const page of pages) {
    if (page.role === "cover") continue;
    const level = Math.max(0, (page.level ?? 0) - base);
    stack.length = Math.min(stack.length, level);
    const owner = stack[stack.length - 1] ?? parent;
    if (!taken.has(owner)) taken.set(owner, owner ? new Set() : reserved);
    const slug = uniqueSlug(page.title || "Untitled page", taken.get(owner)!);
    const node: SiteNode = {
      title: page.title || "Untitled page",
      url: `${owner ? dirOf(owner.url) : ""}${slug}/index.html`,
      page,
      doc,
      parent: owner,
      children: [],
      headings: headingsOf(page),
    };
    (owner ? owner.children : top).push(node);
    stack.push(node);
  }
}

function buildTree(notes: SiteNote[]): SiteNode[] {
  const top: SiteNode[] = [];
  const reserved = new Set(["assets", "index", "search", "site"]);
  if (notes.length === 1) {
    placePages(notes[0]!.doc.pages, notes[0]!.doc, null, top, reserved);
    return top;
  }
  for (const note of notes) {
    const slug = uniqueSlug(note.title || note.doc.title || "Note", reserved);
    const node: SiteNode = {
      title: note.title || note.doc.title || "Note",
      url: `${slug}/index.html`,
      page: null,
      doc: note.doc,
      parent: null,
      children: [],
      headings: [],
    };
    top.push(node);
    placePages(note.doc.pages, note.doc, node, top, reserved);
  }
  return top;
}

function flatten(nodes: SiteNode[], out: SiteNode[] = []): SiteNode[] {
  for (const node of nodes) {
    out.push(node);
    flatten(node.children, out);
  }
  return out;
}

function ancestorsOf(node: SiteNode): SiteNode[] {
  const out: SiteNode[] = [];
  for (let at = node.parent; at; at = at.parent) out.unshift(at);
  return out;
}

/* ------------------------------------------------------------------ *
 * Links and media
 * ------------------------------------------------------------------ */

interface Target {
  node: SiteNode;
  /** Empty for the page itself. */
  anchor: string;
}

/** Where every page and block id of the published notes lands. */
function targetMap(nodes: SiteNode[]): Map<NoterDoc, Map<string, Target>> {
  const byDoc = new Map<NoterDoc, Map<string, Target>>();
  for (const node of nodes) {
    if (!node.page) continue;
    let map = byDoc.get(node.doc);
    if (!map) byDoc.set(node.doc, (map = new Map()));
    map.set(node.page.id, { node, anchor: "" });
    for (const block of node.page.blocks) map.set(block.id, { node, anchor: block.id });
  }
  return byDoc;
}

/** A note's name as a file of the vault names it (the file name without its ending, case left out). */
function noteFileKey(name: string): string {
  let decoded = name;
  try {
    decoded = decodeURIComponent(name);
  } catch {
    /* a stray % stays as written */
  }
  return decoded.trim().toLowerCase();
}

/**
 * Links between notes made links to the page they point at, before the
 * site is built: a note links another by its file (`…/Other.noter.html#pg…`,
 * as saved in the vault), and that file is not part of the website. The
 * `#id` after it names the page or block (ids are unique across notes);
 * without one the note is found by its file name (its title) and its
 * first page is the target. Anything still unknown is left as written for
 * `rewriteLinks`. Both builders (this one and the Rust one) see the same
 * notes, so they keep giving the same bytes.
 */
export function localizeNoteLinks(notes: readonly SiteNote[]): SiteNote[] {
  const firstPage = new Map<string, string>();
  for (const note of notes) {
    const page = note.doc.pages.find((candidate) => candidate.role !== "cover") ?? note.doc.pages[0];
    if (!page) continue;
    for (const name of [note.title, note.doc.title]) {
      const key = noteFileKey(name ?? "");
      if (key && !firstPage.has(key)) firstPage.set(key, page.id);
    }
  }
  return notes.map((note) => {
    const json = JSON.stringify(note.doc);
    if (!/\.(?:noter\.html|md)/i.test(json)) return note;
    let changed = false;
    // Inside the JSON text the quotes of an href are escaped: match them as \"…\".
    const text = json.replace(/href=\\"((?![a-z][a-z0-9+.-]*:)[^"#\\]*?([^"#\\/]*?)\.(?:noter\.html|md))(?:#([^"\\]*))?\\"/gi, (whole, _path: string, base: string, fragment: string | undefined) => {
      const id = fragment || firstPage.get(noteFileKey(base)) || "";
      if (!id) return whole;
      changed = true;
      return `href=\\"#${id}\\"`;
    });
    return changed ? { title: note.title, doc: JSON.parse(text) as NoterDoc } : note;
  });
}

/**
 * Page and block links made relative URLs; links to anything not
 * published lose their href. Other `#` links (inside an SVG) stay.
 */
export function rewriteLinks(html: string, from: SiteNode, targets: Map<string, Target>, others: Map<string, Target>[] = []): string {
  return html.replace(/href="#([^"]+)"/g, (whole, id: string) => {
    const target = targets.get(id) ?? others.map((map) => map.get(id)).find(Boolean);
    if (!target) return /^pg/.test(id) ? `data-unpublished="true" title="Not published"` : whole;
    if (target.node === from) return `href="#${escapeHtml(target.anchor || "top")}"`;
    return `href="${relativeUrl(from.url, target.node.url)}${target.anchor ? `#${escapeHtml(target.anchor)}` : ""}"`;
  });
}

const MEDIA_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/avif": "avif",
  "image/bmp": "bmp",
  "image/svg+xml": "svg",
};

/** FNV-1a, 32 bits, as hex: names a media file by its content. */
export function hashText(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/** Collects data-URI pictures into files, once each; returns the markup pointing at them. */
class Media {
  readonly files = new Map<string, SiteFile>();

  extract(html: string, fromUrl: string): string {
    return html.replace(/\b(src|href)="data:([\w/+.-]+)((?:;[\w=.-]+)*),([^"]*)"/g, (whole, attr: string, type: string, params: string, data: string) => {
      const ext = MEDIA_EXT[type.toLowerCase()];
      if (!ext) return whole;
      const base64 = /;base64/i.test(params);
      let content: string;
      try {
        content = base64 ? data.replace(/&#x2F;|&#47;/g, "/").replace(/&#x3D;|&#61;/g, "=") : decodeURIComponent(data.replace(/&amp;/g, "&"));
      } catch {
        return whole;
      }
      const path = `assets/media/${hashText(content)}.${ext}`;
      if (!this.files.has(path)) this.files.set(path, base64 ? { path, content, encoding: "base64" } : { path, content });
      return `${attr}="${relativeUrl(fromUrl, path)}"`;
    });
  }
}

/* ------------------------------------------------------------------ *
 * Pages
 * ------------------------------------------------------------------ */

function navTree(nodes: SiteNode[], current: SiteNode | null, trail: Set<SiteNode>, from: string): string {
  if (!nodes.length) return "";
  const items = nodes
    .map((node) => {
      const here = node === current ? ` aria-current="page"` : "";
      const link = `<a href="${relativeUrl(from, node.url)}"${here}>${escapeHtml(node.title)}</a>`;
      if (!node.children.length) return `<li>${link}</li>`;
      const open = trail.has(node) || node === current ? " open" : "";
      return `<li><details${open}><summary>${link}</summary>${navTree(node.children, current, trail, from)}</details></li>`;
    })
    .join("");
  return `<ul>${items}</ul>`;
}

/** The navigation tree as data for assets/nav.js: `[title, url]`, or `[title, url, children]`. */
function navData(nodes: SiteNode[]): unknown[] {
  return nodes.map((node) => (node.children.length ? [node.title, node.url, navData(node.children)] : [node.title, node.url]));
}

function tocList(headings: SiteHeading[]): string {
  if (!headings.length) return "";
  const items = headings
    .map((entry) => `<li class="toc-l${Math.min(3, entry.level)}"><a href="#${escapeHtml(entry.id)}">${escapeHtml(entry.text)}</a></li>`)
    .join("");
  return `<aside class="site-toc" aria-label="On this page"><h2>On this page</h2><ul>${items}</ul></aside>`;
}

function crumbs(node: SiteNode, from: string, siteTitle: string): string {
  const trail = [
    `<a href="${relativeUrl(from, "index.html")}">${escapeHtml(siteTitle)}</a>`,
    ...ancestorsOf(node).map((at) => `<a href="${relativeUrl(from, at.url)}">${escapeHtml(at.title)}</a>`),
    `<span aria-current="page">${escapeHtml(node.title)}</span>`,
  ];
  return `<nav class="site-crumbs" aria-label="Breadcrumbs">${trail.join(`<span class="sep" aria-hidden="true">›</span>`)}</nav>`;
}

function pager(prev: SiteNode | null, next: SiteNode | null, from: string): string {
  const link = (node: SiteNode | null, rel: "prev" | "next") =>
    node
      ? `<a class="site-pager__${rel}" rel="${rel}" href="${relativeUrl(from, node.url)}"><span>${rel === "prev" ? "Previous" : "Next"}</span>${escapeHtml(node.title)}</a>`
      : `<span></span>`;
  return prev || next ? `<nav class="site-pager" aria-label="Previous and next">${link(prev, "prev")}${link(next, "next")}</nav>` : "";
}

function childList(node: { children: SiteNode[] }, from: string): string {
  if (!node.children.length) return "";
  const items = node.children
    .map((child) => `<li><a href="${relativeUrl(from, child.url)}">${escapeHtml(child.title)}</a>${child.children.length ? ` <span class="site-count">${child.children.length}</span>` : ""}</li>`)
    .join("");
  return `<ul class="site-children">${items}</ul>`;
}

/** A page's own content: its blocks as the saved file sets them, wrapper and title left out. */
function contentOf(node: SiteNode): string {
  if (!node.page) return "";
  return pageMarkup({ ...node.page, showTitle: false }, node.doc)
    .replace(/^<section[^>]*>/, "")
    .replace(/<\/section>$/, "");
}

/** Plain text of rendered markup, for the search index. */
export function searchText(html: string): string {
  return html
    .replace(/<(svg|script|style)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

interface Frame {
  options: Required<Pick<SiteOptions, "title" | "theme">> & SiteOptions;
  tree: SiteNode[];
  /** A big site: the navigation tree is in assets/nav.js, not in each page (see NAV_INLINE_MAX). */
  navScript?: boolean;
}

/**
 * Past this many pages the navigation tree is written once, to
 * assets/nav.js (`window.NOTER_NAV`, which site.js puts in place, marks
 * the current page in and opens the folders down to it), instead of into
 * every page: written into each, a site's size grows with the square of
 * its pages (100k pages would be hundreds of gigabytes).
 */
export const NAV_INLINE_MAX = 500;

/**
 * The graph page draws at most this many pages: the most linked (most
 * links in and out, then the first in reading order). A force layout of
 * more takes too long to build and is too dense to read.
 */
export const GRAPH_MAX_NODES = 500;

function layout(frame: Frame, at: string, title: string, main: string, nav: string, toc: string): string {
  const root = relativeUrl(at, "");
  const { options } = frame;
  return `<!doctype html>
<html lang="en" data-root="${root}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="generator" content="Noter" />
<title>${escapeHtml(title === options.title ? title : `${title} · ${options.title}`)}</title>
<script>(function(){try{var t=localStorage.getItem("noter-site-theme");if(t!=="light"&&t!=="dark")t=matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";document.documentElement.setAttribute("data-theme",t)}catch(e){}})()</script>
<link rel="stylesheet" href="${root}assets/site.css" />
</head>
<body class="site site--${options.theme}">
<a class="site-skip" href="#main">Skip to the content</a>
<header class="site-top">
<button class="site-menu" type="button" aria-label="Show the navigation" aria-expanded="false" aria-controls="site-nav">☰</button>
<a class="site-brand" href="${root}index.html">${escapeHtml(options.title)}</a>
<div class="site-search" role="search">
<input type="search" id="site-q" placeholder="Search (press /)" aria-label="Search the site" autocomplete="off" aria-controls="site-results" />
<ul id="site-results" class="site-results" role="listbox" aria-label="Search results" hidden></ul>
</div>
${options.knowledgeBase ? `<a class="site-graph" href="${root}graph.html" title="The knowledge graph">Graph</a>` : ""}
<button class="site-mode" type="button" aria-label="Switch between light and dark" title="Light or dark">◐</button>
</header>
<div class="site-body">
<nav id="site-nav" class="site-nav" aria-label="Pages"${frame.navScript ? ` data-page="${escapeHtml(at)}"` : ""}>${nav}</nav>
<main id="main" class="site-main" tabindex="-1">
${main}
<footer class="site-foot">Built with Noter${options.builtAt ? ` · ${escapeHtml(options.builtAt.toISOString().slice(0, 10))}` : ""}</footer>
</main>
${toc}
</div>
${frame.navScript ? `<script src="${root}assets/nav.js"></script>\n` : ""}<script src="${root}assets/search-index.js"></script>
<script src="${root}assets/site.js"></script>
</body>
</html>
`;
}

/* ------------------------------------------------------------------ *
 * The site
 * ------------------------------------------------------------------ */

/** Builds the whole site. Notes with no pages are left out. */
/** The links between a site's pages, by index in `order`: each page's sources, the edges, and how many. */
function siteLinks(order: SiteNode[], bodies: string[]): { into: Map<number, Set<number>>; edges: [number, number][]; count: number } {
  const byUrl = new Map(order.map((node, index) => [node.url, index]));
  const into = new Map<number, Set<number>>();
  const edges: [number, number][] = [];
  const seen = new Set<string>();
  bodies.forEach((body, from) => {
    const base = `https://site.invalid/${order[from]!.url}`;
    for (const match of body.matchAll(/href="([^"#?]+)(?:[#?][^"]*)?"/g)) {
      let path: string;
      try {
        path = decodeURI(new URL(match[1]!.replace(/&amp;/g, "&"), base).pathname.slice(1));
      } catch {
        continue;
      }
      const to = byUrl.get(path);
      if (to === undefined || to === from || seen.has(`${from}>${to}`)) continue;
      seen.add(`${from}>${to}`);
      edges.push([from, to]);
      if (!into.has(to)) into.set(to, new Set());
      into.get(to)!.add(from);
    }
  });
  return { into, edges, count: edges.length };
}

/** Each page's top section, as an index among the top sections (for the graph's colours). */
function topSections(order: SiteNode[]): number[] {
  const top = (node: SiteNode) => {
    let at = node;
    while (at.parent) at = at.parent;
    return at;
  };
  const seen = new Map<SiteNode, number>();
  return order.map((node) => {
    const at = top(node);
    if (!seen.has(at)) seen.set(at, seen.size);
    return seen.get(at)!;
  });
}

/** Related pages listed under a page of a knowledge base, and the shared words shown for each. */
export const SITE_RELATED = 5;
const SITE_REASONS = 3;

/**
 * Each page's related pages by content (`shared/kbcontent.ts` over its
 * title and its text as the search index reads it), leaving out pairs a
 * link joins: page index → [related page, its shared words]. The Rust
 * build (native/src/site) does the same with native/src/kbtext.rs.
 */
function siteRelated(order: SiteNode[], texts: string[], edges: readonly (readonly [number, number])[]): Map<number, [number, string[]][]> {
  const pages = order.map((node, at) => ({ title: node.title, terms: pageTerms([node.title], [texts[at]!]), body: () => [texts[at]!] }));
  const found = contentRelations(pages, { from: edges.map((edge) => edge[0]), to: edges.map((edge) => edge[1]) });
  const out = new Map<number, [number, string[]][]>();
  const { from, to } = found.related;
  for (let i = 0; i < from.length; i += 1) {
    let list = out.get(from[i]!);
    if (!list) out.set(from[i]!, (list = []));
    if (list.length < SITE_RELATED) list.push([to[i]!, found.reasons(from[i]!, to[i]!).slice(0, SITE_REASONS)]);
  }
  return out;
}

/** The pages the graph page draws, by index: all, or the GRAPH_MAX_NODES most linked, in reading order. */
export function graphPages(count: number, edges: readonly (readonly [number, number])[]): number[] {
  const all = Array.from({ length: count }, (_, index) => index);
  if (count <= GRAPH_MAX_NODES) return all;
  const degree = new Array<number>(count).fill(0);
  for (const [from, to] of edges) {
    degree[from]! += 1;
    degree[to]! += 1;
  }
  return all
    .sort((a, b) => degree[b]! - degree[a]! || a - b)
    .slice(0, GRAPH_MAX_NODES)
    .sort((a, b) => a - b);
}

/**
 * The knowledge graph as SVG: one dot per page (coloured by its top
 * section, `tops`), its links between them; at most GRAPH_MAX_NODES
 * pages (`graphPages`). The Rust build (bun/sitebuild.ts) calls it too.
 */
export function siteGraphSvg(pages: readonly { title: string; url: string }[], tops: ArrayLike<number>, edges: readonly (readonly [number, number])[]): string {
  const shown = graphPages(pages.length, edges);
  const kept = new Set(shown);
  const nodes: GraphDataNode[] = shown.map((index) => ({
    id: String(index),
    kind: "page",
    title: pages[index]!.title,
    color: GRAPH_PALETTE[tops[index]! % GRAPH_PALETTE.length]!,
  }));
  const links: GraphDataEdge[] = edges
    .filter(([from, to]) => kept.has(from) && kept.has(to))
    .map(([from, to]) => ({ from: String(from), to: String(to), kind: "link" }));
  const layout = layoutGraph({ mode: "links", nodes, edges: links, tree: null });
  return layoutSvg(layout, { title: "Knowledge graph", href: (id) => pages[Number(id)]!.url });
}

/** The graph page's line under the title. */
export function graphLede(pages: number, links: number): string {
  const shown = Math.min(pages, GRAPH_MAX_NODES);
  return (
    `${pages} page${pages === 1 ? "" : "s"} and ${links} link${links === 1 ? "" : "s"} between them. Each dot opens its page.` +
    (shown < pages ? ` Drawn here: the ${shown} most linked pages.` : "")
  );
}

export function buildSite(given: SiteNote[], options: SiteOptions): BuiltSite {
  const notes = localizeNoteLinks(given);
  const frame: Frame = {
    options: { ...options, title: options.title.trim() || notes[0]?.title || "Documentation", theme: options.theme ?? "docs" },
    tree: [],
  };
  const usable = notes.filter((note) => note.doc.pages.some((page) => page.role !== "cover"));
  frame.tree = buildTree(usable);
  const order = flatten(frame.tree);
  frame.navScript = order.length > NAV_INLINE_MAX;
  const byDoc = targetMap(order);
  // Ids not in a page's own note: the first note that has each, in one map
  // (looking through every note's map for each link made 100k pages slow).
  const firstTargets = new Map<string, Target>();
  for (const map of byDoc.values()) for (const [id, target] of map) if (!firstTargets.has(id)) firstTargets.set(id, target);
  const allMaps = [firstTargets];
  const media = new Media();
  const files: SiteFile[] = [];
  const index: { t: string; u: string; h: string[]; x: string }[] = [];

  const bodies = order.map((node) => {
    const own = byDoc.get(node.doc) ?? new Map<string, Target>();
    return media.extract(rewriteLinks(contentOf(node), node, own, allMaps), node.url);
  });
  // A knowledge base: who links to whom, from the links the pages kept.
  const links = frame.options.knowledgeBase ? siteLinks(order, bodies) : null;
  const texts = links ? bodies.map(searchText) : [];
  const related = links ? siteRelated(order, texts, links.edges) : null;

  order.forEach((node, at) => {
    const trail = new Set(ancestorsOf(node));
    const nav = frame.navScript ? "" : navTree(frame.tree, node, trail, node.url);
    const body = bodies[at]!;
    const empty = !node.page || !node.page.blocks.length;
    const from = links ? [...(links.into.get(at) ?? [])].map((index) => order[index]!) : [];
    const main =
      crumbs(node, node.url, frame.options.title) +
      `<article class="site-content" id="top"><h1>${escapeHtml(node.title)}</h1>${body}` +
      (empty ? childList(node, node.url) : "") +
      (from.length
        ? `<aside class="site-backlinks" aria-label="Linked from"><h2>Linked from</h2><ul>${from
            .map((other) => `<li><a href="${relativeUrl(node.url, other.url)}">${escapeHtml(other.title)}</a></li>`)
            .join("")}</ul></aside>`
        : "") +
      (related?.get(at)?.length
        ? `<aside class="site-related" aria-label="Related pages"><h2>Related pages</h2><ul>${related
            .get(at)!
            .map(
              ([other, words]) =>
                `<li><a href="${relativeUrl(node.url, order[other]!.url)}">${escapeHtml(order[other]!.title)}</a>` +
                (words.length ? ` <span class="site-related-why">${escapeHtml(words.join(", "))}</span>` : "") +
                `</li>`,
            )
            .join("")}</ul></aside>`
        : "") +
      `</article>` +
      pager(order[at - 1] ?? null, order[at + 1] ?? null, node.url);
    files.push({ path: node.url, content: layout(frame, node.url, node.title, main, nav, tocList(node.headings)) });
    index.push({ t: node.title, u: node.url, h: node.headings.map((entry) => entry.text), x: (links ? texts[at]! : searchText(body)).slice(0, 4000) });
  });

  // The home page: the title, the line under it, the top of the tree.
  const homeNav = navTree(frame.tree, null, new Set(), "index.html");
  const pageNav = frame.navScript ? "" : homeNav;
  const sections = frame.tree
    .map(
      (node) =>
        `<li class="site-card"><a href="${node.url}">${escapeHtml(node.title)}</a>` +
        (node.children.length ? childList(node, "index.html") : "") +
        `</li>`,
    )
    .join("");
  const homeMain =
    `<article class="site-content site-home" id="top"><h1>${escapeHtml(frame.options.title)}</h1>` +
    (frame.options.description ? `<p class="site-lede">${escapeHtml(frame.options.description)}</p>` : "") +
    (order.length ? `<p><a class="site-start" href="${order[0]!.url}">Start reading: ${escapeHtml(order[0]!.title)} →</a></p>` : `<p>Nothing to show yet.</p>`) +
    (links && order.length ? `<p><a class="site-start" href="graph.html">The knowledge graph: ${order.length} page${order.length === 1 ? "" : "s"}, ${links.count} link${links.count === 1 ? "" : "s"} →</a></p>` : "") +
    (sections ? `<h2>Contents</h2><ul class="site-cards">${sections}</ul>` : "") +
    `</article>`;
  files.unshift({ path: "index.html", content: layout(frame, "index.html", frame.options.title, homeMain, pageNav, "") });
  if (links) {
    const graphMain =
      `<article class="site-content site-graph-page" id="top"><h1>Knowledge graph</h1>` +
      `<p class="site-lede">${graphLede(order.length, links.count)}</p>` +
      `<div class="site-graph-canvas">${siteGraphSvg(order, topSections(order), links.edges)}</div></article>`;
    files.push({ path: "graph.html", content: layout(frame, "graph.html", "Knowledge graph", graphMain, frame.navScript ? "" : homeNav, "") });
  }

  files.push({ path: "assets/site.css", content: siteCss(frame.options) });
  files.push({ path: "assets/site.js", content: SITE_JS });
  if (frame.navScript) files.push({ path: "assets/nav.js", content: `window.NOTER_NAV=${JSON.stringify(navData(frame.tree)).replace(/</g, "\\u003c")};\n` });
  files.push({ path: "assets/search-index.js", content: `window.NOTER_SEARCH=${JSON.stringify(index).replace(/</g, "\\u003c")};\n` });
  files.push(...media.files.values());

  const manifest: SiteManifest = {
    generator: "Noter",
    format: 1,
    title: frame.options.title,
    theme: frame.options.theme,
    builtAt: (frame.options.builtAt ?? new Date()).toISOString(),
    pages: order.map((node) => ({ title: node.title, path: node.url })),
    files: [...files.map((file) => file.path), "site.json"],
  };
  files.push({ path: "site.json", content: `${JSON.stringify(manifest, null, 2)}\n` });
  return { files, manifest };
}

/** Whether a path a site may write is safe: relative, "/"-separated, no "..". */
export function isSafeSitePath(path: string): boolean {
  return !!path && !path.startsWith("/") && !/^[a-z]:/i.test(path) && !path.includes("\\") && path.split("/").every((part) => part && part !== "." && part !== "..");
}

/* ------------------------------------------------------------------ *
 * Assets
 * ------------------------------------------------------------------ */

const THEME_FONTS: Record<SiteThemeId, { heading: ExportFont; body: ExportFont; accent: string }> = {
  docs: { heading: "sans", body: "sans", accent: "#2563eb" },
  book: { heading: "serif", body: "serif", accent: "#9a3412" },
  minimal: { heading: "sans", body: "sans", accent: "#111827" },
};

/** The stylesheet: layout, the three themes, light and dark, and the block styles. */
export function siteCss(options: SiteOptions): string {
  const theme = options.theme ?? "docs";
  const look = THEME_FONTS[theme];
  const accent = /^#[0-9a-f]{6}$/i.test(options.accent ?? "") ? options.accent! : look.accent;
  const heading = EXPORT_FONT_STACK[options.headingFont ?? look.heading];
  const body = EXPORT_FONT_STACK[options.bodyFont ?? look.body];
  return `/* Noter static site. Self-contained: no web fonts, no CDN. */
:root {
  --accent: ${accent}; --bg: #ffffff; --panel: #f7f8fa; --ink: #1f2937; --dim: #6b7280; --line: #e5e7eb;
  --code-bg: #f3f4f6; --mark: #fde68a; --heading: ${heading}; --body: ${body}; --mono: ${EXPORT_FONT_STACK.mono};
  color-scheme: light;
}
[data-theme="dark"] {
  --bg: #111418; --panel: #171b21; --ink: #e5e7eb; --dim: #9ca3af; --line: #2a3039; --code-bg: #1e242c; --mark: #854d0e;
  --accent: color-mix(in srgb, ${accent} 60%, #ffffff); color-scheme: dark;
}
.site--book { --bg: #fbf8f2; --panel: #f4efe4; --line: #e7dfcf; }
[data-theme="dark"] .site--book, [data-theme="dark"].site--book { --bg: #17140f; --panel: #1e1a14; --line: #332c22; }
.site--minimal { --panel: var(--bg); }
* { box-sizing: border-box; }
html { scroll-padding-top: 72px; }
body { margin: 0; background: var(--bg); color: var(--ink); font: 16px/1.65 var(--body); }
a { color: var(--accent); }
.site-skip { position: absolute; left: -999px; top: 8px; background: var(--bg); padding: 6px 10px; z-index: 30; }
.site-skip:focus { left: 8px; }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }

/* Top bar */
.site-top { position: sticky; top: 0; z-index: 20; display: flex; align-items: center; gap: 12px; height: 56px; padding: 0 16px; background: var(--panel); border-bottom: 1px solid var(--line); }
.site--docs .site-top { border-top: 3px solid var(--accent); }
.site-brand { font: 600 17px/1 var(--heading); color: var(--ink); text-decoration: none; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.site-search { position: relative; margin-left: auto; width: min(340px, 45vw); }
.site-search input { width: 100%; padding: 7px 10px; border: 1px solid var(--line); border-radius: 6px; background: var(--bg); color: var(--ink); font: inherit; font-size: 14px; }
.site-results { position: absolute; right: 0; top: 40px; width: min(480px, 92vw); max-height: 70vh; overflow: auto; margin: 0; padding: 4px; list-style: none; background: var(--bg); border: 1px solid var(--line); border-radius: 8px; box-shadow: 0 10px 30px rgba(0,0,0,.18); }
.site-results li a { display: block; padding: 8px 10px; border-radius: 6px; color: var(--ink); text-decoration: none; }
.site-results li a b { display: block; color: var(--accent); }
.site-results li a small { color: var(--dim); }
.site-results li[aria-selected="true"] a, .site-results li a:hover { background: var(--panel); }
.site-results mark { background: var(--mark); color: inherit; }
.site-results .site-none { padding: 8px 10px; color: var(--dim); }
.site-menu, .site-mode { border: 1px solid var(--line); background: var(--bg); color: var(--ink); border-radius: 6px; width: 34px; height: 34px; font-size: 16px; cursor: pointer; }
.site-graph { display: inline-flex; align-items: center; height: 34px; padding: 0 12px; border: 1px solid var(--line); border-radius: 6px; color: var(--ink); text-decoration: none; font-size: 14px; }
.site-graph:hover { border-color: var(--accent); color: var(--accent); }
.site-backlinks { margin-top: 48px; padding-top: 16px; border-top: 1px solid var(--line); }
.site-backlinks h2 { font-size: 15px; color: var(--dim); text-transform: uppercase; letter-spacing: .04em; margin: 0 0 8px; }
.site-backlinks ul { margin: 0; padding-left: 18px; }
.site-related { margin-top: 32px; padding-top: 16px; border-top: 1px solid var(--line); }
.site-related h2 { font-size: 15px; color: var(--dim); text-transform: uppercase; letter-spacing: .04em; margin: 0 0 8px; }
.site-related ul { margin: 0; padding-left: 18px; }
.site-related-why { color: var(--dim); font-size: 13px; }
.site-graph-canvas { overflow: auto; border: 1px solid var(--line); border-radius: 10px; background: var(--panel); padding: 12px; }
.site-graph-canvas svg { display: block; max-width: none; height: auto; }
.site-graph-canvas .ngraph__node:hover circle { stroke: var(--accent); stroke-width: 3; }
[data-theme="dark"] .site-graph-canvas .ngraph__label { fill: var(--ink); }
.site-menu { display: none; }

/* Three columns */
.site-body { display: grid; grid-template-columns: 270px minmax(0, 1fr) 220px; max-width: 1400px; margin: 0 auto; }
.site-nav { position: sticky; top: 56px; align-self: start; height: calc(100vh - 56px); overflow: auto; padding: 18px 12px 40px 16px; border-right: 1px solid var(--line); font-size: 14px; }
.site-nav ul { list-style: none; margin: 0; padding: 0 0 0 12px; }
.site-nav > ul { padding: 0; }
.site-nav li { margin: 1px 0; }
.site-nav a { display: inline-block; padding: 3px 6px; border-radius: 5px; color: var(--ink); text-decoration: none; }
.site-nav a:hover { background: var(--panel); }
.site-nav a[aria-current="page"] { color: var(--accent); font-weight: 600; background: color-mix(in srgb, var(--accent) 10%, transparent); }
.site-nav summary { cursor: pointer; list-style-position: outside; margin-left: 12px; }
.site-nav summary::marker { color: var(--dim); }
.site-main { min-width: 0; padding: 24px 40px 60px; }
.site-toc { position: sticky; top: 56px; align-self: start; max-height: calc(100vh - 56px); overflow: auto; padding: 24px 16px; font-size: 13px; }
.site-toc h2 { font: 600 12px/1 var(--heading); text-transform: uppercase; letter-spacing: .06em; color: var(--dim); margin: 0 0 10px; }
.site-toc ul { list-style: none; margin: 0; padding: 0; border-left: 1px solid var(--line); }
.site-toc a { display: block; padding: 3px 10px; color: var(--dim); text-decoration: none; margin-left: -1px; border-left: 2px solid transparent; }
.site-toc a.is-on { color: var(--accent); border-left-color: var(--accent); }
.site-toc .toc-l2 a { padding-left: 22px; }
.site-toc .toc-l3 a { padding-left: 34px; }
.site-crumbs { font-size: 13px; color: var(--dim); margin-bottom: 12px; }
.site-crumbs a { color: var(--dim); }
.site-crumbs .sep { margin: 0 6px; }
.site-pager { display: flex; justify-content: space-between; gap: 16px; margin-top: 48px; padding-top: 20px; border-top: 1px solid var(--line); }
.site-pager a { display: flex; flex-direction: column; padding: 10px 14px; border: 1px solid var(--line); border-radius: 8px; text-decoration: none; max-width: 48%; }
.site-pager a span { font-size: 12px; color: var(--dim); }
.site-pager__next { margin-left: auto; text-align: right; }
.site-foot { margin-top: 40px; font-size: 12px; color: var(--dim); }
.site-lede { font-size: 1.15em; color: var(--dim); }
.site-start { font-weight: 600; }
.site-cards { list-style: none; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 12px; }
.site-card { border: 1px solid var(--line); border-radius: 10px; padding: 12px 14px; background: var(--panel); }
.site-card > a { font-weight: 600; text-decoration: none; }
.site-card .site-children { margin: 6px 0 0; padding-left: 18px; font-size: 14px; }
.site-count { font-size: 12px; color: var(--dim); }
.site--book .site-main { max-width: 760px; margin: 0 auto; }
.site--book .site-content { font-size: 18px; }
.site--minimal .site-nav { border-right: 0; }
.site--minimal .site-top { background: var(--bg); }
.site--minimal .site-toc { display: none; }
.site--minimal .site-body { grid-template-columns: 250px minmax(0, 1fr); }

@media (max-width: 1100px) { .site-body { grid-template-columns: 250px minmax(0, 1fr); } .site-toc { display: none; } }
@media (max-width: 760px) {
  .site-body, .site--minimal .site-body { grid-template-columns: minmax(0, 1fr); }
  .site-menu { display: inline-block; }
  .site-nav { display: none; position: fixed; inset: 56px 0 0 0; z-index: 15; background: var(--bg); height: auto; }
  .site-nav.is-open { display: block; }
  .site-main { padding: 18px 16px 40px; }
}
@media print { .site-top, .site-nav, .site-toc, .site-pager { display: none; } .site-body { display: block; } }

/* Content: the blocks, as the saved note sets them */
.site-content h1, .site-content h2, .site-content h3, .site-content h4 { font-family: var(--heading); line-height: 1.25; letter-spacing: -0.01em; }
.site-content h1 { font-size: 2.1em; margin: 0 0 .6em; }
.site-content h2 { font-size: 1.5em; margin: 1.6em 0 .5em; padding-bottom: .25em; border-bottom: 1px solid var(--line); }
.site-content h3 { font-size: 1.22em; margin: 1.3em 0 .4em; }
.site-content h4 { font-size: 1.05em; margin: 1.1em 0 .3em; }
.site--minimal .site-content h2 { border-bottom: 0; }
.site-content p { margin: 0 0 1em; }
.site-content ul, .site-content ol { padding-left: 1.6em; margin: 0 0 1em; }
.site-content li { margin: .25em 0; }
ul.noter-todo, ul.noter-plain { list-style: none; padding-left: .4em; }
.noter-todo li { display: flex; gap: 8px; align-items: baseline; }
.noter-tick { flex: none; width: 1em; height: 1em; border: 1px solid var(--dim); border-radius: 3px; display: inline-flex; align-items: center; justify-content: center; font-size: .8em; color: #16a34a; }
.site-content blockquote { margin: 0 0 1em; padding: .3em 1em; border-left: 3px solid var(--accent); color: var(--dim); background: var(--panel); }
.site-content blockquote cite { display: block; font-size: .85em; font-style: normal; margin-top: .3em; }
.site-content hr { border: 0; border-top: 1px solid var(--line); margin: 2em 0; }
.site-content code { font-family: var(--mono); font-size: .88em; background: var(--code-bg); padding: .1em .35em; border-radius: 4px; }
.site-content pre { background: #1e232b; color: #e2e8f0; padding: 14px 16px; border-radius: 8px; overflow: auto; }
.site-content pre code { background: none; padding: 0; color: inherit; font-size: .85em; }
${codeTokenCss("pre")}
${richTextCss()}
.site-content table { border-collapse: collapse; width: 100%; margin: 0 0 1.2em; font-size: .95em; }
.site-content th, .site-content td { border: 1px solid var(--line); padding: 6px 10px; text-align: left; vertical-align: top; }
.site-content th { background: var(--panel); }
.noter-table { overflow-x: auto; }
.badge { display: inline-block; font-size: .7em; font-weight: 600; padding: 1px 6px; border-radius: 4px; text-transform: uppercase; background: var(--panel); }
.para { display: block; margin-bottom: .75em; }
.indent { display: block; margin: 0 0 1em 2em; }
.noter-figure, .noter-image { margin: 1.4em 0; text-align: center; }
.noter-image img { max-width: 100%; width: var(--pic-width, auto); height: auto; }
.noter-image--left { text-align: left; } .noter-image--right { text-align: right; }
.noter-figure svg { max-width: 100%; height: auto; }
.noter-figure figcaption, .noter-image figcaption { font-size: .85em; color: var(--dim); font-style: italic; margin-top: 6px; }
${CANVAS_PRINT_CSS}
/* Drawings are made on white: keep them on white in the dark theme. */
[data-theme="dark"] .noter-canvas, [data-theme="dark"] .noter-canvas-img, [data-theme="dark"] .noter-plan, [data-theme="dark"] .noter-gantt { background: #fff; border-radius: 8px; padding: 8px; }
.noter-embed { border-left: 2px solid var(--line); padding-left: 12px; margin: 1em 0; }
.noter-embed__head { font-size: .85em; color: var(--dim); }
.noter-base__group { font-size: .9em; color: var(--dim); margin: 1em 0 .3em; }
.noter-board__cols { display: flex; gap: 8px; overflow-x: auto; }
.noter-board__col { flex: 1; min-width: 160px; border: 1px solid var(--line); border-radius: 8px; padding: 6px 8px; background: var(--panel); }
.noter-board__col ul { list-style: none; padding: 0; margin: 0; }
.noter-board__card { border-top: 1px solid var(--line); padding: 4px 0; font-size: .92em; }
.noter-board__facts { display: block; font-size: .8em; color: var(--dim); }
.noter-cover { padding: 24px; border-radius: 10px; background: var(--panel); margin-bottom: 1.5em; position: relative; overflow: hidden; }
.noter-cover__stripe { position: absolute; top: 0; left: 0; right: 0; height: 6px; }
.noter-cover__meta { display: flex; gap: 24px; font-size: .85em; color: var(--dim); }
.noter-toc ol { list-style: none; padding-left: 0; }
.noter-toc__entry { display: flex; gap: 6px; text-decoration: none; }
.noter-toc__page { display: none; }
.noter-toc li.lvl1 { margin-left: 1.2em; } .noter-toc li.lvl2 { margin-left: 2.4em; } .noter-toc li.lvl3 { margin-left: 3.6em; }
.noter-toc__heading { font-size: 1.3em; }
.noter-gantt { display: grid; position: relative; overflow-x: auto; margin-bottom: 1em; color: #111; }
.noter-gantt__row { display: grid; grid-template-columns: var(--gantt-label, 150px) 1fr; align-items: center; }
.noter-gantt__row--head { grid-template-columns: var(--gantt-label, 150px) repeat(var(--gantt-cols, 12), 1fr); background: #0a3444; color: #fff; }
.noter-gantt__row--lines { position: absolute; inset: 0; grid-template-columns: var(--gantt-label, 150px) repeat(var(--gantt-cols, 12), 1fr); }
.noter-gantt__bars { list-style: none; display: grid; grid-template-columns: repeat(var(--gantt-cols, 12), 1fr); gap: 6px 0; padding: 4px 0; margin: 0; }
.noter-gantt__bars li { background: #54c6f9; color: #fff; border-radius: 20px; padding: 3px 10px; font-size: .8em; }
[data-unpublished] { color: var(--dim); text-decoration: underline dotted; cursor: help; }
`;
}

/**
 * The browser side, about 3 KB: light/dark toggle, the menu on narrow
 * screens, the search box over window.NOTER_SEARCH, and the "On this
 * page" highlight. Builds every result with textContent: no markup from
 * the index ever reaches innerHTML.
 */
export const SITE_JS = `(function () {
  var d = document, root = d.documentElement.getAttribute("data-root") || "";
  var navBox = d.getElementById("site-nav"), here = navBox && navBox.getAttribute("data-page");
  function navList(items) {
    var ul = d.createElement("ul"), found = false;
    items.forEach(function (item) {
      var li = d.createElement("li"), a = d.createElement("a"), on = item[1] === here, inner;
      a.setAttribute("href", root + item[1]);
      a.textContent = item[0];
      if (on) a.setAttribute("aria-current", "page");
      if (item[2]) {
        inner = navList(item[2]);
        var box = d.createElement("details"), head = d.createElement("summary");
        head.appendChild(a);
        box.appendChild(head);
        box.appendChild(inner.ul);
        box.open = on || inner.found;
        li.appendChild(box);
      } else li.appendChild(a);
      found = found || on || (inner && inner.found);
      ul.appendChild(li);
    });
    return { ul: ul, found: found };
  }
  if (navBox && window.NOTER_NAV && !navBox.firstChild) navBox.appendChild(navList(window.NOTER_NAV).ul);
  var mode = d.querySelector(".site-mode");
  if (mode) mode.addEventListener("click", function () {
    var t = d.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    d.documentElement.setAttribute("data-theme", t);
    try { localStorage.setItem("noter-site-theme", t); } catch (e) {}
  });
  var menu = d.querySelector(".site-menu"), nav = d.getElementById("site-nav");
  if (menu && nav) menu.addEventListener("click", function () {
    var open = nav.classList.toggle("is-open");
    menu.setAttribute("aria-expanded", open ? "true" : "false");
  });
  var q = d.getElementById("site-q"), box = d.getElementById("site-results"), index = window.NOTER_SEARCH || [], hits = [], at = -1;
  function el(tag, text) { var n = d.createElement(tag); if (text) n.textContent = text; return n; }
  function snippet(text, term) {
    var i = text.toLowerCase().indexOf(term), from = Math.max(0, i - 50);
    var part = el("small");
    if (i < 0) { part.textContent = text.slice(0, 110); return part; }
    part.appendChild(d.createTextNode((from ? "…" : "") + text.slice(from, i)));
    part.appendChild(el("mark", text.slice(i, i + term.length)));
    part.appendChild(d.createTextNode(text.slice(i + term.length, i + term.length + 70) + "…"));
    return part;
  }
  function search(query) {
    var terms = query.toLowerCase().split(/\\s+/).filter(Boolean), out = [];
    if (!terms.length) return out;
    index.forEach(function (page) {
      var title = page.t.toLowerCase(), heads = page.h.join(" ").toLowerCase(), text = page.x.toLowerCase(), score = 0;
      for (var i = 0; i < terms.length; i++) {
        var t = terms[i], s = (title.indexOf(t) >= 0 ? 10 : 0) + (heads.indexOf(t) >= 0 ? 4 : 0) + (text.indexOf(t) >= 0 ? 1 : 0);
        if (!s) return;
        score += s + (title === t ? 10 : 0);
      }
      out.push({ page: page, score: score });
    });
    return out.sort(function (a, b) { return b.score - a.score; }).slice(0, 12);
  }
  function select(i) {
    var items = box.querySelectorAll("li[role=option]");
    at = Math.max(-1, Math.min(items.length - 1, i));
    for (var k = 0; k < items.length; k++) items[k].setAttribute("aria-selected", k === at ? "true" : "false");
    if (at >= 0) items[at].scrollIntoView({ block: "nearest" });
  }
  function show() {
    var query = q.value.trim();
    box.textContent = "";
    hits = search(query);
    at = -1;
    if (!query) { box.hidden = true; return; }
    if (!hits.length) { var none = el("li", "No pages match"); none.className = "site-none"; box.appendChild(none); }
    hits.forEach(function (hit) {
      var li = el("li"), a = el("a");
      li.setAttribute("role", "option");
      a.href = root + hit.page.u;
      a.appendChild(el("b", hit.page.t));
      a.appendChild(snippet(hit.page.x, query.toLowerCase().split(/\\s+/)[0]));
      li.appendChild(a);
      box.appendChild(li);
    });
    box.hidden = false;
  }
  if (q && box) {
    q.addEventListener("input", show);
    q.addEventListener("keydown", function (e) {
      if (e.key === "ArrowDown") { e.preventDefault(); select(at + 1); }
      else if (e.key === "ArrowUp") { e.preventDefault(); select(at - 1); }
      else if (e.key === "Enter") { var hit = hits[at < 0 ? 0 : at]; if (hit) location.href = root + hit.page.u; }
      else if (e.key === "Escape") { q.value = ""; show(); }
    });
    d.addEventListener("keydown", function (e) {
      if (e.key === "/" && d.activeElement !== q && !/input|textarea/i.test(d.activeElement.tagName)) { e.preventDefault(); q.focus(); }
    });
    d.addEventListener("click", function (e) { if (!e.target.closest || !e.target.closest(".site-search")) box.hidden = true; });
  }
  var links = d.querySelectorAll(".site-toc a");
  if (links.length && "IntersectionObserver" in window) {
    var byId = {};
    links.forEach(function (a) { byId[decodeURIComponent(a.hash.slice(1))] = a; });
    var watch = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        links.forEach(function (a) { a.classList.remove("is-on"); });
        var a = byId[entry.target.id];
        if (a) a.classList.add("is-on");
      });
    }, { rootMargin: "-60px 0px -70% 0px" });
    Object.keys(byId).forEach(function (id) { var h = d.getElementById(id); if (h) watch.observe(h); });
  }
})();
`;
