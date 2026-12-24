/**
 * What a note's file is put right in before it is read (`normalizeDoc`):
 *
 *   - Before version 4 a link's address was escaped once more at each save,
 *     so `?a=1&b=2` became `&amp;amp;b=2` and longer. Such an address is read
 *     back to one `&amp;`. From version 4 on, what stands there is what the
 *     address says, the text `&amp;` included.
 *   - A link to a page or block whose id reading changes (`safeId`) follows it.
 *
 * `native/src/note/old.rs` does the same.
 */
import { decodeEntities, escapeHtml, safeId } from "./encode";

/** The first version whose links are escaped once. */
const LINKS_ESCAPED_ONCE = 4;
/** The fields that hold rich text (a cover's title, a card's description). */
const RICH = new Set(["html", "title", "description"]);
/** A stored link up to the end of its address (group 2). */
const LINK = /(<a href=")([^"]*)(?=")/g;

type Fix = (href: string) => string;

function escapedOnce(href: string): string {
  return href.replace(/&amp;(?:amp;)*(quot|lt|gt|#39);/g, "&$1;").replace(/&amp;(?:amp;)+/g, "&amp;");
}

/** `value` with its links fixed; the same object where there is nothing to fix. */
function fixed(value: unknown, key: string, fix: Fix): unknown {
  if (typeof value === "string") {
    if (!RICH.has(key) || !value.includes("<a href=")) return value;
    return value.replace(LINK, (_whole, start: string, href: string) => start + fix(href));
  }
  if (!value || typeof value !== "object") return value;
  let copy: Record<string, unknown> | unknown[] | null = null;
  for (const [name, inner] of Object.entries(value)) {
    const next = fixed(inner, name, fix);
    if (next === inner) continue;
    copy ??= Array.isArray(value) ? [...value] : { ...value };
    (copy as Record<string, unknown>)[name] = next;
  }
  return copy ?? value;
}

/** The ids of pages and blocks that reading changes. */
function changedIds(pages: unknown[]): Set<string> {
  const ids = pages.flatMap((page) => {
    const { id, blocks } = (page ?? {}) as { id?: unknown; blocks?: unknown };
    return [id, ...(Array.isArray(blocks) ? blocks.map((block) => (block as { id?: unknown } | null)?.id) : [])];
  });
  return new Set(ids.filter((id): id is string => typeof id === "string" && safeId(id) !== id));
}

/** `decodeURIComponent`, the value itself where that cannot read it. */
function unescaped(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** The document as read from its file, with what is told above put right. */
export function repaired(input: Record<string, unknown>): Record<string, unknown> {
  if (!Array.isArray(input.pages)) return input;
  const old = !(Number(input.version) >= LINKS_ESCAPED_ONCE);
  const changed = changedIds(input.pages);
  if (!old && !changed.size) return input;
  return fixed(input, "", (stored) => {
    const href = old ? escapedOnce(stored) : stored;
    if (!changed.size || !href.startsWith("#")) return href;
    const written = decodeEntities(href.slice(1));
    // As it stands, or as an address writes it (`#page%20one`).
    const id = [written, unescaped(written)].find((one) => changed.has(one));
    return id === undefined ? href : `#${escapeHtml(safeId(id))}`;
  }) as Record<string, unknown>;
}
