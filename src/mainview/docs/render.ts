/**
 * Markdown to HTML for the in-app documentation, through the app's own
 * path: `shared/markdown.ts` reads the Markdown into blocks exactly as an
 * imported .md file is read, and `shared/blocks.ts` prints each block as
 * the saved file does. Every inline run goes through the rich-text
 * sanitizer on the way, so raw HTML in a body comes out as text.
 *
 * Two things are added on top, both on markup the printer made:
 *
 *   - `[words](doc:chapter/section)` links. The reader keeps only web
 *     links, so they travel as https://docs.noter.invalid/… and are
 *     turned back into `<a href="#doc/…" data-doc="…">` here.
 *   - Heading ids: the printer gives each heading a random block id;
 *     here they become stable slugs under the section's own id.
 *
 * DOM-free, so the tests render every section.
 */
import { blockMarkup } from "../../shared/blocks";
import { markdownToPages } from "../../shared/markdown";
import { escapeHtml } from "../../shared/richtext";
import type { DocChapter, DocSection } from "./types";

const DOC_HOST = "https://docs.noter.invalid/";

/** "Ctrl F inside it" → "ctrl-f-inside-it". */
export function slug(text: string): string {
  return (
    text
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "part"
  );
}

/** The element id of a section in the page: `doc-settings-appearance`. */
export function sectionDomId(chapterId: string, sectionId: string): string {
  return `doc-${chapterId}-${sectionId}`;
}

/** Every `doc:` link a body makes, for the tests. */
export function docLinksIn(markdown: string): string[] {
  return [...markdown.matchAll(/\]\(doc:([a-z0-9/-]+)\)/g)].map((match) => match[1]!);
}

/**
 * Renders a section body. `idPrefix` names its headings
 * (`<prefix>-<heading slug>`). Never throws: a body the reader cannot
 * take comes out as escaped text.
 */
export function renderDocMarkdown(markdown: string, idPrefix = "doc"): string {
  const source = markdown.replace(/\]\(doc:([a-z0-9/-]+)\)/g, (_all, link: string) => `](${DOC_HOST}${link})`);
  let html: string;
  try {
    const pages = markdownToPages(source, "");
    html = pages.flatMap((page) => page.blocks.map((block) => blockMarkup(block))).join("\n");
  } catch (error) {
    console.error("A documentation section could not be read", error);
    return `<pre>${escapeHtml(markdown)}</pre>`;
  }
  const used = new Set<string>();
  return html
    .replace(/<a href="https:\/\/docs\.noter\.invalid\/([a-z0-9/-]+)"/g, (_all, link: string) => `<a href="#doc/${link}" data-doc="${link}"`)
    .replace(/<(h[2-4]) id="[^"]*">([\s\S]*?)<\/\1>/g, (_all, tag: string, inner: string) => {
      let id = `${idPrefix}-${slug(inner.replace(/<[^>]*>/g, ""))}`;
      for (let n = 2; used.has(id); n++) id = `${id.replace(/-\d+$/, "")}-${n}`;
      used.add(id);
      return `<${tag} id="${id}">${inner}</${tag}>`;
    });
}

/** Markup to the words it shows, for the search. */
export function textOf(html: string): string {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

/** A section's full address, "chapter/section". */
export function sectionLink(chapter: DocChapter, section: DocSection): string {
  return `${chapter.id}/${section.id}`;
}

/** Whether a link names a chapter, or a section of one, that exists. */
export function resolveDocLink(chapters: DocChapter[], link: string): { chapter: DocChapter; section: DocSection | null } | null {
  const [chapterId, sectionId] = link.split("/", 2) as [string, string | undefined];
  const chapter = chapters.find((entry) => entry.id === chapterId);
  if (!chapter) return null;
  if (!sectionId) return { chapter, section: null };
  const section = chapter.sections.find((entry) => entry.id === sectionId);
  return section ? { chapter, section } : null;
}
