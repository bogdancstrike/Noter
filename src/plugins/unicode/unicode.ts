/**
 * Unicode clean-ups for the unicode plugin: accents, normal forms,
 * invisible characters, ASCII transliteration, code points and
 * `\uXXXX` escapes. Pure, DOM-free, tested in unicode.test.ts.
 */
import { escapeHtml } from "../../shared/richtext";

/** A letter of a script whose marks are accents, and its marks. In others (Devanagari, Japanese, Arabic) a mark is part of the letter. */
const ACCENTED = /([\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}])\p{M}+/gu;

/** "Crème brûlée" → "Creme brulee". Letters that are not a base plus a mark (ø, ß) stay. */
export function stripAccents(text: string): string {
  return text.normalize("NFD").replace(ACCENTED, "$1").normalize("NFC");
}

export type NormalForm = "NFC" | "NFD" | "NFKC" | "NFKD";

export function normalizeForm(text: string, form: NormalForm): string {
  return text.normalize(form);
}

/** Zero-width spaces and joiners, the byte-order mark, soft hyphens, word joiners and bidi controls. */
const INVISIBLE = /[\u00ad\u034f\u061cᅟᅠ\u17b4\u17b5\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206fㅤ\ufeffﾠ]/g;

export function removeInvisible(text: string): string {
  return text.replace(INVISIBLE, "");
}

/** How many invisible characters a text holds. */
export function countInvisible(text: string): number {
  return text.match(INVISIBLE)?.length ?? 0;
}

const LETTERS: Record<string, string> = {
  "ß": "ss",
  "ẞ": "SS",
  "æ": "ae",
  "Æ": "AE",
  "œ": "oe",
  "Œ": "OE",
  "ø": "o",
  "Ø": "O",
  "ł": "l",
  "Ł": "L",
  "đ": "d",
  "Đ": "D",
  "ð": "d",
  "Ð": "D",
  "þ": "th",
  "Þ": "Th",
  "ı": "i",
  "ħ": "h",
  "Ħ": "H",
  "‘": "'",
  "’": "'",
  "‚": "'",
  "‛": "'",
  "′": "'",
  "“": '"',
  "”": '"',
  "„": '"',
  "‟": '"',
  "″": '"',
  "«": "<<",
  "»": ">>",
  "‹": "<",
  "›": ">",
  "‐": "-",
  "‑": "-",
  "‒": "-",
  "–": "-",
  "—": "--",
  "―": "--",
  "−": "-",
  "…": "...",
  "•": "*",
  "·": ".",
  "×": "x",
  "÷": "/",
  "→": "->",
  "←": "<-",
  "↔": "<->",
  "⇒": "=>",
  "≤": "<=",
  "≥": ">=",
  "≠": "!=",
  "©": "(c)",
  "®": "(R)",
  "™": "(TM)",
  "€": "EUR",
  "£": "GBP",
  "\u00a0": " ",
};

/**
 * Plain ASCII where it can be had: accents dropped, ligatures and
 * Nordic, German and Polish letters spelled out, typographic quotes and
 * dashes made plain, compatibility forms (ﬁ, ², ½) unfolded. Anything
 * still outside ASCII (CJK, emoji) is kept.
 */
export function toAscii(text: string): string {
  let out = "";
  for (const ch of text) {
    if (ch <= "\u007f") out += ch;
    else if (LETTERS[ch] !== undefined) out += LETTERS[ch];
    else {
      const folded = ch.normalize("NFKD").replace(/\p{M}+/gu, "").replace(/⁄/g, "/");
      out += [...folded].every((c) => c <= "\u007f") && folded ? folded : ch;
    }
  }
  return out;
}

/** "U+00E9" for one code point. */
export function codePointLabel(ch: string): string {
  return `U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`;
}

/** A readable stand-in for characters that do not show: controls, spaces, marks. */
function visible(ch: string): string {
  if (/[\p{Cc}\p{Cf}\p{Z}]/u.test(ch)) return "·";
  if (/\p{M}/u.test(ch)) return `◌${ch}`;
  return ch;
}

/** One row per character: the character, its code point, UTF-8 bytes and the category it is in. */
export function codePoints(text: string, limit = 500): { char: string; code: string; utf8: string; kind: string }[] {
  const encoder = new TextEncoder();
  return [...text].slice(0, limit).map((ch) => ({
    char: visible(ch),
    code: codePointLabel(ch),
    utf8: [...encoder.encode(ch)].map((byte) => byte.toString(16).toUpperCase().padStart(2, "0")).join(" "),
    kind: categoryOf(ch),
  }));
}

const CATEGORIES: [RegExp, string][] = [
  [/\p{Lu}/u, "Upper-case letter"],
  [/\p{Ll}/u, "Lower-case letter"],
  [/\p{L}/u, "Letter"],
  [/\p{M}/u, "Combining mark"],
  [/\p{Nd}/u, "Digit"],
  [/\p{N}/u, "Number"],
  [/\p{Zs}/u, "Space"],
  [/\p{Cc}/u, "Control"],
  [/\p{Cf}/u, "Format (invisible)"],
  [/\p{P}/u, "Punctuation"],
  [/\p{Sc}/u, "Currency"],
  [/\p{S}/u, "Symbol"],
];

export function categoryOf(ch: string): string {
  return CATEGORIES.find(([pattern]) => pattern.test(ch))?.[1] ?? "Other";
}

/** The code point table as markup for a dialog; every value escaped. */
export function codePointsHtml(text: string, limit = 500): string {
  const rows = codePoints(text, limit);
  const count = [...text].length;
  const head = "<tr><th>Char</th><th>Code point</th><th>UTF-8</th><th>Kind</th></tr>";
  const body = rows
    .map((row) => `<tr><td>${escapeHtml(row.char)}</td><td><code>${row.code}</code></td><td><code>${row.utf8}</code></td><td>${escapeHtml(row.kind)}</td></tr>`)
    .join("");
  const more = count > limit ? `<p>First ${limit} of ${count} characters.</p>` : "";
  return `<table class="plugin-table">${head}${body}</table>${more}`;
}

/** Every character outside ASCII as `\uXXXX` (pairs for astral ones, as JavaScript and JSON read them). */
export function escapeUnicode(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    out += code > 0x7e || (code < 0x20 && code !== 0x0a && code !== 0x0d && code !== 0x09) ? `\\u${code.toString(16).padStart(4, "0")}` : text[i];
  }
  return out;
}

/** `\uXXXX`, `\u{1F600}` and `\xXX` escapes back to characters. A surrogate pair written as two escapes joins up. */
export function unescapeUnicode(text: string): string {
  return text.replace(/\\u\{([0-9a-fA-F]{1,6})\}|\\u([0-9a-fA-F]{4})|\\x([0-9a-fA-F]{2})/g, (whole, braced?: string, four?: string, two?: string) => {
    const code = Number.parseInt(braced ?? four ?? two!, 16);
    if (code > 0x10ffff) return whole;
    return four ? String.fromCharCode(code) : String.fromCodePoint(code);
  });
}
