/**
 * Link-safe rename: the edits that keep every link pointing at a page
 * or a file when it is renamed or moved (docs/SEARCH.md, "Rename with
 * links"). DOM-free and pure; the view plans its open notes with these,
 * the shims the notes on disk the Rust back end sends, and the edits go through the same
 * apply (and undo) as Replace across notes (`replaceplan.ts` shapes).
 *
 * A page renamed (`planPageRename`)
 * --------------------------------
 * - Links by title are rewritten: `[[Old]]` → `[[New]]`, the alias of
 *   `[[Old|alias]]` kept, `[[Old#Heading]]` → `[[New#Heading]]`,
 *   `[[Note#Old]]` → `[[Note#New]]` (Note being the page's note), and
 *   the same in pending links (`<a href="#wiki:Old">`). Titles compare
 *   case-insensitively, as the workspace resolves them. In another note,
 *   `[[Old]]` means that note's own page called Old when it has one, so
 *   it is left alone there.
 * - Links by id (`#pg…`, `file:…#pg…`) need no change, but their label
 *   is updated when it read the old title exactly (`@Old` for a mention).
 * - A plain `@Old` typed in a card title, a task name, a shape label or a
 *   drawing's text (the index reads it as a link: `mentionPrefixes`)
 *   becomes `@New`, unless it names a longer title (`@Old notes`, when a
 *   page is called that) or, in another note, that note's own page Old.
 *
 * Files moved or renamed (`planFileMoves`, `planFileMove`)
 * --------------------------------------------------------
 * - `file:` links, relative links (`x.noter.html`, `../a/x.md`, and
 *   Markdown `[label](x.md)`) and absolute paths to a moved file (or to
 *   anything under a moved folder) are pointed at the new place.
 * - A moved note's own relative links are re-anchored from its new folder.
 * - When a file's name changes, `[[OldName]]` / `[[OldName#Page]]` become
 *   `[[NewName…]]`.
 * - The moved note's edit names its new path: apply it after the move.
 */
import { decodeEntities, escapeHtml } from "./encode";
import type { NoteKey } from "./itemref";
import { sameNote } from "./itemref";
import { applyInHtml, htmlText, type HtmlMatch } from "./replace";
import type { FieldChange, FieldPath, LinkChange, NoteEdit } from "./replaceplan";
import { plainText } from "./richtext";
import type { NoterDoc } from "./types";
import { itemNoun } from "./blockitems";
import { fileUrlPath, isRooted, pathOfFileUrl } from "./paths";
import { mentionPrefixes } from "./workspaceindex";

/** One note to plan over: a document (open, or read from a `.noter.html`) or a Markdown file's raw text. */
export interface RenameSource {
  note: NoteKey;
  path: string | null;
  mtime?: number;
  title: string;
  doc?: NoterDoc;
  markdown?: string;
}

export interface PageTargetRef {
  note: NoteKey;
  pageId: string;
  /** The note's title (`[[Note#Page]]` names it), and its file stem is tried too. */
  noteTitle?: string;
  /** Whether it is the first page of its title in its note (a second one no `[[Title]]` leads to); for a note not among the entries. */
  first?: boolean;
  /** What the whole vault says of the title, where the entries are a part of it. */
  vault?: TitleInVault;
}

/** Where `[[Title]]` leads in the vault, seen from a note without a page of that title. */
export interface TitleInVault {
  /** The first page of that title is the one renamed. */
  pageFirst: boolean;
  /** Another note has the title for its name: `[[Title]]` is that note. */
  noteNamed: boolean;
}

/* ------------------------------------------------------------------ *
 * Paths (no path module here: posix-style, forward slashes)
 * ------------------------------------------------------------------ */

function norm(path: string): string {
  return path.replace(/\\/g, "/");
}

export function dirOf(path: string): string {
  const clean = norm(path);
  const at = clean.lastIndexOf("/");
  return at <= 0 ? (at === 0 ? "/" : ".") : clean.slice(0, at);
}

