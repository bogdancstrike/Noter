/**
 * What surrounds a page's blocks on the sheet, besides its title:
 *
 *   - the breadcrumb: the directories and pages above it, each a link;
 *   - the properties (Obsidian's properties): typed fields — text,
 *     number, date, list, checkbox — edited in place, used by Bases;
 *   - at the foot, the backlinks: pages that link here, and pages that
 *     mention this page's title without linking it ("Link it" turns
 *     the mention into a link), in this note and in the others; then the
 *     pages related by content, with the words they share (the workspace
 *     index: shared/kbcontent.ts).
 *
 * Each edit is one undo step through `pages.setProperties` or `edit`.
 */
import { linkMention, backlinks, unlinkedMentions, wikiHref } from "../shared/links";
import { isIsoDate } from "../shared/dates";
import { coerce, displayValue, emptyValue, propertyKeys } from "../shared/properties";
import { ancestors, isFolder } from "../shared/pagetree";
import { PROPERTY_TYPES, PROPERTY_TYPE_LABEL, type DocPage, type PageProperty, type PropertyType } from "../shared/types";
import { iconSvg } from "../shared/icons";
import { h, menu, modal, toast, type MenuEntry } from "./dom";
import { goTo } from "./navigate";
import { activeNoteKey } from "./platform";
import { wirePick } from "./itemactions";
import { workspaceOccurrences, workspaceRelated } from "./workspace";
import { sameNote } from "../shared/itemref";
import type { WorkspaceOccurrence, WorkspaceRelated } from "../shared/types";
import { itemBacklinks, type ItemBacklink } from "../shared/workspaceindex";
import { reveal } from "./reveal";
import { edit, pages, state } from "./state";

const TYPE_ICON: Record<PropertyType, string> = {
  text: "lucide:type",
  number: "lucide:hash",
  date: "lucide:calendar",
  list: "lucide:list",
  checkbox: "lucide:square-check",
};

/* ------------------------------------------------------------------ *
 * Breadcrumb
 * ------------------------------------------------------------------ */

export function breadcrumb(page: DocPage): HTMLElement | null {
  const above = ancestors(state.doc.pages, page.id);
  if (!above.length) return null;
  const nav = h("nav.crumbs", { "aria-label": "Where this page is" });
  for (const entry of above) {
    nav.append(
      h(
        "button.crumbs__item",
        { onClick: () => pages.select(entry.id), title: isFolder(entry) ? entry.folderKind : "Page" },
        isFolder(entry) ? h("span.crumbs__kind", { text: entry.folderKind }) : null,
        entry.title || "Untitled",
      ),
      h("span.crumbs__sep", { text: "›", "aria-hidden": "true" }),
    );
  }
  nav.append(h("span.crumbs__here", { text: page.title || "Untitled", "aria-current": "page" }));
  return nav;
}

/* ------------------------------------------------------------------ *
 * Properties
 * ------------------------------------------------------------------ */

function save(page: DocPage, next: PageProperty[]): void {
  pages.setProperties(page.id, next);
}

/**
 * Asks for a property's name in a dialog of the app's own (a native
 * `window.prompt` blocks the page, and the desktop webview may not show
 * one at all). Enter or the button gives the trimmed name, never empty.
 */
export function askPropertyName(title: string, current: string, action: string, apply: (name: string) => void): void {
  modal(title, (close) => {
    const input = h("input", { type: "text", value: current, placeholder: "status, owner, due…", "aria-label": "Property name" }) as HTMLInputElement;
    const accept = () => {
      const name = input.value.trim();
      if (!name) return;
      close();
      apply(name);
    };
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        accept();
      }
    });
    setTimeout(() => input.select(), 20);
    return [
      h("div.modal__body", {}, h("div.field", {}, h("label", { text: "Property name" }), input)),
      h("div.modal__foot", {}, h("button.btn.btn--quiet", { text: "Cancel", onClick: close }), h("button.btn.btn--primary", { text: action, onClick: accept })),
    ];
  });
}

