/**
 * Task 38, the dock's logo: GNOME ties the running window to a desktop
 * entry by its WM_CLASS. The packaged entry names the Tauri window's
 * class (GTK's, from the program name `noter-tauri`); its "# Electrobun
 * build" line names the class Electrobun's GTK wrapper hardcodes, which
 * build-deb.sh --electrobun and the checkout's entry (scripts/install-desktop.sh,
 * the Electrobun dev build) use. Every entry uses the themed "noter" icon.
 * (The real window's WM_CLASS is read in the running app by the e2e
 * scenario "Row 38", on both builds.)
 */
import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..", "..");
const packaged = readFileSync(join(root, "packaging", "linux", "noter.desktop"), "utf8");
const checkout = readFileSync(join(root, "scripts", "install-desktop.sh"), "utf8");
const field = (text: string, key: string) => text.match(new RegExp(`^${key}=(.*)$`, "m"))?.[1]?.trim();

test("the packaged entry names the Tauri window's class: GTK's, from the program's name", () => {
  const cargo = readFileSync(join(root, "desktop", "Cargo.toml"), "utf8");
  const program = cargo.match(/\[\[bin\]\]\s*name = "([^"]+)"/)?.[1];
  expect(program).toBe("noter-tauri");
  expect(field(packaged, "StartupWMClass")).toBe(program!.charAt(0).toUpperCase() + program!.slice(1));
});

test("the Electrobun class (build-deb.sh --electrobun, the checkout's entry) is the one its wrapper sets", () => {
  const wmClass = packaged.match(/^# Electrobun build[^\n]*StartupWMClass=(\S+)/m)?.[1];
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
