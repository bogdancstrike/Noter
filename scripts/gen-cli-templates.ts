#!/usr/bin/env bun
/**
 * Writes desktop/templates/: the plugin scaffolds of the `noter` command
 * (src/cli/noter.ts), with placeholders, for its Rust port
 * (`noter-tauri --cli`, desktop/src/cli.rs), so the two never drift.
 * src/cli/noter.tauri.test.ts fails when they are out of date.
 *
 *   bun scripts/gen-cli-templates.ts
 *
 * Files:
 *   plugin.js.txt, builtin.ts.txt   the frames; @@BODY@@ is where `activate`'s body goes
 *   builtin-lang.txt                the comment a built-in gets after the body when it has "command"
 *   language.txt                    the example grammar a user plugin's "command" kind adds
 *   kinds/<kind>.txt                each kind's example (src/cli/noter.ts SNIPPETS, raw: NAME and ID.)
 *   kinds.txt                       the kinds, in order, one a line
 *   README.md.txt                   the user plugin's README
 *   help.txt                        `noter --help-cli`
 *
 * Placeholders in the frames, README and language (desktop/src/cli.rs `fill`, in this order):
 *   "@@NAME@@ (example language)"  the name + " (example language)", as a JS string
 *   "@@ID@@-lang" ".@@ID@@"         the id's language id and extension, as JS strings
 *   "@@NAME@@"  "@@ID@@"            the name and id as JS strings
 *   @@QNAME@@                       the name with " made '
 *   @@NAME@@ @@ID@@ @@FOLDER@@      as they are
 * In kinds/*.txt, as `activateBody` fills them: NAME → the name without " and \,
 * then ID. at a word start → "<id>.".
 */
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { activateBody, builtinPluginSource, HELP, languageSnippet, PLUGIN_KINDS, SNIPPETS, userPluginReadme, userPluginSource } from "../src/cli/noter";

export const TEMPLATES_DIR = join(import.meta.dir, "..", "desktop", "templates");

const SLOT = "  activate(api) {\n  },";
const WITH_BODY = "  activate(api) {\n@@BODY@@  },";

/** The frame of a source with no kinds, its (empty) body made a slot. */
function frame(source: string): string {
  if (source.split(SLOT).length !== 2) throw new Error("the generator's activate(api) { } is not where gen-cli-templates.ts expects it");
  return source.replace(SLOT, WITH_BODY);
}

/** Each template file's path (under desktop/templates) and text. */
export function cliTemplates(): Record<string, string> {
  // "What @@NAME@@ does" has its quotes turned to apostrophes: a name without quotes gives the same text, so mark it apart.
  const quoted = (text: string) => text.replace(/What @@NAME@@ does/g, "What @@QNAME@@ does");
  const N = "@@NAME@@";
  const I = "@@ID@@";
  // The built-in's language comment: what "command" adds after its body.
  const withCommand = builtinPluginSource(N, I, ["command"]);
  const head = withCommand.indexOf("  activate(api) {\n") + "  activate(api) {\n".length;
  const body = activateBody(N, I, ["command"], false);
  if (withCommand.slice(head, head + body.length) !== body) throw new Error("the built-in's body is not where gen-cli-templates.ts expects it");
  const lang = withCommand.slice(head + body.length, withCommand.lastIndexOf("  },\n});"));
  const out: Record<string, string> = {
    "plugin.js.txt": quoted(frame(userPluginSource(N, I, []))),
    "builtin.ts.txt": quoted(frame(builtinPluginSource(N, I, []))),
    "builtin-lang.txt": lang,
    "language.txt": languageSnippet(N, I),
    "README.md.txt": userPluginReadme(N, I, "@@FOLDER@@"),
    "kinds.txt": `${PLUGIN_KINDS.join("\n")}\n`,
    "help.txt": HELP,
  };
  for (const kind of PLUGIN_KINDS) out[`kinds/${kind}.txt`] = SNIPPETS[kind];
  return out;
}

if (import.meta.main) {
  const templates = cliTemplates();
  mkdirSync(join(TEMPLATES_DIR, "kinds"), { recursive: true });
  // A kind that went away leaves no file behind.
  for (const name of readdirSync(join(TEMPLATES_DIR, "kinds"))) if (!templates[`kinds/${name}`]) rmSync(join(TEMPLATES_DIR, "kinds", name));
  for (const [name, text] of Object.entries(templates)) writeFileSync(join(TEMPLATES_DIR, name), text, "utf8");
  console.log(`templates written to ${TEMPLATES_DIR}`);
}
