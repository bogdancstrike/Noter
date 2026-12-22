/**
 * Word: .docx files as a file type (docs/PLUGINS.md, File types). A .docx
 * opens as a note (the back end's reader: headings, lists, tables,
 * pictures, links, footnotes, review comments), keeps the file as its own and is saved
 * back to it as a .docx; any note, page or selection is exported as one,
 * plain or with an export preset (heading font and colour, running heads
 * and footers). Old Word (.doc) and RTF files open as notes. The writer
 * is shared/docx.ts; review comments go both ways as Word comments.
 */
import { definePlugin, type FileWriteContext, type PluginAPI } from "../../mainview/plugins/api";
import type { NoterDoc } from "../../shared/types";
import { wordEntries } from "./render";

/** The PNGs Word wants beside every drawing: only the view can draw them (none in tests). */
async function rasters(doc: NoterDoc): Promise<Record<string, string>> {
  if (typeof document === "undefined" || typeof HTMLCanvasElement === "undefined") return {};
  const { docxRasters } = await import("../../mainview/raster");
  return docxRasters(doc);
}

async function writeDocx(doc: NoterDoc, ctx: FileWriteContext) {
  return { entries: wordEntries(doc, { rasters: await rasters(doc), ...(ctx.preset ? { preset: ctx.preset, project: ctx.whole.title } : {}) }) };
}

/** Asks for one of the export presets; null when cancelled. */
async function choosePreset(api: PluginAPI) {
  const presets = api.files.presets();
  const id = await api.ui.pick(
    "Export with which preset?",
    presets.map((preset) => ({ value: preset.id, label: preset.name, hint: `${preset.theme} theme` })),
  );
  return presets.find((preset) => preset.id === id) ?? null;
}

export default definePlugin({
  id: "word",
  name: "Word",
  version: "1.0.0",
  core: true,
  apiVersion: 3,
  description: "Word documents: open .docx (and .doc, .rtf) as notes, save a .docx back as .docx, export a note, a page or the selection as Word, with a preset's header and footer.",

  activate(api) {
    api.registerFileType({
      id: "docx",
      label: "Word document",
      extensions: [".docx"],
      icon: "lucide:file-text",
      open: "native",
      saveBack: true,
      saveBackNote:
        "Headings, lists, tables, pictures, links, code, callouts and review comments (with their replies, and which are resolved) are kept. What only Word has (its styles and fonts, tracked changes, text boxes, fields) is not: keep a copy, or save as a Noter note.",
      write: writeDocx,
    });
    api.registerFileType({
      id: "doc",
      label: "Word 97–2003 or RTF document",
      extensions: [".doc", ".rtf"],
      icon: "lucide:file-text",
      open: "native",
    });

    const command = (id: string, title: string, keywords: string, run: () => unknown, when?: () => boolean) =>
      api.registerCommand({ id, category: "Word", title, keywords: `${keywords} word docx microsoft office`, ...(when ? { when } : {}), run: async () => void (await run()) });

    command("open", "Open…", "import read file", () => api.files.open());
    command("export-note", "Export note…", "save copy write whole", () => api.files.export("docx"));
    command("export-page", "Export page…", "save copy write this page", () => api.files.export("docx", { scope: "page" }));
    command(
      "export-branch",
      "Export page with its subpages…",
      "save copy write branch children subtree",
      () => api.files.export("docx", { scope: "page", withChildren: true }),
    );
    command("export-selection", "Export selected blocks…", "save copy write selection part", () => api.files.export("docx", { scope: "selection" }), () => !!api.document.block());
    command("export-preset", "Export note with a preset…", "theme cover header footer corporate academic", async () => {
      const preset = await choosePreset(api);
      if (preset) await api.files.export("docx", { preset });
    });
    command("save-as", "Save note as a Word document…", "save as docx keep format write back", () => api.files.saveNoteAs("docx"));
  },
});
