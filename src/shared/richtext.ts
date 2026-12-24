/**
 * Inline formatting, kept to a subset nobody can hurt themselves with.
 *
 * Text blocks are edited in `contenteditable`, which produces whatever
 * the engine feels like — `<font>` tags, stray `<div>`s, pasted markup
 * from other applications. Everything goes through `sanitizeHtml` on the
 * way into the document, so what is stored, saved and re-opened is
 * always the same short list of tags. The sanitizer is plain string
 * work: it runs where there is no DOM too (the shims, the tests).
 */
import { decodeEntities, escapeHtml } from "./encode";
import { attribute, TagScanner } from "./htmltags";
import { ensureContrast } from "./personalize";
import { lookup } from "./lookup";

export { escapeHtml };

/** Tags kept as-is. */
const KEEP = new Set(["b", "i", "u", "s", "code", "a", "br", "mark", "sub", "sup", "span"]);

/**
 * The colours text can be set in.
 *
 * Colour rides on a class rather than a style attribute, for the same
 * reason everything else here does: a paste must never be able to bring
 * its own stylesheet along, and a class the sanitizer knows by name is
 * the only way to say "red" that survives it. `ink` is the text colour,
 * `wash` the pale ground a highlight or a tag sits on, and `tagInk` the
 * slightly deeper text a tag wears so it still reads on its wash.
 */
export interface TextColour {
  id: string;
  label: string;
  ink: string;
  wash: string;
  tagInk: string;
}

/**
 * The text colours. Each `ink` reads at WCAG AA (4.5:1) on white paper,
 * and each `tagInk` on its own `wash` (richtext.test.ts checks both);
 * on a dark page the editor lightens the inks (`darkPageTextCss`).
 */
export const TEXT_COLOURS: TextColour[] = [
  { id: "grey", label: "Grey", ink: "#64748b", wash: "#e2e8f0", tagInk: "#334155" },
  { id: "red", label: "Red", ink: "#dc2626", wash: "#fee2e2", tagInk: "#991b1b" },
  { id: "orange", label: "Orange", ink: "#c2410c", wash: "#ffedd5", tagInk: "#9a3412" },
  { id: "amber", label: "Amber", ink: "#b45309", wash: "#fef3c7", tagInk: "#92400e" },
  { id: "green", label: "Green", ink: "#15803d", wash: "#dcfce7", tagInk: "#166534" },
  { id: "teal", label: "Teal", ink: "#0f766e", wash: "#ccfbf1", tagInk: "#115e59" },
  { id: "blue", label: "Blue", ink: "#2563eb", wash: "#dbeafe", tagInk: "#1e40af" },
  { id: "violet", label: "Violet", ink: "#7c3aed", wash: "#ede9fe", tagInk: "#5b21b6" },
  { id: "pink", label: "Pink", ink: "#be185d", wash: "#fce7f3", tagInk: "#9d174d" },
];

/** Class names each colour gives rise to, by what they colour. */
export const colourClass = {
  /** The words themselves: `<span class="c-red">`. */
  text: (id: string) => `c-${id}`,
  /** A highlighter pen behind them: `<mark class="hl-red">`. */
  highlight: (id: string) => `hl-${id}`,
  /** A tag: `<span class="tag tag-red">`. */
  tag: (id: string) => `tag-${id}`,
};

/**
 * Every class the colour vocabulary owns. The editor strips these when
 * it recolours a run, so a word never ends up wearing two colours.
 */
export const TEXT_CLASSES = new Set(TEXT_COLOURS.map((colour) => colourClass.text(colour.id)));
export const HIGHLIGHT_CLASSES = new Set(
  TEXT_COLOURS.map((colour) => colourClass.highlight(colour.id)),
);
export const TAG_CLASSES = new Set(["tag", ...TEXT_COLOURS.map((colour) => colourClass.tag(colour.id))]);

/**
 * The stylesheet for that vocabulary, under whatever selector scopes
 * it. The editor and the saved file both take it from here, so a tag
 * looks the same on screen as it does on paper.
 *
 * A tag is a label rather than prose: a coloured ground, a monospaced
 * face a little smaller than the words around it, and never broken
 * across a line.
 */
