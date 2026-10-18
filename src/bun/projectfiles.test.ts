import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { emptyDoc, newPage, projectBlock, projectDoc } from "../shared/document";
import { toMspdi } from "../shared/mspdi";
import { projectToCsv, starterProject } from "../shared/project";
import { inflateRawSync } from "node:zlib";
import { convertWithMpxj, isProjectFile, mppProjectDir, readProject, readProjectBytes, writeProject } from "./projectfiles";
import { toXlsx } from "./xlsx";

const MON = "2026-10-05";

function scratch(): string {
  return mkdtempSync(join(tmpdir(), "noter-test-"));
}

/** Pulls one file out of a zip we wrote ourselves: no zip64, local headers only. */
function unzipEntry(bytes: Uint8Array, wanted: string): string | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  while (at + 30 <= bytes.length && view.getUint32(at, true) === 0x04034b50) {
    const method = view.getUint16(at + 8, true);
    const size = view.getUint32(at + 18, true);
    const nameLength = view.getUint16(at + 26, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 30, at + 30 + nameLength));
    const body = bytes.subarray(at + 30 + nameLength, at + 30 + nameLength + size);
    if (name === wanted) return new TextDecoder().decode(method === 8 ? inflateRawSync(body) : body);
    at += 30 + nameLength + size;
  }
  return null;
}

describe("project files", () => {
  test("MS Project XML and CSV are recognised and read without Java", async () => {
    const dir = scratch();
    try {
      const project = starterProject(MON);
      writeFileSync(join(dir, "plan.xml"), toMspdi(project));
      writeFileSync(join(dir, "other.xml"), `<?xml version="1.0"?><note/>`);
      writeFileSync(join(dir, "plan.csv"), projectToCsv(project));
      expect(isProjectFile(join(dir, "plan.xml"))).toBe(true);
      expect(isProjectFile(join(dir, "other.xml"))).toBe(false);
      expect(isProjectFile(join(dir, "plan.csv"))).toBe(true);
      expect(isProjectFile(join(dir, "x.mpp"))).toBe(true);
      expect((await readProject(join(dir, "plan.xml"))).tasks.length).toBe(project.tasks.length);
      expect((await readProject(join(dir, "plan.csv"))).tasks.length).toBe(project.tasks.length);
      await expect(readProject(join(dir, "other.xml"))).rejects.toThrow("not an MS Project file");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a note opened from a plan is one landscape page holding it", () => {
    const doc = projectDoc(starterProject(MON));
    expect(doc.pages.length).toBe(1);
    expect(doc.pages[0]!.orientation).toBe("landscape");
    expect(doc.pages[0]!.blocks[0]!.kind).toBe("project");
  });

  test("a note's plan is written as XML, Excel and CSV", () => {
    const dir = scratch();
    try {
      const doc = emptyDoc("Plan");
      doc.pages = [newPage("Plan", [projectBlock(starterProject(MON))])];
      const xml = readFileSync(writeProject(doc, join(dir, "p.xml"), "mspdi"), "utf8");
      expect(xml).toContain("<Project xmlns=\"http://schemas.microsoft.com/project\">");
      const csv = readFileSync(writeProject(doc, join(dir, "p.csv"), "csv"), "utf8");
      expect(csv.charCodeAt(0)).toBe(0xfeff);
      expect(csv).toContain("Do the work");
      expect(() => writeProject(emptyDoc(), join(dir, "none.xml"), "mspdi")).toThrow("no project plan");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("the workbook has tasks with real dates, resources and a calendar", () => {
    const bytes = toXlsx(starterProject(MON));
    expect(String.fromCharCode(bytes[0]!, bytes[1]!)).toBe("PK");
    const workbook = unzipEntry(bytes, "xl/workbook.xml")!;
    expect(workbook).toContain('name="Tasks"');
    expect(workbook).toContain('name="Resources"');
    const tasks = unzipEntry(bytes, "xl/worksheets/sheet1.xml")!;
    expect(tasks).toContain("Do the work");
    // 5 Oct 2026 as an Excel serial date.
    expect(tasks).toContain("<v>46300</v>");
    expect(tasks).toContain('outlineLevel="1"');
    expect(unzipEntry(bytes, "xl/worksheets/sheet2.xml")).toContain("Ana");
  });

  const mpxjReady = (() => {
    const dir = mppProjectDir();
    return !!dir && existsSync(join(dir, ".venv")) && Bun.which("java") !== null;
  })();

  test.skipIf(!mpxjReady)("MPXJ reads a project file through the bridge", async () => {
    const dir = scratch();
    try {
      const source = join(dir, "plan.xml");
      writeFileSync(source, toMspdi(starterProject(MON)));
      const xml = await convertWithMpxj(source);
      expect(xml).toContain("Do the work");
      const bytes = readFileSync(source).toString("base64");
      const viaBytes = await readProjectBytes(bytes, "dropped.mpx.xml");
      expect(viaBytes.tasks.map((task) => task.name)).toContain("Review");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  test.skipIf(!mpxjReady)("a file MPXJ does not know is refused with a reason", async () => {
    const dir = scratch();
    try {
      const source = join(dir, "junk.mpp");
      writeFileSync(source, "this is not a project");
      await expect(convertWithMpxj(source)).rejects.toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
