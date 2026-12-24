/**
 * The `[text](url)` links of a Markdown text, all found in two passes
 * over it, and what an address in one means. `mdinline.ts` reads the
 * text around and inside them. In Rust: native/src/markdown/links.rs.
 */

/** A link, by its places in the text. Its words start after the `[` it is listed under. */
export interface LinkSpan {
  /** Where the words end (their `]`). */
  textEnd: number;
  urlStart: number;
  urlEnd: number;
  /** Just past the link. */
  end: number;
}

type Target = Omit<LinkSpan, "textEnd">;

/** Every link in the text, by the place of its `[`. Brackets in the words nest; `\[` and `\]` are text. */
export function linksOf(src: string): Map<number, LinkSpan> {
  const links = new Map<number, LinkSpan>();
  if (!src.includes("](")) return links;
  const targets = parenTargets(src);
  const angles = angleTargets(src);
  const open: number[] = [];
  for (let at = 0; at < src.length; at += 1) {
    const c = src[at];
    if (c === "\\") at += 1;
    else if (c === "[") open.push(at);
    else if (c === "]" && open.length) {
      const start = open.pop()!;
      if (src[at + 1] !== "(") continue;
      const target = src[at + 2] === "<" ? angles.get(at + 1) : targets.get(at + 1);
      if (target) links.set(start, { textEnd: at, ...target });
    }
  }
  return links;
}

/** `(url)` and `(url "title")` after a `]`, by the place of the `(`. Parentheses in the address nest. */
function parenTargets(src: string): Map<number, Target> {
  const out = new Map<number, Target>();
  const open: { at: number; space: number }[] = [];
  // Addresses ended by a space: their link goes on to the next `)`.
  let titled: { at: number; space: number }[] = [];
  const keep = (at: number, urlEnd: number, end: number) => {
    if (src[at - 1] === "]") out.set(at, { urlStart: at + 1, urlEnd, end });
  };
  for (let at = 0; at < src.length; at += 1) {
    const c = src[at];
    if (c === "(") open.push({ at, space: -1 });
    else if (c === " ") {
      const inside = open[open.length - 1];
      if (inside && inside.space === -1) {
        inside.space = at;
        titled.push(inside);
      }
    } else if (c === ")") {
      for (const paren of titled) keep(paren.at, paren.space, at + 1);
      titled = [];
      const closed = open.pop();
      if (closed && closed.space === -1) keep(closed.at, at, at + 1);
    }
  }
  return out;
}

/** `(<url>)` after a `]`, by the place of the `(`. */
function angleTargets(src: string): Map<number, Target> {
  const out = new Map<number, Target>();
  let angle = 0;
  let paren = 0;
  for (let at = src.indexOf("](<"); at !== -1; at = src.indexOf("](<", at + 3)) {
    if (angle < at + 3) angle = src.indexOf(">", at + 3);
    if (angle === -1) break;
    if (paren <= angle) paren = src.indexOf(")", angle + 1);
    if (paren === -1) break;
    out.set(at + 1, { urlStart: at + 3, urlEnd: angle, end: paren + 1 });
  }
  return out;
}

/** What a link's address is to a note. */
export type LinkMeaning = { kind: "web" } | { kind: "note"; target: string } | { kind: "words" };

export const IMAGE_FILE = /\.(png|jpe?g|gif|webp|avif|bmp|svg)$/i;

/** The web, another note of the vault, or neither (a picture, a file of the repository, a place on the page): only its words. */
export function linkMeaning(url: string): LinkMeaning {
  if (/^data:/i.test(url)) return { kind: "words" };
  if (/^(https?:|mailto:)/i.test(url)) return { kind: "web" };
  if (!url || url.startsWith("#")) return { kind: "words" };
  const isNote = /\.md(#|$)/i.test(lastLine(cutTail(url, /\?/)));
  if (IMAGE_FILE.test(cutTail(url, /[?#]/)) || (!isNote && /\.[a-z0-9]{1,5}$/i.test(url))) return { kind: "words" };
  const target = cutTail(safeDecode(url), /#/).replace(/^.*\//, "").replace(/\.md$/i, "");
  return target ? { kind: "note", target } : { kind: "words" };
}

const lastLine = (text: string) => text.slice(Math.max(...["\n", "\r", "\u2028", "\u2029"].map((end) => text.lastIndexOf(end))) + 1);

/** The text up to the first `mark` of its last line. */
export function cutTail(text: string, mark: RegExp): string {
  const line = lastLine(text);
  const at = line.search(mark);
  return at === -1 ? text : text.slice(0, text.length - line.length + at);
}

export function safeDecode(value: string): string {
  try {
    return decodeURI(value);
  } catch {
    return value;
  }
}
