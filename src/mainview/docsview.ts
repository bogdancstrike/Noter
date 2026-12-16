/**
 * Documentation (the menu bar's Documentation item, F1): the whole app's
 * guide as a page of its own in the document area, like Settings.
 *
 *   contents   a nav landmark on the left: chapters that fold, their
 *              sections, and a search box that narrows them to the
 *              sections holding every word typed, matches marked
 *   article    one chapter at a time in a readable column, each section
 *              under an id (`doc-<chapter>-<section>`), Prev / Next at
 *              the foot
 *
 * `openDocs("settings/appearance")` opens straight at a section, which
 * is how Settings' "Docs" buttons link here. Opening it closes Settings
 * (through `hooks.beforeOpen`), and index.ts closes it when Settings
 * opens; a sidebar click, Esc or Close goes back to the note. Ctrl F
 * while it is open goes to its own search box.
 *
 * The words are in docs/content/ (Markdown, rendered by docs/render.ts
 * through the app's own Markdown reader and printer, sanitised on the
 * way). A few parts are drawn from the app's own data each time, so they
 * cannot go stale: the shortcut list (index.ts's SHORTCUTS, through
 * `hooks.shortcuts`), the templates, the plugins and the code languages.
 * Styles: docs.css, theme variables only.
 */
import { codeTokenCss } from "../shared/codehighlight";
import { languages } from "../shared/codelangs";
import { iconSvg } from "../shared/icons";
import { allTemplates, TEMPLATE_CATEGORIES } from "../shared/notetemplates";
import { escapeHtml } from "../shared/richtext";
import { registerCommand } from "./commands";
import { CHAPTERS } from "./docs/content/index";
import { renderDocMarkdown, resolveDocLink, sectionDomId, textOf } from "./docs/render";
import type { DocChapter, DocGenerated, DocSection } from "./docs/types";
import { clear, h, toast } from "./dom";
import { installedPlugins } from "./plugins/host";
import { uiIcon } from "./uiicons";

/** One group of the shortcut list, as index.ts keeps it. */
export interface ShortcutGroup {
  group: string;
  rows: [string, string][];
  planner?: boolean;
}

/** What the shell fills in: things this page shows or closes but does not own. */
export interface DocsHooks {
  /** The app's shortcut list (index.ts's SHORTCUTS). */
  shortcuts: () => ShortcutGroup[];
  /** Called before the page opens: Settings closes. */
  beforeOpen?: () => void;
  /** The page opened or closed (the menu bar shows which). */
  changed?: () => void;
}

let hooks: DocsHooks = { shortcuts: () => [] };

export function setDocsHooks(next: DocsHooks): void {
  hooks = next;
}

/* ------------------------------------------------------------------ *
 * Generated parts
 * ------------------------------------------------------------------ */

function table(head: string[], rows: string[][]): string {
  return (
    `<div class="noter-table noter-table--grid"><table><thead><tr>${head.map((cell) => `<th>${escapeHtml(cell)}</th>`).join("")}</tr></thead>` +
    `<tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`
  );
}

function shortcutsHtml(): string {
  const groups = hooks.shortcuts();
  const ordered = [...groups.filter((group) => !group.planner), ...groups.filter((group) => group.planner)];
  if (!ordered.length) return "<p>The shortcut list is not available.</p>";
  return ordered
    .map(
      (group) =>
        `<h3 id="doc-keyboard-all-${escapeHtml(group.group.toLowerCase().replace(/[^a-z0-9]+/g, "-"))}">${escapeHtml(group.group)}</h3>` +
        table(
          ["Keys", "Does"],
          group.rows.map(([keys, what]) => [`<kbd>${escapeHtml(keys)}</kbd>`, escapeHtml(what)]),
        ),
    )
    .join("");
}

function templatesHtml(): string {
  return TEMPLATE_CATEGORIES.map((category) => {
    const list = allTemplates().filter((template) => template.category === category);
    if (!list.length) return "";
    return (
      `<h3>${escapeHtml(category)}</h3>` +
      table(
        ["Template", "What it is"],
        list.map((template) => [`<b>${escapeHtml(template.name)}</b>`, escapeHtml(template.description)]),
      )
    );
  }).join("");
}

function pluginsHtml(): string {
  const records = installedPlugins();
  if (!records.length) return "<p>No plugins are loaded yet.</p>";
  return table(
    ["Plugin", "From", "What it does", "On"],
    records.map((record) => [
      `<b>${escapeHtml(record.plugin?.name ?? record.id)}</b>`,
      record.origin === "builtin" ? "Built in" : "Yours",
      escapeHtml(record.error ? `Failed: ${record.error}` : record.plugin?.description ?? ""),
      record.active ? "Yes" : "No",
    ]),
  );
}