function valueEditor(page: DocPage, index: number, property: PageProperty): HTMLElement {
  const replace = (value: unknown) => {
    const next = page.properties.map((entry, at) => (at === index ? { ...entry, value: coerce(value, entry.type) } : entry));
    save(page, next);
  };
  const label = `Value of ${property.key}`;
  switch (property.type) {
    case "checkbox": {
      const box = h("input.props__check", { type: "checkbox", "aria-label": label }) as HTMLInputElement;
      box.checked = property.value === true;
      box.addEventListener("change", () => replace(box.checked));
      return box;
    }
    case "date": {
      const text = String(property.value ?? "");
      // A date field cannot show what is no date: that is shown as written, to be put right.
      const input = h("input.props__input", { type: text && !isIsoDate(text) ? "text" : "date", value: text, "aria-label": label }) as HTMLInputElement;
      input.addEventListener("change", () => replace(input.value));
      return input;
    }
    case "number": {
      const input = h("input.props__input", {
        type: "number",
        value: property.value === null ? "" : String(property.value),
        placeholder: "Empty",
        "aria-label": label,
      }) as HTMLInputElement;
      input.addEventListener("change", () => replace(input.value));
      return input;
    }
    case "list": {
      const items = Array.isArray(property.value) ? property.value : [];
      const box = h("div.props__list", {});
      items.forEach((item, at) =>
        box.appendChild(
          h(
            "span.props__chip",
            {},
            item,
            h("button.props__chip-x", {
              text: "×",
              title: `Remove ${item}`,
              "aria-label": `Remove ${item}`,
              onClick: () => replace(items.filter((_, other) => other !== at)),
            }),
          ),
        ),
      );
      const add = h("input.props__input.props__input--add", { type: "text", placeholder: items.length ? "Add" : "Empty — type and press Enter", "aria-label": label }) as HTMLInputElement;
      add.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === ",") {
          event.preventDefault();
          const value = add.value.trim();
          if (value) replace([...items, value]);
        } else if (event.key === "Backspace" && !add.value && items.length) {
          replace(items.slice(0, -1));
        }
      });
      box.appendChild(add);
      return box;
    }
    default: {
      const input = h("input.props__input", { type: "text", value: displayValue(property), placeholder: "Empty", "aria-label": label }) as HTMLInputElement;
      input.addEventListener("change", () => replace(input.value));
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") input.blur();
      });
      return input;
    }
  }
}

function keyMenu(anchor: HTMLElement, page: DocPage, index: number): void {
  const property = page.properties[index]!;
  const entries: MenuEntry[] = [
    { group: "Type" },
    ...PROPERTY_TYPES.map(
      (type): MenuEntry => ({
        label: PROPERTY_TYPE_LABEL[type],
        icon: iconSvg(TYPE_ICON[type], 14),
        className: property.type === type ? "on" : "",
        run: () =>
          save(
            page,
            page.properties.map((entry, at) => (at === index ? { ...entry, type, value: coerce(entry.value, type) } : entry)),
          ),
      }),
    ),
    { separator: true },
    {
      label: "Rename…",
      run: () =>
        askPropertyName("Rename the property", property.key, "Rename", (key) => {
          if (key !== property.key) save(page, page.properties.map((entry, at) => (at === index ? { ...entry, key } : entry)));
        }),
    },
    { label: "Remove", className: "danger", run: () => save(page, page.properties.filter((_, at) => at !== index)) },
  ];
  menu(anchor, entries);
}

function addProperty(anchor: HTMLElement, page: DocPage): void {
  const have = new Set(page.properties.map((property) => property.key));
  const known = propertyKeys(state.doc.pages).filter((entry) => !have.has(entry.key));
  const add = (key: string, type: PropertyType) => save(page, [...page.properties, { key, type, value: emptyValue(type) }]);
  menu(
    anchor,
    [
      ...(known.length ? [{ group: "Used in this note" } as MenuEntry] : []),
      ...known.slice(0, 12).map(
        (entry): MenuEntry => ({
          label: entry.key,
          icon: iconSvg(TYPE_ICON[entry.type], 14),
          hint: PROPERTY_TYPE_LABEL[entry.type],
          run: () => add(entry.key, entry.type),
        }),
      ),
      { group: "New property" },
      ...PROPERTY_TYPES.map(
        (type): MenuEntry => ({
          label: `${PROPERTY_TYPE_LABEL[type]}…`,
          icon: iconSvg(TYPE_ICON[type], 14),
          run: () =>
            askPropertyName(`New ${PROPERTY_TYPE_LABEL[type].toLowerCase()} property`, "", "Add", (key) => {
              if (!have.has(key)) add(key, type);
            }),
        }),
      ),
    ],
    { filter: true, placeholder: "Property name" },
  );
}

