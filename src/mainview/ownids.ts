/**
 * Markup shown a second time on the same screen (a read-only pane). The
 * elements' ids are the editor's: the copy gives them up (`data-id`). But
 * a drawing finds its gradients, shadows and symbols by id, so what is
 * referred to keeps an id of the copy's own, and its references follow.
 */

/** `url(#id)`, in an attribute or a style, quoted or not. */
const URL = /(url\(\s*(?:&quot;|&#39;|["'])?#)([^)"'&\s]+)/g;
/** `<use href="#id">` and its like. A link's `href` goes to a page, not to a drawing's part. */
const HREF = /(<(?!a\b)[a-zA-Z][^<>]*?\s(?:xlink:)?href="#)([^"]+)(?=")/g;

/** `markup` with ids of its own: `prefix` before each one its drawings refer to, none elsewhere. */
export function withOwnIds(markup: string, prefix: string): string {
  const used = new Set([...markup.matchAll(URL), ...markup.matchAll(HREF)].map((match) => match[2]!));
  const own = (_: string, before: string, id: string) => `${before}${prefix}${id}`;
  return markup
    .replace(/\sid="([^"]*)"/g, (_, id: string) => (used.has(id) ? ` id="${prefix}${id}"` : ` data-id="${id}"`))
    .replace(URL, own)
    .replace(HREF, own);
}