export function richTextCss(scope = ""): string {
  const at = (selector: string) =>
    selector
      .split(",")
      .map((part) => `${scope ? `${scope} ` : ""}${part.trim()}`)
      .join(", ");
  const rules: string[] = [
    `${at(".tag")} { display: inline-block; font-family: 'JetBrains Mono', 'Fira Code', ui-monospace, 'SFMono-Regular', Menlo, Consolas, 'Courier New', monospace; font-size: 0.8em; font-weight: 500; line-height: 1.45; padding: 0 0.5em; border-radius: 4px; white-space: nowrap; vertical-align: 0.06em; background: #e2e8f0; color: #334155; letter-spacing: 0; text-decoration: none; }`,
    // An `@` mention of a page: a link worn as a soft chip.
    `${at("a.mention")} { display: inline-block; padding: 0 0.4em; border-radius: 4px; background: #e0e7ff; color: #3730a3; font-weight: 500; line-height: 1.45; white-space: nowrap; text-decoration: none; }`,
  ];
  // A plain <mark> keeps the engine's own yellow, as it always has; only
  // the coloured highlights are ours.
  for (const colour of TEXT_COLOURS) {
    rules.push(
      `${at(`.${colourClass.text(colour.id)}`)} { color: ${colour.ink}; }`,
      `${at(`mark.${colourClass.highlight(colour.id)}`)} { background: ${colour.wash}; }`,
      `${at(`.tag.${colourClass.tag(colour.id)}`)} { background: ${colour.wash}; color: ${colour.tagInk}; }`,
    );
  }
  return rules.join("\n");
}

/**
 * The coloured words on a page that is not white (on screen only:
 * Settings › Appearance › Page colour): each ink mixed toward white (on a
 * dark page; black on a tinted one) until it reads at 4.5:1 on every one
 * of `papers`.
 * Highlights and tags keep their light washes and dark inks, which read
 * on any page. `scope` prefixes each rule.
 */
export function darkPageTextCss(scope: string, papers: string[], toward = "#ffffff"): string {
  return TEXT_COLOURS.map((colour) => `${scope} .${colourClass.text(colour.id)} { color: ${ensureContrast(colour.ink, papers, 4.5, toward)}; }`).join("\n");
}

/**
 * The only classes that survive, and only on the tag they belong to.
 *
 * Inline markup carries no styling of its own — except these, which are
 * the document's own vocabulary: a status pill, a code chip that takes
 * the width of the cell it sits in, coloured words, highlights and
 * tags. Anything else is dropped, so
 * a paste can never bring a stylesheet's worth of class names with it.
 */
const CLASSES: Record<string, Set<string>> = {
  span: new Set([
    "badge",
    "badge-blue",
    "badge-green",
    "badge-amber",
    "badge-red",
    "badge-grey",
    // Lines of their own inside inline text: a paragraph, and the
    // sub-point set in from it. A table cell holds inline text, so this
    // is how a cell keeps the shape it was written with.
    "para",
    "indent",
    // Coloured words, and tags: see TEXT_COLOURS above.
    ...TEXT_CLASSES,
    ...TAG_CLASSES,
  ]),
  code: new Set(["full"]),
  mark: HIGHLIGHT_CLASSES,
};

/** Tags renamed to their plain equivalent. */
const RENAME: Record<string, string> = lookup({
  strong: "b",
  em: "i",
  strike: "s",
  del: "s",
  ins: "u",
  var: "i",
  samp: "code",
  kbd: "code",
});

/** Tags whose content is dropped along with the tag. */
const DROP_CONTENT = new Set(["script", "style", "head", "title", "svg", "iframe", "object"]);

/** Tags that mean "a line ended here". */
const BREAKS = new Set(["p", "div", "br", "li", "tr", "h1", "h2", "h3", "h4", "h5", "h6"]);

/** Table cells: side by side, so their words are kept apart. */
const CELLS = new Set(["td", "th"]);

