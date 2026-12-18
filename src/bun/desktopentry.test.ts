/**
 * Task 38, the dock's logo: GNOME ties the running window to a desktop
 * entry by its WM_CLASS, which Electrobun's GTK wrapper hardcodes. Every
 * Noter desktop entry must name that class and the themed "noter" icon.
 * (The real window's WM_CLASS is read in the running app by the e2e
 * scenario "Row 38".)
 */
import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..", "..");
const packaged = readFileSync(join(root, "packaging", "linux", "noter.desktop"), "utf8");
const checkout = readFileSync(join(root, "scripts", "install-desktop.sh"), "utf8");
const field = (text: string, key: string) => text.match(new RegExp(`^${key}=(.*)$`, "m"))?.[1]?.trim();

test("both desktop entries name the same StartupWMClass, and the wrapper sets that class", () => {
  const wmClass = field(packaged, "StartupWMClass");
  expect(wmClass).toBeTruthy();
  expect(field(checkout, "StartupWMClass")).toBe(wmClass);
  for (const wrapper of ["libNativeWrapper.so", "libNativeWrapper_cef.so"]) {
    const path = join(root, "node_modules", "electrobun", "dist-linux-x64", wrapper);
    if (!existsSync(path)) continue;
    // The literal passed to gtk_window_set_wmclass: if Electrobun changes it, the dock loses the icon.
    expect(readFileSync(path).includes(Buffer.from(`${wmClass}\0`))).toBe(true);
  }
});

test("the packaged entry uses the themed icon the package installs", () => {
  expect(field(packaged, "Icon")).toBe("noter");
  const build = readFileSync(join(root, "packaging", "linux", "build-deb.sh"), "utf8");
  expect(build).toContain("hicolor");
  expect(build).toMatch(/apps\/noter\.svg/);
  expect(existsSync(join(root, "assets", "icon.svg"))).toBe(true);
  expect(existsSync(join(root, "assets", "icon.png"))).toBe(true);
});
