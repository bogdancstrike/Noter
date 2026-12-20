/**
 * Word export: the writer is shared/docx.ts (the view runs it too, under
 * Tauri); here its parts are zipped (bun/zip.ts, native when it can).
 */
import { docxEntries, type DocxOptions } from "../shared/docx";
import type { NoterDoc } from "../shared/types";
import { zip } from "./zip";

export * from "../shared/docx";

export function toDocx(doc: NoterDoc, options: DocxOptions = {}): Uint8Array {
  return zip(docxEntries(doc, options));
}
