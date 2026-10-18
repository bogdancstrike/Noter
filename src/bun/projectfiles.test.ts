import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { emptyDoc, newPage, projectBlock, projectDoc } from "../shared/document";
import { toMspdi } from "../shared/mspdi";
import { formatPredecessors, projectToCsv, schedule, starterProject } from "../shared/project";
import { inflateRawSync } from "node:zlib";
import { convertWithMpxj, isProjectFile, mppProjectDir, projectFromWorkbook, readProject, readProjectBytes, writeProject } from "./projectfiles";
import { zip } from "./zip";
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

describe("Excel task lists", () => {
  test("Noter's own workbook reads back as the plan it came from", () => {
    const project = starterProject(MON);
    project.tasks[1]!.percent = 50;
    project.tasks[1]!.duration = 2.5;
    project.tasks[4]!.deadline = "2026-11-02";
    schedule(project);
    const back = projectFromWorkbook(toXlsx(project), "Back");
    expect(back.tasks.map((t) => [t.name, t.level, t.start, t.finish, t.duration])).toEqual(
      project.tasks.map((t) => [t.name, t.level, t.start, t.finish, t.duration]),
    );
    expect(back.tasks.map((t) => formatPredecessors(back, t))).toEqual(project.tasks.map((t) => formatPredecessors(project, t)));
    expect(back.tasks[1]!.percent).toBe(50);
    expect(back.tasks[4]!.deadline).toBe("2026-11-02");
    expect(back.resources.map((r) => r.name).sort()).toEqual(["Ana", "Dan"]);
  });

  test("a hand-made sheet: shared strings, real date cells, nesting by row grouping", () => {
    const rel = (id: string, target: string, type = "worksheet") =>
      `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"/>`;
    const bytes = zip([
      { name: "[Content_Types].xml", data: `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>` },
      { name: "xl/workbook.xml", data: `<workbook xmlns:r="r"><sheets><sheet name="Plan" sheetId="1" r:id="rId1"/></sheets></workbook>` },
      { name: "xl/_rels/workbook.xml.rels", data: `<Relationships>${rel("rId1", "worksheets/sheet1.xml")}</Relationships>` },
      { name: "xl/sharedStrings.xml", data: `<sst><si><t>Activitate</t></si><si><t>Durata</t></si><si><t>Start</t></si><si><t>Faza 1</t></si><si><r><t>Analiz</t></r><r><t>ă</t></r></si></sst>` },
      { name: "xl/styles.xml", data: `<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>` },
      {
        name: "xl/worksheets/sheet1.xml",
        data:
          `<worksheet><sheetData>` +
          `<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>` +
          `<row r="2"><c r="A2" t="s"><v>3</v></c></row>` +
          `<row r="3" outlineLevel="1"><c r="A3" t="s"><v>4</v></c><c r="B3"><v>3</v></c><c r="C3" s="1"><v>46301</v></c></row>` +
          `</sheetData></worksheet>`,
      },
    ]);
    const project = projectFromWorkbook(bytes, "Plan");
    expect(project.tasks.map((t) => [t.name, t.level])).toEqual([["Faza 1", 1], ["Analiză", 2]]);
    expect(project.tasks[1]!.duration).toBe(3);
    expect(project.tasks[1]!.start).toBe("2026-10-06");
  });

  test("not a workbook is said so", () => {
    expect(() => projectFromWorkbook(new TextEncoder().encode("hello"), "x")).toThrow("not an Excel workbook");
  });

  test("an .xlsx opens as a plan", async () => {
    const dir = scratch();
    try {
      writeFileSync(join(dir, "plan.xlsx"), toXlsx(starterProject(MON)));
      expect(isProjectFile(join(dir, "plan.xlsx"))).toBe(true);
      expect((await readProject(join(dir, "plan.xlsx"))).tasks.length).toBe(7);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
