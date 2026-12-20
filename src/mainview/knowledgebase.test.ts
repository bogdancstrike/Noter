/**
 * Knowledge base (knowledgebase.ts, sitebuilder.ts `knowledgeBase`,
 * bun/siteserver.ts): the site's backlinks and graph page; a selection
 * served on 127.0.0.1 through the real handlers, fetched over HTTP, built
 * again after an edit, stopped from the status bar; a vault folder as a
 * knowledge base; the actions in More actions.
 */
import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { $$, backend, boot, click, settle, until } from "../../test/app";
import { closeAllDialogs, openPages } from "../../test/helpers/blockviews";
import { emptyDoc, newPage, paragraph } from "../shared/document";
import { toHtml } from "../shared/serialize";
import { buildSite } from "../shared/sitebuilder";
import type { NoterDoc } from "../shared/types";
import { applicableActions } from "./actions";
import { notesUnder, pagesOf, REBUILD_DELAY, serveKnowledgeBase, servedList, stopServing, titleFor } from "./knowledgebase";
import { activeNote, pages, tabs } from "./state";

beforeAll(boot);
afterEach(async () => {
  for (const entry of [...servedList()]) await stopServing(entry.site.id);
  closeAllDialogs();
  backend.reset();
  await settle(1);
});

/** Three linked pages: Home → Guide, Guide → Install, Install → Guide (twice). */
function linkedPages() {
  const home = { ...newPage("Home", [paragraph('Read the <a href="#pgGuide">guide</a>.')]), id: "pgHome" };
  const guide = { ...newPage("Guide", [paragraph('Then <a href="#pgInstall">install</a>.')]), id: "pgGuide" };
  const install = { ...newPage("Install", [paragraph('Back to the <a href="#pgGuide">guide</a>, twice: <a href="#pgGuide">again</a>.')]), id: "pgInstall", level: 1 };
  return { home, guide, install };
}