function languagesHtml(): string {
  const all = languages();
  return `<p>${all.map((language) => `<code>${escapeHtml(language.label)}</code>`).join(", ")}.</p><p>${all.length} languages, plugins' included.</p>`;
}

/** The window, drawn small, with numbered parts and a key. */
function windowHtml(): string {
  const tag = (n: number) => `<span class="docs-win__n" aria-hidden="true">${n}</span>`;
  const parts: [string, string][] = [
    ["Title bar", "The menus (File, Edit, Insert, Project, View), Documentation, Settings, the note's name and the window buttons."],
    ["Tabs", "One per open note, shown when two or more are open."],
    ["Sidebar", "Pages (this note's tree) and Files (the vault folder). Ctrl \\ hides it."],
    ["Document area", "The page: breadcrumb, title, properties, blocks, backlinks. Split view divides it into panes."],
    ["Status bar", "Where the note is saved, and the count of pages, words and diagrams."],
  ];
  return (
    `<figure class="docs-win" role="img" aria-label="A sketch of the Noter window, its five parts numbered as in the list below">` +
    `<div class="docs-win__bar">${tag(1)}<span>File</span><span>Edit</span><span>Insert</span><span>Project</span><span>View</span><span>Documentation</span><span>Settings</span><span class="docs-win__title">My note</span></div>` +
    `<div class="docs-win__tabs">${tag(2)}<span class="is-on">My note</span><span>Plan</span><span>+</span></div>` +
    `<div class="docs-win__main"><div class="docs-win__side">${tag(3)}<div class="docs-win__sidetabs"><span class="is-on">Pages</span><span>Files</span></div>` +
    `<div class="docs-win__row">▾ Project</div><div class="docs-win__row docs-win__row--in">▸ Module</div><div class="docs-win__row docs-win__row--in is-on">Page</div></div>` +
    `<div class="docs-win__doc">${tag(4)}<div class="docs-win__crumb">Project › Module</div><div class="docs-win__h">Page</div>` +
    `<div class="docs-win__props">status · owner · date</div><div class="docs-win__line"></div><div class="docs-win__line docs-win__line--short"></div><div class="docs-win__add">+ Add a block</div></div></div>` +
    `<div class="docs-win__status">${tag(5)}<span>~/Noter/my-note.noter.html</span><span>3 pages · 420 words</span></div>` +
    `</figure>` +
    `<ol class="docs-win__key">${parts.map(([name, what]) => `<li><b>${escapeHtml(name)}</b>: ${escapeHtml(what)}</li>`).join("")}</ol>`
  );
}

const GENERATORS: Record<DocGenerated, () => string> = {
  shortcuts: shortcutsHtml,
  templates: templatesHtml,
  plugins: pluginsHtml,
  languages: languagesHtml,
  window: windowHtml,
};

/* ------------------------------------------------------------------ *
 * Rendering and search
 * ------------------------------------------------------------------ */

/** Rendered bodies (the Markdown part never changes while the app runs). */
const rendered = new Map<string, string>();

function sectionHtml(chapter: DocChapter, section: DocSection): string {
  const key = `${chapter.id}/${section.id}`;
  let html = rendered.get(key);
  if (html === undefined) {
    html = renderDocMarkdown(section.body, sectionDomId(chapter.id, section.id));
    rendered.set(key, html);
  }
  if (section.generated) {
    try {
      html += GENERATORS[section.generated]();
    } catch (error) {
      console.error("A generated documentation part failed", error);
    }
  }
  return html;
}

/** The words a section is searched by: its title, its chapter's and its body. */
function sectionText(chapter: DocChapter, section: DocSection): string {
  return `${chapter.title} ${section.title} ${textOf(sectionHtml(chapter, section))}`.toLowerCase();
}

function terms(query: string): string[] {
  return query.toLowerCase().split(/\s+/).filter(Boolean);
}

interface Hit {
  chapter: DocChapter;
  section: DocSection;
}

function searchDocs(query: string): Hit[] {
  const words = terms(query);
  if (!words.length) return [];
  const hits: Hit[] = [];
  for (const chapter of CHAPTERS) {
    for (const section of chapter.sections) {
      const text = sectionText(chapter, section);
      if (words.every((word) => text.includes(word))) hits.push({ chapter, section });
    }
  }
  return hits;
}

