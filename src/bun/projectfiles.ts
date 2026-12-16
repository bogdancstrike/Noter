import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, resolve } from "node:path";
import { projectDoc } from "../shared/document";
import { looksLikeMspdi, projectFromMspdi, toMspdi } from "../shared/mspdi";
import { projectFromCsv, projectFromRows, projectToCsv } from "../shared/project";
import { readWorkbook } from "../shared/xlsxread";
import type { NoterDoc, Project, ProjectBlock } from "../shared/types";
import { spawnEnv, uvProject } from "./uvproject";
import { toXlsx } from "./xlsx";
import { unzip } from "./zip";

/**
 * Project files in and out.
 *
 * Everything that comes in ends up as MS Project XML and goes through
 * one reader (`shared/mspdi.ts`): `.xml` directly, `.csv` through its own
 * small reader, and every binary format through MPXJ in `tools/mpp`,
 * which converts to XML first. What goes out is MS Project XML, Excel or
 * CSV; `.mpp` itself cannot be written by anything open (see
 * docs/projects/DESIGN.md §2), so `writeProject` is the one place a
 * licensed writer would ever plug in.
 */

/** Read by MPXJ. The common ones first; `.xml` and `.csv` need no Java. */
export const PROJECT_EXTENSIONS = [
  ".mpp",
  ".mpt",
  ".mpx",
  ".xer",
  ".pmxml",
  ".pp",
  ".pod",
  ".gan",
  ".planner",
  ".sdef",
  ".fts",
  ".prx",
  ".ppx",
  ".cdpx",
  ".cdpz",
];

/** Read here rather than by MPXJ: a task list in a spreadsheet. */
export const SHEET_EXTENSIONS = [".xlsx", ".xlsm"];

export function isBinaryProject(name: string): boolean {
  return PROJECT_EXTENSIONS.includes(extname(name).toLowerCase());
}

/**
 * Whether a file should open as a plan rather than as a note. An `.xml`
 * counts only when it really is MS Project's, which takes a look inside.
 */
export function isProjectFile(path: string): boolean {
  const ext = extname(path).toLowerCase();
  if (isBinaryProject(path) || ext === ".csv" || SHEET_EXTENSIONS.includes(ext)) return true;
  if (ext !== ".xml") return false;
  try {
    return looksLikeMspdi(readFileSync(path, "utf8").slice(0, 20000));
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ *
 * The MPXJ bridge
 * ------------------------------------------------------------------ */

const PYTHON = process.platform === "win32" ? "Scripts/python.exe" : "bin/python";

/** Beside the source in development, inside the bundle once built — as `pdfProjectDir`. */
export function mppProjectDir(): string | null {
  const candidates = [
    join(process.cwd(), "tools", "mpp"),
    resolve("..", "Resources", "app", "tools", "mpp"),
    join(process.cwd(), "build", "tools", "mpp"),
  ];
  return candidates.find((candidate) => existsSync(join(candidate, "convert.py"))) ?? null;
}

async function run(command: string[], env: Record<string, string> = {}): Promise<{ code: number; message: string }> {
  try {
    const child = Bun.spawn(command, { stdout: "ignore", stderr: "pipe", env: spawnEnv(env) });
    const [code, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()]);
    // Java and Log4j chatter on stderr; the script's own message is its last real line.
    const lines = stderr
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line && !/^WARNING:|Log4j|^SLF4J/.test(line));
    return { code, message: lines[lines.length - 1] ?? "" };
  } catch (error) {
    return { code: -1, message: error instanceof Error ? error.message : String(error) };
  }
}

