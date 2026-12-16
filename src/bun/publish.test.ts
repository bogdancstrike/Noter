import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { previousSite, writeSite } from "./publish";
import { buildSite } from "../shared/sitebuilder";
import { emptyDoc, newPage, paragraph } from "../shared/document";
import { presetFromTheme, tokenContext } from "../shared/exportpresets";
import { applyPreset } from "../shared/exportpresets";
import { toDocx } from "./docx";
import { unzip } from "./zip";
import { exportPresetDocxStyle } from "./presetexport";

const dirs: string[] = [];
function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), "noter-publish-"));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function site(titles: string[]) {
  const doc = emptyDoc("Docs");
  doc.pages = titles.map((title) => newPage(title, [paragraph(`About ${title}`)]));
  return buildSite([{ title: "Docs", doc }], { title: "Docs" });
}

describe("writing a site", () => {
  test("into a new folder: every file, base64 decoded", () => {
    const folder = join(scratch(), "out");
    const built = site(["One", "Two"]);
    built.files.push({ path: "assets/media/x.png", content: Buffer.from([1, 2, 3]).toString("base64"), encoding: "base64" });
    const result = writeSite(built.files, folder);
    expect(result.cancelled).toBe(false);
    expect(result.files).toBe(built.files.length);
    expect(existsSync(join(folder, "one", "index.html"))).toBe(true);
    expect([...readFileSync(join(folder, "assets", "media", "x.png"))]).toEqual([1, 2, 3]);
    expect(previousSite(folder)).toContain("one/index.html");
  });

  test("a non-empty folder that is not a site needs confirming", () => {
    const folder = scratch();
    writeFileSync(join(folder, "notes.txt"), "mine");
    const built = site(["One"]);
    expect(writeSite(built.files, folder).needsConfirm).toBe(true);
    expect(existsSync(join(folder, "index.html"))).toBe(false);
    expect(writeSite(built.files, folder, true).cancelled).toBe(false);
    expect(readFileSync(join(folder, "notes.txt"), "utf8")).toBe("mine");
  });

  test("publishing again removes pages the new build dropped, and nothing else", () => {
    const folder = scratch();
    writeSite(site(["One", "Two"]).files, folder);
    writeFileSync(join(folder, "keep.txt"), "mine");
    const again = writeSite(site(["One"]).files, folder);
    expect(again.needsConfirm).toBeUndefined();
    expect(again.removed).toBe(1);
    expect(existsSync(join(folder, "two"))).toBe(false);
    expect(existsSync(join(folder, "keep.txt"))).toBe(true);
  });

  test("unsafe paths are refused before anything is written", () => {
    const folder = scratch();
    const result = writeSite([{ path: "../evil.txt", content: "x" }], folder);
    expect(result.cancelled).toBe(true);
    expect(existsSync(join(folder, "..", "evil.txt"))).toBe(false);
  });
});

describe("Word with a preset", () => {
  test("heading font, PAGE and NUMPAGES fields, the cover", () => {
    const preset = presetFromTheme("corporate", "p");
    const doc = emptyDoc("Report");
    doc.pages = [newPage("Intro", [paragraph("Hello")])];
    const ctx = tokenContext(preset, doc, "Project X");
    const bytes = toDocx(applyPreset(doc, preset, ctx), { style: exportPresetDocxStyle(preset, ctx) });
    const parts = unzip(bytes);
    const read = (name: string) => new TextDecoder().decode(parts.get(name)!);
    expect(read("word/footer1.xml")).toContain(" NUMPAGES ");
    expect(read("word/footer1.xml")).toContain(" PAGE ");
    expect(read("word/header1.xml")).toContain("Project X");
    expect(read("word/styles.xml")).toContain(`w:styleId="Heading2"`);
    expect(read("word/styles.xml")).toContain(`w:ascii="Inter"`);
    expect(read("word/styles.xml")).toContain(`w:val="0F4C81"`);
    expect(read("word/document.xml")).toContain("Report");
  });
});
