import { describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isWritableDir, noterCacheDir, spawnEnv, uvProject } from "./uvproject";

const HOME = "/home/someone";

describe("noterCacheDir", () => {
  test("follows XDG_CACHE_HOME", () => {
    expect(noterCacheDir({ env: { XDG_CACHE_HOME: "/var/cache/me" }, home: HOME })).toBe("/var/cache/me/noter");
  });

  test("falls back to ~/.cache when XDG_CACHE_HOME is unset, empty or relative", () => {
    expect(noterCacheDir({ env: {}, home: HOME })).toBe("/home/someone/.cache/noter");
    expect(noterCacheDir({ env: { XDG_CACHE_HOME: "" }, home: HOME })).toBe("/home/someone/.cache/noter");
    expect(noterCacheDir({ env: { XDG_CACHE_HOME: "cache" }, home: HOME })).toBe("/home/someone/.cache/noter");
  });
});

describe("uvProject", () => {
  test("a writable checkout keeps uv's own .venv and changes nothing", () => {
    const uv = uvProject("/repo/tools/pdf", "pdf", { writable: () => true, env: {}, home: HOME });
    expect(uv.environment).toBeNull();
    expect(uv.venvs).toEqual(["/repo/tools/pdf/.venv"]);
    expect(uv.uvArgs).toEqual([]);
    expect(uv.uvEnv).toEqual({});
  });

  test("a read-only install moves the environment to the per-user cache", () => {
    const project = "/opt/noter/Resources/app/tools/mpp";
    const uv = uvProject(project, "mpp", { writable: () => false, env: {}, home: HOME });
    expect(uv.environment).toBe("/home/someone/.cache/noter/venv-mpp");
    expect(uv.venvs).toEqual(["/home/someone/.cache/noter/venv-mpp", `${project}/.venv`]);
    expect(uv.uvArgs).toEqual(["--frozen"]);
    expect(uv.uvEnv).toEqual({ UV_PROJECT_ENVIRONMENT: "/home/someone/.cache/noter/venv-mpp" });
  });

  test("the per-user environment honours XDG_CACHE_HOME", () => {
    const uv = uvProject("/opt/x", "pdf", { writable: () => false, env: { XDG_CACHE_HOME: "/xdg" }, home: HOME });
    expect(uv.environment).toBe("/xdg/noter/venv-pdf");
  });

  test("checks the project directory itself for writability", () => {
    const seen: string[] = [];
    uvProject("/somewhere/tools/pdf", "pdf", { writable: (dir) => (seen.push(dir), true) });
    expect(seen).toEqual(["/somewhere/tools/pdf"]);
  });
});

describe("isWritableDir", () => {
  test("tells a writable directory from a read-only one", () => {
    const dir = mkdtempSync(join(tmpdir(), "noter-uv-"));
    try {
      expect(isWritableDir(dir)).toBe(true);
      expect(isWritableDir(join(dir, "missing"))).toBe(false);
      chmodSync(dir, 0o555);
      // root ignores permission bits; the check only means something for a normal user.
      if (process.getuid?.() !== 0) expect(isWritableDir(dir)).toBe(false);
    } finally {
      chmodSync(dir, 0o755);
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("spawnEnv", () => {
  test("inherits when there is nothing to add", () => {
    expect(spawnEnv({})).toBeUndefined();
  });

  test("layers the extra variables over the current environment", () => {
    const env = spawnEnv({ UV_PROJECT_ENVIRONMENT: "/x" })!;
    expect(env.UV_PROJECT_ENVIRONMENT).toBe("/x");
    expect(env.PATH).toBe(process.env.PATH);
  });
});
