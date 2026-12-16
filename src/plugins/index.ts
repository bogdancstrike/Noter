/**
 * The built-in plugins, in the order they start. A plain list: add a
 * plugin by importing it and naming it below, or let the CLI do it:
 *
 *   bun run noter generate plugin "My plugin" --builtin
 *
 * The CLI inserts before the two "noter-cli" marker comments; keep them.
 */
import type { NoterPlugin } from "../mainview/plugins/api";
import syntaxHighlighting from "./syntax-highlighting";
import textTools from "./text-tools";
import insert from "./insert";
import csvTools from "./csv-tools";
import jsonTools from "./json-tools";
import encode from "./encode";
import wordCount from "./word-count";
// noter-cli: imports above

export const BUILTIN_PLUGINS: NoterPlugin[] = [
  syntaxHighlighting,
  textTools,
  insert,
  csvTools,
  jsonTools,
  encode,
  wordCount,
  // noter-cli: plugins above
];
