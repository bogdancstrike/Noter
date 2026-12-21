/**
 * The Electrobun twin of native/src/rpc/filetypes.rs `exportRendered`,
 * kept minimal until src/bun goes (the Tauri app is the default): writes
 * what a plugin's file type rendered in the view (text, bytes, a zip such
 * as a .docx, or HTML printed to PDF).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import type { RenderedFile, SaveResult } from "../shared/types";
import { getSettings } from "./files";
import { writeHtmlPdf } from "./pdf";
import { zip } from "./zip";

export async function writeRendered(rendered: RenderedFile, path: string): Promise<string> {
  const full = resolve(path);
  mkdirSync(dirname(full), { recursive: true });
  if ("error" in rendered) throw new Error(rendered.error);
  if ("text" in rendered) writeFileSync(full, rendered.text, "utf8");
  else if ("base64" in rendered) writeFileSync(full, Buffer.from(rendered.base64, "base64"));
  else if ("entries" in rendered) writeFileSync(full, zip(rendered.entries.map((entry) => ({ name: entry.name, data: entry.base64 !== undefined ? new Uint8Array(Buffer.from(entry.base64, "base64")) : (entry.text ?? "") }))));
  else if ("pdf" in rendered) await writeHtmlPdf(getSettings().printComments && rendered.pdfComments ? rendered.pdfComments : rendered.pdf, full);
  else writeFileSync(full, rendered.mspdi, "utf8");
  return full;
}

/** `exportRendered({ rendered, extension, filename, directory? })`, the folder asked for when not given. */
export async function exportRendered(
  params: { rendered: RenderedFile; extension: string; filename: string; directory?: string },
  pickFolder: () => Promise<string | null>,
): Promise<SaveResult> {
  const folder = params.directory || (await pickFolder());
  if (!folder) return { cancelled: true, path: null, message: "" };
  const extension = `.${params.extension.replace(/^\.+/, "").toLowerCase()}`;
  const stem = (params.filename.trim() || "note").replace(new RegExp(`${extension.replace(".", "\\.")}$`, "i"), "");
  try {
    const written = await writeRendered(params.rendered, join(folder, `${stem}${extension}`));
    return { cancelled: false, path: written, message: `Exported ${basename(written)}` };
  } catch (error) {
    return { cancelled: true, path: null, message: error instanceof Error ? error.message : String(error) };
  }
}
