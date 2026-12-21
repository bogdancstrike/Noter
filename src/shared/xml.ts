/**
 * Just enough XML for MS Project files.
 *
 * DOM-free for the same reason the HTML importer is: project files are
 * read in the view's shims and the tests as well as the page. It understands elements,
 * attributes, text, CDATA, comments, processing instructions and the
 * five named entities plus numeric ones. Namespace prefixes are dropped
 * from names, so `<ns:Task>` is `Task`. It does not validate.
 */

export interface XmlElement {
  name: string;
  attrs: Record<string, string>;
  children: XmlElement[];
  text: string;
}

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

export function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body: string) => {
    if (body[0] === "#") {
      const code = body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
    }
    return NAMED[body.toLowerCase()] ?? whole;
  });
}

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    // Characters XML 1.0 cannot carry at all.
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
}

function localName(name: string): string {
  const colon = name.indexOf(":");
  return colon >= 0 ? name.slice(colon + 1) : name;
}

/** Parses a document and returns its root element, or throws with where it went wrong. */
export function parseXml(source: string): XmlElement {
  const root: XmlElement = { name: "#document", attrs: {}, children: [], text: "" };
  const stack: XmlElement[] = [root];
  let i = 0;
  const n = source.length;
  const top = () => stack[stack.length - 1]!;

  while (i < n) {
    const lt = source.indexOf("<", i);
    if (lt < 0) {
      top().text += decodeEntities(source.slice(i));
      break;
    }
    if (lt > i) top().text += decodeEntities(source.slice(i, lt));
    if (source.startsWith("<!--", lt)) {
      const end = source.indexOf("-->", lt + 4);
      i = end < 0 ? n : end + 3;
    } else if (source.startsWith("<![CDATA[", lt)) {
      const end = source.indexOf("]]>", lt + 9);
      top().text += source.slice(lt + 9, end < 0 ? n : end);
      i = end < 0 ? n : end + 3;
    } else if (source.startsWith("<?", lt)) {
      const end = source.indexOf("?>", lt + 2);
      i = end < 0 ? n : end + 2;
    } else if (source.startsWith("<!", lt)) {
      const end = source.indexOf(">", lt + 2);
      i = end < 0 ? n : end + 1;
    } else if (source[lt + 1] === "/") {
      const end = source.indexOf(">", lt + 2);
      if (end < 0) throw new Error(`Unclosed end tag at ${lt}.`);
      const name = localName(source.slice(lt + 2, end).trim());
      // Close back to the matching element; a stray end tag is ignored.
      for (let k = stack.length - 1; k > 0; k -= 1) {
        if (stack[k]!.name === name) {
          stack.length = k;
          break;
        }
      }
      i = end + 1;
    } else {
      // A start tag. Quoted attribute values may hold '>'.
      let j = lt + 1;
      let quote = "";
      while (j < n) {
        const ch = source[j]!;
        if (quote) {
          if (ch === quote) quote = "";
        } else if (ch === '"' || ch === "'") quote = ch;
        else if (ch === ">") break;
        j += 1;
      }
      if (j >= n) throw new Error(`Unclosed tag at ${lt}.`);
      let body = source.slice(lt + 1, j);
      const selfClosing = body.endsWith("/");
      if (selfClosing) body = body.slice(0, -1);
      const nameMatch = /^\s*([^\s/>]+)/.exec(body);
      if (!nameMatch) throw new Error(`A tag with no name at ${lt}.`);
      const element: XmlElement = { name: localName(nameMatch[1]!), attrs: {}, children: [], text: "" };
      const attrPattern = /([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
      const rest = body.slice(nameMatch[0].length);
      for (let m = attrPattern.exec(rest); m; m = attrPattern.exec(rest)) {
        element.attrs[localName(m[1]!)] = decodeEntities(m[3] ?? m[4] ?? "");
      }
      top().children.push(element);
      if (!selfClosing) stack.push(element);
      i = j + 1;
    }
  }
  const first = root.children[0];
  if (!first) throw new Error("There is no XML in this file.");
  return first;
}

/* ------------------------------------------------------------------ *
 * Reading the tree
 * ------------------------------------------------------------------ */

export function child(element: XmlElement | undefined, name: string): XmlElement | undefined {
  return element?.children.find((entry) => entry.name === name);
}

export function children(element: XmlElement | undefined, name: string): XmlElement[] {
  return element ? element.children.filter((entry) => entry.name === name) : [];
}

/** The trimmed text of a named child, or "" when there is none. */
export function textOf(element: XmlElement | undefined, name: string): string {
  return child(element, name)?.text.trim() ?? "";
}

export function numberOf(element: XmlElement | undefined, name: string, fallback: number): number {
  const text = textOf(element, name);
  const value = text === "" ? NaN : Number(text);
  return Number.isFinite(value) ? value : fallback;
}

/* ------------------------------------------------------------------ *
 * Writing
 * ------------------------------------------------------------------ */

/** `<Name>value</Name>`, escaped; nothing at all for null or undefined. */
export function tag(name: string, value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return "";
  const text = typeof value === "boolean" ? (value ? "1" : "0") : String(value);
  return `<${name}>${escapeXml(text)}</${name}>`;
}
