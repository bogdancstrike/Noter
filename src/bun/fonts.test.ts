import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fontFolders, fontStamp } from "./fonts";

test("the font stamp follows the folders' times, a missing folder as '-'", () => {
  const dir = mkdtempSync(join(tmpdir(), "noter-fonts-"));
  try {
    utimesSync(dir, 1_000, 1_000);
    expect(fontStamp([dir, join(dir, "gone")])).toBe("1000000,-");
    utimesSync(dir, 2_000, 2_000);
    expect(fontStamp([dir, join(dir, "gone")])).toBe("2000000,-");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("on Linux the stamp covers the system's and the person's font folders and fontconfig's caches", () => {
  if (process.platform !== "linux") return;
  const folders = fontFolders("/home/x");
  expect(folders).toContain("/usr/share/fonts");
  expect(folders).toContain("/var/cache/fontconfig");
  expect(folders).toContain("/home/x/.local/share/fonts");
  expect(typeof fontStamp()).toBe("string");
});
