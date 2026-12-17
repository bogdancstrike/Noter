/** A page title for a block moved to its own page: its first words, or what kind of block it is. */
import { BLOCK_LABEL } from "../../shared/document";
import { plainText } from "../../shared/richtext";
import type { Block } from "../../shared/types";
import { titleFromText } from "./refactor";

export function snippetTitle(block: Block): string {
  let text = "";
  if (block.kind === "paragraph" || block.kind === "heading" || block.kind === "quote") text = plainText(block.html);
  else if (block.kind === "list") text = plainText(block.items[0]?.html ?? "");
  else if (block.kind === "code") text = block.text;
  else if ("caption" in block && typeof block.caption === "string") text = block.caption;
  return titleFromText(text) || BLOCK_LABEL[block.kind];
}
