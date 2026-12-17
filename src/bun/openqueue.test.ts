import { describe, expect, test } from "bun:test";
import { fileArgs } from "./openqueue";

describe("fileArgs", () => {
  test("skips bun and the app's own script", () => {
    expect(fileArgs(["/app/bin/bun", "/app/Resources/app/bun/index.js"])).toEqual([]);
  });

  test("keeps files after the script, drops flags and scripts", () => {
    expect(fileArgs(["bun", "index.js", "--inspect", "plan.mpp", "a.noter.html", "other.ts", "README"])).toEqual(["plan.mpp", "a.noter.html"]);
  });
});
