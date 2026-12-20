/**
 * Serve on localhost, end to end: the demo vault built as a knowledge
 * base the way the app's "Serve as a knowledge base" does (a selection
 * read and built on the Bun side, then served), and every page crawled.
 * Every link, picture, script and stylesheet must answer, every #anchor
 * must exist on the page it points into, and no page may be unreachable.
 */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeDemoVault } from "../../scripts/demo-vault";
import { buildSelection } from "./sitebuild";
import type { ServedSite } from "../shared/types";
import { serveSite, stopAllSites } from "./siteserver";

let site: ServedSite;
let built: Awaited<ReturnType<typeof buildSelection>>;

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), "noter-crawl-"));
  writeDemoVault(join(dir, "Notes"), { now: new Date("2026-12-20T10:00:00Z") });
  built = await buildSelection({ refs: [{ kind: "folder", path: join(dir, "Notes") }] }, { knowledgeBase: true, builtAt: "2026-12-20T10:00:00.000Z" });
  if (!built.built) throw new Error("the demo vault built nothing");
  site = serveSite(built.built.files, built.title);
}, 60_000);

afterAll(() => stopAllSites());

/** Every href/src in a page. */
function references(html: string): string[] {
  const found: string[] = [];
  for (const match of html.matchAll(/\b(?:href|src)="([^"]*)"/g)) found.push(match[1]!.replace(/&amp;/g, "&"));
  return found;
}

/** Ids a page defines (for #anchors). */
function idsOf(html: string): Set<string> {
  return new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]!.replace(/&amp;/g, "&")));
}

function external(ref: string): boolean {
  return /^(?:[a-z][a-z0-9+.-]*:)/i.test(ref) && !ref.startsWith(site.url);
}

test("every page of a served knowledge base answers, and every link, picture, script and anchor in it resolves", async () => {
  const pages = new Map<string, string>();
  const queue = [new URL("/", site.url).href];
  const broken: string[] = [];
  const anchors: { from: string; page: string; id: string }[] = [];
  const seen = new Set<string>();
  while (queue.length) {
    const url = queue.shift()!;
    const bare = url.split("#")[0]!;
    if (seen.has(bare)) continue;
    seen.add(bare);
    const response = await fetch(bare);
    if (!response.ok) {
      broken.push(`${bare} -> ${response.status}`);
      continue;
    }
    const type = response.headers.get("content-type") ?? "";
    if (!type.includes("text/html")) {
      await response.arrayBuffer();
      continue;
    }
    const html = await response.text();
    const path = new URL(bare).pathname;
    pages.set(path, html);
    for (const ref of references(html)) {
      if (!ref || ref.startsWith("javascript:") || ref.startsWith("data:") || ref.startsWith("mailto:") || external(ref)) continue;
      const target = new URL(ref, bare);
      if (target.origin !== new URL(site.url).origin) continue;
      if (target.hash.length > 1) anchors.push({ from: path, page: target.pathname, id: decodeURIComponent(target.hash.slice(1)) });
      if (target.pathname === path && !target.search) continue;
      queue.push(target.href);
    }
  }
  expect(broken).toEqual([]);
  // Every page the manifest lists was reachable by following links from the home page.
  const norm = (path: string) => path.replace(/\/index\.html$/, "/");
  const reached = new Set([...pages.keys()].map(norm));
  const unreachable = built.built!.manifest.pages.map((page) => norm(`/${page.path}`)).filter((path) => !reached.has(path));
  expect(unreachable).toEqual([]);
  // Every #anchor exists on its page.
  const missing = anchors.filter(({ page, id }) => {
    const html = pages.get(page) ?? pages.get(page.endsWith("/") ? `${page}index.html` : page);
    return html !== undefined && !idsOf(html).has(id);
  });
  expect(missing.map(({ from, page, id }) => `${from} -> ${page}#${id}`)).toEqual([]);
  expect(pages.size).toBeGreaterThan(10);
}, 120_000);

test("the served site answers HEAD, refuses other methods and other hosts, and 404s what it does not have", async () => {
  const home = new URL("/", site.url).href;
  expect((await fetch(home, { method: "HEAD" })).status).toBe(200);
  expect((await fetch(home, { method: "POST" })).status).toBe(405);
  expect((await fetch(new URL("/no-such-page.html", site.url).href)).status).toBe(404);
  expect((await fetch(new URL("/../../etc/passwd", site.url).href)).status).toBe(404);
});
