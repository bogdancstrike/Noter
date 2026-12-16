import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { toHtml, type HtmlOptions } from "../shared/serialize";
import type { NoterDoc } from "../shared/types";
import { spawnEnv, uvProject } from "./uvproject";

/**
 * PDF export.
 *
 * A saved note already is the printed document — `pageCss()` in
 * `serialize.ts` writes a print stylesheet, and `samples/sad.pdf` was
 * measured against WeasyPrint. So exporting a PDF is that same HTML
 * handed to that same engine, rather than a second rendering path that
 * could disagree with it.
 *
 * WeasyPrint lives in its own uv project under `tools/pdf`, which
 * `uv sync` sets up. Three ways in, first one that answers:
 *
 *   1. an environment that already has `bin/weasyprint` — no resolution
 *      to do: the per-user one (installed, read-only copy) or the
 *      project's own `.venv`
 *   2. `uv run --project tools/pdf weasyprint`, which syncs if it must
 *   3. a `weasyprint` already on PATH
 *
 * In an installed copy `tools/pdf` is read-only, so the environment goes
 * to `~/.cache/noter/venv-pdf` instead; `uvproject.ts` decides.
 */

const BIN = process.platform === "win32" ? "Scripts/weasyprint.exe" : "bin/weasyprint";

/**
 * Beside the source in development, inside the bundle once built —
 * the same search `samplePath()` does for the welcome note.
 */
export function pdfProjectDir(): string | null {
  const candidates = [
    join(process.cwd(), "tools", "pdf"),
    resolve("..", "Resources", "app", "tools", "pdf"),
    join(process.cwd(), "build", "tools", "pdf"),
  ];
  return candidates.find((candidate) => existsSync(join(candidate, "pyproject.toml"))) ?? null;
}

interface Recipe {
  command: string[];
  /** Extra environment for the child (uv's environment location). */
  env?: Record<string, string>;
  /** What to say when this one is the reason nothing worked. */
  hint: string;
}

function recipes(source: string, target: string): Recipe[] {
  const project = pdfProjectDir();
  const found: Recipe[] = [];
  if (project) {
    const uv = uvProject(project, "pdf");
    const venv = uv.venvs.map((dir) => join(dir, BIN)).find((bin) => existsSync(bin));
    if (venv) found.push({ command: [venv, source, target], hint: "" });
    found.push({
      command: ["uv", "run", "--project", project, ...uv.uvArgs, "--quiet", "weasyprint", source, target],
      env: uv.uvEnv,
      hint: `uv could not run WeasyPrint. Try \`uv sync\` in ${project}.`,
    });
  }
  found.push({
    command: ["weasyprint", source, target],
    hint: project
      ? `No WeasyPrint anywhere. Run \`uv sync\` in ${project}.`
      : "No WeasyPrint, and tools/pdf is not next to the app.",
  });
  return found;
}

async function run(command: string[], env: Record<string, string> = {}): Promise<{ ok: boolean; message: string }> {
  try {
    const child = Bun.spawn(command, { stdout: "pipe", stderr: "pipe", env: spawnEnv(env) });
    const [code, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()]);
    // WeasyPrint warns about things it worked around; only the code decides.
    return { ok: code === 0, message: stderr.trim().split("\n").slice(-3).join(" ") };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * Renders the note and returns where the PDF landed.
 *
 * The HTML goes to a scratch file rather than down a pipe: WeasyPrint
 * resolves whatever a document refers to against the file it was given,
 * and a note that came in through the importer can still carry a link.
 */
export async function writePdf(doc: NoterDoc, path: string, options: HtmlOptions = {}): Promise<string> {
  const target = resolve(path);
  mkdirSync(dirname(target), { recursive: true });

  const scratch = join(tmpdir(), `noter-${Date.now().toString(36)}.html`);
  writeFileSync(scratch, toHtml(doc, new Date(), options), "utf8");

  try {
    const attempts = recipes(scratch, target);
    let last = "";
    for (const attempt of attempts) {
      const result = await run(attempt.command, attempt.env);
      if (result.ok) return target;
      last = result.message || attempt.hint;
    }
    throw new Error(`Could not write the PDF. ${last || attempts[attempts.length - 1]!.hint}`);
  } finally {
    rmSync(scratch, { force: true });
  }
}

/**
 * Prints ready-made HTML (an export preset's themed document, see
 * `shared/exportthemes.ts`) through the same WeasyPrint recipes.
 */
export async function writeHtmlPdf(html: string, path: string): Promise<string> {
  const target = resolve(path);
  mkdirSync(dirname(target), { recursive: true });
  const scratch = join(tmpdir(), `noter-${Date.now().toString(36)}-preset.html`);
  writeFileSync(scratch, html, "utf8");
  try {
    const attempts = recipes(scratch, target);
    let last = "";
    for (const attempt of attempts) {
      const result = await run(attempt.command, attempt.env);
      if (result.ok) return target;
      last = result.message || attempt.hint;
    }
    throw new Error(`Could not write the PDF. ${last || attempts[attempts.length - 1]!.hint}`);
  } finally {
    rmSync(scratch, { force: true });
  }
}
