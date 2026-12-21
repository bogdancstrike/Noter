/**
 * PDF: .pdf files as a file type (docs/PLUGINS.md, File types). A PDF
 * opens as a note (the back end's reader: paragraphs joined across lines
 * and pages, headings by font size, lists, repeated page heads and feet
 * left out); a note, a page, the selected blocks or every page on its own
 * is printed to PDF (WeasyPrint), plainly or with an export preset; and
 * the page setup (size, orientation, margins) is a command away.
 */
import { definePlugin, type PluginAPI } from "../../mainview/plugins/api";
import { PAGE_SIZES, type NoterDoc, type Orientation, type PageSize } from "../../shared/types";
import { MARGIN_PRESETS, marginsText, parseMargins, pdfPages, SIZE_HINT } from "./render";

async function choosePreset(api: PluginAPI) {
  const presets = api.files.presets();
  const id = await api.ui.pick(
    "Export with which preset?",
    presets.map((preset) => ({ value: preset.id, label: preset.name, hint: `${preset.theme} theme` })),
  );
  return presets.find((preset) => preset.id === id) ?? null;
}

export default definePlugin({
  id: "pdf",
  name: "PDF",
  version: "1.0.0",
  core: true,
  apiVersion: 3,
  description: "PDF: open a PDF as a note; export a note, a page, the selection or each page as PDF, with a preset; page size, orientation and margins from the palette.",

  activate(api) {
    api.registerFileType({
      id: "pdf",
      label: "PDF",
      extensions: [".pdf"],
      icon: "lucide:file-type",
      open: "native",
      write: (doc: NoterDoc, ctx) => pdfPages(doc, ctx.preset ? { preset: ctx.preset, project: ctx.whole.title } : {}),
    });

    const command = (id: string, title: string, keywords: string, run: () => unknown, when?: () => boolean) =>
      api.registerCommand({ id, category: "PDF", title, keywords: `${keywords} pdf print`, ...(when ? { when } : {}), run: async () => void (await run()) });

    command("open", "Open…", "import read file text", () => api.files.open());
    command("export-note", "Export note…", "save write whole document", () => api.files.export("pdf"));
    command("export-page", "Export page…", "save write this page", () => api.files.export("pdf", { scope: "page" }));
    command("export-branch", "Export page with its subpages…", "save write branch children subtree", () => api.files.export("pdf", { scope: "page", withChildren: true }));
    command("export-selection", "Export selected blocks…", "save write selection part", () => api.files.export("pdf", { scope: "selection" }), () => !!api.document.block());
    command("export-preset", "Export note with a preset…", "theme cover header footer corporate academic", async () => {
      const preset = await choosePreset(api);
      if (preset) await api.files.export("pdf", { preset });
    });
    command("export-each", "Export each page as PDF…", "every page separate files folder batch split", async () => {
      const pages = api.document.doc().pages;
      const folder = await api.files.pickFolder();
      if (!folder) return;
      let written = 0;
      const used = new Set<string>();
      for (const page of pages) {
        let name = (page.title || "Untitled page").replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim() || "Page";
        for (let n = 2; used.has(name.toLowerCase()); n++) name = `${page.title || "Page"} ${n}`;
        used.add(name.toLowerCase());
        if (await api.files.export("pdf", { scope: "page", pageId: page.id, directory: folder, filename: name })) written += 1;
      }
      api.ui.toast(`${written} of ${pages.length} page${pages.length === 1 ? "" : "s"} exported as PDF to ${folder}`, written === pages.length ? "ok" : "error");
    });

    // Page setup: the note's print settings, each change one undo step.
    command("page-size", "Page size…", "paper a4 letter legal a5 setup", async () => {
      const current = api.document.doc().print.size;
      const size = await api.ui.pick(
        "Page size",
        [...PAGE_SIZES].sort((a, b) => (a === current ? -1 : b === current ? 1 : 0)).map((entry) => ({ value: entry, label: entry, hint: `${SIZE_HINT[entry]}${entry === current ? " · now" : ""}` })),
      );
      if (!size) return;
      api.document.edit((doc) => {
        doc.print.size = size as PageSize;
      });
      api.ui.toast(`Pages are ${size} now`, "ok");
    });
    const orient = (all: boolean) => async () => {
      const page = api.document.page();
      const orientation = await api.ui.pick(all ? "Orientation of every page" : "Orientation of this page", [
        { value: "portrait", label: "Portrait", hint: page.orientation === "portrait" ? "now" : "" },
        { value: "landscape", label: "Landscape", hint: page.orientation === "landscape" ? "now" : "" },
      ]);
      if (!orientation) return;
      api.document.edit((doc) => {
        for (const entry of doc.pages) if (all || entry.id === page.id) entry.orientation = orientation as Orientation;
      });
      api.ui.toast(`${all ? "Every page" : "This page"} prints ${orientation}`, "ok");
    };
    command("orientation", "Orientation of this page…", "portrait landscape rotate wide setup", orient(false));
    command("orientation-all", "Orientation of every page…", "portrait landscape rotate wide setup all", orient(true));
    command("margins", "Margins…", "page setup spacing border mm", async () => {
      const current = api.document.doc().print.margin;
      const choice = await api.ui.pick("Margins", [
        ...MARGIN_PRESETS.map((entry) => ({ value: entry.id, label: entry.label, hint: marginsText(entry.margin) === marginsText(current) ? "now" : "" })),
        { value: "custom", label: "Custom…", hint: `now ${marginsText(current)} mm` },
      ]);
      if (!choice) return;
      let margin = MARGIN_PRESETS.find((entry) => entry.id === choice)?.margin ?? null;
      if (choice === "custom") {
        const text = await api.ui.prompt({ title: "Margins", label: "Millimetres: all, top/bottom left/right, or top right bottom left", value: marginsText(current), ok: "Set" });
        if (text === null) return;
        margin = parseMargins(text);
        if (!margin) {
          api.ui.toast("Margins are 1 to 4 numbers of millimetres between 0 and 100", "error");
          return;
        }
      }
      if (!margin) return;
      const set = margin;
      api.document.edit((doc) => {
        doc.print.margin = { ...set };
      });
      api.ui.toast(`Margins ${marginsText(set)} mm`, "ok");
    });
  },
});