/** Wraps every occurrence of the words in the element's text in <mark>. */
function markWords(root: HTMLElement, words: string[]): void {
  if (!words.length) return;
  const pattern = new RegExp(words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "gi");
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    if (node.parentElement?.closest("mark, script, style")) continue;
    pattern.lastIndex = 0;
    if (pattern.test(node.data)) nodes.push(node);
  }
  for (const node of nodes) {
    const parts = document.createDocumentFragment();
    let last = 0;
    pattern.lastIndex = 0;
    for (const match of node.data.matchAll(pattern)) {
      const at = match.index ?? 0;
      if (at > last) parts.append(node.data.slice(last, at));
      parts.append(h("mark.docs__hit", { text: match[0] }));
      last = at + match[0].length;
    }
    if (last < node.data.length) parts.append(node.data.slice(last));
    node.replaceWith(parts);
  }
}

/* ------------------------------------------------------------------ *
 * The page
 * ------------------------------------------------------------------ */

let page: HTMLElement | null = null;
let current: { chapter: string; section: string | null } = { chapter: CHAPTERS[0]!.id, section: null };
let query = "";
const expanded = new Set<string>([CHAPTERS[0]!.id]);
let tokenStyle: HTMLStyleElement | null = null;

let searchInput: HTMLInputElement | null = null;
let toc: HTMLElement | null = null;
let article: HTMLElement | null = null;

export function docsOpen(): boolean {
  return page !== null;
}

/** Closes the documentation, back to the note. */
export function closeDocs(): void {
  if (!page) return;
  page.remove();
  page = null;
  searchInput = toc = article = null;
  document.removeEventListener("keydown", onKey, true);
  document.body.classList.remove("docs-open");
  hooks.changed?.();
}

function onKey(event: KeyboardEvent): void {
  if (!page) return;
  // A dialog or menu on top answers first.
  if (document.querySelector("#modal-root .backdrop, .pop")) return;
  const mod = event.ctrlKey || event.metaKey;
  if (mod && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "f") {
    event.preventDefault();
    event.stopPropagation();
    searchInput?.focus();
    searchInput?.select();
    return;
  }
  if (event.key !== "Escape") return;
  event.preventDefault();
  event.stopPropagation();
  if (document.activeElement === searchInput && query) {
    setQuery("");
    return;
  }
  closeDocs();
}

function setQuery(next: string): void {
  query = next;
  if (searchInput && searchInput.value !== next) searchInput.value = next;
  paintToc();
  paintArticle(false);
}

function go(chapterId: string, sectionId: string | null, focus = false): void {
  current = { chapter: chapterId, section: sectionId };
  expanded.add(chapterId);
  paintToc();
  paintArticle(true, focus);
}

/** A word list with the matches marked, for the contents. */
function markedTitle(text: string): HTMLElement {
  const span = h("span", { text });
  if (query) markWords(span, terms(query));
  return span;
}

function paintToc(): void {
  if (!toc) return;
  clear(toc);
  const hits = query ? searchDocs(query) : null;
  if (hits) {
    toc.appendChild(
      h("p.docs__count", { "aria-live": "polite", text: hits.length ? `${hits.length} section${hits.length === 1 ? "" : "s"} found` : "Nothing found. Try fewer or other words." }),
    );
  }
  const list = h("ul.docs__chapters", {});
  for (const chapter of CHAPTERS) {
    const sections = hits ? hits.filter((hit) => hit.chapter === chapter).map((hit) => hit.section) : chapter.sections;
    if (hits && !sections.length) continue;
    const open = !!hits || expanded.has(chapter.id);
    const isCurrent = chapter.id === current.chapter;
    const listId = `docs-toc-${chapter.id}`;
    const item = h(
      "li.docs__chapter",
      { class: isCurrent ? "is-current" : "" },
      h(
        "div.docs__chapter-head",
        {},
        h("button.docs__fold", {
          "aria-expanded": open ? "true" : "false",
          "aria-controls": listId,
          "aria-label": `${open ? "Fold" : "Unfold"} ${chapter.title}`,
          html: uiIcon(open ? "chevron-down" : "chevron-right", 14),
          onClick: () => {
            if (expanded.has(chapter.id)) expanded.delete(chapter.id);
            else expanded.add(chapter.id);
            paintToc();
          },
        }),
        h(
          "a.docs__chapter-link",
          {
            href: `#doc/${chapter.id}`,
            "aria-current": isCurrent && !current.section ? "page" : null,
            onClick: (event: MouseEvent) => {
              event.preventDefault();
              go(chapter.id, null, true);
            },
          },
          h("span.docs__chapter-icon", { html: iconSvg(chapter.icon, 15), "aria-hidden": "true" }),
          markedTitle(chapter.title),
        ),
      ),
    );
    if (open) {
      item.appendChild(
        h(
          "ul.docs__sections",
          { id: listId },
          ...sections.map((section) =>
            h(
              "li",
              {},
              h(
                "a.docs__section-link",
                {
                  href: `#doc/${chapter.id}/${section.id}`,
                  dataset: { link: `${chapter.id}/${section.id}` },
                  class: isCurrent && current.section === section.id ? "is-current" : "",
                  "aria-current": isCurrent && current.section === section.id ? "location" : null,
                  onClick: (event: MouseEvent) => {
                    event.preventDefault();
                    go(chapter.id, section.id, true);
                  },
                },
                markedTitle(section.title),
              ),
            ),
          ),
        ),
      );
    }
    list.appendChild(item);
  }
  toc.appendChild(list);
}

