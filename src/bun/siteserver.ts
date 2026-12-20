/**
 * Serving a built site (shared/sitebuilder.ts) on this machine only:
 * http://127.0.0.1:<a free port>/, until it is stopped from Noter or
 * Noter quits. Nothing is written to disk; the files live in memory and
 * a new build replaces them (the open pages reload themselves).
 *
 * Safety rules:
 * - Bound to 127.0.0.1, so nothing outside this computer reaches it.
 * - A request whose Host is not this address (or localhost) on this
 *   port is refused: a web page elsewhere cannot point a name of its
 *   own at the port (DNS rebinding) and read the notes.
 * - Only GET and HEAD; only the site's own files; paths are matched
 *   exactly against the built files, never joined to a folder on disk.
 */
import type { SiteFile } from "../shared/sitebuilder";

/** A file to serve: built in script (text, base64 for binary files) or in Rust (bytes). */
export interface ServedFile {
  path: string;
  content: string | Uint8Array;
  encoding?: "base64";
}
import type { ServedSite } from "../shared/types";

const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  json: "application/json; charset=utf-8",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  ico: "image/x-icon",
  txt: "text/plain; charset=utf-8",
  woff2: "font/woff2",
  pdf: "application/pdf",
};

/** The content type for a site path, by its extension. */
export function contentType(path: string): string {
  const ext = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  return TYPES[ext] ?? "application/octet-stream";
}

/**
 * Reloads the page when the site is built again: asks the server for the
 * site's version every second, quietly (no console noise when Noter has
 * stopped serving).
 */
export const LIVE_RELOAD = `<script>(()=>{let v=null;const tick=async()=>{try{const r=await fetch("/__noter/version",{cache:"no-store"});if(!r.ok)return;const n=await r.text();if(v!==null&&n!==v){location.reload();return}v=n}catch{}setTimeout(tick,1000)};setTimeout(tick,1000)})()</script>`;

/** The live-reload script put before </body> of an HTML page (served copies only). */
export function withLiveReload(html: string): string {
  const at = html.lastIndexOf("</body>");
  return at === -1 ? html + LIVE_RELOAD : html.slice(0, at) + LIVE_RELOAD + html.slice(at);
}

/** The request path as a site path: "/" and "/dir/" are their index.html; undefined for anything odd. */
export function sitePath(pathname: string): string | undefined {
  let path: string;
  try {
    path = decodeURIComponent(pathname);
  } catch {
    return undefined;
  }
  if (!path.startsWith("/") || path.includes("\0") || path.split("/").includes("..")) return undefined;
  path = path.slice(1);
  if (path === "" || path.endsWith("/")) path += "index.html";
  return path;
}

/** True when the Host header names this server: 127.0.0.1 or localhost on its port. */
export function hostAllowed(host: string | null, port: number): boolean {
  if (!host) return false;
  return host === `127.0.0.1:${port}` || host === `localhost:${port}` || host === `[::1]:${port}`;
}

interface Entry {
  body: Uint8Array | string;
  type: string;
  /** An HTML page as bytes: the live-reload script goes in when it is asked for. */
  reload?: boolean;
}

interface Site {
  id: string;
  title: string;
  started: number;
  version: number;
  files: Map<string, Entry>;
  server: ReturnType<typeof Bun.serve>;
}

const sites = new Map<string, Site>();
let counter = 0;

function filesOf(files: readonly (SiteFile | ServedFile)[]): Map<string, Entry> {
  const out = new Map<string, Entry>();
  for (const file of files) {
    const type = contentType(file.path);
    const html = type.startsWith("text/html");
    if (typeof file.content !== "string") {
      out.set(file.path, html ? { body: file.content, type, reload: true } : { body: file.content, type });
      continue;
    }
    const body = file.encoding === "base64" ? new Uint8Array(Buffer.from(file.content, "base64")) : html ? withLiveReload(file.content) : file.content;
    out.set(file.path, { body, type });
  }
  return out;
}

/** What a request gets: an HTML page built as bytes with the live-reload script put in. */
function bodyOf(entry: Entry): Uint8Array | string {
  if (!entry.reload || typeof entry.body === "string") return entry.body;
  const body = entry.body;
  return withLiveReload(Buffer.from(body.buffer, body.byteOffset, body.byteLength).toString("utf8"));
}

function describe(site: Site): ServedSite {
  return {
    id: site.id,
    title: site.title,
    url: `http://127.0.0.1:${site.server.port}/`,
    started: site.started,
    pages: [...site.files.keys()].filter((path) => path.endsWith(".html")).length,
  };
}

/** Starts serving `files` on a free port; `id` (from an earlier call) replaces that site's files instead. */
export function serveSite(files: readonly (SiteFile | ServedFile)[], title: string, id?: string): ServedSite {
  const known = id ? sites.get(id) : undefined;
  if (known) {
    known.files = filesOf(files);
    known.title = title || known.title;
    known.version += 1;
    return describe(known);
  }
  const site: Site = { id: `site-${++counter}-${Date.now().toString(36)}`, title: title || "Site", started: Date.now(), version: 1, files: filesOf(files), server: null as never };
  site.server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const url = new URL(request.url);
      if (!hostAllowed(request.headers.get("host"), site.server.port ?? 0)) return new Response("Forbidden", { status: 403 });
      if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
      const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" };
      if (url.pathname === "/__noter/version") return new Response(String(site.version), { headers: { ...headers, "Content-Type": "text/plain" } });
      const path = sitePath(url.pathname);
      let entry = path === undefined ? undefined : site.files.get(path);
      // "/guide" is "/guide/index.html" when that is a page.
      if (!entry && path && !path.includes(".")) entry = site.files.get(`${path}/index.html`);
      if (!entry) {
        const missing = site.files.get("404.html");
        return new Response((missing ? bodyOf(missing) : "Not found") as BodyInit, { status: 404, headers: { ...headers, "Content-Type": missing?.type ?? "text/plain" } });
      }
      return new Response(request.method === "HEAD" ? null : (bodyOf(entry) as BodyInit), { headers: { ...headers, "Content-Type": entry.type } });
    },
  });
  sites.set(site.id, site);
  return describe(site);
}

/** Stops one site (its port is freed); true when it was running. */
export function stopSite(id: string): boolean {
  const site = sites.get(id);
  if (!site) return false;
  site.server.stop(true);
  sites.delete(id);
  return true;
}

/** Stops every site (Noter quitting). */
export function stopAllSites(): void {
  for (const id of [...sites.keys()]) stopSite(id);
}

/** The sites being served, oldest first. */
export function servedSites(): ServedSite[] {
  return [...sites.values()].map(describe);
}
