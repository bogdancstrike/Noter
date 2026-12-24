/** Encode: Base64, URL and HTML encoding both ways, and SHA hashes of the selection. */
import { definePlugin } from "../../mainview/plugins/api";
import { decodeEntities } from "../../shared/encode";
import * as e from "./encode";

export default definePlugin({
  id: "encode",
  name: "Encode",
  version: "1.0.0",
  description: "Base64, URL and HTML encode/decode, and SHA-1/256/512 of the selection.",

  activate(api) {
    const transform = (id: string, title: string, keywords: string, fn: (text: string) => string) =>
      api.registerCommand({
        id,
        category: "Encode",
        title,
        keywords,
        run: () => {
          if (!api.editor.transformSelection(fn)) api.ui.toast("Select some text first");
        },
      });
    transform("base64-encode", "Base64 encode", "btoa", e.base64Encode);
    transform("base64-decode", "Base64 decode", "atob", e.base64Decode);
    transform("url-encode", "URL encode", "percent uri component escape", e.urlEncode);
    transform("url-decode", "URL decode", "percent uri component unescape", e.urlDecode);
    transform("html-escape", "HTML escape", "entities encode", e.htmlEscape);
    transform("html-unescape", "HTML unescape", "entities decode", decodeEntities);

    const hash = (id: string, title: string, fn: (text: string) => Promise<string>) =>
      api.registerCommand({
        id,
        category: "Encode",
        title,
        keywords: "hash digest checksum",
        run: async () => {
          const text = api.editor.selection() || api.editor.fieldText() || api.document.codeBlock()?.text || "";
          if (!text) {
            api.ui.toast("Select some text first");
            return;
          }
          const digest = await fn(text);
          const copied = await api.ui.copy(digest);
          api.ui.show(title, `${digest}\n\n${copied ? "Copied to the clipboard." : ""}`);
        },
      });
    hash("sha256", "SHA-256 of selection", e.sha256);
    hash("sha1", "SHA-1 of selection", e.sha1);
    hash("sha512", "SHA-512 of selection", e.sha512);
  },
});
