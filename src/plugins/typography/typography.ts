/**
 * Typography for the typography plugin (SmartyPants, Obsidian's Smart
 * Typography): curly quotes and apostrophes, en and em dashes, the
 * ellipsis, and tidy spaces. Pure, DOM-free, tested in
 * typography.test.ts.
 *
 * Quote changes keep the text's length (one character for one), so a
 * page-wide run sees the words around bold and links (htmltext.ts).
 */

const OPEN_DOUBLE = "“";
const CLOSE_DOUBLE = "”";
const OPEN_SINGLE = "‘";
const APOSTROPHE = "’";

/** Before an opening quote: the start, a space, an opening bracket, a dash or another opening quote. */
const OPENS_AFTER = /[\s([{—–“‘<-]/;

/** Straight quotes to curly ones, worked out from the characters around each. */
export function smartQuotes(text: string): string {
  const chars = [...text];
  let out = "";
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i]!;
    // What came out before (so an opening quote just made counts as one).
    const before = out.slice(-1);
    const after = chars[i + 1] ?? "";
    const opening = before === "" || OPENS_AFTER.test(before);
    if (ch === '"') {
      out += opening && after !== "" && !/\s/.test(after) ? OPEN_DOUBLE : CLOSE_DOUBLE;
    } else if (ch === "'") {
      // '90s, 'tis: an apostrophe for a missing start of a word.
      const elision = /^\d\d(?!\d)/.test(chars.slice(i + 1, i + 4).join("")) || /^(tis|twas|em|cause|n)\b/i.test(chars.slice(i + 1, i + 7).join(""));
      if (opening && !elision && after !== "" && !/\s/.test(after)) out += OPEN_SINGLE;
      else out += APOSTROPHE;
    } else {
      out += ch;
    }
  }
  return out;
}

/** Curly quotes (and primes, guillemets left alone) back to straight ones. */
export function straightQuotes(text: string): string {
  return text.replace(/[“”„‟″«»]/g, (ch) => (ch === "«" || ch === "»" ? ch : '"')).replace(/[‘’‚‛′]/g, "'");
}

/** "---" to an em dash, "--" to an en dash, "..." to an ellipsis. Arrows ("-->") and lines of dashes are left alone. */
export function smartDashes(text: string): string {
  return text
    .replace(/(?<![-<!])---(?![->])/g, "—")
    .replace(/(?<![-<!])--(?![->])/g, "–")
    .replace(/(?<!\.)\.\.\.(?!\.)/g, "…");
}

/** The ASCII spellings back: dashes and the ellipsis. */
export function plainDashes(text: string): string {
  return text.replace(/—/g, "---").replace(/–/g, "--").replace(/…/g, "...");
}

/** No-break, thin and other odd spaces to plain ones, and runs of spaces to one, keeping each line's indentation. */
export function normalizeSpaces(text: string): string {
  return text
    .replace(/[\u00a0\u2000-\u200a\u202f\u205f\u3000]/g, " ")
    .split(/(\r?\n)/)
    .map((part, index) => {
      if (index % 2 === 1) return part;
      const indent = /^[ \t]*/.exec(part)![0];
      return indent + part.slice(indent.length).replace(/ {2,}/g, " ");
    })
    .join("");
}

/** Quotes, then dashes and ellipses, then spaces. */
export function fixAll(text: string): string {
  return normalizeSpaces(smartDashes(smartQuotes(text)));
}