function chapterNav(at: number): HTMLElement {
  const prev = CHAPTERS[at - 1];
  const next = CHAPTERS[at + 1];
  const link = (chapter: DocChapter, label: string, className: string) =>
    h(
      `a.docs__pager-link.${className}`,
      {
        href: `#doc/${chapter.id}`,
        onClick: (event: MouseEvent) => {
          event.preventDefault();
          go(chapter.id, null, true);
        },
      },
      h("span.docs__pager-label", { text: label }),
      h("span.docs__pager-title", { text: chapter.title }),
    );
  return h(
    "nav.docs__pager",
    { "aria-label": "Chapters" },
    prev ? link(prev, "‹ Previous", "docs__pager-link--prev") : h("span"),
    next ? link(next, "Next ›", "docs__pager-link--next") : h("span"),
  );
}

function paintArticle(scroll: boolean, focus = false): void {
  if (!article) return;
  const at = Math.max(0, CHAPTERS.findIndex((chapter) => chapter.id === current.chapter));
  const chapter = CHAPTERS[at]!;
  const keep = article.scrollTop;
  clear(article);
  const column = h("div.docs__column", {});
  column.appendChild(
    h(
      "header.docs__head",
      {},
      h("div.docs__kicker", { text: `Chapter ${at + 1} of ${CHAPTERS.length}` }),
      h("h1.docs__title", { id: `doc-${chapter.id}`, tabindex: "-1", text: chapter.title }),
      h("p.docs__summary", { text: chapter.summary }),
    ),
  );
  for (const section of chapter.sections) {
    const id = sectionDomId(chapter.id, section.id);
    column.appendChild(
      h(
        "section.docs__section",
        { id, "aria-labelledby": `${id}-title`, dataset: { section: section.id } },
        h("h2.docs__section-title", { id: `${id}-title`, tabindex: "-1" }, h("a.docs__anchor", { href: `#doc/${chapter.id}/${section.id}`, dataset: { doc: `${chapter.id}/${section.id}` }, "aria-hidden": "true", tabindex: "-1", text: "#" }), section.title),
        h("div.docs__body", { html: sectionHtml(chapter, section) }),
      ),
    );
  }
  column.appendChild(chapterNav(at));
  article.appendChild(column);
  if (query) markWords(column, terms(query));

  if (!scroll) {
    article.scrollTop = keep;
    return;
  }
  requestAnimationFrame(() => {
    if (!article) return;
    const target = current.section ? article.querySelector<HTMLElement>(`#${sectionDomId(chapter.id, current.section)}`) : null;
    if (target) target.scrollIntoView({ block: "start" });
    else article.scrollTop = 0;
    if (focus) {
      const heading = target?.querySelector<HTMLElement>("h2") ?? article.querySelector<HTMLElement>("h1");
      heading?.focus({ preventScroll: true });
    }
  });
}

/** Keeps the contents' current section in step with the scrolling. */
function followScroll(): void {
  if (!article || !toc) return;
  const top = article.getBoundingClientRect().top + 90;
  let id: string | null = null;
  for (const section of article.querySelectorAll<HTMLElement>(".docs__section")) {
    if (section.getBoundingClientRect().top <= top) id = section.dataset.section ?? null;
    else break;
  }
  if (id === current.section) return;
  current.section = id;
  for (const link of toc.querySelectorAll<HTMLElement>(".docs__section-link")) {
    const on = link.dataset.link === `${current.chapter}/${id}`;
    link.classList.toggle("is-current", on);
    if (on) link.setAttribute("aria-current", "location");
    else link.removeAttribute("aria-current");
  }
}

