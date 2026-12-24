/**
 * Regular expressions for the regex-tools plugin: reading a pattern as
 * typed, finding matches (capped, and safe from empty matches), the
 * tester's report, replacing, extracting and escaping. DOM-free, tested
 * in regex.test.ts.
 */
import { escapeHtml, escapeRegex as escape } from "../../shared/encode";

/** The most matches the tester lists and extract returns. */
export const MATCH_CAP = 500;

/**
 * A pattern as typed: `/source/flags`, or a bare source that gets
 * `defaultFlags`. Throws a readable error for a pattern that does not
 * compile.
 */
export function parsePattern(input: string, defaultFlags = "g"): RegExp {
  const trimmed = input.trim();
  if (!trimmed) throw new Error("Type a pattern first");
  const literal = /^\/([\s\S]+)\/([a-z]*)$/.exec(trimmed);
  const source = literal ? literal[1]! : input;
  const flags = literal ? literal[2]! : defaultFlags;
  try {
    return new RegExp(source, flags);
  } catch (error) {
    throw new Error(`Not a valid pattern: ${error instanceof Error ? error.message.replace(/^Invalid regular expression: /, "") : String(error)}`);
  }
}

/** The same pattern with the `g` flag, for finding every match. */
export function globalOf(pattern: RegExp): RegExp {
  return pattern.global ? new RegExp(pattern.source, pattern.flags) : new RegExp(pattern.source, `${pattern.flags}g`);
}

export interface Match {
  index: number;
  text: string;
  /** Numbered groups, 1 onwards (undefined ones as null). */
  groups: (string | null)[];
  named: Record<string, string | null>;
}

/** Every match of `pattern` in `text`, at most `cap`; `truncated` says there were more. */
export function findMatches(text: string, pattern: RegExp, cap = MATCH_CAP): { matches: Match[]; truncated: boolean } {
  const regex = globalOf(pattern);
  const matches: Match[] = [];
  let found: RegExpExecArray | null;
  while ((found = regex.exec(text))) {
    if (matches.length >= cap) return { matches, truncated: true };
    matches.push({
      index: found.index,
      text: found[0],
      groups: found.slice(1).map((group) => group ?? null),
      named: Object.fromEntries(Object.entries(found.groups ?? {}).map(([name, value]) => [name, value ?? null])),
    });
    // An empty match would find itself again for ever. With `u` or `v` a character is a whole
    // pair: from the middle of one the engine goes back to its start.
    if (found[0] === "") regex.lastIndex = found.index + ((pattern.unicode || pattern.unicodeSets) && (text.codePointAt(found.index) ?? 0) > 0xffff ? 2 : 1);
  }
  return { matches, truncated: false };
}

/** Replaces matches; `$1`, `$<name>`, `$&` work as in JavaScript. Every match with `g`, else the first. */
export function replaceMatches(text: string, pattern: RegExp, replacement: string): string {
  return text.replace(pattern, replacement);
}

/** Every match, one per line. */
export function extractMatches(text: string, pattern: RegExp): string {
  const { matches } = findMatches(text, pattern, Number.POSITIVE_INFINITY);
  if (!matches.length) throw new Error("No matches");
  return matches.map((match) => match.text).join("\n");
}

/** A literal string as a pattern source: `a.b` → `a\.b`; also inside `/…/` and `[…]`. */
export function escapeRegex(text: string): string {
  return escape(text).replace(/[/-]/g, "\\$&");
}

/** The text with every match in a `<mark>`, escaped. */
export function highlight(text: string, matches: readonly Match[]): string {
  let out = "";
  let at = 0;
  for (const match of matches) {
    out += escapeHtml(text.slice(at, match.index));
    out += `<mark title="match at ${match.index}">${escapeHtml(match.text) || "&#x2038;"}</mark>`;
    at = match.index + match.text.length;
  }
  return out + escapeHtml(text.slice(at));
}

const show = (value: string | null) => (value === null ? "<i>undefined</i>" : `<code>${escapeHtml(value) || "&quot;&quot;"}</code>`);

/** The tester's dialog: the count, a table of matches and groups, and the text with the matches marked. */
export function testerReport(text: string, pattern: RegExp): string {
  const { matches, truncated } = findMatches(text, pattern);
  const count = truncated ? `More than ${MATCH_CAP} matches (the first ${MATCH_CAP} shown)` : `${matches.length} match${matches.length === 1 ? "" : "es"}`;
  const head = `<p><code>${escapeHtml(String(pattern))}</code> · <b>${count}</b></p>`;
  if (!matches.length) return `${head}<pre style="white-space:pre-wrap">${escapeHtml(text)}</pre>`;
  const named = Object.keys(matches[0]!.named);
  const groupCount = matches[0]!.groups.length;
  const cols = [...Array.from({ length: groupCount }, (_, i) => `$${i + 1}`), ...named.map((name) => `&lt;${escapeHtml(name)}&gt;`)];
  const rows = matches
    .map(
      (match, i) =>
        `<tr><td>${i + 1}</td><td>${match.index}</td><td>${show(match.text)}</td>${match.groups.map((group) => `<td>${show(group)}</td>`).join("")}${named
          .map((name) => `<td>${show(match.named[name] ?? null)}</td>`)
          .join("")}</tr>`,
    )
    .join("");
  const table = `<table class="plugin-table"><thead><tr><th>#</th><th>At</th><th>Match</th>${cols.map((col) => `<th>${col}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table>`;
  return `${head}${table}<h4>In the text</h4><pre style="white-space:pre-wrap">${highlight(text, matches)}</pre>`;
}
