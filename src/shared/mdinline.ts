/**
 * Markdown inline text as rich-text HTML (before sanitising): escapes,
 * code spans, `[[wiki]]` links (left pending as `#wiki:` anchors), links
 * and autolinks, `**`/`__`, `*`/`_`, `~~`, `==`, `#tags`, Obsidian
 * comments and a handful of inline HTML tags; every other `<` is text.
 *
 * One pass over the text gives its pieces, with the emphasis marks set
 * apart (`mdemphasis.ts` pairs them once all are known); what is looked
 * for ahead is looked for once (`mdscan.ts`, `mdlinks.ts`). So the time
 * follows the length of the text, whatever is in it: a paragraph of
 * 100 KB of `__m128i` once held the window for minutes.
 *
 * The same reader in Rust is native/src/markdown/inline.rs; both are held
 * to the cases in native/tests/markdown/cases.json.
 */
import { pairRuns, runAt, RunWriter, type Run } from "./mdemphasis";
import { linkMeaning, linksOf, type LinkSpan } from "./mdlinks";
import { Ahead, runLength } from "./mdscan";
import { escapeHtml } from "./richtext";

const PUNCTUATION = /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/;
const AUTOLINK = /<((?:https?|mailto):[^\s<>]+)>/iy;
const INLINE_HTML = /<(\/?)(b|i|u|s|em|strong|code|mark|sub|sup|br|kbd|del|ins|strike)\s*\/?>/iy;
const SPAN = /<span class="([\w -]+)">|<\/span>/iy;
const TAG = /#([\p{L}\p{N}_/-]+)/uy;
const ENTITY = /&(#\d{1,7}|#x[0-9a-f]{1,6}|[a-z][a-z0-9]{1,8});/iy;
/** Every character that may be more than text. */
const SPECIAL = /[\\\n`%[!<*_~=#&]/g;

/** Links in the words of links deeper than this are left as they were typed. */
const DEEPEST_LINK = 100;

/** A `#tag`, which underscores may end: they are its own unless they close emphasis. */
interface TagPiece {
  name: string;
  tail: Run | null;
  /** The emphasis mark just before it, which it needs to open there; null after a space. */
  after: Run | null;
}

type Piece = string | Run | TagPiece;

/** A target as a `#wiki:` address holds it. Half a character pair (`&#xD800;`) cannot be written in one: U+FFFD, as in Rust. */
const wikiAddress = (target: string) => encodeURIComponent(target.replace(/\p{Surrogate}/gu, "\uFFFD"));

export function parseInline(source: string): string {
  return new Reader(source).read(0, source.length, 0);
}

class Reader {
  private readonly ahead: Ahead;
  private links: Map<number, LinkSpan> | null = null;

  constructor(private readonly src: string) {
    this.ahead = new Ahead(src);
  }

  /** The text from `from` to `to`, inside `depth` links. */
  read(from: number, to: number, depth: number): string {
    const pieces: Piece[] = [];
    const runs: Run[] = [];
    let at = from;
    while (at < to) at = this.piece(at, from, to, depth, pieces, runs);
    pairRuns(runs);
    const writer = new RunWriter();
    return pieces.map((piece) => (typeof piece === "string" ? piece : "char" in piece ? writer.write(piece) : writeTag(piece, writer))).join("");
  }

  /** Reads what starts at `at` into the pieces, and says where it ends. */
  private piece(at: number, from: number, to: number, depth: number, pieces: Piece[], runs: Run[]): number {
    const { src } = this;
    const c = src[at]!;
    switch (c) {
      case "\\": {
        const next = at + 1 < to ? src[at + 1]! : "";
        if (next !== "\n" && !PUNCTUATION.test(next)) break;
        pieces.push(next === "\n" ? "<br>" : escapeHtml(next));
        return at + 2;
      }
      case "\n":
        trimSpaces(pieces);
        pieces.push("<br>");
        return at + 1;
      case "`": {
        const length = runLength(src, at);
        const close = this.ahead.closingTicks(length, at + length);
        if (close === -1 || close >= to) {
          pieces.push("`".repeat(length));
          return at + length;
        }
        pieces.push(codeSpan(src.slice(at + length, close)));
        return close + length;
      }
      case "%": {
        if (src[at + 1] !== "%") break;
        const close = this.ahead.next("%%", at + 2);
        if (close === -1 || close + 2 > to) break;
        return close + 2;
      }
      case "!":
      case "[": {
        const end = this.wikiLink(at, to, pieces) ?? this.link(at, to, depth, pieces);
        if (end === null) break;
        return end;
      }
      case "<": {
        const auto = this.match(AUTOLINK, at, to);
        const tag = auto ? null : this.match(INLINE_HTML, at, to);
        const found = auto ?? tag ?? this.match(SPAN, at, to);
        if (!found) break;
        const url = auto ? escapeHtml(auto[1]!) : "";
        pieces.push(auto ? `<a href="${url}">${url}</a>` : tag ? tag[0].toLowerCase().replace(/\s+/g, "") : found[0]);
        return at + found[0].length;
      }
      case "*":
      case "_":
      case "~":
      case "=": {
        const length = Math.min(runLength(src, at), to - at);
        if (length === 1 && (c === "~" || c === "=")) break;
        const run = runAt(src, at, length, from, to);
        pieces.push(run);
        runs.push(run);
        return at + length;
      }
      case "#": {
        const end = this.tag(at, from, to, pieces, runs);
        if (end === null) break;
        return end;
      }
      case "&": {
        const entity = this.match(ENTITY, at, to);
        if (!entity) break;
        pieces.push(entity[0]);
        return at + entity[0].length;
      }
    }
    // Text, up to the next character that may be more: escaped as one piece.
    SPECIAL.lastIndex = at + 1;
    const end = Math.min(SPECIAL.exec(src)?.index ?? to, to);
    pieces.push(escapeHtml(src.slice(at, end)));
    return end;
  }

  private match(pattern: RegExp, at: number, to: number): RegExpExecArray | null {
    pattern.lastIndex = at;
    const found = pattern.exec(this.src);
    return found && at + found[0].length <= to ? found : null;
  }

  /** `[[target]]`, `[[target|words]]` or `![[target]]`. */
  private wikiLink(at: number, to: number, pieces: Piece[]): number | null {
    const { src, ahead } = this;
    const start = at + (src[at] === "!" ? 3 : 2);
    if (!src.startsWith("[[", start - 2) || start > to) return null;
    const close = ahead.next("]]", start);
    if (close === -1 || close + 2 > to) return null;
    const newline = ahead.next("\n", start);
    if (newline !== -1 && newline < close) return null;
    const bar = ahead.next("|", start);
    const named = bar !== -1 && bar < close;
    // In a table the bar is written `\|`.
    const target = src.slice(start, named ? (src[bar - 1] === "\\" && bar > start ? bar - 1 : bar) : close).trim();
    if (!target) return null;
    const words = named ? src.slice(bar + 1, close).replace(/\\\|/g, "|").trim() : "";
    pieces.push(`<a href="#wiki:${wikiAddress(target)}">${escapeHtml(words || target)}</a>`);
    return close + 2;
  }

  /** `[words](url)`, or `![words](url)`, of which only the words are kept. */
  private link(at: number, to: number, depth: number, pieces: Piece[]): number | null {
    const { src } = this;
    const picture = src[at] === "!";
    const open = picture ? at + 1 : at;
    if (src[open] !== "[") return null;
    const link = (this.links ??= linksOf(src)).get(open);
    if (!link || link.end > to) return null;
    const words = src.slice(open + 1, link.textEnd);
    // A linked picture (`[![alt](x.png)](x.png)`): its alt text is the label.
    const pictured = picture ? null : /^\s*!\[([^\]]*)\]\([^)]*\)\s*$/.exec(words);
    const label = picture || depth >= DEEPEST_LINK ? escapeHtml(words) : pictured ? escapeHtml(pictured[1]!) : this.read(open + 1, link.textEnd, depth + 1);
    const url = src.slice(link.urlStart, link.urlEnd).trim();
    const meaning = linkMeaning(url);
    if (meaning.kind === "web") pieces.push(`<a href="${escapeHtml(url)}">${label || escapeHtml(url)}</a>`);
    else if (meaning.kind === "note" && !picture) pieces.push(`<a href="#wiki:${wikiAddress(meaning.target)}">${label || escapeHtml(meaning.target)}</a>`);
    else pieces.push(label);
    return link.end;
  }

  private tag(at: number, from: number, to: number, pieces: Piece[], runs: Run[]): number | null {
    const last = pieces[pieces.length - 1];
    const spaced = at === from || /\s/.test(this.src[at - 1]!);
    const after = !spaced && typeof last === "object" && "char" in last && last.canOpen ? last : null;
    if (!spaced && !after) return null;
    const found = this.match(TAG, at, to);
    if (!found) return null;
    const name = found[1]!.replace(/_+$/, "");
    const end = at + found[0].length;
    const size = found[1]!.length - name.length;
    const tail = size ? runAt(this.src, end - size, size, from, to) : null;
    if (tail) runs.push(tail);
    pieces.push({ name, tail, after });
    return end;
  }
}

function codeSpan(source: string): string {
  const body = source.replace(/\n/g, " ");
  const padded = body.startsWith(" ") && body.endsWith(" ") && body.trim();
  return `<code>${escapeHtml(padded ? body.slice(1, -1) : body)}</code>`;
}

function writeTag({ name, tail, after }: TagPiece, writer: RunWriter): string {
  const rest = tail ? writer.write(tail) : "";
  // Underscores that close nothing belong to the tag.
  const own = tail && !tail.closes.length && !tail.opens.length;
  const words = own ? name + rest : name;
  const isTag = /[^\d]/.test(words) && (!after || after.opens.length > 0);
  return `${isTag ? `<span class="tag">#${words}</span>` : `#${words}`}${own ? "" : rest}`;
}

/** Spaces before a line's end are dropped. */
function trimSpaces(pieces: Piece[]): void {
  while (pieces.length) {
    const last = pieces[pieces.length - 1]!;
    if (typeof last !== "string") return;
    let end = last.length;
    while (end && last[end - 1] === " ") end -= 1;
    pieces.pop();
    if (end) {
      pieces.push(last.slice(0, end));
      return;
    }
  }
}