describe("the site as a knowledge base", () => {
  const doc = (): NoterDoc => {
    const { home, guide, install } = linkedPages();
    return { ...emptyDoc(), title: "Wiki", pages: [home, guide, install] };
  };

  test("each page lists the pages that link to it; a page linking twice counts once; none without links", () => {
    const site = buildSite([{ title: "Wiki", doc: doc() }], { title: "Wiki", knowledgeBase: true });
    const file = (title: string) => site.files.find((entry) => entry.path === site.manifest.pages.find((page) => page.title === title)!.path)!.content;
    const backlinks = (html: string) => [...(/<aside class="site-backlinks"[\s\S]*?<\/aside>/.exec(html)?.[0] ?? "").matchAll(/>([^<>]+)<\/a>/g)].map((m) => m[1]);
    expect(backlinks(file("Guide"))).toEqual(["Home", "Install"]);
    expect(backlinks(file("Install"))).toEqual(["Guide"]);
    expect(file("Home")).not.toContain("site-backlinks");
  });

  test("graph.html: a dot per page linking to it, an edge per link, linked from the home page and every top bar", () => {
    const site = buildSite([{ title: "Wiki", doc: doc() }], { title: "Wiki", knowledgeBase: true });
    const graph = site.files.find((file) => file.path === "graph.html")!.content;
    const paths = site.manifest.pages.map((page) => page.path);
    for (const path of paths) expect(graph).toContain(`href="${path}"`);
    expect(graph.match(/class="ngraph__edge /g)).toHaveLength(3);
    expect(graph).toContain("3 pages and 3 links");
    const home = site.files.find((file) => file.path === "index.html")!.content;
    expect(home).toContain('href="graph.html"');
    expect(home).toContain("The knowledge graph: 3 pages, 3 links");
    for (const path of paths) expect(site.files.find((file) => file.path === path)!.content).toContain('class="site-graph"');
  });

  test("without the option: no backlinks, no graph page, no Graph link", () => {
    const site = buildSite([{ title: "Wiki", doc: doc() }], { title: "Wiki" });
    expect(site.files.some((file) => file.path === "graph.html")).toBe(false);
    const pagesHtml = site.files.filter((file) => file.path.endsWith(".html"));
    expect(pagesHtml.some((file) => file.content.includes('class="site-backlinks"') || file.content.includes('class="site-graph"'))).toBe(false);
  });
});

describe("the pieces", () => {
  test("the notes under a folder, at any depth, in order; pages with their subtrees, levels re-based", () => {
    expect(
      notesUnder([
        { name: "a", path: "/v/a.noter.html", kind: "note", mtime: 0 },
        { name: "d", path: "/v/d", kind: "folder", mtime: 0, children: [{ name: "b", path: "/v/d/b.md", kind: "markdown", mtime: 0 }, { name: "c", path: "/v/d/c.canvas", kind: "canvas", mtime: 0 }] },
      ]),
    ).toEqual(["/v/a.noter.html", "/v/d/b.md"]);
    const { home, guide, install } = linkedPages();
    const only = pagesOf({ ...emptyDoc(), pages: [home, guide, install] }, ["pgGuide"])!;
    expect(only.pages.map((page) => [page.title, page.level ?? 0])).toEqual([["Guide", 0], ["Install", 1]]);
    expect(pagesOf({ ...emptyDoc(), pages: [home] }, ["pgGone"])).toBeNull();
  });

  test("a title: the folder's name, the page's, the note's, else Knowledge base", () => {
    const doc = { ...emptyDoc(), title: "Note", pages: [newPage("First")] };
    expect(titleFor([{ kind: "folder", path: "/vault/Team wiki" }], [])).toBe("Team wiki");
    expect(titleFor([{ kind: "page", note: { path: null, noteId: "n" }, pageId: "x" }], [{ title: "Note", doc }])).toBe("First");
    expect(titleFor([{ kind: "note", note: { path: "/a", noteId: "" } }], [{ title: "Note", doc }])).toBe("Note");
    expect(titleFor([{ kind: "folder", path: "/a" }, { kind: "folder", path: "/b" }], [])).toBe("Knowledge base");
  });
});

describe("serving on localhost", () => {
  test("pages of the open note: served at 127.0.0.1, opened in the browser, shown in the status bar; an edit builds it again; Stop from the status bar", async () => {
    const opened: string[] = [];
    backend.on("openUrl", ({ url }: { url: string }) => {
      opened.push(url);
      return { ok: true };
    });
    const { home, guide, install } = linkedPages();
    await openPages([home, guide, install]);
    const note = { path: activeNote().path, noteId: tabs.activeId() };
    const site = (await serveKnowledgeBase([{ kind: "page", note, pageId: "pgGuide" }]))!;
    expect(site.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/);
    expect(opened).toEqual([site.url]);
    const homeHtml = await (await fetch(site.url)).text();
    expect(homeHtml).toContain("Guide");
    expect(homeHtml).toContain("Install");
    expect(homeHtml).not.toContain(">Home<");
    expect((await fetch(`${site.url}graph.html`)).status).toBe(200);

    const pill = await until(() => $$("#statusbar .status__served")[0], 2000, "the status bar's served site");
    expect(pill.textContent).toContain(new URL(site.url).host);

    // An edit to the note: built again after a pause; the version the open pages watch moves on.
    const before = Number(await (await fetch(`${site.url}__noter/version`)).text());
    pages.rename("pgGuide", "Guide, edited");
    await new Promise((done) => setTimeout(done, REBUILD_DELAY + 400));
    const after = Number(await (await fetch(`${site.url}__noter/version`)).text());
    expect(after).toBeGreaterThan(before);
    expect(await (await fetch(site.url)).text()).toContain("Guide, edited");

    // Stop from the status bar's menu: the port is closed.
    click(pill);
    const stop = await until(() => $$(".pop [role=menuitem]").find((el) => /Stop serving/.test(el.textContent ?? "")), 2000, "Stop serving");
    click(stop);
    await until(() => !servedList().length, 2000, "the site stopped");
    await expect(fetch(site.url)).rejects.toThrow();
    await until(() => !$$("#statusbar .status__served").length, 2000, "the pill gone");
  });

  test("a vault folder: every note under it, at any depth, one site", async () => {
    backend.on("openUrl", () => ({ ok: true }));
    const folder = join(homedir(), "Noter", "kb-folder");
    mkdirSync(join(folder, "deeper"), { recursive: true });
    writeFileSync(join(folder, "Alpha.noter.html"), toHtml({ ...emptyDoc(), title: "Alpha", pages: [newPage("Alpha page", [paragraph("alpha text")])] }));
    writeFileSync(join(folder, "deeper", "Beta.md"), "# Beta\n\nbeta text\n");
    const site = (await serveKnowledgeBase([{ kind: "folder", path: folder }], { open: false }))!;
    expect(site.title).toBe("kb-folder");
    const home = await (await fetch(site.url)).text();
    expect(home).toContain("Alpha");
    expect(home).toContain("Beta");
  });

  test("built in the Bun process: the view sends the selection and the open notes' live copies, never the files; it builds the site itself when that fails", async () => {
    backend.on("openUrl", () => ({ ok: true }));
    const { home, guide, install } = linkedPages();
    await openPages([home, guide, install]);
    const note = { path: activeNote().path, noteId: tabs.activeId() };
    const site = (await serveKnowledgeBase([{ kind: "note", note }], { open: false }))!;
    const [call] = backend.callsTo("serveSelection");
    expect(call.selection.refs).toEqual([{ kind: "note", note }]);
    expect(call.selection.open.map((entry: { noteId: string }) => entry.noteId)).toEqual([tabs.activeId()]);
    expect(call.options).toEqual({ knowledgeBase: true });
    expect(backend.callsTo("serveSite")).toHaveLength(0);
    expect(await (await fetch(`${site.url}guide/index.html`)).text()).toContain("Linked from");

    backend.on("serveSelection", () => {
      throw new Error("the Bun side failed");
    });
    const again = (await serveKnowledgeBase([{ kind: "note", note }], { open: false }))!;
    const [files] = backend.callsTo("serveSite");
    expect(files.files.map((file: { path: string }) => file.path)).toContain("graph.html");
    expect(await (await fetch(again.url)).text()).toContain("Install");
  });

  test("an empty selection serves nothing", async () => {
    expect(await serveKnowledgeBase([{ kind: "folder", path: join(homedir(), "Noter", "kb-nothing-here") }], { open: false })).toBeNull();
    expect(servedList()).toHaveLength(0);
  });
});

test("the actions: Serve and Publish as a knowledge base apply to pages, notes and folders, in More actions (no selection-bar rank)", () => {
  const ids = (selection: Parameters<typeof applicableActions>[0]["selection"]) => applicableActions({ selection, focus: null, surface: "files" }).map((action) => action.id);
  const folder = ids([{ kind: "folder", path: "/v/a" }]);
  expect(folder).toContain("kb.serve");
  expect(folder).toContain("kb.publish");
  expect(ids([{ kind: "note", note: { path: "/v/a.noter.html", noteId: "" } }])).toContain("kb.serve");
  const all = applicableActions({ selection: [{ kind: "folder", path: "/v/a" }], focus: null, surface: "files" });
  for (const id of ["kb.serve", "kb.publish"]) expect(all.find((action) => action.id === id)!.primary).toBeUndefined();
});
