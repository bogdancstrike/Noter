/**
 * The tags of a piece of HTML, found in one pass (the sanitizer reads through
 * it, richtext.ts). The same scanner is `native/src/render/tags.rs`.
 *
 * A tag is `<name …>` or `</name …>`, where a quoted value may hold `>`.
 * `<!…>` and `<?…>` (a doctype, Word's conditions) are comments, as in a browser.
 * A `<` that starts none (a quote with no partner, no `>` after it) is text.
 */
import { decodeEntities } from "./encode";

export interface HtmlTag {
  start: number;
  end: number;
  /** In lower case; "" for a comment. */
  name: string;
  closing: boolean;
  /** Written `<name …/>`. */
  selfClosing: boolean;
  /** What stands between the name and the `>`. */
  attrs: string;
}

const NAME = /\/?([a-zA-Z][a-zA-Z0-9-]*)/y;
const SPECIAL = /[>"']/g;

/**
 * Walks through the tags. What was looked for and not found is remembered,
 * so the time grows with the text whatever is in it.
 */
export class TagScanner {
  private from = 0;
  private commentsEnd = true;
  private marksEnd = true;
  /** The first `>` or quote after the last `<` looked at. */
  private special = -1;
  /** Quotes from which no tag ends. */
  private readonly dead = new Set<number>();

  constructor(private readonly input: string) {}

  next(): HtmlTag | null {
    const { input } = this;
    for (let start = input.indexOf("<", this.from); start >= 0; start = input.indexOf("<", start + 1)) {
      if (input.startsWith("<!--", start)) {
        const close = this.commentsEnd ? input.indexOf("-->", start + 4) : -1;
        this.commentsEnd = close >= 0;
        if (close >= 0) return this.found({ start, end: close + 3, name: "", closing: false, selfClosing: false, attrs: "" });
        continue;
      }
      if (input[start + 1] === "!" || input[start + 1] === "?") {
        const close = this.marksEnd ? input.indexOf(">", start + 2) : -1;
        this.marksEnd = close >= 0;
        if (close >= 0) return this.found({ start, end: close + 1, name: "", closing: false, selfClosing: false, attrs: "" });
        continue;
      }
      NAME.lastIndex = start + 1;
      const name = NAME.exec(input)?.[1];
      if (!name) continue;
      const from = NAME.lastIndex;
      const close = this.tagEnd(from);
      if (close < 0) continue;
      return this.found({
        start,
        end: close + 1,
        name: name.toLowerCase(),
        closing: input[start + 1] === "/",
        selfClosing: input[close - 1] === "/",
        attrs: input.slice(from, close),
      });
    }
    this.from = input.length;
    return null;
  }

  private found(tag: HtmlTag): HtmlTag {
    this.from = tag.end;
    return tag;
  }

  private specialFrom(at: number): number {
    SPECIAL.lastIndex = at;
    return SPECIAL.exec(this.input)?.index ?? this.input.length;
  }

  /** Where the tag whose name ends at `from` closes, or -1. */
  private tagEnd(from: number): number {
    if (this.special < from) this.special = this.specialFrom(from);
    const passed: number[] = [];
    let at = this.special;
    while (at < this.input.length && !this.dead.has(at)) {
      const char = this.input[at]!;
      if (char === ">") return at;
      passed.push(at);
      const partner = this.input.indexOf(char, at + 1);
      if (partner < 0) break;
      at = this.specialFrom(partner + 1);
    }
    for (const quote of passed) this.dead.add(quote);
    return -1;
  }
}

/** The value of one attribute (`name` in lower case) of a tag, its entities decoded; null when it has none. */
export function attribute(attrs: string, name: string): string | null {
  for (const match of attrs.matchAll(/([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
    if (match[1]!.toLowerCase() !== name) continue;
    const value = match[2] ?? match[3] ?? match[4];
    return value === undefined ? null : decodeEntities(value);
  }
  return null;
}
