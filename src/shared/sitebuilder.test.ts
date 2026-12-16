import { describe, expect, test } from "bun:test";
import { code, emptyDoc, heading, image, newPage, paragraph } from "./document";
import { buildSite, hashText, isSafeSitePath, relativeUrl, searchText, siteOptionsFromPreset, slugify, SITE_JS } from "./sitebuilder";
import { presetFromTheme } from "./exportpresets";
import type { NoterDoc } from "./types";

function sampleDoc(): NoterDoc {
  const doc = emptyDoc("Handbook");
  const guide = newPage("Guide", [paragraph("Start here.")], "content", 0);
  guide.id = "pgGuide";
  guide.folderKind = "Section";
  const install = newPage("Installation", [heading("Requirements", 1), paragraph('See <a href="#pgUsage">Usage</a> and <a href="#pgGone">a lost page</a>.'), heading("Steps", 2)], "content", 1);
  install.id = "pgInstall";
  const usage = newPage("Usage", [paragraph('Back to <a href="#pgInstall">install</a>, or <a href="#hSteps">the steps</a>.')], "content", 1);
  usage.id = "pgUsage";
  (install.blocks[2] as { id: string }).id = "hSteps";
  const faq = newPage("FAQ — Ünïcode & more", [paragraph("Questions about ledgers.")], "content", 0);
  faq.id = "pgFaq";
  const pic = image("data:image/png;base64,iVBORw0KGgo=", "logo");
  const svgPic = code("graph TD; A-->B", "mermaid");
  (svgPic as { svg?: string }).svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>';
  faq.blocks.push(pic, svgPic);
  doc.pages = [guide, install, usage, faq];
  return doc;
}

const at = new Date("2026-12-16T10:00:00Z");

describe("helpers", () => {
  test("slugs", () => {
    expect(slugify("FAQ — Ünïcode & more")).toBe("faq-unicode-more");
    expect(slugify("  ")).toBe("page");
    expect(slugify("x".repeat(80)).length).toBe(60);
  });

  test("relative URLs from a page to another", () => {
    expect(relativeUrl("index.html", "a/index.html")).toBe("a/index.html");
    expect(relativeUrl("a/b/index.html", "c/index.html")).toBe("../../c/index.html");
    expect(relativeUrl("a/index.html", "")).toBe("../");
  });

  test("safe paths", () => {
    expect(isSafeSitePath("a/b/index.html")).toBe(true);
    for (const bad of ["", "/etc/passwd", "../x", "a/../b", "a//b", "C:/x", "a\\b"]) expect(isSafeSitePath(bad)).toBe(false);
  });

  test("search text drops markup and svg", () => {
    expect(searchText('<p>A &amp; B</p><svg><text>no</text></svg><b>c</b>')).toBe("A & B c");
    expect(hashText("abc")).toMatch(/^[0-9a-f]{8}$/);
  });

  test("preset to site options", () => {
    expect(siteOptionsFromPreset(presetFromTheme("academic", "p")).theme).toBe("book");
    expect(siteOptionsFromPreset(presetFromTheme("corporate", "p")).accent).toBe("#0f4c81");
  });
});

