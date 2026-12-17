import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { previousSite } from "./publish";

test("a site.json that is not JSON, or not Noter's, is no earlier publish; one without a file list lists nothing", () => {
  const folder = mkdtempSync(join(tmpdir(), "noter-publish-more-"));
  expect(previousSite(folder)).toBeNull();
  writeFileSync(join(folder, "site.json"), "{ broken");
  expect(previousSite(folder)).toBeNull();
  writeFileSync(join(folder, "site.json"), JSON.stringify({ generator: "Hugo", files: ["a.html"] }));
  expect(previousSite(folder)).toBeNull();
  writeFileSync(join(folder, "site.json"), JSON.stringify({ generator: "Noter" }));
  expect(previousSite(folder)).toEqual([]);
  writeFileSync(join(folder, "site.json"), JSON.stringify({ generator: "Noter", files: ["a.html", 3, null, "b/index.html"] }));
  expect(previousSite(folder)).toEqual(["a.html", "b/index.html"]);
});