/** Runs `convert.py` and returns the MS Project XML it wrote. */
export async function convertWithMpxj(source: string): Promise<string> {
  const project = mppProjectDir();
  if (!project) {
    throw new Error("Reading this kind of file needs tools/mpp, which is not next to the app.");
  }
  const scratch = mkdtempSync(join(tmpdir(), "noter-mpp-"));
  const target = join(scratch, "plan.xml");
  const script = join(project, "convert.py");
  const attempts: { command: string[]; env?: Record<string, string>; hint: string }[] = [];
  // Read-only (installed) copies keep their environment in ~/.cache/noter/venv-mpp.
  const uv = uvProject(project, "mpp");
  const venv = uv.venvs.map((dir) => join(dir, PYTHON)).find((python) => existsSync(python));
  if (venv) attempts.push({ command: [venv, "-I", script, source, target], hint: "" });
  attempts.push({
    // -I keeps Python from importing anything that happens to sit beside
    // the script in place of its own modules.
    command: ["uv", "run", "--project", project, ...uv.uvArgs, "--quiet", "python", "-I", script, source, target],
    env: uv.uvEnv,
    hint: `Set up the reader once with \`uv sync\` in ${project}.`,
  });
  try {
    let last = "";
    for (const attempt of attempts) {
      const result = await run(attempt.command, attempt.env);
      if (result.code === 0 && existsSync(target)) return readFileSync(target, "utf8");
      // Not a project file, or no Java: trying another way will not help.
      if (result.code === 2 || result.code === 3) throw new Error(result.message);
      last = result.message || attempt.hint;
    }
    throw new Error(`Could not read ${basename(source)}. ${last}`);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/* ------------------------------------------------------------------ *
 * Reading
 * ------------------------------------------------------------------ */

function stem(name: string): string {
  return basename(name).replace(/\.[^.]+$/, "");
}

/** A plan from any file Noter can read one from. */
export async function readProject(path: string): Promise<Project> {
  const ext = extname(path).toLowerCase();
  if (ext === ".csv") return projectFromCsv(readFileSync(path, "utf8"), stem(path));
  if (SHEET_EXTENSIONS.includes(ext)) return projectFromWorkbook(new Uint8Array(readFileSync(path)), stem(path));
  if (ext === ".xml") {
    const text = readFileSync(path, "utf8");
    if (!looksLikeMspdi(text)) throw new Error(`${basename(path)} is XML, but not an MS Project file.`);
    return projectFromMspdi(text, stem(path));
  }
  return projectFromMspdi(await convertWithMpxj(path), stem(path));
}

/**
 * The same from bytes: a file dropped on the window arrives without a
 * path, so it is written to a scratch file under its own name first.
 */
export async function readProjectBytes(base64: string, name: string): Promise<Project> {
  const scratch = mkdtempSync(join(tmpdir(), "noter-drop-"));
  const path = join(scratch, basename(name) || "plan.mpp");
  try {
    writeFileSync(path, new Uint8Array(Buffer.from(base64, "base64")));
    return await readProject(path);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/**
 * A plan from an Excel workbook's task sheet: Noter's own export, Project's
 * "export to Excel", or a hand-made list with at least a name column.
 */
export function projectFromWorkbook(bytes: Uint8Array, name: string): Project {
  let entries: Map<string, Uint8Array>;
  try {
    entries = unzip(bytes);
  } catch {
    throw new Error(`${name} is not an Excel workbook (.xlsx).`);
  }
  const decoder = new TextDecoder();
  const parts = new Map<string, string>();
  for (const [part, data] of entries) if (part.endsWith(".xml") || part.endsWith(".rels")) parts.set(part, decoder.decode(data));
  const sheet = readWorkbook(parts);
  if (sheet.rows.length < 2) throw new Error(`The sheet ${sheet.name} in ${name} has no tasks under its header.`);
  return projectFromRows(sheet.rows, name, sheet.levels);
}

export async function openProject(path: string): Promise<NoterDoc> {
  return projectDoc(await readProject(path));
}

/* ------------------------------------------------------------------ *
 * Writing
 * ------------------------------------------------------------------ */

/** The plan a project export is about: the one named, else the first. */
export function pickProject(doc: NoterDoc, blockId?: string): ProjectBlock {
  const plans = doc.pages.flatMap((page) => page.blocks.filter((block): block is ProjectBlock => block.kind === "project"));
  const found = plans.find((block) => block.id === blockId) ?? plans[0];
  if (!found) throw new Error("This note has no project plan to write.");
  return found;
}

export type ProjectFormat = "mspdi" | "xlsx" | "csv";

export const PROJECT_SUFFIX: Record<ProjectFormat, string> = { mspdi: ".xml", xlsx: ".xlsx", csv: ".csv" };

/** Writes a note's plan in a project format and returns where it landed. */
export function writeProject(doc: NoterDoc, path: string, format: ProjectFormat, blockId?: string): string {
  const full = resolve(path);
  mkdirSync(dirname(full), { recursive: true });
  const plan = pickProject(doc, blockId).project;
  if (format === "mspdi") writeFileSync(full, toMspdi(plan, basename(full)), "utf8");
  else if (format === "xlsx") writeFileSync(full, toXlsx(plan));
  // Excel opens a CSV as UTF-8 only when it starts with a byte-order mark.
  else writeFileSync(full, `﻿${projectToCsv(plan)}`, "utf8");
  return full;
}
