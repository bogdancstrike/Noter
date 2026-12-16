/**
 * Text tools: sorting, de-duplicating and re-casing the selection (or the
 * whole field, or the code block the caret is in, when nothing is
 * selected). The transforms themselves are in transforms.ts.
 */
import { definePlugin } from "../../mainview/plugins/api";
import * as t from "./transforms";

const TOOLS: { id: string; title: string; keywords?: string; fn: (text: string) => string }[] = [
  { id: "sort-lines", title: "Sort lines (A→Z)", keywords: "order alphabetical natural", fn: (s) => t.sortLines(s) },
  { id: "sort-lines-desc", title: "Sort lines (Z→A)", keywords: "order descending reverse", fn: (s) => t.sortLines(s, { descending: true }) },
  { id: "unique-lines", title: "Unique lines", keywords: "dedupe duplicates remove distinct", fn: (s) => t.uniqueLines(s) },
  { id: "reverse-lines", title: "Reverse lines", keywords: "flip order", fn: t.reverseLines },
  { id: "reverse-text", title: "Reverse characters", keywords: "mirror backwards", fn: t.reverseText },
  { id: "trim-lines", title: "Trim whitespace", keywords: "strip spaces", fn: t.trimLines },
  { id: "remove-blank-lines", title: "Remove blank lines", keywords: "empty", fn: t.removeBlankLines },
  { id: "upper", title: "UPPER CASE", keywords: "uppercase capitals", fn: t.upperCase },
  { id: "lower", title: "lower case", keywords: "lowercase", fn: t.lowerCase },
  { id: "title", title: "Title Case", keywords: "capitalize headline", fn: t.titleCase },
  { id: "sentence", title: "Sentence case", keywords: "capitalize", fn: t.sentenceCase },
  { id: "camel", title: "camelCase", keywords: "camel identifier", fn: t.camelCase },
  { id: "pascal", title: "PascalCase", keywords: "pascal upper camel identifier", fn: t.pascalCase },
  { id: "snake", title: "snake_case", keywords: "snake underscore identifier", fn: t.snakeCase },
  { id: "constant", title: "CONSTANT_CASE", keywords: "screaming snake upper", fn: t.constantCase },
  { id: "kebab", title: "kebab-case", keywords: "kebab dash hyphen", fn: t.kebabCase },
  { id: "slugify", title: "Slugify", keywords: "url slug permalink", fn: t.slugify },
];

export default definePlugin({
  id: "text-tools",
  name: "Text tools",
  version: "1.0.0",
  description: "Sort, de-duplicate, reverse, trim and change the case of selected text.",

  activate(api) {
    for (const tool of TOOLS) {
      api.registerCommand({
        id: tool.id,
        category: "Text",
        title: tool.title,
        keywords: `${tool.keywords ?? ""} selection transform`,
        run: () => {
          if (!api.editor.transformSelection(tool.fn)) api.ui.toast("Select some text (or put the caret in a field) first");
        },
      });
    }
  },
});
