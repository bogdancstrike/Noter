/** The macOS and Windows bundles hold what the .deb does, and every file they name is there. */
import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { resourceCopies } from "./app-files";
import { bundleResources } from "./bundle";

const desktop = resolve(import.meta.dir, "..", "desktop");

for (const platform of ["darwin", "win32"]) {
  test(`${platform}: the files beside the app`, () => {
    const resources = bundleResources(platform);
    expect(Object.keys(resources)).toHaveLength(resourceCopies().length + 1);
    for (const from of Object.keys(resources)) expect(existsSync(join(desktop, from))).toBe(true);
    expect(resources["../tools/pdf/pyproject.toml"]).toBe("app/tools/pdf/pyproject.toml");
    expect(resources["../examples/sample.noter.html"]).toBe("app/examples/sample.noter.html");
  });
}

test("the bundles' icons and hooks are there", async () => {
  for (const name of ["macos", "windows"]) {
    const { bundle } = await Bun.file(join(desktop, `tauri.${name}.conf.json`)).json();
    const hooks = bundle.windows?.nsis.installerHooks;
    for (const path of [...bundle.icon, ...(hooks ? [hooks] : [])]) expect(existsSync(join(desktop, path))).toBe(true);
  }
});
