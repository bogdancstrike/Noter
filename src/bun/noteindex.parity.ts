/**
 * What the Rust note index's differential tests (noteindex.test.ts) and
 * its benchmark compare: the record the workspace store keeps for a
 * `.noter.html` note, made by the TypeScript pipeline (`docUnits`,
 * `indexNote`, `outlineOf`) from a document, and made in Rust
 * (native/src/note/index.rs) from the very same document; plus documents
 * made at random from the pieces the index reads: links of every kind,
 * tags, mentions, boards, diagrams, drawings, embeds, review threads,
 * properties and page levels.
 */
import { random } from "../../test/helpers/nativediff";
import { docUnits, outlineOf } from "../shared/search";
import type { NoterDoc } from "../shared/types";
import { indexNote } from "../shared/workspaceindex";
import { native } from "./native";
import { nativeRecord } from "./workspace";

/** The mtime both sides date pages by. */
export const MTIME = Date.UTC(2026, 2, 4, 5, 6, 7);

/** The store's record for `doc` as TypeScript makes it, as JSON. */
export function scriptRecordJson(doc: NoterDoc, path: string): string {
  const units = docUnits(doc);
  const entry = indexNote(doc, { path, noteId: "" }, { path, mtime: MTIME, size: 7 }, units);
  return JSON.stringify({ path, mtime: MTIME, size: 7, outline: outlineOf(doc), units, entry });
}

interface NativeIndexer {
  noteIndexText(text: string, path: string): string;
}

/** The test entry point of the Rust note index, or null without it. */
export function nativeIndexer(): NativeIndexer | null {
  const found = native() as Partial<NativeIndexer> | null;
  return found?.noteIndexText ? (found as NativeIndexer) : null;
}

export type Outcome = { kind: "same" } | { kind: "declined" } | { kind: "differs"; detail: string };

/**
 * Reads `text` in Rust (the document and the record made from it) and
 * holds the record to the one TypeScript makes from that document.
 */
export function compareIndex(indexer: NativeIndexer, text: string, path = "/vault/notes/Some note.noter.html"): Outcome {
  const answer = indexer.noteIndexText(text, path);
  if (!answer) return { kind: "declined" };
  const { doc, record } = JSON.parse(answer) as { doc: NoterDoc; record: unknown };
  let script: string;
  try {
    script = scriptRecordJson(doc, path);
  } catch (error) {
    return { kind: "differs", detail: `script throws (${String(error)}), Rust indexed ${JSON.stringify(text.slice(0, 300))}` };
  }
  const mine = JSON.stringify(nativeRecord(JSON.stringify(record), path, MTIME, 7));
  if (mine === script) return { kind: "same" };
  let at = 0;
  while (script[at] === mine[at]) at += 1;
  return {
    kind: "differs",
    detail: `${JSON.stringify(text.slice(0, 300))}\n  script: …${script.slice(Math.max(0, at - 150), at + 150)}\n  native: …${mine.slice(Math.max(0, at - 150), at + 150)}`,
  };
}

