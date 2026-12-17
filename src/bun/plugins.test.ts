/**
 * User plugins on disk (bun/plugins.ts): one folder per plugin under
 * ~/Noter/plugins (the scratch home's), read but never run here.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { listPlugins, PLUGIN_SIZE_CAP, PLUGINS_DIR } from "./plugins";

const scratch = mkdtempSync(join(tmpdir(), "noter-plugins-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function plugin(folder: string, id: string, file: string, source: string): string {
  mkdirSync(join(folder, id), { recursive: true });
  const path = join(folder, id, file);
  writeFileSync(path, source);
  return path;
}

describe("listing plugins", () => {
  test("the default folder is ~/Noter/plugins, created when missing", () => {
    expect(PLUGINS_DIR).toBe(join(homedir(), "Noter", "plugins"));
    expect(listPlugins()).toEqual({ folder: PLUGINS_DIR, plugins: [] });
    expect(existsSync(PLUGINS_DIR)).toBe(true);
  });

  test("each folder with a plugin.js or plugin.mjs, by name; the rest is skipped", () => {
    const folder = join(scratch, "list");
    const b = plugin(folder, "b-plugin", "plugin.js", "export default 'b'");
    const a = plugin(folder, "a-plugin", "plugin.mjs", "export default 'a'");
    plugin(folder, ".hidden", "plugin.js", "x");
    plugin(folder, "no-entry", "readme.md", "x");
    writeFileSync(join(folder, "loose-file.js"), "x");
    symlinkSync(join(folder, "nowhere"), join(folder, "dangling"));
    expect(listPlugins(folder)).toEqual({
      folder,
      plugins: [
        { id: "a-plugin", path: a, source: "export default 'a'" },
        { id: "b-plugin", path: b, source: "export default 'b'" },
      ],
    });
  });

  test("a plugin too big, or unreadable, comes back with an error to show", () => {
    const folder = join(scratch, "errors");
    const big = plugin(folder, "big", "plugin.js", "x".repeat(PLUGIN_SIZE_CAP + 1));
    const locked = plugin(folder, "locked", "plugin.js", "secret");
    chmodSync(locked, 0o000);
    try {
      const { plugins } = listPlugins(folder);
      expect(plugins[0]).toEqual({ id: "big", path: big, error: "plugin.js is 2048 KB; the limit is 2048 KB" });
      expect(plugins[1]!.id).toBe("locked");
      expect(plugins[1]!.error).toContain("EACCES");
      expect(plugins[1]!.source).toBeUndefined();
    } finally {
      chmodSync(locked, 0o644);
    }
  });

  test("a folder that cannot be made or read lists nothing", () => {
    const file = join(scratch, "a-file");
    writeFileSync(file, "x");
    expect(listPlugins(join(file, "plugins"))).toEqual({ folder: join(file, "plugins"), plugins: [] });

    const closed = join(scratch, "closed");
    mkdirSync(closed);
    chmodSync(closed, 0o000);
    try {
      expect(listPlugins(closed)).toEqual({ folder: closed, plugins: [] });
    } finally {
      chmodSync(closed, 0o755);
    }
  });
});
