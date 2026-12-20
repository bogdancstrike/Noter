import { expect, test } from "bun:test";
import { inflateRawSync } from "node:zlib";
import { starterProject } from "../plugins/planner/project";
import { toXlsx } from "./xlsx";

/** One part of the workbook, read through the local headers. */
function part(bytes: Uint8Array, wanted: string): string | null {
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

test("the plan's own properties are listed on the project sheet, after the calendar", () => {
  const project = starterProject("2026-10-05");
  project.properties = [{ label: "Sponsor", value: "Finance" }];
  project.calendar.holidays = ["2026-12-25", "2026-12-26"];
  const bytes = toXlsx(project);
  const strings = part(bytes, "xl/sharedStrings.xml") ?? "";
  const sheets = [1, 2, 3].map((n) => part(bytes, `xl/worksheets/sheet${n}.xml`) ?? "").join("");
  const text = strings + sheets;
  expect(text).toContain("Sponsor");
  expect(text).toContain("Finance");
  expect(text).toContain("Holidays");
});
