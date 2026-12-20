#!/usr/bin/env bun
/**
 * Writes desktop/templates/*.txt: the plugin scaffolds of the `noter`
 * command (src/cli/noter.ts), with placeholders for the name, id and
 * folder, for its Rust port (`noter-tauri --cli`, desktop/src/cli.rs), so
 * the two never drift. src/cli/noter.tauri.test.ts fails when they are
 * out of date.
 *
 *   bun scripts/gen-cli-templates.ts
 *
 * Placeholders (desktop/src/cli.rs `fill` replaces them in this order):
 *   "@@NAME@@ (example language)"  the name + " (example language)", as a JS string
 *   "@@ID@@-lang" ".@@ID@@"         the id's language id and extension, as JS strings
 *   "@@NAME@@"  "@@ID@@"            the name and id as JS strings
 *   @@QNAME@@                       the name with " made '
 *   @@NAME@@ @@ID@@ @@FOLDER@@      as they are
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { builtinPluginSource, userPluginReadme, userPluginSource } from "../src/cli/noter";

export const TEMPLATES_DIR = join(import.meta.dir, "..", "desktop", "templates");

/** Each template file's name and text. */
export function cliTemplates(): Record<string, string> {
  // "What @@NAME@@ does" has its quotes turned to apostrophes: a name without quotes gives the same text, so mark it apart.
  const quoted = (text: string) => text.replace(/What @@NAME@@ does/g, "What @@QNAME@@ does");
  return {
    "plugin.js.txt": quoted(userPluginSource("@@NAME@@", "@@ID@@")),
    "README.md.txt": userPluginReadme("@@NAME@@", "@@ID@@", "@@FOLDER@@"),
    "builtin.ts.txt": quoted(builtinPluginSource("@@NAME@@", "@@ID@@")),
  };
}

if (import.meta.main) {
  for (const [name, text] of Object.entries(cliTemplates())) writeFileSync(join(TEMPLATES_DIR, name), text, "utf8");
  console.log(`templates written to ${TEMPLATES_DIR}`);
}
