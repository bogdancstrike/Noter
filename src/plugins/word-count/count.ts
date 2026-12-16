/** Counting words for the word-count plugin. Pure, DOM-free. */
import { plainText } from "../../shared/richtext";
import type { Block } from "../../shared/types";

export interface TextStats {
  words: number;
  characters: number;
  charactersNoSpaces: number;
  lines: number;
  paragraphs: number;
  /** At 230 words a minute, rounded up; 0 for no words. */
  readingMinutes: number;
  /** Aloud, at 150 words a minute. */
  speakingMinutes: number;
}

const WORD = /[\p{L}\p{N}]+(?:['’\-.][\p{L}\p{N}]+)*/gu;
/** Scripts written without spaces count a word per character. */
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu;

export function textStats(text: string): TextStats {
  const cjk = text.match(CJK)?.length ?? 0;
  const words = (text.replace(CJK, " ").match(WORD)?.length ?? 0) + cjk;
  const characters = [...text].length;
  const charactersNoSpaces = [...text.replace(/\s+/g, "")].length;
  const lines = text ? text.split(/\r?\n/).length : 0;
  const paragraphs = text.split(/\n\s*\n/).filter((part) => part.trim()).length;
  return {
    words,
    characters,
    charactersNoSpaces,
    lines,
    paragraphs,
    readingMinutes: words ? Math.ceil(words / 230) : 0,
    speakingMinutes: words ? Math.ceil(words / 150) : 0,
  };
}

/** The words a block holds, as plain text (one line per item, row or cell group). */
export function blockText(block: Block): string {
  switch (block.kind) {
    case "heading":
    case "paragraph":
      return plainText(block.html);
    case "quote":
      return [plainText(block.html), block.cite].filter(Boolean).join("\n");
    case "list":
      return block.items.map((item) => plainText(item.html)).join("\n");
    case "table":
      return block.rows.map((row) => row.cells.map((cell) => plainText(cell.html)).join(" ")).join("\n");
    case "code":
      return block.text;
    default:
      return "";
  }
}

export function blocksText(blocks: readonly Block[]): string {
  return blocks
    .map(blockText)
    .filter((text) => text.trim())
    .join("\n\n");
}

export function describeStats(stats: TextStats): string {
  const minutes = (n: number) => (n === 0 ? "0 min" : n === 1 ? "1 min" : `${n} min`);
  return [
    `Words: ${stats.words.toLocaleString()}`,
    `Characters: ${stats.characters.toLocaleString()} (${stats.charactersNoSpaces.toLocaleString()} without spaces)`,
    `Lines: ${stats.lines.toLocaleString()}`,
    `Paragraphs: ${stats.paragraphs.toLocaleString()}`,
    `Reading time: ${minutes(stats.readingMinutes)}`,
    `Speaking time: ${minutes(stats.speakingMinutes)}`,
  ].join("\n");
}