/** The properties panel; null when the page has none (the "+ Property" button lives in the meta line). */
export function propertiesPanel(page: DocPage): HTMLElement | null {
  if (!page.properties.length) return null;
  const table = h("div.props", { role: "table", "aria-label": "Properties" });
  page.properties.forEach((property, index) => {
    const key = h(
      "button.props__key",
      { title: "Type, rename or remove", onClick: (event: MouseEvent) => keyMenu(event.currentTarget as HTMLElement, page, index) },
      h("span.props__icon", { html: iconSvg(TYPE_ICON[property.type], 13), "aria-hidden": "true" }),
      h("span.props__name", { text: property.key }),
    );
    table.appendChild(h("div.props__row", { role: "row" }, key, h("div.props__value", {}, valueEditor(page, index, property))));
  });
  table.appendChild(
    h("button.props__add", { onClick: (event: MouseEvent) => addProperty(event.currentTarget as HTMLElement, page) }, h("span", { html: iconSvg("lucide:plus", 13) }), "Add property"),
  );
  return table;
}

/** A small button for the meta line: add the first property. */
export function addPropertyButton(page: DocPage): HTMLElement | null {
  if (page.properties.length) return null;
  return h(
    "button.sheet__meta-btn",
    {
      title: "Add a typed property (status, owner, date…) that Bases can filter and sort by",
      onClick: (event: MouseEvent) => addProperty(event.currentTarget as HTMLElement, page),
    },
    h("span", { html: iconSvg("lucide:plus", 12), "aria-hidden": "true" }),
    "Add property",
  );
}

/* ------------------------------------------------------------------ *
 * Backlinks and unlinked mentions
 * ------------------------------------------------------------------ */

function snippet(text: string): string {
  return text.length > 140 ? `${text.slice(0, 140)}…` : text;
}

/** Goes to a block of the note in front with `text` (the linked page's title) highlighted. */
function revealIn(pageId: string, blockId: string, text: string): void {
  void reveal({ kind: "block", note: activeNoteKey(), pageId, blockId }, text.trim() ? { highlight: text } : {});
}

/* Links from other notes: the workspace index (docs/PLATFORM.md, service 5), asked at most every few seconds per page. */
const REMOTE_FRESH_MS = 8000;
const remoteCache = new Map<string, { at: number; list: WorkspaceOccurrence[] }>();

function remoteRows(list: WorkspaceOccurrence[]): HTMLElement[] {
  if (!list.length) return [];
  return [
    h("h3.links__head", { text: `Linked from ${list.length} place${list.length === 1 ? "" : "s"} in other notes` }),
    ...list.slice(0, 50).map((entry) => {
      const row = h(
        "button.links__row",
        { title: `${entry.noteTitle} › ${entry.pageTitle} (Ctrl click to select it; right-click for more)` },
        h("span.links__page", { text: `${entry.noteTitle} › ${entry.pageTitle || "Untitled"}` }),
        h("span.links__text", { text: snippet(entry.snippet ? `${entry.snippet.before}${entry.snippet.match}${entry.snippet.after}` : entry.text) }),
      );
      // Reveal: the block (or the card, the task) that links here, with the link's text highlighted.
      const target = { kind: "block" as const, note: entry.note, pageId: entry.pageId, blockId: entry.blockId, ...(entry.item ? { item: entry.item } : {}) };
      wirePick(row, { kind: "page", note: entry.note, pageId: entry.pageId }, "backlinks", () => void reveal(target, entry.text.trim() ? { highlight: entry.text } : {}));
      return row;
    }),
  ];
}

/** Fills `holder` with the links to `page` from other notes, from the cache at once and from the index when stale. */
function fillRemote(holder: HTMLElement, page: DocPage, section: HTMLElement): void {
  const note = activeNoteKey();
  const key = `${note.path ?? note.noteId}|${page.id}`;
  const cached = remoteCache.get(key);
  const show = (list: WorkspaceOccurrence[]) => {
    holder.replaceChildren(...remoteRows(list));
    section.hidden = !section.querySelector(".links__row");
  };
  if (cached) show(cached.list);
  if (cached && Date.now() - cached.at < REMOTE_FRESH_MS) return;
  remoteCache.set(key, { at: Date.now(), list: cached?.list ?? [] });
  workspaceOccurrences({ note, pageId: page.id }, { limit: 200 })
    .then(({ occurrences }) => {
      const list = occurrences.filter((entry) => !sameNote(entry.note, note));
      remoteCache.set(key, { at: Date.now(), list });
      if (holder.isConnected) show(list);
    })
    .catch(() => {
      /* no index (the browser preview): links from this note only */
    });
}

/**
 * Rows for the cards, tasks, shapes and drawing elements of this note
 * that link here (a `[[link]]` or a plain @mention in a task's name):
 * each reveals the item itself, and picks like an explorer row.
 */