function safeHref(value: string): string | null {
  const trimmed = value.trim();
  if (/^(https?:|mailto:|file:|#|\/|\.)/i.test(trimmed)) return trimmed;
  return null;
}

/** A thread id as an anchor may carry it: short, and nothing to escape. */
const THREAD_ID = /^[A-Za-z0-9_-]{1,48}$/;

/**
 * The thread id of a review comment's anchor (`<span class="cmt"
 * data-c="…">`), from a tag's attributes; null for any other span.
 */
export function commentAnchorId(attrs: string): string | null {
  const classes = (attribute(attrs, "class") ?? "").split(/\s+/);
  if (!classes.includes("cmt")) return null;
  const id = attribute(attrs, "data-c") ?? "";
  return THREAD_ID.test(id) ? id : null;
}

/** Text between tags: entities stay as they are written, anything else that is markup is escaped. */
function escapeText(raw: string): string {
  return raw.replace(/&(?!#?[a-zA-Z0-9]{1,8};)/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** A tag that is open: written, or dropped with only its words kept (its end is dropped too). */
interface Open {
  name: string;
  written: boolean;
}

/** How many tags may be open at once: formatting has eleven kinds, so only a crafted text goes deeper. */
const DEEPEST = 100;

/** The start tag as the document writes it, or null for one that is dropped. */
function startTag(name: string, attrs: string): string | null {
  const classes = (attribute(attrs, "class") ?? "").split(/\s+/);
  if (name === "a") {
    const href = safeHref(attribute(attrs, "href") ?? "");
    if (!href) return null;
    // An `@` mention is a page link dressed as a chip (see mentions.ts).
    return classes.includes("mention") ? `<a href="${escapeHtml(href)}" class="mention">` : `<a href="${escapeHtml(href)}">`;
  }
  if (name === "span") {
    // A review comment's anchor (shared/comments.ts): `class="cmt"`
    // with the thread's id, and nothing else, so it nests cleanly.
    const thread = commentAnchorId(attrs);
    if (thread) return `<span class="cmt" data-c="${thread}">`;
  }
  // Google Docs wraps all it copies in a <b> that is not bold.
  if (name === "b" && /font-weight\s*:\s*(normal|400)/i.test(attribute(attrs, "style") ?? "")) return null;
  const kept = classes.filter((entry) => CLASSES[name]?.has(entry));
  if (kept.length) return `<${name} class="${kept.join(" ")}">`;
  // A bare <span> carries nothing, so it is only worth keeping when
  // one of the document's own classes came with it.
  return name === "span" ? null : `<${name}>`;
}

/** Without the line breaks and white space it ends with, and the white space it starts with. */
function trimmed(html: string): string {
  let out = html.trim();
  while (out.endsWith("<br>")) out = out.slice(0, -4).trimEnd();
  return out;
}

/**
 * Strips a fragment down to the allowed tags, closes anything left open
 * and drops every attribute but a vetted `href`. What it writes holds no
 * `<` but those of its own tags, and comes through again unchanged.
 */
export function sanitizeHtml(input: string): string {
  if (!/[<>&]/.test(input)) return input.trim();
  const out: string[] = [];
  const open: Open[] = [];
  let skipDepth = 0;
  let skipTag = "";
  let cursor = 0;
  /** Whether the line being written has words. */
  let words = false;

  const text = (raw: string) => {
    if (skipDepth > 0 || !raw) return;
    out.push(escapeText(raw));
    if (/\S/.test(raw)) words = true;
  };
  const lineEnd = () => {
    out.push("<br>");
    words = false;
  };

  const tags = new TagScanner(input);
  for (let tag = tags.next(); tag; tag = tags.next()) {
    text(input.slice(cursor, tag.start));
    cursor = tag.end;
    if (!tag.name) continue; // a comment

    if (skipDepth > 0 ? tag.name === skipTag : DROP_CONTENT.has(tag.name)) {
      if (tag.closing) skipDepth = Math.max(0, skipDepth - 1);
      else if (!tag.selfClosing) {
        skipTag = tag.name;
        skipDepth += 1;
      }
      continue;
    }
    if (skipDepth > 0) continue;

    const name = RENAME[tag.name] ?? tag.name;

    if (!KEEP.has(name)) {
      // Unknown block-level markup still starts a line and ends one, and a cell stands apart from the last.
      if (BREAKS.has(tag.name)) {
        if (tag.closing ? out.length && !out[out.length - 1]!.endsWith("<br>") : words) lineEnd();
      } else if (CELLS.has(tag.name) && !tag.closing && words && !/\s$/.test(out[out.length - 1]!)) out.push(" ");
      continue;
    }

    if (name === "br") {
      lineEnd();
      continue;
    }

    if (tag.closing) {
      const at = open.findLastIndex((entry) => entry.name === name);
      if (at === -1) continue;
      // Close everything opened inside it, innermost first. A dropped tag has nothing to close.
      const inside = open.splice(at, open[at]!.written ? open.length - at : 1);
      for (const entry of inside.reverse()) if (entry.written) out.push(`</${entry.name}>`);
      continue;
    }

    if (open.length >= DEEPEST) continue;
    const start = startTag(name, tag.attrs);
    if (start) out.push(start);
    open.push({ name, written: start !== null });
  }

  text(input.slice(cursor));
  for (const entry of open.reverse()) if (entry.written) out.push(`</${entry.name}>`);
  return trimmed(out.join(""));
}

/** The words, with the markup taken off. Used for search and outlines. */
export function plainText(html: string): string {
  const text = html.replace(/<(br|\/p|\/div|\/li)[^>]*>/gi, " ").replace(/<[^>]*>/g, "");
  return decodeEntities(text).replace(/\s+/g, " ").trim();
}

export function isBlank(html: string): boolean {
  return plainText(html) === "";
}

/** Plain text turned into a fragment: used when text is typed or pasted. */
export function fromPlainText(text: string): string {
  return escapeHtml(text).replace(/\r?\n/g, "<br>");
}
