import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { emptyDoc, newPage, paragraph } from "../shared/document";
import { pdfProjectDir, writeHtmlPdf, writePdf } from "./pdf";

/*
 * PDF export with WeasyPrint stubbed: Bun.spawn records each recipe and
 * answers with the exit code a test chooses. The working folder is moved
 * to a scratch one holding (or not) tools/pdf, so every way of finding
 * WeasyPrint is taken without running anything.
 */

const realSpawn = Bun.spawn;
const realCwd = process.cwd();

interface Call {
  command: string[];
  env: Record<string, string | undefined> | undefined;
  html: string;
}
let calls: Call[] = [];

/** Each call takes the next answer: an exit code and stderr, or a throw. */
function stubSpawn(answers: ({ code: number; stderr?: string } | Error)[]): void {
  (Bun as { spawn: unknown }).spawn = (command: string[], options: { env?: Record<string, string | undefined> }) => {
    const source = command[command.length - 2]!;
    calls.push({ command, env: options.env, html: readFileSync(source, "utf8") });
    const answer = answers.shift() ?? { code: 0 };
    if (answer instanceof Error) throw answer;
    if (answer.code === 0) writeFileSync(command[command.length - 1]!, "%PDF-1.7");
    return { exited: Promise.resolve(answer.code), stderr: answer.stderr ?? "" };
  };
}

function workspace(options: { project?: boolean; venv?: boolean } = {}): string {
  const dir = mkdtempSync(join(tmpdir(), "noter-pdf-"));
  if (options.project) {
    mkdirSync(join(dir, "tools", "pdf"), { recursive: true });
    writeFileSync(join(dir, "tools", "pdf", "pyproject.toml"), "[project]\nname='pdf'\n");
  }
  if (options.venv) {
    mkdirSync(join(dir, "tools", "pdf", ".venv", "bin"), { recursive: true });
    writeFileSync(join(dir, "tools", "pdf", ".venv", "bin", "weasyprint"), "#!/bin/sh\n");
    chmodSync(join(dir, "tools", "pdf", ".venv", "bin", "weasyprint"), 0o755);
  }
  process.chdir(dir);
  return dir;
}

function note() {
  const doc = emptyDoc("Report");
  const page = newPage("Summary");
  page.blocks = [paragraph("Quarterly <b>numbers</b>")];
  doc.pages = [page];
  return doc;
}

/** Scratch HTML files the exporter left in the temp folder. */
function leftovers(): string[] {
  return readdirSync(tmpdir()).filter((name) => /^noter-[a-z0-9]+(-preset)?\.html$/.test(name));
}

afterEach(() => {
  (Bun as { spawn: unknown }).spawn = realSpawn;
  process.chdir(realCwd);
  calls = [];
});

describe("pdfProjectDir", () => {
  test("finds tools/pdf beside the working folder, or nothing", () => {
    const dir = workspace({ project: true });
    expect(pdfProjectDir()).toBe(join(dir, "tools", "pdf"));
    workspace();
    expect(pdfProjectDir()).toBeNull();
  });
});

describe("writePdf", () => {
  test("a ready environment's weasyprint is used first, on the note's own HTML", async () => {
    const dir = workspace({ project: true, venv: true });
    stubSpawn([{ code: 0 }]);
    const target = join(dir, "out", "report.pdf");
    expect(await writePdf(note(), target)).toBe(target);
    expect(readFileSync(target, "utf8")).toBe("%PDF-1.7");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.command[0]).toBe(join(dir, "tools", "pdf", ".venv", "bin", "weasyprint"));
    expect(calls[0]!.html).toContain("Quarterly <b>numbers</b>");
    // The scratch HTML is gone afterwards.
    expect(leftovers().filter((name) => calls[0]!.command[1]!.endsWith(name))).toEqual([]);
  });

  test("when the environment fails, uv run is next, then a weasyprint on PATH", async () => {
    const dir = workspace({ project: true, venv: true });
    stubSpawn([{ code: 1, stderr: "venv broken" }, { code: 2, stderr: "" }, { code: 0 }]);
    const target = join(dir, "report.pdf");
    expect(await writePdf(note(), target, { comments: true })).toBe(target);
    expect(calls.map((call) => call.command[0])).toEqual([
      join(dir, "tools", "pdf", ".venv", "bin", "weasyprint"),
      "uv",
      "weasyprint",
    ]);
    expect(calls[1]!.command).toEqual(expect.arrayContaining(["run", "--project", join(dir, "tools", "pdf"), "--quiet", "weasyprint"]));
  });

  test("when nothing works the last tool's words are given, else the hint", async () => {
    const dir = workspace({ project: true });
    stubSpawn([{ code: 1, stderr: "line 1\nline 2\nline 3\nNo module named weasyprint" }, { code: 127, stderr: "" }]);
    await expect(writePdf(note(), join(dir, "a.pdf"))).rejects.toThrow(
      `Could not write the PDF. No WeasyPrint anywhere. Run \`uv sync\` in ${join(dir, "tools", "pdf")}.`,
    );

    stubSpawn([{ code: 1, stderr: "" }, new Error("spawn weasyprint ENOENT")]);
    await expect(writePdf(note(), join(dir, "b.pdf"))).rejects.toThrow("Could not write the PDF. spawn weasyprint ENOENT");
  });

  test("without tools/pdf only PATH is tried, and the message says tools/pdf is missing", async () => {
    const dir = workspace();
    stubSpawn([{ code: 1 }]);
    await expect(writePdf(note(), join(dir, "c.pdf"))).rejects.toThrow("No WeasyPrint, and tools/pdf is not next to the app.");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.command[0]).toBe("weasyprint");
  });
});

describe("writeHtmlPdf", () => {
  test("prints ready-made HTML through the same recipes", async () => {
    const dir = workspace({ project: true });
    stubSpawn([{ code: 0 }]);
    const target = join(dir, "themed.pdf");
    expect(await writeHtmlPdf("<html><body>Themed</body></html>", target)).toBe(target);
    expect(calls[0]!.command[0]).toBe("uv");
    expect(calls[0]!.html).toBe("<html><body>Themed</body></html>");
  });

  test("and fails the same way", async () => {
    const dir = workspace();
    stubSpawn([{ code: 1, stderr: "Fontconfig error" }]);
    await expect(writeHtmlPdf("<p>x</p>", join(dir, "x.pdf"))).rejects.toThrow("Could not write the PDF. Fontconfig error");
    stubSpawn([{ code: 1, stderr: "" }]);
    await expect(writeHtmlPdf("<p>x</p>", join(dir, "y.pdf"))).rejects.toThrow("No WeasyPrint, and tools/pdf is not next to the app.");
  });
});
