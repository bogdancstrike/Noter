import { classHighlighter, highlightCode } from "@lezer/highlight";
import { languageNow } from "./codelangs";
import { escapeHtml } from "./richtext";

/**
 * Code as highlighted HTML, for the saved file and the PDF: the text,
 * escaped, with `<span class="tok-…">` around each token.
 *
 * DOM-free. The grammar comes from the language registry
 * (`codelangs.ts`); its parser runs here exactly as it does in the
 * editor, and `classHighlighter` names the tokens with the same
 * `tok-*` classes the editor uses, so one palette (`codeTokenCss`)
 * colours both. An unknown language, plain text, or a plugin language
 * still loading gives the plain escaped text.
 */

/** Past this, the saved file gets plain text rather than a slow parse. */
const MAX_HIGHLIGHT = 200_000;

export function highlightCodeHtml(text: string, language: string | null | undefined): string {
  const support = text && text.length <= MAX_HIGHLIGHT ? languageNow(language) : null;
  if (!support) return escapeHtml(text);
  try {
    const tree = support.language.parser.parse(text);
    let out = "";
    highlightCode(
      text,
      tree,
      classHighlighter,
      (piece, classes) => {
        const escaped = escapeHtml(piece);
        out += classes ? `<span class="${classes}">${escaped}</span>` : escaped;
      },
      () => {
        out += "\n";
      },
    );
    return out;
  } catch {
    return escapeHtml(text);
  }
}

/**
 * The token palette, for a dark code panel. Plain colour rules only, so
 * WeasyPrint draws them. `scope` prefixes every rule ("pre", ".cm-editor").
 */
export function codeTokenCss(scope: string): string {
  const rules: [string, string][] = [
    [".tok-keyword", "color: #c792ea"],
    [".tok-operator", "color: #89ddff"],
    [".tok-punctuation", "color: #a6accd"],
    [".tok-comment", "color: #7f8ca3; font-style: italic"],
    [".tok-meta", "color: #f78c6c"],
    [".tok-string", "color: #c3e88d"],
    [".tok-string2", "color: #f07178"],
    [".tok-number", "color: #f78c6c"],
    [".tok-bool", "color: #ff9cac"],
    [".tok-atom", "color: #ff9cac"],
    [".tok-literal", "color: #f78c6c"],
    [".tok-variableName", "color: #e2e8f0"],
    [".tok-variableName.tok-definition", "color: #82aaff"],
    [".tok-variableName2", "color: #ffcb6b"],
    [".tok-propertyName", "color: #82aaff"],
    [".tok-propertyName.tok-definition", "color: #82aaff"],
    [".tok-typeName", "color: #ffcb6b"],
    [".tok-className", "color: #ffcb6b"],
    [".tok-namespace", "color: #ffcb6b"],
    [".tok-macroName", "color: #f78c6c"],
    [".tok-labelName", "color: #ffcb6b"],
    [".tok-heading", "color: #82aaff; font-weight: bold"],
    [".tok-emphasis", "font-style: italic"],
    [".tok-strong", "font-weight: bold"],
    [".tok-link", "color: #89ddff; text-decoration: underline"],
    [".tok-url", "color: #89ddff"],
    [".tok-inserted", "color: #c3e88d"],
    [".tok-deleted", "color: #f07178"],
    [".tok-invalid", "color: #ff5370"],
  ];
  return rules.map(([sel, body]) => `${scope} ${sel} { ${body}; }`).join("\n");
}
