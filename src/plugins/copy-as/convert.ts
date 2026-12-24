/**
 * A page's blocks as HTML or plain text, for the copy-as plugin. Rich
 * text is kept as stored (it is already sanitized markup); everything
 * else is escaped. Pure and DOM-free, tested in convert.test.ts.
 */
import { blockLabel } from "../../shared/document";
import { escapeHtml, plainText } from "../../shared/richtext";
import type { Block, ListBlock } from "../../shared/types";

function listHtml(block: ListBlock): string {
  const tag = block.style === "ordered" ? "ol" : "ul";
  let out = "";
  let levels = 0;
  for (const item of block.items) {
    const target = Math.max(0, item.indent) + 1;
    while (levels > target) {
      out += `</li></${tag}>`;
      levels -= 1;
    }
    if (levels === target) out += "</li>";
    while (levels < target) {
      out += `<${tag}>`;
      levels += 1;
    }
    const box = block.style === "todo" ? `<input type="checkbox" disabled${item.done ? " checked" : ""}> ` : "";
    out += `<li>${box}${item.html}`;
  }
  while (levels > 0) {
    out += `</li></${tag}>`;
    levels -= 1;
  }
  return out;
}

export function blockToHtml(block: Block): string {
  switch (block.kind) {
    case "heading":
      return `<h${block.level}>${block.html}</h${block.level}>`;
    case "paragraph":
      return `<p>${block.html}</p>`;
    case "list":
      return listHtml(block);
    case "table": {
      const rows = block.rows.map((row, index) => {
        const cell = block.header && index === 0 ? "th" : "td";
        return `<tr>${row.cells.map((entry) => `<${cell}>${entry.html}</${cell}>`).join("")}</tr>`;
      });
      const head = block.header && rows.length ? `<thead>${rows.shift()}</thead>` : "";
      return `<table>${head}<tbody>${rows.join("")}</tbody></table>`;
    }
    case "quote":
      return `<blockquote>${block.html}${block.cite.trim() ? `<cite>${escapeHtml(block.cite.trim())}</cite>` : ""}</blockquote>`;
    case "code":
      return `<pre><code${block.language ? ` class="language-${escapeHtml(block.language)}"` : ""}>${escapeHtml(block.text)}</code></pre>`;
    case "divider":
      return "<hr>";
    case "image": {
      if (!block.src) return "";
      const img = `<img src="${escapeHtml(block.src)}" alt="${escapeHtml(block.alt)}">`;
      return block.caption ? `<figure>${img}<figcaption>${escapeHtml(block.caption)}</figcaption></figure>` : img;
    }
    default:
      // Escaped: a kind this version does not know is named as its file names it.
      return `<!-- ${escapeHtml(blockLabel(block))} -->`;
  }
}

/** Blocks as an HTML fragment, one block per line. */
export function blocksToHtml(blocks: readonly Block[]): string {
  return blocks.map(blockToHtml).filter(Boolean).join("\n");
}

export function blockToText(block: Block): string {
  switch (block.kind) {
    case "heading":
    case "paragraph":
      return plainText(block.html);
    case "quote":
      return `${plainText(block.html)}${block.cite.trim() ? ` — ${block.cite.trim()}` : ""}`;
    case "list":
      return block.items
        .map((item, index) => {
          const mark = block.style === "ordered" ? `${index + 1}.` : block.style === "todo" ? (item.done ? "[x]" : "[ ]") : block.style === "bullet" ? "-" : "";
          return `${"  ".repeat(item.indent)}${mark ? `${mark} ` : ""}${plainText(item.html)}`;
        })
        .join("\n");
    case "table":
      return block.rows.map((row) => row.cells.map((cell) => plainText(cell.html)).join("\t")).join("\n");
    case "code":
      return block.text;
    case "image":
      return block.caption || block.alt;
    case "divider":
      return "---";
    default:
      return "caption" in block && typeof block.caption === "string" ? block.caption : "";
  }
}

/** Blocks as plain text, a blank line between blocks. */
export function blocksToText(blocks: readonly Block[]): string {
  return blocks.map(blockToText).filter((text) => text.trim()).join("\n\n");
}
