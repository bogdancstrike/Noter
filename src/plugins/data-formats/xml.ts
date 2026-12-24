/**
 * XML and HTML, re-indented or squeezed: a small tokenizer (tags with
 * quoted attributes, comments, CDATA, processing instructions, doctype,
 * the raw text of script, style, pre and textarea) and an indenter on top of it. Not a
 * validator: unbalanced markup is laid out as well as it can be.
 * DOM-free, tested in xml.test.ts.
 */

export type XmlTokenKind = "open" | "close" | "empty" | "text" | "comment" | "cdata" | "pi" | "doctype";

export interface XmlToken {
  kind: XmlTokenKind;
  /** The token as written. */
  raw: string;
  /** Tag name, lower-cased for matching (open, close, empty). */
  name?: string;
  /** Text whose spaces and line breaks are its own, never laid out. */
  verbatim?: true;
}

/** HTML elements that never have a closing tag. */
const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
/** HTML elements whose content is kept as it is written: code, and text whose spaces and line breaks show. */
const RAW = new Set(["script", "style", "pre", "textarea"]);
const TAG_NAME = /<\/?([A-Za-z_:][^\s/>]*)/y;

/** Splits markup into tokens. Throws for text with no markup at all. */
export function tokenizeXml(source: string): XmlToken[] {
  if (!source.includes("<")) throw new Error("This does not look like XML or HTML");
  const tokens: XmlToken[] = [];
  let i = 0;
  const until = (end: string, from: number): number => {
    const at = source.indexOf(end, from);
    return at === -1 ? source.length : at + end.length;
  };
  while (i < source.length) {
    if (source[i] !== "<") {
      const next = source.indexOf("<", i);
      const end = next === -1 ? source.length : next;
      tokens.push({ kind: "text", raw: source.slice(i, end) });
      i = end;
      continue;
    }
    let end: number;
    let kind: XmlTokenKind;
    if (source.startsWith("<!--", i)) {
      end = until("-->", i + 4);
      kind = "comment";
    } else if (source.startsWith("<![CDATA[", i)) {
      end = until("]]>", i + 9);
      kind = "cdata";
    } else if (source.startsWith("<?", i)) {
      end = until("?>", i + 2);
      kind = "pi";
    } else if (/^<!/.test(source.slice(i, i + 2))) {
      end = until(">", i + 2);
      kind = "doctype";
    } else {
      TAG_NAME.lastIndex = i;
      const name = TAG_NAME.exec(source)?.[1]?.toLowerCase();
      if (!name) {
        // A stray "<": text.
        tokens.push({ kind: "text", raw: "<" });
        i += 1;
        continue;
      }
      // A tag: find its ">" outside quotes.
      let j = i + 1;
      let quote = "";
      while (j < source.length) {
        const ch = source[j]!;
        if (quote) {
          if (ch === quote) quote = "";
        } else if (ch === '"' || ch === "'") quote = ch;
        else if (ch === ">") break;
        j++;
      }
      end = Math.min(source.length, j + 1);
      const raw = source.slice(i, end);
      if (raw.startsWith("</")) kind = "close";
      else if (/\/\s*>$/.test(raw) || VOID.has(name)) kind = "empty";
      else kind = "open";
      tokens.push({ kind, raw, name });
      i = end;
      if (kind === "open" && RAW.has(name)) {
        const close = new RegExp(`</${name}(?![^\\s/>])`, "gi");
        close.lastIndex = i;
        const stop = close.exec(source)?.index ?? source.length;
        if (stop > i) tokens.push({ kind: "text", raw: source.slice(i, stop), verbatim: true });
        i = stop;
      }
      continue;
    }
    tokens.push({ kind, raw: source.slice(i, end) });
    i = end;
  }
  return tokens;
}

/** Text that fits on the line of its element: short, one line. */
const INLINE_TEXT = 60;

/** Re-indents markup: one element per line, short text kept with its tags. */
export function formatXml(source: string, indent = "  "): string {
  const tokens = tokenizeXml(source.trim());
  const lines: string[] = [];
  let depth = 0;
  const line = (text: string) => lines.push(indent.repeat(depth) + text);
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    switch (token.kind) {
      case "open": {
        const next = tokens[i + 1];
        const after = tokens[i + 2];
        if (next?.kind === "close" && next.name === token.name) {
          line(token.raw + next.raw);
          i += 1;
        } else if (next?.verbatim) {
          line(token.raw + next.raw + (after?.raw ?? ""));
          i += 2;
        } else if (
          next?.kind === "text" &&
          after?.kind === "close" &&
          after.name === token.name &&
          !next.raw.trim().includes("\n") &&
          next.raw.trim().length <= INLINE_TEXT
        ) {
          line(token.raw + next.raw.trim() + after.raw);
          i += 2;
        } else {
          line(token.raw);
          depth += 1;
        }
        break;
      }
      case "close":
        depth = Math.max(0, depth - 1);
        line(token.raw);
        break;
      case "text": {
        const text = token.raw.trim();
        if (!text) break;
        for (const part of text.split(/\r?\n/)) if (part.trim()) line(part.trim());
        break;
      }
      default:
        line(token.raw);
    }
  }
  return lines.join("\n");
}

/** Drops the whitespace between tags; text, comments, CDATA and what `pre` or a script holds are kept as they are. */
export function minifyXml(source: string): string {
  return tokenizeXml(source.trim())
    .filter((token) => token.kind !== "text" || token.verbatim || token.raw.trim() !== "")
    .map((token) => token.raw)
    .join("");
}
