/**
 * Linter (after Obsidian's Linter): lists untidy spots on a page —
 * skipped heading levels, stray spaces, runs of empty paragraphs, empty
 * list items and rows, code without a language, very long paragraphs —
 * and fixes the ones with one right answer, as one undo step. The rules
 * are in lint.ts.
 */
import { definePlugin, type PluginAPI } from "../../mainview/plugins/api";
import { escapeHtml } from "../../shared/richtext";
import type { DocPage } from "../../shared/types";
import { describeFixes, fixBlocks, lintBlocks, type Issue, type IssueKind } from "./lint";

/** The report: a count, then each page's issues with the block they are in. */
export function reportHtml(pages: { page: DocPage; issues: Issue[] }[]): string {
  const total = pages.reduce((sum, entry) => sum + entry.issues.length, 0);
  const parts = [`<p><strong>${total} issue${total === 1 ? "" : "s"}</strong></p>`];
  for (const { page, issues } of pages) {
    if (!issues.length) continue;
    if (pages.length > 1) parts.push(`<h4>${escapeHtml(page.title || "Untitled page")}</h4>`);
    parts.push(
      `<ul>${issues.map((issue) => `<li>${escapeHtml(issue.message)} <span style="opacity:.65">— ${escapeHtml(issue.text)}</span></li>`).join("")}</ul>`,
    );
  }
  return parts.join("");
}

function lint(api: PluginAPI, pages: DocPage[], title: string): void {
  const found = pages.map((page) => ({ page, issues: lintBlocks(page.blocks) }));
  if (!found.some((entry) => entry.issues.length)) api.ui.toast("No issues found", "ok");
  else api.ui.showHtml(title, reportHtml(found));
}

function fix(api: PluginAPI, pageIds: string[]): void {
  const fixed: Partial<Record<IssueKind, number>> = {};
  const results = new Map<string, ReturnType<typeof fixBlocks>>();
  for (const page of api.document.doc().pages) {
    if (!pageIds.includes(page.id)) continue;
    const result = fixBlocks(page.blocks);
    if (!Object.keys(result.fixed).length) continue;
    results.set(page.id, result);
    for (const [kind, n] of Object.entries(result.fixed) as [IssueKind, number][]) fixed[kind] = (fixed[kind] ?? 0) + n;
  }
  if (!results.size) {
    api.ui.toast("Nothing to fix");
    return;
  }
  api.document.edit((doc) => {
    for (const page of doc.pages) {
      const result = results.get(page.id);
      if (result) page.blocks = result.blocks;
    }
  });
  api.ui.toast(`Fixed ${describeFixes(fixed)}`, "ok");
}

export default definePlugin({
  id: "linter",
  name: "Linter",
  version: "1.0.0",
  description: "Find and fix skipped heading levels, stray spaces, empty paragraphs, items and rows on a page or the whole note.",

  activate(api) {
    api.registerCommand({
      id: "lint-page",
      title: "Lint this page",
      keywords: "check tidy problems issues style",
      run: () => lint(api, [api.document.page()], `Lint: ${api.document.page().title || "this page"}`),
    });
    api.registerCommand({
      id: "lint-note",
      title: "Lint the whole note",
      keywords: "check tidy problems issues style every page",
      run: () => lint(api, api.document.doc().pages, `Lint: ${api.document.doc().title || "this note"}`),
    });
    api.registerCommand({
      id: "fix-page",
      title: "Fix this page",
      keywords: "tidy clean format headings spaces empty",
      run: () => fix(api, [api.document.page().id]),
    });
    api.registerCommand({
      id: "fix-note",
      title: "Fix the whole note",
      keywords: "tidy clean format headings spaces empty every page",
      run: () => fix(api, api.document.doc().pages.map((page) => page.id)),
    });
    // Fix on save: off unless turned on in Settings › Linter.
    api.registerSettings({
      fields: [
        {
          key: "fixOnSave",
          type: "toggle",
          label: "Fix on save",
          hint: "Tidy every page as the note is saved (stray spaces, empty paragraphs, skipped heading levels). Undo takes it back.",
          default: false,
        },
      ],
    });
    api.registerTransform("before-save", (doc) => {
      if (!api.settings.get("fixOnSave", false)) return;
      for (const page of doc.pages) {
        const fixed = fixBlocks(page.blocks).blocks;
        if (fixed.length) page.blocks = fixed;
      }
    });
  },
});
