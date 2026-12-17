/**
 * Exporting with a preset (bun/presetexport.ts): HTML that still carries
 * the note, Word with the preset's styles and running heads, and PDF
 * through WeasyPrint (stubbed here: no external program runs).
 */
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { emptyDoc, heading, newPage, paragraph } from "../shared/document";
import { BUILTIN_PRESETS, tokenContext, type ExportPreset, type ThemeId } from "../shared/exportpresets";
import { fromHtml } from "../shared/serialize";
import { exportPresetDocxStyle, presetApplies, writePresetExport } from "./presetexport";
import { unzip } from "./zip";

const scratch = mkdtempSync(join(tmpdir(), "noter-preset-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const preset = (theme: ThemeId): ExportPreset => structuredClone(BUILTIN_PRESETS.find((entry) => entry.theme === theme)!);

function doc() {
  const note = emptyDoc("Quarterly report");
  note.pages = [newPage("Summary", [heading("Results", 2), paragraph("Revenue grew.")])];
  return note;
}

describe("which formats a preset changes", () => {
  test("PDF, Word and HTML; not the others", () => {
    expect(["pdf", "docx", "html"].every((format) => presetApplies(format as never))).toBe(true);
    expect(["svg", "json", "mspdi", "xlsx", "csv"].some((format) => presetApplies(format as never))).toBe(false);
  });
});

describe("Word styles from a preset", () => {
  test("plain themes keep Word's heading colour; the others use the accent", () => {
    for (const theme of ["clean", "minimal", "academic"] as const) {
      expect(exportPresetDocxStyle(preset(theme), tokenContext(preset(theme), doc())).headingColor).toBeUndefined();
    }
    const corporate = preset("corporate");
    expect(exportPresetDocxStyle(corporate, tokenContext(corporate, doc())).headingColor).toBe(corporate.accent);
  });

  test("static tokens are filled in; {page} and {pages} are left for Word's fields", () => {
    const p = preset("corporate");
    p.header = { left: "{title}", centre: "{project}", right: "x" };
    p.footer = { left: "{author}", centre: "", right: "Page {page} of {pages}" };
    const style = exportPresetDocxStyle(p, tokenContext(p, doc(), "Apollo"));
    expect(style.header).toEqual({ left: "Quarterly report", centre: "Apollo", right: "x" });
    expect(style.footer!.right).toBe("Page {page} of {pages}");
    expect(style.headingFont).toBeTruthy();
  });
});

describe("writing", () => {
  test("HTML is the themed page with the note inside, so Noter can open it again", async () => {
    const path = join(scratch, "report.noter.html");
    expect(await writePresetExport(doc(), path, "html", preset("technical"), "Apollo")).toBe(path);
    const html = readFileSync(path, "utf8");
    expect(html).toContain("Revenue grew.");
    expect(fromHtml(html)?.title).toBe("Quarterly report");
  });

  test("Word carries the running heads", async () => {
    const path = join(scratch, "report.docx");
    const p = preset("corporate");
    p.header = { left: "{project}", centre: "", right: "" };
    expect(await writePresetExport(doc(), path, "docx", p, undefined)).toBe(path);
    const parts = unzip(new Uint8Array(readFileSync(path)));
    const text = [...parts.entries()].filter(([name]) => name.startsWith("word/header")).map(([, data]) => new TextDecoder().decode(data)).join("");
    // With no project, the note's title stands in.
    expect(text).toContain("Quarterly report");
    expect(new TextDecoder().decode(parts.get("word/document.xml")!)).toContain("Revenue grew.");
  });

  test("PDF prints the themed document through WeasyPrint", async () => {
    const spawn = Bun.spawn;
    const printed: string[] = [];
    try {
      (Bun as { spawn: unknown }).spawn = (command: string[]) => {
        printed.push(readFileSync(command[command.length - 2]!, "utf8"));
        return { exited: Promise.resolve(0), stderr: "" };
      };
      const path = join(scratch, "out", "report.pdf");
      expect(await writePresetExport(doc(), path, "pdf", preset("academic"), "Apollo")).toBe(path);
      expect(printed).toHaveLength(1);
      expect(printed[0]).toContain("Revenue grew.");
      expect(printed[0]).toContain("@page");
      expect(existsSync(join(scratch, "out"))).toBe(true);
    } finally {
      (Bun as { spawn: unknown }).spawn = spawn;
    }
  });
});