function itemRows(list: ItemBacklink[]): HTMLElement[] {
  return list.map((entry) => {
    const pageTitle = state.doc.pages.find((other) => other.id === entry.pageId)?.title || "Untitled";
    const row = h(
      "button.links__row",
      { title: `${entry.feature} on ${pageTitle} (Ctrl click to select it; right-click for more)`, dataset: { previewPage: entry.pageId } },
      h("span.links__page", { text: `${pageTitle} › ${entry.label || entry.feature}` }),
      h("span.links__text", { text: snippet(entry.kind === "mention" && !entry.text.startsWith("@") ? `@${entry.text}` : entry.text) }),
    );
    const ref = { kind: "block" as const, note: entry.note, pageId: entry.pageId, blockId: entry.blockId, item: entry.item };
    wirePick(row, ref, "backlinks", () => void reveal(ref, entry.text.trim() ? { highlight: entry.text } : {}));
    return row;
  });
}

/* What the page's title and words tie it to across the workspace: asked at most every few seconds per page. */
const contentCache = new Map<string, { at: number; data: WorkspaceRelated }>();

/** "Related pages": each with the key words it shares with this one; a click shows it. */
function relatedRows(data: WorkspaceRelated): HTMLElement[] {
  if (!data.related.length) return [];
  const here = activeNoteKey();
  return [
    h("h3.links__head", { text: `Related pages (${data.related.length})` }),
    ...data.related.map((entry) => {
      const name = sameNote(entry.note, here) ? entry.title || "Untitled" : `${entry.noteTitle} › ${entry.title || "Untitled"}`;
      const row = h(
        "button.links__row.links__row--related",
        { title: `${name}: ${Math.round(entry.score * 100)}% alike by the words they share (Ctrl click to select it; right-click for more)` },
        h("span.links__page", { text: name }),
        h("span.links__text", { text: entry.terms.length ? `Shares: ${entry.terms.join(", ")}` : "" }),
      );
      const ref = { kind: "page" as const, note: entry.note, pageId: entry.pageId };
      wirePick(row, ref, "backlinks", () => void reveal(ref));
      return row;
    }),
  ];
}

/**
 * Links a mention of `page` in another note: that note comes to the
 * front at the mention, which becomes a `[[Note#Page]]` link (one undo
 * step there).
 */
async function linkRemote(entry: WorkspaceOccurrence, page: DocPage, noteTitle: string): Promise<void> {
  const shown = await reveal({ kind: "block", note: entry.note, pageId: entry.pageId, blockId: entry.blockId }, entry.text.trim() ? { highlight: entry.text } : {});
  if (!shown) return;
  let linked = false;
  edit((doc) => {
    const block = doc.pages.find((other) => other.id === entry.pageId)?.blocks.find((other) => other.id === entry.blockId);
    if (block) linked = linkMention(block, page, wikiHref(noteTitle, page.title));
  }, "doc");
  if (!linked) toast(`That mention of ${page.title} cannot be made a link in place; select it and press Ctrl K.`, "info");
}

/** Rows for the places in other notes that name the page's title without a link, each with Link it. */
function remoteMentionRows(list: WorkspaceOccurrence[], page: DocPage): HTMLElement[] {
  const noteTitle = state.doc.title?.trim() || activeNoteKey().path?.replace(/^.*[\\/]/, "").replace(/\.[^.]*(\.html)?$/, "") || "Untitled note";
  return list.map((entry) =>
    h(
      "div.links__row.links__row--mention.links__row--remote",
      {},
      h(
        "button.links__go",
        { onClick: () => void reveal({ kind: "block", note: entry.note, pageId: entry.pageId, blockId: entry.blockId }, entry.text.trim() ? { highlight: entry.text } : {}) },
        h("span.links__page", { text: `${entry.noteTitle} › ${entry.pageTitle || "Untitled"}` }),
        h("span.links__text", { text: snippet(entry.snippet ? `${entry.snippet.before}${entry.snippet.match}${entry.snippet.after}` : entry.text) }),
      ),
      entry.blockId
        ? h("button.btn.btn--small", {
            text: "Link it",
            title: `Open ${entry.noteTitle} there and turn this mention into a link to ${page.title}`,
            onClick: () => void linkRemote(entry, page, noteTitle),
          })
        : null,
    ),
  );
}

/**
 * Fills the content holders from the workspace index: the unlinked
 * mentions in other notes join the "Unlinked mentions" group (made when
 * this note has none), and "Related pages" goes at the end.
 */