export function baseOf(path: string): string {
  return norm(path).replace(/^.*\//, "");
}

/** A note file's name without its extension. */
export function stemOf(path: string): string {
  return baseOf(path).replace(/\.(noter\.html|noter\.json|md|markdown|canvas)$/i, "");
}

/** Joins and normalises (`.` and `..`). */
export function joinPath(folder: string, relative: string): string {
  const rel = norm(relative);
  const parts = (isRooted(rel) ? rel : `${norm(folder)}/${rel}`).split("/");
  const out: string[] = [];
  for (const part of parts) {
    if (part === "..") {
      if (out.length > 1 || (out.length === 1 && out[0] !== "")) out.pop();
    } else if (part !== "." && (part !== "" || out.length === 0)) out.push(part);
  }
  return out.join("/") || "/";
}

/** The relative path from a folder to a file. */
export function relativePath(fromDir: string, to: string): string {
  const from = norm(fromDir).split("/").filter(Boolean);
  const target = norm(to).split("/").filter(Boolean);
  let common = 0;
  while (common < from.length && common < target.length - 1 && from[common] === target[common]) common += 1;
  const ups = from.length - common;
  const rest = target.slice(common);
  return [...Array(ups).fill(".."), ...rest].join("/") || ".";
}

const NOTE_FILE = /\.(noter\.html|noter\.json|md|markdown)$/i;

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** An address with an encoded character in it. */
const ENCODED = /%[0-9a-f]{2}/i;

/** A path as a link writes it: encoded where the old address was, or where it holds what an address ends its path at. */
function linkPath(path: string, encoded: boolean): string {
  return encoded || /[#?%]/.test(path) ? encodeURI(path).replace(/[#?]/g, (char) => encodeURIComponent(char)) : path;
}

const lower = (text: string) => text.trim().toLowerCase();

/* ------------------------------------------------------------------ *
 * Walking a note's stored strings
 * ------------------------------------------------------------------ */

/** Keys whose strings hold a person's words or links (as in `search.ts`). */
const TEXT_KEYS = new Set(["html", "text", "label", "name", "title", "caption", "value", "cite", "note", "description"]);

interface StoredString {
  pageId: string;
  blockId: string;
  path: FieldPath;
  value: string;
  /** In a board, plan, diagram or drawing: a plain `@Title` there is a link. */
  inItem: boolean;
}

/** Every string a block keeps words in, with its path. */
function storedStrings(doc: NoterDoc, wanted: (value: string) => boolean): StoredString[] {
  const out: StoredString[] = [];
  for (const page of doc.pages) {
    for (const block of page.blocks) {
      const inItem = itemNoun(block) !== null;
      const walk = (value: unknown, path: FieldPath, key: string | number | null) => {
        if (typeof value === "string") {
          if (typeof key === "string" && TEXT_KEYS.has(key) && wanted(value)) out.push({ pageId: page.id, blockId: block.id, path, value, inItem });
        } else if (Array.isArray(value)) value.forEach((item, at) => walk(item, [...path, at], typeof key === "string" ? key : at));
        else if (value && typeof value === "object") {
          for (const [name, inner] of Object.entries(value)) if (name !== "id" && name !== "src" && name !== "svg") walk(inner, [...path, name], name);
        }
      };
      walk(block, [], null);
    }
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * Rewriting rich text: anchors, then `[[…]]` typed as words
 * ------------------------------------------------------------------ */

/** `<a …>label</a>`: group 1 the attributes, group 2 the label. */
const ANCHOR = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
const HREF = /\bhref="([^"]*)"/i;

interface AnchorRewrite {
  /** The new href (decoded), or null to keep it. */
  href?: string | null;
  /** The new label text, or null to keep it. */
  label?: string | null;
}

/** A label's new markup: plain text is escaped; formatted text has its words replaced and its tags kept. */
function relabel(labelHtml: string, from: string, to: string): string {
  if (!/</.test(labelHtml)) return escapeHtml(to);
  const source = htmlText(labelHtml);
  const at = source.text.indexOf(from);
  if (at < 0) return labelHtml;
  return applyInHtml(source, [{ start: at, end: at + from.length, text: to }]);
}

function rewriteAnchors(html: string, decide: (href: string, label: string) => AnchorRewrite | null, links: LinkChange[]): string {
  return html.replace(ANCHOR, (whole, attrs: string, label: string) => {
    const hrefMatch = HREF.exec(attrs);
    if (!hrefMatch) return whole;
    const href = decodeEntities(hrefMatch[1]!);
    const shown = plainText(label).trim();
    const change = decide(href, shown);
    if (!change || (!change.href && change.label == null)) return whole;
    let nextAttrs = attrs;
    if (change.href && change.href !== href) nextAttrs = attrs.replace(HREF, () => `href="${escapeHtml(change.href!)}"`);
    const nextLabel = change.label != null && change.label !== shown ? relabel(label, shown, change.label) : label;
    if (nextAttrs === attrs && nextLabel === label) return whole;
    links.push({ from: `${shown || href}`, to: `${change.label ?? shown}${nextAttrs !== attrs ? ` → ${change.href}` : ""}` });
    return `<a${nextAttrs}>${nextLabel}</a>`;
  });
}

/** `[[…]]` typed as words: the whole link, its target and its alias. */
const WIKI = /\[\[([^\[\]|\n]+)(\|[^\[\]\n]*)?\]\]/g;

/** Rewrites the targets of `[[…]]` links in some text; `retarget` answers the new target or null. */
function rewriteWikiText(text: string, retarget: (target: string) => string | null, links: LinkChange[]): HtmlMatch[] {
  const out: HtmlMatch[] = [];
  for (const match of text.matchAll(WIKI)) {
    const target = match[1]!;
    const next = retarget(target);
    if (next === null || next === target) continue;
    const start = match.index! + 2;
    out.push({ start, end: start + target.length, text: next });
    links.push({ from: match[0], to: `[[${next}${match[2] ?? ""}]]` });
  }
  return out;
}

/** Applies anchor rewrites, then `[[…]]` rewrites in the visible text. */
function rewriteHtml(html: string, decide: (href: string, label: string) => AnchorRewrite | null, retarget: (target: string) => string | null): { value: string; links: LinkChange[] } {
  const links: LinkChange[] = [];
  let value = html.includes("<a") ? rewriteAnchors(html, decide, links) : html;
  if (value.includes("[[")) {
    const source = htmlText(value);
    const found = rewriteWikiText(source.text, retarget, links);
    if (found.length) value = applyInHtml(source, found);
  }
  return { value, links };
}

/** A plain-text @mention, as the index reads it (`workspaceindex.ts`): after a space, a bracket or a quote. */
const PLAIN_AT = /(^|[\s(\["'])@(?=[^\s@])/g;

/**
 * Rewrites plain `@Old` mentions in an item's words (`names` answers
 * whether the words after the @ name the renamed page, by the same
 * longest-title rule the index uses). Rich text keeps its tags; text
 * inside a link is left to the anchor rewrite.
 */
function rewritePlainMentions(value: string, old: string, next: string, names: (rest: string) => boolean, links: LinkChange[]): string {
  if (!value.includes("@")) return value;
  const rich = value.includes("<");
  const source = rich ? htmlText(value) : null;
  const text = source ? source.text : value;
  const edits: HtmlMatch[] = [];
  for (const match of text.matchAll(PLAIN_AT)) {
    const start = match.index! + match[1]!.length + 1;
    const rest = text.slice(start, start + 60);
    if (rest.slice(0, old.length).toLowerCase() !== old.toLowerCase() || !names(rest)) continue;
    edits.push({ start, end: start + old.length, text: next });
    links.push({ from: `@${rest.slice(0, old.length)}`, to: `@${next}` });
  }
  if (!edits.length) return value;
  if (source) return applyInHtml(source, edits);
  let out = "";
  let at = 0;
  for (const edit of edits) {
    out += text.slice(at, edit.start) + edit.text;
    at = edit.end;
  }
  return out + text.slice(at);
}

/** An address as Markdown writes it without `<…>`: no white space. */
function unspaced(href: string): string {
  if (!/\s/.test(href)) return href;
  return ENCODED.test(href) ? href.replace(/\s/g, (space) => encodeURIComponent(space)) : encodeURI(href);
}

/** Rewrites `[[…]]` and `[label](dest)` in Markdown. */
function rewriteMarkdown(
  text: string,
  decide: (href: string, label: string) => AnchorRewrite | null,
  retarget: (target: string) => string | null,
): { value: string; links: LinkChange[] } {
  const links: LinkChange[] = [];
  const edits: HtmlMatch[] = rewriteWikiText(text, retarget, links);
  // [label](dest "title"), not images' alt text (their src still moves).
  for (const match of text.matchAll(/(!?)\[([^\]\n]*)\]\(\s*(<[^>\n]*>|[^)\s]+)/g)) {
    const image = match[1] === "!";
    const label = match[2]!;
    const rawDest = match[3]!;
    const angled = rawDest.startsWith("<");
    const dest = angled ? rawDest.slice(1, -1) : rawDest;
    const change = decide(dest, label);
    if (!change) continue;
    const labelStart = match.index! + match[1]!.length + 1;
    if (change.label != null && change.label !== label && !image) {
      edits.push({ start: labelStart, end: labelStart + label.length, text: change.label });
    }
    if (change.href) {
      const destStart = match.index! + match[0].length - rawDest.length;
      edits.push({ start: destStart, end: destStart + rawDest.length, text: angled ? `<${change.href}>` : unspaced(change.href) });
    }
    links.push({ from: `[${label}](${dest})`, to: `[${change.label ?? label}](${change.href ?? dest})` });
  }
  edits.sort((a, b) => a.start - b.start);
  let value = "";
  let at = 0;
  for (const edit of edits) {
    if (edit.start < at) continue;
    value += text.slice(at, edit.start) + edit.text;
    at = edit.end;
  }
  return { value: value + text.slice(at), links };
}

/** Runs a rewrite over every stored string of a source, as one edit (null: nothing to change). */
function planSource(
  source: RenameSource,
  decide: (href: string, label: string) => AnchorRewrite | null,
  retarget: (target: string) => string | null,
  editPath: string | null = source.path,
  /** Plain `@Title` in items: rewrites one string, adding its changes to `links`. */
  mentions?: (value: string, links: LinkChange[]) => string,
): NoteEdit | null {
  const changes: FieldChange[] = [];
  let count = 0;
  if (source.markdown !== undefined) {
    const { value, links } = rewriteMarkdown(source.markdown, decide, retarget);
    if (value !== source.markdown) {
      changes.push({ loc: { pageId: "", blockId: null, path: ["$text"] }, before: source.markdown, after: value, links });
      count += links.length;
    }
  } else if (source.doc) {
    const wanted = (value: string) => value.includes("<a") || value.includes("[[") || (!!mentions && value.includes("@"));
    for (const stored of storedStrings(source.doc, wanted)) {
      const rewritten = rewriteHtml(stored.value, decide, retarget);
      const links = rewritten.links;
      const value = mentions && stored.inItem ? mentions(rewritten.value, links) : rewritten.value;
      if (value === stored.value) continue;
      changes.push({ loc: { pageId: stored.pageId, blockId: stored.blockId, path: stored.path }, before: stored.value, after: value, links });
      count += links.length;
    }
  }
  if (!changes.length) return null;
  return {
    note: source.note,
    path: editPath,
    ...(source.mtime !== undefined ? { mtime: source.mtime } : {}),
    format: source.markdown !== undefined ? "md" : "doc",
    title: source.title,
    changes,
    count,
  };
}

/* ------------------------------------------------------------------ *
 * A page renamed
 * ------------------------------------------------------------------ */

/** What an href names, seen from a note at `notePath`: a page id of this note, or a file and page. */
function hrefTarget(href: string, notePath: string | null): { local?: string; path?: string; pageId?: string; wiki?: string } | null {
  if (href.startsWith("#wiki:")) return { wiki: safeDecode(href.slice(6)) };
  if (href.startsWith("#")) return /^#pg[\w-]*$/.test(href) ? { local: href.slice(1) } : null;
  let path: string | null = null;
  let fragment = "";
  if (/^file:/i.test(href)) {
    const rest = href.replace(/^file:(\/\/)?/i, "");
    const [bare, hash = ""] = rest.split("#") as [string, string?];
    path = pathOfFileUrl(safeDecode(bare.startsWith("/") ? bare : `/${bare}`));
    fragment = hash;
  } else if (!/^[a-z][\w+.-]*:/i.test(href)) {
    const [bare, hash = ""] = href.split("#") as [string, string?];
    const clean = safeDecode(bare.split("?")[0]!);
    if (!NOTE_FILE.test(clean)) return null;
    fragment = hash;
    if (isRooted(clean)) path = clean;
    else if (notePath) path = joinPath(dirOf(notePath), clean);
  }
  if (!path) return null;
  return { path: norm(path), ...(/^pg[\w-]*$/.test(fragment) ? { pageId: fragment } : {}) };
}

/**
 * The edits that keep links to a page right when its title changes
 * from `oldTitle` to `newTitle` (see the header). `entries` are every
 * note to look through, the page's own included.
 */
export function planPageRename(entries: readonly RenameSource[], target: PageTargetRef, oldTitle: string, newTitle: string): NoteEdit[] {
  const old = oldTitle.trim();
  const next = newTitle.trim();
  if (!old || !next || old === next) return [];
  const own = entries.find((entry) => sameNote(entry.note, target.note));
  const noteNames = new Set(
    [target.noteTitle, own?.title, own?.path ? stemOf(own.path) : undefined, target.note.path ? stemOf(target.note.path) : undefined]
      .filter((name): name is string => !!name)
      .map(lower),
  );
  // Two pages may share the title: only what leads to this one changes (the index's rule, `scriptResolver` in workspaceindex.ts).
  const titled = (doc: NoterDoc | undefined) => doc?.pages.find((page) => lower(page.title) === lower(old));
  const first = own?.doc ? titled(own.doc)?.id === target.pageId : (target.first ?? true);
  const before = entries.filter((entry) => !sameNote(entry.note, target.note) && !!titled(entry.doc) && (entry.path ?? "\uffff").localeCompare(target.note.path ?? "\uffff") < 0);
  const pageFirst = first && !before.length && target.vault?.pageFirst !== false;
  const noteFirst = (name: string) => first && !before.some((entry) => name === lower(entry.title) || (!!entry.path && name === lower(stemOf(entry.path))));
  // A wikilink `[[Old]]` is a note named Old before it is a page anywhere else.
  const otherNoteNamed = target.vault?.noteNamed === true || entries.some((entry) => !sameNote(entry.note, target.note) && (lower(entry.title) === lower(old) || (entry.path && lower(stemOf(entry.path)) === lower(old))));
  const targetPath = target.note.path ? norm(target.note.path) : null;
  const allTitles = new Set(entries.flatMap((entry) => (entry.doc?.pages ?? []).map((page) => lower(page.title))));

  const out: NoteEdit[] = [];
  for (const entry of entries) {
    const home = sameNote(entry.note, target.note);
    // In another note, `[[Old]]` is that note's own page (or heading) Old when it has one.
    const shadowed = !home && (!!titled(entry.doc) || !!entry.doc?.pages.some((page) => page.blocks.some((block) => block.kind === "heading" && lower(plainText(block.html)) === lower(old))));
    /** Whether `[[Old]]` typed here leads to the page. */
    const leads = home ? first : pageFirst && !otherNoteNamed && !shadowed;

    /** A `[[…]]` target (text, or a pending `#wiki:` href) → its new text, or null. */
    const retarget = (raw: string): string | null => {
      const hash = raw.indexOf("#");
      if (hash < 0) {
        const page = raw.trim().replace(/\.(md|markdown)$/i, "");
        if (lower(page) !== lower(old) || !leads) return null;
        return raw.replace(raw.trim(), () => next);
      }
      const notePart = raw.slice(0, hash);
      const pagePart = raw.slice(hash + 1);
      const noteName = notePart.trim().replace(/^.*\//, "").replace(/\.(md|markdown|noter\.html)$/i, "");
      // [[Note#Old]]: the page of its note.
      if (noteName && noteNames.has(lower(noteName)) && noteFirst(lower(noteName)) && lower(pagePart) === lower(old)) return `${notePart}#${pagePart.replace(pagePart.trim(), () => next)}`;
      // [[Old#Heading]]: a heading of the page Old (when no note is called Old).
      if (noteName && lower(noteName) === lower(old) && !noteNames.has(lower(old)) && !otherNoteNamed && leads) {
        return `${notePart.replace(notePart.trim(), () => next)}#${pagePart}`;
      }
      // [[#Old]] in its own note.
      if (!noteName && home && first && lower(pagePart) === lower(old)) return `${notePart}#${pagePart.replace(pagePart.trim(), () => next)}`;
      return null;
    };

    const relabelOf = (label: string): string | null => {
      if (label === old) return next;
      if (label === `@${old}`) return `@${next}`;
      if (label === `[[${old}]]`) return `[[${next}]]`;
      return null;
    };

    const decide = (href: string, label: string): AnchorRewrite | null => {
      const to = hrefTarget(href, entry.path);
      if (!to) return null;
      if (to.wiki !== undefined) {
        const wiki = retarget(to.wiki);
        if (wiki === null) return null;
        return { href: `#wiki:${encodeURIComponent(wiki)}`, label: relabelOf(label) };
      }
      const pointsHere =
        (to.local !== undefined && home && to.local === target.pageId) ||
        (to.path !== undefined && !!targetPath && to.path === targetPath && to.pageId === target.pageId);
      if (!pointsHere) return null;
      const label2 = relabelOf(label);
      return label2 === null ? null : { href: null, label: label2 };
    };

    // A plain @mention names the longest title it starts with: here first, then anywhere (as the index resolves it).
    const localTitles = new Set((entry.doc?.pages ?? []).map((page) => lower(page.title)));
    const names = (rest: string): boolean => {
      for (const prefix of mentionPrefixes(rest)) {
        const key = lower(prefix);
        if (key === lower(old)) return home ? first : !localTitles.has(key) && pageFirst;
        if (localTitles.has(key) || allTitles.has(key)) return false;
      }
      return false;
    };
    const mentions = (value: string, links: LinkChange[]) => rewritePlainMentions(value, old, next, names, links);

    const edit = planSource(entry, decide, retarget, entry.path, mentions);
    if (edit) out.push(edit);
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * Files moved or renamed
 * ------------------------------------------------------------------ */

export interface FileMove {
  from: string;
  to: string;
}

/** Where a path is after the moves (a file, or anything under a moved folder), or null when it did not move. */
export function movedPath(path: string, moves: readonly FileMove[]): string | null {
  const clean = norm(path);
  for (const move of moves) {
    const from = norm(move.from).replace(/\/$/, "");
    const to = norm(move.to).replace(/\/$/, "");
    if (clean === from) return to;
    if (clean.startsWith(`${from}/`)) return to + clean.slice(from.length);
  }
  return null;
}

/**
 * The edits that keep links right after files or folders move (or are
 * renamed): `moves` from old to new paths, all at once. The edit of a
 * note that moved itself names its new path.
 */
export function planFileMoves(entries: readonly RenameSource[], moves: readonly FileMove[]): NoteEdit[] {
  const real = moves.filter((move) => norm(move.from) !== norm(move.to));
  if (!real.length) return [];
  // Renamed note files: [[OldName]] → [[NewName]].
  const renamedStems = new Map<string, string>();
  for (const move of real) {
    if (!NOTE_FILE.test(move.from)) continue;
    const before = stemOf(move.from);
    const after = stemOf(move.to);
    if (before !== after) renamedStems.set(lower(before), after);
  }

  const out: NoteEdit[] = [];
  for (const entry of entries) {
    const oldHome = entry.path ? norm(entry.path) : null;
    const newHome = oldHome ? (movedPath(oldHome, real) ?? oldHome) : null;
    const selfMoved = !!oldHome && newHome !== oldHome;

    const retarget = (raw: string): string | null => {
      if (!renamedStems.size) return null;
      const hash = raw.indexOf("#");
      const notePart = hash < 0 ? raw : raw.slice(0, hash);
      const rest = hash < 0 ? "" : raw.slice(hash);
      const trimmed = notePart.trim();
      const folder = trimmed.includes("/") ? trimmed.slice(0, trimmed.lastIndexOf("/") + 1) : "";
      const name = trimmed.slice(folder.length);
      const ext = /\.(md|markdown|noter\.html)$/i.exec(name)?.[0] ?? "";
      const stem = ext ? name.slice(0, -ext.length) : name;
      const renamed = renamedStems.get(lower(stem));
      if (!renamed) return null;
      return notePart.replace(trimmed, () => `${folder}${renamed}${ext}`) + rest;
    };

    const decide = (href: string, label: string): AnchorRewrite | null => {
      if (href.startsWith("#wiki:")) {
        const wiki = retarget(safeDecode(href.slice(6)));
        return wiki === null ? null : { href: `#wiki:${encodeURIComponent(wiki)}`, label: null };
      }
      if (href.startsWith("#") || href.startsWith("//") || (/^[a-z][\w+.-]*:/i.test(href) && !/^file:/i.test(href))) return null;
      const [bare, hash] = href.split("#") as [string, string?];
      const fragment = hash !== undefined ? `#${hash}` : "";
      if (/^file:/i.test(href)) {
        const to = hrefTarget(href, oldHome);
        if (!to?.path) return null;
        const moved = movedPath(to.path, real);
        if (!moved) return null;
        const prefix = /^file:\/\//i.test(href) ? "file://" : "file:";
        return { href: `${prefix}${linkPath(fileUrlPath(moved), ENCODED.test(bare))}${fragment}`, label: labelFor(label, to.path, moved) };
      }
      // A relative or absolute path to a note or another file.
      const clean = safeDecode(bare.split("?")[0]!);
      if (!clean) return null;
      const absolute = isRooted(clean);
      if (!absolute && !oldHome) return null;
      const was = absolute ? norm(clean) : joinPath(dirOf(oldHome!), clean);
      const now = movedPath(was, real) ?? was;
      if (now === was && !selfMoved) return null;
      const written = absolute ? now : relativePath(dirOf(newHome!), now);
      const nextHref = `${linkPath(written, ENCODED.test(bare))}${fragment}`;
      if (nextHref === href) return null;
      return { href: nextHref, label: labelFor(label, was, now) };
    };

    const edit = planSource(entry, decide, retarget, newHome);
    if (edit) out.push(edit);
  }
  return out;
}

/** A link's label follows the file's name when it showed the old name. */
function labelFor(label: string, was: string, now: string): string | null {
  if (!label) return null;
  if (label === baseOf(was)) return baseOf(now);
  if (label === stemOf(was) && stemOf(was) !== stemOf(now)) return stemOf(now);
  return null;
}

/** One file (or folder) moved or renamed. */
export function planFileMove(entries: readonly RenameSource[], oldPath: string, newPath: string): NoteEdit[] {
  return planFileMoves(entries, [{ from: oldPath, to: newPath }]);
}

/** Total links rewritten, and in how many notes. */
export function renameCounts(edits: readonly NoteEdit[]): { links: number; notes: number } {
  return { links: edits.reduce((sum, edit) => sum + edit.count, 0), notes: edits.length };
}