/** Links inside the article: to a section here, to the web (copied, never followed), or anchors. */
function onArticleClick(event: MouseEvent): void {
  const anchor = (event.target as HTMLElement).closest("a");
  if (!anchor || anchor.closest(".docs__pager")) return;
  const link = anchor.dataset.doc;
  const href = anchor.getAttribute("href") ?? "";
  event.preventDefault();
  if (link) {
    const found = resolveDocLink(CHAPTERS, link);
    if (found) go(found.chapter.id, found.section?.id ?? null, true);
    return;
  }
  if (/^https?:/i.test(href)) {
    void navigator.clipboard
      .writeText(href)
      .then(() => toast(`Link copied: ${href}`, "ok"))
      .catch(() => toast(href));
  }
}

/**
 * Opens the documentation, at a chapter or a section ("settings" or
 * "settings/appearance"); with no link, where it was last left.
 */
export function openDocs(link?: string): void {
  if (link) {
    const found = resolveDocLink(CHAPTERS, link);
    if (found) current = { chapter: found.chapter.id, section: found.section?.id ?? null };
    else console.warn(`No documentation section "${link}"`);
    expanded.add(current.chapter);
  }
  if (page) {
    go(current.chapter, current.section, true);
    return;
  }
  hooks.beforeOpen?.();
  if (!tokenStyle) {
    tokenStyle = document.createElement("style");
    tokenStyle.textContent = codeTokenCss(".docs__body pre");
    document.head.appendChild(tokenStyle);
  }

  searchInput = h("input.docs__search", {
    type: "search",
    placeholder: "Search the documentation",
    "aria-label": "Search the documentation",
    value: query,
    spellcheck: "false",
  }) as HTMLInputElement;
  searchInput.addEventListener("input", () => setQuery(searchInput!.value));
  searchInput.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown" || event.key === "Enter") {
      const first = toc?.querySelector<HTMLElement>(".docs__section-link");
      if (first && (event.key === "ArrowDown" || query)) {
        event.preventDefault();
        if (event.key === "Enter") first.click();
        else first.focus();
      }
    }
  });
  toc = h("div.docs__toc-list", {});
  article = h("article.docs__article", { tabindex: "-1", "aria-label": "Documentation" });
  article.addEventListener("click", onArticleClick);
  article.addEventListener("scroll", followScroll, { passive: true });

  page = h(
    "section#docs-page",
    { role: "region", "aria-label": "Documentation" },
    h(
      "header.setp__bar",
      {},
      h("span.setp__icon", { html: iconSvg("lucide:book-open", 16), "aria-hidden": "true" }),
      h("h1.setp__title", { text: "Documentation" }),
      h("span.set__saved", { text: "Everything Noter does, and where to find it." }),
      h("span.spacer"),
      h("button.btn", { text: "Close", title: "Back to the note (Esc)", onClick: closeDocs }),
    ),
    h(
      "div.docs",
      {},
      h(
        "nav.docs__toc",
        { "aria-label": "Documentation contents" },
        h("div.docs__search-wrap", {}, h("span.docs__search-icon", { html: iconSvg("lucide:search", 14), "aria-hidden": "true" }), searchInput),
        toc,
      ),
      article,
    ),
  );
  // In the layout grid, in the document's place, as Settings is.
  (document.getElementById("body") ?? document.body).appendChild(page);
  document.body.classList.add("docs-open");
  document.addEventListener("keydown", onKey, true);
  paintToc();
  paintArticle(true, !!link);
  hooks.changed?.();
  if (!link) requestAnimationFrame(() => searchInput?.focus());
}

/** "Documentation: <chapter>" in the command palette, one per chapter. */
export function registerDocsCommands(): void {
  const icon = iconSvg("lucide:book-open", 16);
  registerCommand({ id: "docs.open", category: "Documentation", title: "Open", shortcut: "F1", icon, keywords: "help manual guide", run: () => openDocs() });
  for (const chapter of CHAPTERS) {
    registerCommand({
      id: `docs.${chapter.id}`,
      category: "Documentation",
      title: chapter.title,
      icon,
      keywords: `help manual guide ${chapter.summary}`,
      run: () => openDocs(chapter.id),
    });
  }
}