describe("one note", () => {
  const site = buildSite([{ title: "Handbook", doc: sampleDoc() }], { title: "My docs", builtAt: at });
  const file = (path: string) => site.files.find((entry) => entry.path === path);

  test("layout: home, folders by tree, assets, manifest", () => {
    const paths = site.files.map((entry) => entry.path);
    expect(paths).toContain("index.html");
    expect(paths).toContain("guide/index.html");
    expect(paths).toContain("guide/installation/index.html");
    expect(paths).toContain("guide/usage/index.html");
    expect(paths).toContain("faq-unicode-more/index.html");
    expect(paths).toContain("assets/site.css");
    expect(paths).toContain("assets/site.js");
    expect(paths).toContain("assets/search-index.js");
    expect(paths).toContain("site.json");
    expect(paths.every((path) => isSafeSitePath(path))).toBe(true);
    expect(site.manifest.pages.map((page) => page.title)).toEqual(["Guide", "Installation", "Usage", "FAQ — Ünïcode & more"]);
    expect(JSON.parse(file("site.json")!.content).files).toContain("site.json");
  });

  test("links become relative URLs; unpublished ones lose their href", () => {
    const install = file("guide/installation/index.html")!.content;
    expect(install).toContain(`href="../../guide/usage/index.html"`);
    expect(install).toContain(`data-unpublished="true"`);
    expect(install).not.toContain(`#pgGone`);
    const usage = file("guide/usage/index.html")!.content;
    expect(usage).toContain(`href="../../guide/installation/index.html"`);
    expect(usage).toContain(`href="../../guide/installation/index.html#hSteps"`);
  });

  test("nav, breadcrumbs, contents, prev and next", () => {
    const install = file("guide/installation/index.html")!.content;
    expect(install).toContain(`aria-current="page">Installation</a>`);
    expect(install).toContain("<details open><summary>");
    expect(install).toContain(`class="site-crumbs"`);
    expect(install).toContain(`<a href="../../index.html">My docs</a>`);
    expect(install).toContain(`<a href="#hSteps">Steps</a>`);
    expect(install).toContain(`rel="prev" href="../../guide/index.html"`);
    expect(install).toContain(`rel="next" href="../../guide/usage/index.html"`);
    expect(install).toContain(`data-root="../../"`);
    expect(install).toContain(`src="../../assets/site.js"`);
  });

  test("pictures and cached diagram SVGs become files", () => {
    const faq = file("faq-unicode-more/index.html")!.content;
    expect(faq).not.toContain("data:image");
    const media = site.files.filter((entry) => entry.path.startsWith("assets/media/"));
    expect(media.map((entry) => entry.path.split(".").pop()).sort()).toEqual(["png", "svg"]);
    expect(media.find((entry) => entry.path.endsWith(".png"))!.encoding).toBe("base64");
    expect(media.find((entry) => entry.path.endsWith(".svg"))!.content).toContain("<svg");
    expect(faq).toContain(`src="../assets/media/`);
  });

  test("search index and script", () => {
    const index = file("assets/search-index.js")!.content;
    expect(index.startsWith("window.NOTER_SEARCH=")).toBe(true);
    const entries = JSON.parse(index.slice("window.NOTER_SEARCH=".length).replace(/;\s*$/, ""));
    expect(entries.find((entry: { t: string }) => entry.t === "Installation").h).toEqual(["Requirements", "Steps"]);
    expect(SITE_JS.length).toBeLessThan(6000);
    expect(SITE_JS).not.toContain("innerHTML");
  });

  test("no CDN, no trackers", () => {
    for (const entry of site.files) expect(entry.content).not.toMatch(/https?:\/\/(?!www\.w3\.org)/);
  });

  test("a directory page with no content lists its children", () => {
    const doc = sampleDoc();
    doc.pages[0]!.blocks = [];
    const guide = buildSite([{ title: "H", doc }], { title: "S" }).files.find((entry) => entry.path === "guide/index.html")!.content;
    expect(guide).toContain(`class="site-children"`);
  });
});

describe("several notes", () => {
  test("a section per note; reserved names avoided; duplicates numbered", () => {
    const a = sampleDoc();
    const b = emptyDoc("Assets");
    b.pages = [newPage("Guide", [paragraph("b")])];
    const site = buildSite([{ title: "Handbook", doc: a }, { title: "Assets", doc: b }], { title: "All", theme: "book" });
    const paths = site.files.map((entry) => entry.path);
    expect(paths).toContain("handbook/guide/installation/index.html");
    expect(paths).toContain("assets-2/guide/index.html");
    expect(site.files.find((entry) => entry.path === "index.html")!.content).toContain("site--book");
  });
});
