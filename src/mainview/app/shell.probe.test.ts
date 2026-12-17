import { beforeAll, expect, test } from "bun:test";
import { $, $$, backend, boot, click, key, settle } from "../../../test/app";
import { entry, labels, menuPath, openMenu, openSub, resetShell, toasts, topDialog, closeMenus, closeDialogs, clearToasts } from "../../../test/helpers/shell";
import { state, tabs } from "../state";

beforeAll(boot);

test("probe", async () => {
  backend.on("windowControl", () => ({ maximized: false }));
  for (const [menu, path] of [
    ["File", ["New note from a template…"]], ["File", ["New", "Page or directory in this note…"]], ["File", ["New", "Today's daily note"]],
    ["File", ["Open other", "Markdown file (.md)…"]], ["File", ["Open other", "Folder of Markdown (Obsidian vault)…"]], ["File", ["Open other", "JSON Canvas (.canvas)…"]], ["File", ["Open other", "HTML document…"]], ["File", ["Open other", "Project file (.mpp, .xml, .xlsx, .csv)…"]],
    ["File", ["Export", "Markdown (one file)…"]], ["File", ["Export", "JSON Canvas of a drawing…"]], ["File", ["Export", "With a preset…"]], ["File", ["Export", "Publish as a static site…"]],
    ["Edit", ["Find on this page"]], ["Edit", ["Find in notes…"]], ["Edit", ["Undo last replace across notes"]],
    ["Insert", ["Embed a page or block…"]], ["Insert", ["Base (a table of pages)"]],
    ["View", ["Graph view"]], ["View", ["Analytics"]], ["View", ["Command palette"]], ["View", ["Go to", "Page…"]], ["View", ["Go to", "File in the vault…"]],
  ] as [string, string[]][]) {
    await resetShell();
    backend.on("windowControl", () => ({ maximized: false }));
    menuPath(menu, ...path);
    await settle(5);
    console.log("==", menu, path.join(" > "), "| calls:", backend.calls.map((c) => c.name).join(","), "| dialog:", topDialog()?.querySelector(".modal__head")?.textContent, topDialog()?.className, "| pops:", $$(".pop").map((p) => labels(p).slice(0, 4).join("/")).join(" ;; "), "| toasts:", toasts().join(" / "), "| other:", $$(".findbar, .graph, .analytics, .palette, .cmdp, [class*=overlay]").map((e) => e.className).join(","));
  }
});