export function tallyIndex(indexer: NativeIndexer, texts: string[], path?: string): { same: number; declined: number; differences: string[] } {
  const out = { same: 0, declined: 0, differences: [] as string[] };
  for (const text of texts) {
    const found = compareIndex(indexer, text, path);
    if (found.kind === "same") out.same += 1;
    else if (found.kind === "declined") out.declined += 1;
    else out.differences.push(found.detail);
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * Documents at random, made of what the index reads
 * ------------------------------------------------------------------ */

const WORDS = ["alpha", "Beta", "gamma", "ÉTÉ", "straße", "İstanbul", "ΣΊΣΥΦΟΣ", "日本語", "😀", "x_y", "a-b", "42", "3.14", "über", "ǅ", "ﬁx", "Ⅻ", "٣", "\u0301e", "e\u0301"];
const SPACES = [" ", "  ", "\u00a0", "\n", "\t", "\u2028", "\u3000", "\ufeff", ""];
const HREFS = [
  "#pg0", "#pg1", "#pg2", "#pgnope", "#b0", "#b1", "#b3", "#nope", "#", "#wiki:Other", "#wiki:Other%20note", "#wiki:Note%23Page", "#wiki:%E0%A4", "#wiki:folder%2FX.md%23%5Eabc", "#wiki:",
  "Other.noter.html", "./sub/Other.md#pg9", "../up/Note.markdown#pgX", "/abs/Note.noter.json", "x.noter.html?y=1#pg2", "a%20b.md", "%E0%A4.md", "notes/x.txt", "x.MD", "x.Noter.HTML#pg1#pg2",
  "https://example.com/a.md", "mailto:a@b.c", "javascript:x", "",
];
/** `file:` addresses: the odd ones are left to the script (the URL parser may rewrite them), so they come rarely. */
const FILE_HREFS = [
  "file:///home/me/Note.noter.html", "file:///home/me/Na%20me.md#pg3", "FILE:///C:/x/y.md", "file:///a/../b.md", "file://host/x.md", "file:/x.md",
  "file:///a b.md", "file:///a/%2e%2e/b.md", "file:///x.md#pg1", "file:///x.md?q#pg1", "file:///é.md", "file:///dir/Ünï 名前.noter.html#pg1", "file:///é%20.md", "file:///a|b.md", "file:///a\tb.md",
];
const WIKIS = ["[[Other]]", "[[Other|alias]]", "[[Note#Page]]", "[[folder/Note.md#Heading]]", "[[#Page]]", "[[Note#^block]]", "[[ Spaced ]]", "[[x.markdown]]", "[[a\nb]]", "[[]]", "[[a|b|c]]", "[[Ünïcode#Ⅻ]]", "[[x.noter.html#]]"];
const TAGS = ["#tag", "#Tag", "#a/b", "#a//b/", "#123", "#1/2", "#über", "##double", "(#paren", "x#not", "#tag-x_y", "#日本"];

export class RandomIndexDocs {
  private readonly next: () => number;
  constructor(seed: number) {
    this.next = random(seed);
  }
  chance(p: number): boolean {
    return this.next() < p;
  }
  int(n: number): number {
    return Math.floor(this.next() * n);
  }
  pick<T>(list: readonly T[]): T {
    return list[this.int(list.length)]!;
  }

  /** Plain words with links, tags and mentions typed among them. */
  words(): string {
    let out = "";
    for (let i = this.int(10); i >= 0; i -= 1) {
      const r = this.next();
      if (r < 0.5) out += this.pick(WORDS);
      else if (r < 0.62) out += this.pick(WIKIS);
      else if (r < 0.74) out += this.pick(TAGS);
      else if (r < 0.86) out += `@${this.pick(WORDS)}${this.chance(0.5) ? ` ${this.pick(WORDS)}` : ""}`;
      else if (r < 0.9) out += "@".repeat(1 + this.int(2));
      else out += "x".repeat(this.int(70));
      out += this.pick(SPACES);
    }
    return out;
  }

  /** Rich text: words, anchors, tag chips, entities and stray markup. */
  rich(): string {
    let out = "";
    for (let i = this.int(6); i >= 0; i -= 1) {
      const r = this.next();
      if (r < 0.35) out += this.words();
      else if (r < 0.6) {
        const cls = this.pick(["", ' class="mention"', ' class="x mention y"', ' class="mentions"', ' CLASS="mention"']);
        const label = this.pick(["", "Label", "@Someone", " @Spaced ", "<b>bold</b>", "a &amp; b", this.chance(0.05) ? "&constructor;" : "x"]);
        out += `<a${this.chance(0.2) ? " data-x=1" : ""} href="${(this.chance(0.04) ? this.pick(FILE_HREFS) : this.pick(HREFS)).replace(/&/g, "&amp;")}"${cls}>${label}</a>`;
      } else if (r < 0.7) out += `<span class="${this.pick(["tag", "tag x", "x tag", "tags"])}">${this.pick(["#chip", "chip two", "a/b", "", "Ünï"])}</span>`;
      else if (r < 0.8) out += this.chance(0.01) ? "&CONSTRUCTOR;" : this.pick(["&amp;", "&lt;b&gt;", "&#39;", "&nbsp;", "&quot;", "&unknown;", "&"]);
      else if (r < 0.9) out += this.pick(["<br>", "</p>", "<div>", "</li>", "<b>", "</b>", "<", ">", "<a href=\"#pg1\">", "</a>"]);
      else out += this.pick(SPACES);
    }
    return out;
  }

  ids(prefix: string, n: number): string[] {
    return Array.from({ length: n }, (_, i) => `${prefix}${i}`);
  }

  block(blockIds: string[], pageIds: string[]): Record<string, unknown> {
    const id = this.chance(0.9) ? this.pick(blockIds) : this.pick(["", "dup"]);
    const r = this.int(18);
    switch (r) {
      case 0:
        return { kind: "heading", id, level: this.pick([1, 2, 3, 4]), html: this.rich() };
      case 1:
        return { kind: "list", id, style: "bullet", items: Array.from({ length: this.int(4) }, (_, i) => ({ id: `li${i}`, html: this.rich(), indent: this.int(3) })) };
      case 2:
        return { kind: "table", id, rows: Array.from({ length: this.int(3) }, () => ({ cells: Array.from({ length: this.int(3) }, () => ({ html: this.rich() })) })) };
      case 3:
        return { kind: "quote", id, html: this.rich(), cite: this.words() };
      case 4:
        return { kind: "code", id, text: `${this.words()} #notatag [[Code link]]`, language: "ts" };
      case 5:
        return { kind: "image", id, src: "data:image/png;base64,AAAA", alt: this.chance(0.5) ? this.words() : "" };
      case 6:
        return { kind: this.pick(["contents", "divider"]), id, title: this.words() };
      case 7:
        return { kind: "embed", id, pageId: this.chance(0.7) ? this.pick([...pageIds, "pgGone", ""]) : null, blockId: this.chance(0.5) ? this.pick([...blockIds, "gone", ""]) : null };
      case 8:
        return {
          kind: "board",
          id,
          title: this.chance(0.5) ? this.words() : " ",
          columns: [{ id: "todo", title: this.words() }],
          cards: Array.from({ length: this.int(4) }, (_, i) => ({
            id: this.chance(0.9) ? `card${i}` : "card0",
            title: this.words(),
            column: "todo",
            description: this.rich(),
            subtasks: [{ id: `st${i}`, text: this.words(), done: false }],
            comments: [{ id: `cc${i}`, text: this.words(), at: "2026-01-01" }],
            labels: [this.pick(TAGS)],
          })),
        };
      case 9: {
        const elements: Record<string, unknown>[] = [];
        for (let i = this.int(6); i >= 0; i -= 1) {
          const kind = this.pick(["node", "text", "zone", "link", "entity", "rack", "legend"]);
          const element: Record<string, unknown> = { kind, id: this.chance(0.9) ? `el${this.int(5)}` : `el${i}x`, label: this.chance(0.6) ? this.words() : "", text: this.words(), name: this.words(), title: this.words() };
          if (kind === "link") Object.assign(element, { from: { nodeId: "el0" }, to: { nodeId: "el1" } });
          if (kind === "entity") element.fields = [{ id: "f1", name: this.words(), type: "text" }];
          elements.push(element);
        }
        return { kind: "diagram", id, caption: this.chance(0.5) ? this.rich() : "", diagram: { elements } };
      }
      case 10: {
        const elements: unknown[] = [];
        for (let i = this.int(6); i >= 0; i -= 1) {
          const type = this.pick(["text", "frame", "magicframe", "rectangle", "arrow"]);
          const element: Record<string, unknown> = { id: this.chance(0.85) ? `ce${this.int(5)}` : 7, type, x: 1, y: 2 };
          if (this.chance(0.7)) element.text = this.words();
          if (this.chance(0.3)) element.originalText = this.chance(0.8) ? this.words() : null;
          if (this.chance(0.4)) element.name = this.words();
          if (this.chance(0.4)) element.link = this.pick(["", " ", "https://x.y", "[[Linked]]", "@Person here"]);
          if (this.chance(0.15)) element.isDeleted = true;
          elements.push(this.chance(0.95) ? element : "junk");
        }
        return { kind: "canvas", id, caption: this.chance(0.5) ? this.words() : "", scene: { elements, appState: {}, files: {} }, svg: "" };
      }
      case 11:
        return { kind: "cover", id, title: this.rich(), subtitle: this.words(), fields: [{ label: this.words(), value: this.rich() }] };
      case 12:
        return { kind: "timeline", id, rows: [{ label: this.words(), bars: [{ label: this.words(), from: 0, to: 2 }] }] };
      case 13:
        return { kind: "sequence", id, sequence: { actors: [{ id: "a1", name: this.words() }], steps: [{ kind: "message", from: "a1", to: "a1", label: this.words() }] } };
      case 14:
        return { kind: "base", id, caption: this.words() };
      case 15:
        return { kind: "graph", id, pageIds: pageIds.slice(0, 2), caption: this.words() };
      case 16:
        return { kind: "plugin", id, type: "callout.callout", data: { tone: "tip", body: this.rich(), title: this.words() }, text: this.words() };
      default:
        return { kind: "paragraph", id, html: this.rich() };
    }
  }

  page(at: number, pageIds: string[], blockIds: string[]): Record<string, unknown> {
    const page: Record<string, unknown> = {
      id: this.chance(0.95) ? pageIds[at] : this.pick(pageIds),
      title: this.chance(0.8) ? this.words() : this.pick(["", " ", "Other", "Page"]),
      level: this.chance(0.8) ? this.int(4) : this.pick([-1, 9, 1.5, "2"]),
      folderKind: this.chance(0.2) ? this.pick(["module", " ", "Project"]) : "",
      blocks: Array.from({ length: this.int(6) }, () => this.block(blockIds, pageIds)),
    };
    if (this.chance(0.5)) {
      const keys = ["tags", "Tags", "TAGS", "status", "Status", "1", "10", "01", "0", "created", "Date", "updated", "İd", "ΣΑΣ", "4294967295", "4294967294"];
      page.properties = Array.from({ length: this.int(5) }, () => {
        const key = this.pick(keys);
        const value = this.pick([this.words(), [this.pick(TAGS), this.pick(WORDS)], "a, b c", 5, true, null, "2024-05-06", "May 6, 2024", "", [1, 2]]);
        return { key, value, ...(this.chance(0.5) ? { type: this.pick(["text", "list", "tags", "number", "date", "checkbox"]) } : {}) };
      });
    }
    if (this.chance(0.3)) {
      page.threads = Array.from({ length: this.int(3) }, (_, i) => ({
        id: `th${this.int(4)}${i}`,
        anchor: { blockId: this.pick([...blockIds, ""]), field: 0, start: 0, end: 1, quote: "q" },
        comments: Array.from({ length: this.int(3) }, (_, k) => ({ id: `c${k}`, author: "A", at: "2026-01-01", text: this.words() })),
        ...(this.chance(0.4) ? { resolved: { by: "B", at: "2026-01-02" } } : {}),
      }));
    }
    if (this.chance(0.2)) page.comments = Array.from({ length: this.int(3) }, (_, i) => ({ id: `pc${i}`, text: this.words(), at: "2026-01-01" }));
    return page;
  }

  doc(): Record<string, unknown> {
    const count = 1 + this.int(5);
    const pageIds = this.ids("pg", count);
    const blockIds = this.ids("b", 6);
    return { version: 3, title: this.chance(0.8) ? this.words() : this.pick(["", " "]), pages: Array.from({ length: count }, (_, i) => this.page(i, pageIds, blockIds)) };
  }
}
