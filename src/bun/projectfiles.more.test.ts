import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { toMspdi } from "../plugins/planner/mspdi";
import { projectToCsv, starterProject } from "../plugins/planner/project";
import { convertWithMpxj, isProjectFile, mppProjectDir, openProject, readProject, readProjectBytes } from "./projectfiles";

/*
 * The MPXJ bridge with Python stubbed: Bun.spawn plays convert.py,
 * writing MS Project XML to the target it was given (or failing with the
 * exit codes the script uses). The working folder moves to a scratch one
 * holding a fake tools/mpp, so no Java, uv or Python ever runs.
 */

const MON = "2026-10-05";
const realSpawn = Bun.spawn;
const realCwd = process.cwd();
let calls: string[][] = [];

type Answer = { code: number; stderr?: string; write?: boolean } | Error;

function stubSpawn(answers: Answer[]): void {
  (Bun as { spawn: unknown }).spawn = (command: string[]) => {
    calls.push(command);
    const answer = answers.shift() ?? { code: 0, write: true };
    if (answer instanceof Error) throw answer;
    if (answer.write) writeFileSync(command[command.length - 1]!, toMspdi(starterProject(MON)));
    return { exited: Promise.resolve(answer.code), stderr: answer.stderr ?? "" };
  };
}

function workspace(options: { tools?: boolean; venv?: boolean } = {}): string {
  const dir = mkdtempSync(join(tmpdir(), "noter-mpp-test-"));
  if (options.tools) {
    mkdirSync(join(dir, "tools", "mpp"), { recursive: true });
    writeFileSync(join(dir, "tools", "mpp", "convert.py"), "# stub\n");
  }
  if (options.venv) {
    mkdirSync(join(dir, "tools", "mpp", ".venv", "bin"), { recursive: true });
    writeFileSync(join(dir, "tools", "mpp", ".venv", "bin", "python"), "");
  }
  process.chdir(dir);
  return dir;
}

afterEach(() => {
  (Bun as { spawn: unknown }).spawn = realSpawn;
  process.chdir(realCwd);
  calls = [];
});

describe("isProjectFile", () => {
  test("an .xml that cannot be read is not a plan", () => {
    expect(isProjectFile(join(tmpdir(), "no-such-folder", "missing.xml"))).toBe(false);
    expect(isProjectFile("notes.md")).toBe(false);
    expect(isProjectFile("Plan.XLSX")).toBe(true);
  });
});

describe("convertWithMpxj", () => {
  test("without tools/mpp it says so", async () => {
    const dir = workspace();
    expect(mppProjectDir()).toBeNull();
    await expect(convertWithMpxj(join(dir, "plan.mpp"))).rejects.toThrow("needs tools/mpp, which is not next to the app");
  });

  test("a ready environment's Python runs convert.py isolated, and the XML comes back", async () => {
    const dir = workspace({ tools: true, venv: true });
    stubSpawn([{ code: 0, write: true }]);
    const xml = await convertWithMpxj(join(dir, "plan.mpp"));
    expect(xml).toContain("<Project");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.slice(0, 3)).toEqual([join(dir, "tools", "mpp", ".venv", "bin", "python"), "-I", join(dir, "tools", "mpp", "convert.py")]);
    // The scratch folder for the XML is cleaned up. (Its own path: other test
    // files running at the same time make scratch folders of their own.)
    const target = calls[0]!.at(-1)!;
    expect(existsSync(dirname(target))).toBe(false);
  });

  test("when the environment fails, uv run is tried; Java and Log4j chatter is skipped in the message", async () => {
    const dir = workspace({ tools: true, venv: true });
    stubSpawn([{ code: 1, stderr: "Traceback\nboom" }, { code: 1, stderr: "real reason\nWARNING: x\nSLF4J: y\nLog4j z\n" }]);
    await expect(convertWithMpxj(join(dir, "plan.mpp"))).rejects.toThrow("Could not read plan.mpp. real reason");
    expect(calls[1]!.slice(0, 4)).toEqual(["uv", "run", "--project", join(dir, "tools", "mpp")]);
    expect(calls[1]).toEqual(expect.arrayContaining(["python", "-I"]));
  });

  test("exit 2 (not a plan) or 3 (no Java) stops at once with the script's words", async () => {
    const dir = workspace({ tools: true, venv: true });
    stubSpawn([{ code: 3, stderr: "Java 11 or later is needed" }]);
    await expect(convertWithMpxj(join(dir, "plan.mpp"))).rejects.toThrow("Java 11 or later is needed");
    expect(calls).toHaveLength(1);
    stubSpawn([{ code: 2, stderr: "not a project file" }]);
    await expect(convertWithMpxj(join(dir, "plan.mpp"))).rejects.toThrow("not a project file");
  });

  test("a uv that cannot start, with no words, falls back to the setup hint", async () => {
    const dir = workspace({ tools: true });
    stubSpawn([new Error("")]);
    await expect(convertWithMpxj(join(dir, "plan.mpp"))).rejects.toThrow(
      `Could not read plan.mpp. Set up the reader once with \`uv sync\` in ${join(dir, "tools", "mpp")}.`,
    );
    // Code 0 without the XML written is not a success either.
    stubSpawn([{ code: 0, write: false }]);
    await expect(convertWithMpxj(join(dir, "plan.mpp"))).rejects.toThrow("Could not read plan.mpp.");
    stubSpawn([new Error("spawn uv ENOENT")]);
    await expect(convertWithMpxj(join(dir, "plan.mpp"))).rejects.toThrow("spawn uv ENOENT");
  });
});

describe("reading binary plans and dropped bytes", () => {
  test("an .mpp reads through MPXJ into a plan named after the file", async () => {
    const dir = workspace({ tools: true });
    stubSpawn([{ code: 0, write: true }]);
    const project = await readProject(join(dir, "Roadmap.mpp"));
    expect(project.tasks.length).toBe(starterProject(MON).tasks.length);
  });

  test("openProject gives a note holding the plan", async () => {
    const dir = workspace();
    writeFileSync(join(dir, "plan.csv"), projectToCsv(starterProject(MON)));
    const doc = await openProject(join(dir, "plan.csv"));
    expect(doc.pages[0]!.blocks[0]!.kind).toBe("project");
  });

  test("dropped bytes are read under their own name, from a scratch file that is removed", async () => {
    workspace();
    const drops = () => new Set(readdirSync(tmpdir()).filter((name) => name.startsWith("noter-drop-")));
    const before = drops();
    const csv = Buffer.from(projectToCsv(starterProject(MON))).toString("base64");
    const project = await readProjectBytes(csv, "dropped.csv");
    expect(project.tasks.length).toBe(starterProject(MON).tasks.length);
    // No scratch file of ours is left (other test files, running at the same
    // time, may hold one of their own for a moment: give those time to go).
    for (let i = 0; i < 50 && [...drops()].some((name) => !before.has(name)); i++) await new Promise((r) => setTimeout(r, 20));
    expect([...drops()].filter((name) => !before.has(name))).toEqual([]);
    // No name: taken as an .mpp, which needs tools/mpp here.
    await expect(readProjectBytes(csv, "")).rejects.toThrow("needs tools/mpp");
  });
});
