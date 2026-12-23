/**
 * Task 38, the dock's logo: GNOME ties the running window to a desktop
 * entry by its Wayland app id or its X11 WM_CLASS, letter case included.
 * The packaged entry and the checkout's (scripts/install-desktop.sh) name
 * the program, `noter-tauri`: the app id, and the first X11 name. The package's entry uses the themed "noter"
 * icon. (The real window's WM_CLASS is read in the running app by the e2e
 * scenario "Row 38".)
 */
import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const packaged = readFileSync(join(root, "packaging", "linux", "noter.desktop"), "utf8");
const checkout = readFileSync(join(root, "scripts", "install-desktop.sh"), "utf8");
const field = (text: string, key: string) => text.match(new RegExp(`^${key}=(.*)$`, "m"))?.[1]?.trim();

test("the packaged entry names the Tauri window: the program's name, as Wayland gives it", () => {
  const cargo = readFileSync(join(root, "desktop", "Cargo.toml"), "utf8");
  const program = cargo.match(/\[\[bin\]\]\s*name = "([^"]+)"/)?.[1];
  expect(program).toBe("noter-tauri");
  expect(field(packaged, "StartupWMClass")).toBe(program!);
});

test("the checkout's entry names the same class", () => {
  expect(field(checkout, "StartupWMClass")).toBe(field(packaged, "StartupWMClass"));
  expect(packaged).not.toMatch(/electrobun/i);
});

test("folders are offered Noter in \"Open with\", in both entries, never as their default", () => {
  expect(field(packaged, "MimeType")).toContain("inode/directory;");
  expect(checkout.match(/^types="(.*)"$/m)?.[1]).toContain("inode/directory");
  expect(checkout.match(/^defaults="(.*)"$/m)?.[1]).not.toContain("inode/directory");
});

test("the packaged entry uses the themed icon the package installs", () => {
  expect(field(packaged, "Icon")).toBe("noter");
  const build = readFileSync(join(root, "packaging", "linux", "build-deb.sh"), "utf8");
  expect(build).toContain("hicolor");
  expect(build).toMatch(/apps\/noter\.svg/);
  expect(existsSync(join(root, "assets", "icon.svg"))).toBe(true);
  expect(existsSync(join(root, "assets", "icon.png"))).toBe(true);
});
