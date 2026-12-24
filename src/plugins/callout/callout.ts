/**
 * The callout block's data and its printed, Markdown and plain forms,
 * DOM-free (the plugin's index.ts draws and edits it).
 *
 * Markdown is Obsidian's and GitHub's callout: `> [!warning] Title`
 * then the body as quoted lines. Reading Markdown, a quote that came
 * from a callout without a title of its own (Noter's reader keeps the
 * type as the quote's citation) turns back into a callout.
 */
import { escapeHtml, plainText } from "../../shared/richtext";
import type { Block, JsonValue, NoterDoc } from "../../shared/types";
import { pluginBlock } from "../../shared/pluginblocks";

export const TONES = ["note", "tip", "warning", "danger"] as const;
export type Tone = (typeof TONES)[number];

export const TONE_LABEL: Record<Tone, string> = { note: "Note", tip: "Tip", warning: "Warning", danger: "Danger" };
export const TONE_ICON: Record<Tone, string> = { note: "lucide:info", tip: "lucide:lightbulb", warning: "lucide:triangle-alert", danger: "lucide:octagon-alert" };

/** Other callout types Markdown uses, read as the nearest tone. */
const ALIASES: Record<string, Tone> = {
  note: "note",
  info: "note",
  abstract: "note",
  summary: "note",
  quote: "note",
  important: "note",
  todo: "note",
  tip: "tip",
  hint: "tip",
  success: "tip",
  check: "tip",
  done: "tip",
  question: "tip",
  warning: "warning",
  caution: "warning",
  attention: "warning",
  danger: "danger",
  error: "danger",
  failure: "danger",
  bug: "danger",
};

/** Each tone's line and paper colours on paper. */
const PRINT_COLOURS: Record<Tone, [string, string]> = {
  note: ["#2563eb", "#eff6ff"],
  tip: ["#15803d", "#f0fdf4"],
  warning: ["#b45309", "#fffbeb"],
  danger: ["#b91c1c", "#fef2f2"],
};

export interface Callout {
  tone: Tone;
  title: string;
  body: string;
}

export const TYPE = "callout.callout";

/** A callout from whatever the block holds (a hand-edited file, an older plugin). */
export function calloutOf(data: JsonValue | unknown): Callout {
  const raw = (data && typeof data === "object" && !Array.isArray(data) ? data : {}) as Record<string, unknown>;
  const tone = TONES.includes(raw.tone as Tone) ? (raw.tone as Tone) : "note";
  return { tone, title: typeof raw.title === "string" ? raw.title : "", body: typeof raw.body === "string" ? raw.body : "" };
}

export function calloutText(data: unknown): string {
  const callout = calloutOf(data);
  return [callout.title, callout.body].filter((part) => part.trim()).join("\n");
}

export function calloutHtml(data: unknown): string {
  const callout = calloutOf(data);
  const title = callout.title.trim() || TONE_LABEL[callout.tone];
  const body = callout.body
    .split(/\n{2,}/)
    .filter((part) => part.trim())
    .map((part) => `<p>${escapeHtml(part).replace(/\n/g, "<br>")}</p>`)
    .join("");
  // Styled in place: the saved file, print and PDF know nothing of the plugin's stylesheet.
  const [line, paper] = PRINT_COLOURS[callout.tone];
  return (
    `<aside class="noter-callout noter-callout--${callout.tone}" role="note" style="border-left:4px solid ${line};background:${paper};padding:6px 12px;margin:0.6em 0;border-radius:4px">` +
    `<p style="margin:0.2em 0;color:${line}"><b>${escapeHtml(title)}</b></p>${body.replace(/<p>/g, '<p style="margin:0.2em 0">')}</aside>`
  );
}

export function calloutMarkdown(data: unknown): string {
  const callout = calloutOf(data);
  const head = `> [!${callout.tone}]${callout.title.trim() ? ` ${callout.title.trim()}` : ""}`;
  const lines = callout.body.split("\n").map((line) => (line.trim() ? `> ${line}` : ">"));
  return [head, ...(callout.body.trim() ? lines : [])].join("\n");
}

/**
 * Quotes in a Markdown note that were callouts without a title (their
 * citation is the callout's type: "Warning", "NOTE") become callouts
 * again. Returns how many changed.
 */
export function calloutsFromQuotes(doc: NoterDoc): number {
  let count = 0;
  for (const page of doc.pages) {
    page.blocks = page.blocks.map((block): Block => {
      if (block.kind !== "quote") return block;
      const cite = block.cite.trim().toLowerCase();
      if (!Object.hasOwn(ALIASES, cite)) return block;
      const tone = ALIASES[cite]!;
      count += 1;
      const body = block.html
        .split(/<br\s*\/?>/i)
        .map((line) => plainText(line).trim())
        .join("\n")
        .trim();
      const data = { tone, title: "", body };
      const made = pluginBlock(TYPE, data, calloutText(data));
      made.id = block.id;
      return made;
    });
  }
  return count;
}

/** The callout's look, on screen and printed; colours follow the app's theme variables where it has them. */
export const CALLOUT_CSS = `
.callout { border-left: 4px solid var(--callout); border-radius: var(--radius, 6px); background: color-mix(in srgb, var(--callout) 10%, transparent); padding: 8px 12px; }
.callout--note { --callout: #3b82f6; }
.callout--tip { --callout: #16a34a; }
.callout--warning { --callout: #d97706; }
.callout--danger { --callout: #dc2626; }
.callout__head { display: flex; align-items: center; gap: 8px; color: var(--callout); }
.callout__icon { display: flex; }
.callout__title { flex: 1; min-width: 0; border: 0; background: none; font: inherit; font-weight: 650; color: inherit; padding: 2px 0; outline: none; }
.callout__title::placeholder { color: inherit; opacity: 0.75; }
.callout__tone { border: 0; background: none; font: inherit; font-size: 12px; color: inherit; cursor: pointer; }
.callout__body { display: block; width: 100%; box-sizing: border-box; border: 0; background: none; font: inherit; color: var(--text); resize: none; overflow: hidden; padding: 4px 0 0; outline: none; min-height: 1.6em; }
`;

