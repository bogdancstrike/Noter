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
import { ensureContrast } from "./personalize";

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
const RENAME: Record<string, string> = {
  strong: "b",
  em: "i",
  strike: "s",
  del: "s",
  ins: "u",
  var: "i",
  samp: "code",
  kbd: "code",
};

/** Tags whose content is dropped along with the tag. */
const DROP_CONTENT = new Set(["script", "style", "head", "title", "svg", "iframe", "object"]);

/** Tags that never have a closing partner. */
const VOID = new Set(["br", "img", "hr", "input", "meta", "link"]);

/** Tags that mean "a line ended here". */
const BREAKS = new Set(["p", "div", "br", "li", "tr", "h1", "h2", "h3", "h4", "h5", "h6"]);

const TAG = /<!--[\s\S]*?-->|<\/?([a-zA-Z][a-zA-Z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;

function safeHref(value: string): string | null {
  const trimmed = value.trim();
  if (/^(https?:|mailto:|file:|#|\/|\.)/i.test(trimmed)) return trimmed;
  return null;
}

function attribute(attrs: string, name: string): string | null {
  const match = new RegExp(`${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(attrs);
  if (!match) return null;
  return match[2] ?? match[3] ?? match[4] ?? null;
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

const HTML_SPECIAL = /[&<>"]/;

export function escapeHtml(value: string): string {
  // Most text has nothing to escape: one scan instead of four replaces.
  if (!HTML_SPECIAL.test(value)) return value;
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Strips a fragment down to the allowed tags, closes anything left open
 * and drops every attribute but a vetted `href`.
 */
export function sanitizeHtml(input: string): string {
  if (!input) return "";
  const out: string[] = [];
  const open: string[] = [];
  let skipDepth = 0;
  let skipTag = "";
  let cursor = 0;

  const text = (raw: string) => {
    if (skipDepth > 0 || !raw) return;
    // Entities already in the source are left alone; bare `&` is escaped.
    out.push(raw.replace(/&(?!#?[a-zA-Z0-9]{1,8};)/g, "&amp;"));
  };

  for (const match of input.matchAll(TAG)) {
    text(input.slice(cursor, match.index));
    cursor = match.index + match[0].length;

    const rawName = match[1];
    if (!rawName) continue; // a comment
    const closing = match[0].startsWith("</");
    const lower = rawName.toLowerCase();

    if (DROP_CONTENT.has(lower)) {
      if (closing) {
        if (skipTag === lower && skipDepth > 0) skipDepth -= 1;
      } else if (!match[0].endsWith("/>")) {
        skipTag = lower;
        skipDepth += 1;
      }
      continue;
    }
    if (skipDepth > 0) continue;

    const name = RENAME[lower] ?? lower;

    if (!KEEP.has(name)) {
      // Unknown block-level markup still ends a line.
      if (BREAKS.has(lower) && out.length && !out[out.length - 1]!.endsWith("<br>")) {
        if (closing || lower === "br") out.push("<br>");
      }
      continue;
    }

    if (VOID.has(name)) {
      out.push("<br>");
      continue;
    }

    if (closing) {
      const at = open.lastIndexOf(name);
      if (at === -1) continue;
      // Close everything opened inside it, innermost first.
      for (let i = open.length - 1; i >= at; i -= 1) out.push(`</${open[i]}>`);
      open.splice(at, 1);
      continue;
    }

    if (name === "a") {
      const href = safeHref(attribute(match[2] ?? "", "href") ?? "");
      if (!href) continue;
      // An `@` mention is a page link dressed as a chip (see mentions.ts).
      const mention = (attribute(match[2] ?? "", "class") ?? "").split(/\s+/).includes("mention");
      out.push(mention ? `<a href="${escapeHtml(href)}" class="mention">` : `<a href="${escapeHtml(href)}">`);
    } else {
      const allowed = CLASSES[name];
      const kept = allowed
        ? (attribute(match[2] ?? "", "class") ?? "")
            .split(/\s+/)
            .filter((entry) => allowed.has(entry))
        : [];
      // A review comment's anchor (shared/comments.ts): `class="cmt"`
      // with the thread's id, and nothing else, so it nests cleanly.
      if (name === "span") {
        const thread = commentAnchorId(match[2] ?? "");
        if (thread) {
          out.push(`<span class="cmt" data-c="${thread}">`);
          open.push(name);
          continue;
        }
      }
      // A bare <span> carries nothing, so it is only worth keeping when
      // one of the document's own classes came with it.
      if (name === "span" && !kept.length) continue;
      out.push(kept.length ? `<${name} class="${kept.join(" ")}">` : `<${name}>`);
    }
    open.push(name);
  }

  text(input.slice(cursor));
  for (let i = open.length - 1; i >= 0; i -= 1) out.push(`</${open[i]}>`);

  return out
    .join("")
    .replace(/(<br>)+$/, "")
    .trim();
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  "#39": "'",
};

/** The words, with the markup taken off. Used for search and outlines. */
export function plainText(html: string): string {
  return html
    .replace(/<(br|\/p|\/div|\/li)[^>]*>/gi, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/&(#?[a-zA-Z0-9]+);/g, (whole, code: string) => ENTITIES[code.toLowerCase()] ?? whole)
    .replace(/\s+/g, " ")
    .trim();
}

export function isBlank(html: string): boolean {
  return plainText(html) === "";
}

/** Plain text turned into a fragment: used when text is typed or pasted. */
export function fromPlainText(text: string): string {
  return escapeHtml(text).replace(/\r?\n/g, "<br>");
}
