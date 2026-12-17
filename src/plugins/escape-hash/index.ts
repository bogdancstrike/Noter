/**
 * Escape & hash: checksums of the selection (MD5, CRC-32, Adler-32),
 * hex and binary, ROT13/ROT47, and string escapes for JavaScript, C,
 * the shell and SQL. Base64, URL, HTML and SHA are in the `encode`
 * plugin. The functions are in escape.ts.
 */
import { definePlugin } from "../../mainview/plugins/api";
import { sourceText, transformText } from "../common";
import * as e from "./escape";

const HASHES: { id: string; title: string; keywords: string; fn: (text: string) => string }[] = [
  { id: "md5", title: "MD5 of the selection", keywords: "hash digest checksum md5sum", fn: e.md5 },
  { id: "crc32", title: "CRC-32 of the selection", keywords: "hash checksum crc zip", fn: e.crc32 },
  { id: "adler32", title: "Adler-32 of the selection", keywords: "hash checksum zlib", fn: e.adler32 },
];

const TRANSFORMS: { id: string; title: string; keywords: string; fn: (text: string) => string }[] = [
  { id: "hex-encode", title: "Hex encode", keywords: "hexadecimal bytes utf-8 encode", fn: e.hexEncode },
  { id: "hex-decode", title: "Hex decode", keywords: "hexadecimal bytes utf-8 decode", fn: e.hexDecode },
  { id: "binary-encode", title: "Binary encode", keywords: "bits bytes 01 encode", fn: e.binaryEncode },
  { id: "binary-decode", title: "Binary decode", keywords: "bits bytes 01 decode", fn: e.binaryDecode },
  { id: "rot13", title: "ROT13", keywords: "caesar cipher rotate obfuscate spoiler", fn: e.rot13 },
  { id: "rot47", title: "ROT47", keywords: "caesar cipher rotate obfuscate", fn: e.rot47 },
  { id: "js-escape", title: "Escape as a JavaScript string", keywords: "js json backslash quote string literal", fn: e.jsEscape },
  { id: "js-unescape", title: "Unescape a JavaScript string", keywords: "js backslash string literal \\n", fn: e.jsUnescape },
  { id: "c-escape", title: "Escape as a C string", keywords: "c cpp backslash octal string literal", fn: e.cEscape },
  { id: "c-unescape", title: "Unescape a C string", keywords: "c cpp backslash octal string literal", fn: e.cUnescape },
  { id: "escape-quotes", title: "Backslash-escape quotes", keywords: "quote backslash addslashes", fn: e.escapeQuotes },
  { id: "shell-quote", title: "Quote for the shell", keywords: "bash sh posix single quote argument", fn: e.shellQuote },
  { id: "sql-quote", title: "Quote as an SQL string", keywords: "sql database single quote literal", fn: e.sqlQuote },
];

export default definePlugin({
  id: "escape-hash",
  name: "Escape & hash",
  version: "1.0.0",
  description: "MD5, CRC-32 and Adler-32 checksums; hex, binary, ROT13; JavaScript, C, shell and SQL string escapes.",

  activate(api) {
    for (const hash of HASHES) {
      api.registerCommand({
        id: hash.id,
        title: hash.title,
        keywords: hash.keywords,
        run: async () => {
          const text = sourceText(api);
          if (!text) {
            api.ui.toast("Select some text, or put the caret in a text or code block, first");
            return;
          }
          const digest = hash.fn(text);
          const copied = await api.ui.copy(digest);
          api.ui.show(hash.title.replace(" of the selection", ""), `${digest}\n\n${copied ? "Copied to the clipboard." : ""}`.trim());
        },
      });
    }
    for (const tool of TRANSFORMS) {
      api.registerCommand({ id: tool.id, title: tool.title, keywords: `${tool.keywords} selection`, run: () => void transformText(api, tool.fn) });
    }
  },
});
