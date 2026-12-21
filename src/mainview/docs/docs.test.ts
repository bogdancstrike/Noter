import { describe, expect, test, beforeAll } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { blockLinks } from "../../shared/links";
import { fromHtml, toHtml } from "../../shared/serialize";
import { practiceNote } from "./practice";
import { CHAPTERS } from "./content/index";
import { docLinksIn, renderDocMarkdown, resolveDocLink, textOf } from "./render";
import { plannerOn } from "../../../test/helpers/plannerplugin";

// The planner is a built-in plugin: on, as at boot.
beforeAll(plannerOn);

const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
/** A live tag that runs script: a script, frame or picture tag, an on… attribute, or a javascript: link. */
const UNSAFE = /<(script|iframe|object|embed|img)\b|<[a-z][^>]*\son\w+\s*=|<a\b[^>]*href="\s*javascript:/i;
const SRC = join(import.meta.dir, "..", "..");

function sourceFiles(dir: string, into: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) sourceFiles(path, into);
    else if (/\.ts$/.test(name) && !/\.test\.ts$/.test(name)) into.push(path);
  }
  return into;
}

describe("documentation ids", () => {
  test("chapter ids are unique and well formed", () => {
    const ids = CHAPTERS.map((chapter) => chapter.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(ID);
  });

  test("section ids are unique within their chapter, and every address is unique", () => {
    const addresses: string[] = [];
    for (const chapter of CHAPTERS) {
      const ids = chapter.sections.map((section) => section.id);
      expect(new Set(ids).size).toBe(ids.length);
      for (const id of ids) {
        expect(id).toMatch(ID);
        addresses.push(`${chapter.id}/${id}`);
      }
      expect(chapter.sections.length).toBeGreaterThan(0);
      expect(chapter.title.trim()).not.toBe("");
    }
    expect(new Set(addresses).size).toBe(addresses.length);
  });

  test("every doc: link in the bodies resolves", () => {
    const broken: string[] = [];
    for (const chapter of CHAPTERS) {
      for (const section of chapter.sections) {
        for (const link of docLinksIn(section.body)) {
          if (!resolveDocLink(CHAPTERS, link)) broken.push(`${chapter.id}/${section.id} → ${link}`);
        }
      }
    }
    expect(broken).toEqual([]);
  });

  test("every openDocs(\"…\") in the code resolves", () => {
    const links: string[] = [];
    for (const file of sourceFiles(SRC)) {
      for (const match of readFileSync(file, "utf8").matchAll(/openDocs\("([^"]+)"\)/g)) links.push(match[1]!);
    }
    for (const link of links) expect(resolveDocLink(CHAPTERS, link)).not.toBeNull();
  });

  test("every Settings section has a page (its Docs button opens settings/<section>)", () => {
    const source = readFileSync(join(SRC, "mainview", "settingsview.ts"), "utf8");
    const list = /const SECTIONS = \[([^\]]+)\]/.exec(source)?.[1];
    expect(list).toBeDefined();
    const sections = [...list!.matchAll(/"([^"]+)"/g)].map((match) => match[1]!.toLowerCase());
    expect(sections.length).toBeGreaterThan(3);
    expect(source).toContain("openDocs(`settings/${lastSection.toLowerCase()}`)");
    for (const section of sections) expect(resolveDocLink(CHAPTERS, `settings/${section}`)).not.toBeNull();
  });

  test("a chapter alone and unknown links resolve as expected", () => {
    expect(resolveDocLink(CHAPTERS, "settings")?.section).toBeNull();
    expect(resolveDocLink(CHAPTERS, "settings/appearance")?.section?.title).toBe("Appearance");
    expect(resolveDocLink(CHAPTERS, "settings/nope")).toBeNull();
    expect(resolveDocLink(CHAPTERS, "nope")).toBeNull();
  });
});

describe("documentation rendering", () => {
  test("every section renders, with words, and nothing unsafe", () => {
    for (const chapter of CHAPTERS) {
      for (const section of chapter.sections) {
        const html = renderDocMarkdown(section.body, `doc-${chapter.id}-${section.id}`);
        expect(textOf(html).length).toBeGreaterThan(20);
        expect(html).not.toMatch(UNSAFE);
      }
    }
  });

  test("doc: links become in-page links, and headings get stable ids", () => {
    const html = renderDocMarkdown("See [Appearance](doc:settings/appearance).\n\n## Two words\n\n## Two words", "doc-x-y");
    expect(html).toContain('<a href="#doc/settings/appearance" data-doc="settings/appearance">Appearance</a>');
    expect(html).toContain('<h3 id="doc-x-y-two-words">');
    expect(html).toContain('<h3 id="doc-x-y-two-words-2">');
  });

  test("raw HTML and script in a body come out as text", () => {
    const html = renderDocMarkdown(
      '<script>alert(1)</script>\n\n<img src=x onerror="alert(1)">\n\n[click](javascript:alert(1))\n\n<a href="javascript:alert(1)" onclick="x()">a</a>',
    );
    expect(html).not.toMatch(UNSAFE);
    expect(html).toContain("&lt;script&gt;");
  });

  test("Markdown structure comes through: tables, lists, code", () => {
    const html = renderDocMarkdown("| A | B |\n| --- | --- |\n| `x` | y |\n\n- one\n- two\n\n```sh\nnoter plugin list\n```");
    expect(html).toContain("<table>");
    // Blocks carry their ids, so a link to a block lands on it.
    expect(html).toMatch(/<ul id="[^"]+"><li>one<\/li><li>two<\/li><\/ul>/);
    expect(html).toMatch(/<pre id="[^"]+" data-lang="sh">/);
  });
});

describe("illustrated tutorials", () => {
  test("every screenshot has a caption and a local PNG at the reserved size", () => {
    for (const chapter of CHAPTERS) {
      for (const { screenshot } of chapter.sections) {
        if (!screenshot) continue;
        expect(screenshot.name).toMatch(ID);
        expect(screenshot.caption.trim().length).toBeGreaterThan(20);
        const png = readFileSync(join(SRC, "../docs/screenshots", screenshot.name + ".png"));
        expect(png.toString("hex", 0, 8)).toBe("89504e470d0a1a0a");
        expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1280, 850]);
      }
    }
  });

  test("each practice copy has its own pages and working links after save and reopen", () => {
    const first = practiceNote();
    const copy = fromHtml(toHtml(practiceNote()))!;
    const ids = new Set(copy.pages.map((page) => page.id));
    expect(ids.size).toBe(10);
    expect(first.pages.some((page) => ids.has(page.id))).toBe(false);
    const links = copy.pages.flatMap((page) => page.blocks.flatMap(blockLinks));
    expect(links.length).toBeGreaterThan(10);
    expect(links.every((id) => ids.has(id))).toBe(true);
    const kinds = copy.pages.flatMap((page) => page.blocks.map((block) => block.kind));
    for (const kind of ["table", "diagram", "code", "board", "project", "base"] as const) expect(kinds).toContain(kind);
  });
});