function fillContent(related: HTMLElement, page: DocPage, section: HTMLElement): void {
  const note = activeNoteKey();
  const key = `${note.path ?? note.noteId}|${page.id}`;
  const cached = contentCache.get(key);
  const local = section.querySelectorAll("details.links__more .links__row:not(.links__row--remote)").length;
  const show = (data: WorkspaceRelated) => {
    related.replaceChildren(...relatedRows(data));
    let details = section.querySelector<HTMLDetailsElement>("details.links__more");
    details?.querySelectorAll(".links__row--remote").forEach((row) => row.remove());
    const remote = data.mentions.filter((entry) => !sameNote(entry.note, note));
    if (remote.length && !details) {
      details = h("details.links__more", {}, h("summary.links__head", {})) as HTMLDetailsElement;
      section.insertBefore(details, related);
    }
    if (details) {
      details.append(...remoteMentionRows(remote, page));
      const total = local + remote.length;
      details.querySelector("summary")!.textContent = `Unlinked mentions (${total}${data.truncated ? "+" : ""})`;
    }
    section.hidden = !section.querySelector(".links__row");
  };
  if (cached) show(cached.data);
  if (cached && Date.now() - cached.at < REMOTE_FRESH_MS) return;
  const empty: WorkspaceRelated = { related: [], mentions: [], truncated: false };
  contentCache.set(key, { at: Date.now(), data: cached?.data ?? empty });
  workspaceRelated({ target: { note, pageId: page.id }, limit: 100 })
    .then((data) => {
      contentCache.set(key, { at: Date.now(), data });
      if (related.isConnected) show(data);
    })
    .catch(() => {
      /* no index (the browser preview): this note's own mentions only */
    });
}

export function linksPanel(page: DocPage): HTMLElement | null {
  // Cards, tasks and shapes that link here get their own rows (they reveal the item), so their blocks are not listed twice.
  const items = itemBacklinks(state.doc, activeNoteKey(), page.id);
  const itemBlocks = new Set(items.map((entry) => entry.blockId));
  const linked = backlinks(state.doc, page.id).filter((entry) => !itemBlocks.has(entry.block.id));
  // A board or plan whose item links here is a link, not an unlinked mention of the title.
  const mentions = unlinkedMentions(state.doc, page.id).filter((entry) => !itemBlocks.has(entry.block.id));
  const section = h("section.links", { "aria-label": "Links to this page" });
  const remote = h("div.links__remote");
  const related = h("div.links__related");
  if (!linked.length && !mentions.length && !items.length) {
    // Only what the index finds (links from other notes, mentions there, related pages): shown once it answers.
    section.hidden = true;
    section.append(remote, related);
    fillRemote(remote, page, section);
    fillContent(related, page, section);
    return section;
  }
  const places = linked.length + items.length;
  if (places) {
    section.append(
      h("h3.links__head", { text: `Linked from ${places} place${places === 1 ? "" : "s"}` }),
      ...linked.map((entry) =>
        h(
          "button.links__row",
          // Ctrl + hover previews the page (hoverpreview.ts).
          // Reveal: the block that links here, with the link's text highlighted.
          { onClick: () => revealIn(entry.page.id, entry.block.id, page.title), dataset: { previewPage: entry.page.id } },
          h("span.links__page", { text: entry.page.title || "Untitled" }),
          h("span.links__text", { text: snippet(entry.text) }),
        ),
      ),
      ...itemRows(items),
    );
  }
  if (mentions.length) {
    const details = h("details.links__more", {});
    details.append(
      h("summary.links__head", { text: `Unlinked mentions (${mentions.length})` }),
      ...mentions.map((entry) =>
        h(
          "div.links__row.links__row--mention",
          {},
          h(
            "button.links__go",
            { onClick: () => revealIn(entry.page.id, entry.block.id, page.title), dataset: { previewPage: entry.page.id } },
            h("span.links__page", { text: entry.page.title || "Untitled" }),
            h("span.links__text", { text: snippet(entry.text) }),
          ),
          entry.linkable
            ? h("button.btn.btn--small", {
                text: "Link it",
                title: `Turn this mention into a link to ${page.title}`,
                onClick: () =>
                  edit((doc) => {
                    const block = doc.pages.find((other) => other.id === entry.page.id)?.blocks.find((other) => other.id === entry.block.id);
                    if (block) linkMention(block, page);
                  }, "doc"),
              })
            : null,
        ),
      ),
    );
    section.appendChild(details);
  }
  section.insertBefore(remote, section.querySelector("details.links__more"));
  section.append(related);
  fillRemote(remote, page, section);
  fillContent(related, page, section);
  return section;
}
