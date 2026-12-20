#!/usr/bin/env bun
/**
 * Rewrites the views' scripts in plain ASCII (`→` becomes `\u2192`), run
 * by `electrobun build` after the views are built (postBuild).
 *
 * Why: WebKit keeps a script's text in memory for as long as the page
 * lives, in one byte a character when every character fits in Latin-1
 * and in two otherwise. The main view's bundle is 12.5 million
 * characters, of which about 3,000 are not Latin-1 (arrows, quotes,
 * Cyrillic in the spell lists…): those few doubled the whole text. In
 * ASCII the window's web process holds 23 MB less (measured with
 * scripts/bench-startup.ts; docs/PERFORMANCE-AUDIT.md). Bun's bundler
 * writes ASCII for the Bun target but not for the browser.
 *
 * Each character outside ASCII is written as its `\uXXXX` escape (a pair
 * of them for one outside the Basic Multilingual Plane), which means the
 * same in strings, templates, regular expressions, identifiers and
 * comments. A file is left as it was when that might not hold: a line or
 * paragraph separator (U+2028/9 ends a `//` comment, its escape would
 * not), a tagged template with such characters (its raw text would
 * change), or when the rewritten file does not read back to the same
 * syntax tree with the same strings, templates, identifiers and regular
 * expressions (checked with TypeScript's parser, every file).
 *
 *   bun scripts/ascii-views.ts                  the build in $ELECTROBUN_BUILD_DIR (postBuild)
 *   bun scripts/ascii-views.ts <folder>         every .js under a folder
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

/** The text with every non-ASCII code unit escaped; null when it holds a line or paragraph separator. */
export function asciiText(source: string): string | null {
  if (!/[^\x00-\x7f]/.test(source)) return source;
  if (/[\u2028\u2029]/.test(source)) return null;
  let out = "";
  let from = 0;
  for (let i = 0; i < source.length; i += 1) {
    const code = source.charCodeAt(i);
    if (code < 0x80) continue;
    // `\é` (an escape of a character that means itself) becomes `\u00e9`, not `\\u00e9`.
    let slashes = 0;
    for (let j = i - 1; j >= from && source.charCodeAt(j) === 92; j -= 1) slashes += 1;
    out += source.slice(from, slashes % 2 ? i - 1 : i) + `\\u${code.toString(16).padStart(4, "0")}`;
    from = i + 1;
  }
  return out + source.slice(from);
}

type Fact = string;

/** What a syntax tree means, as a list: node kinds, and the values of literals and names. */
function facts(source: string): { facts: Fact[]; ok: boolean; taggedNonAscii: boolean } {
  const file = ts.createSourceFile("view.js", source, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS);
  const diagnostics = (file as unknown as { parseDiagnostics?: unknown[] }).parseDiagnostics ?? [];
  const out: Fact[] = [];
  let taggedNonAscii = false;
  const visit = (node: ts.Node): void => {
    out.push(String(node.kind));
    if (ts.isTaggedTemplateExpression(node) && /[^\x00-\x7f]/.test(node.template.getText(file))) taggedNonAscii = true;
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node) || ts.isNumericLiteral(node) || ts.isBigIntLiteral(node)) {
      out.push(`v:${node.text}`);
    } else if (ts.isIdentifier(node) || ts.isPrivateIdentifier(node)) {
      out.push(`i:${node.text}`);
    } else if (ts.isRegularExpressionLiteral(node)) {
      // The pattern as the engine reads it: escapes decoded the way a RegExp decodes them.
      const at = node.text.lastIndexOf("/");
      out.push(`r:${regexMeaning(node.text.slice(1, at))}/${node.text.slice(at + 1)}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return { facts: out, ok: diagnostics.length === 0, taggedNonAscii };
}

/** A regular expression's pattern with `\uXXXX` escapes (outside `\\`) decoded, so `→` and `\u2192` read the same. */
function regexMeaning(pattern: string): string {
  let out = "";
  for (let i = 0; i < pattern.length; i += 1) {
    const char = pattern[i]!;
    if (char === "\\" && pattern[i + 1] === "u" && /^[0-9a-fA-F]{4}$/.test(pattern.slice(i + 2, i + 6))) {
      const decoded = String.fromCharCode(parseInt(pattern.slice(i + 2, i + 6), 16));
      // Only what was not ASCII is folded back: an escaped ASCII character may be syntax (`\u002e` is a dot, `.` is any character).
      out += decoded.charCodeAt(0) >= 0x80 ? decoded : pattern.slice(i, i + 6);
      i += 5;
    } else if (char === "\\" && (pattern.charCodeAt(i + 1) || 0) >= 0x80) {
      // `\→` is `→` (an identity escape), as asciiText writes it.
      out += pattern[i + 1];
      i += 1;
    } else if (char === "\\") {
      out += pattern.slice(i, i + 2);
      i += 1;
    } else out += char;
  }
  return out;
}

/** The file's text in ASCII when that is safe (see the header), else null and why. */
export function asciiFile(source: string): { text: string } | { reason: string } {
  const text = asciiText(source);
  if (text === null) return { reason: "a line or paragraph separator" };
  if (text === source) return { text };
  const before = facts(source);
  if (!before.ok) return { reason: "it does not parse" };
  if (before.taggedNonAscii) return { reason: "a tagged template with characters outside ASCII" };
  const after = facts(text);
  if (!after.ok) return { reason: "the rewritten file does not parse" };
  if (before.facts.length !== after.facts.length || before.facts.some((fact, i) => fact !== after.facts[i])) {
    return { reason: "the rewritten file means something else" };
  }
  return { text };
}

function scripts(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const info = statSync(path);
    if (info.isDirectory()) out.push(...scripts(path));
    else if (name.endsWith(".js")) out.push(path);
  }
  return out;
}

/** Every view script under `root` (a build folder: only `…/views/…`; a given folder: all). */
export function asciiViews(root: string, onlyViews: boolean, log = console.log): number {
  let rewritten = 0;
  for (const path of scripts(root)) {
    if (onlyViews && !path.split(/[\\/]/).includes("views")) continue;
    const source = readFileSync(path, "utf8");
    if (!/[^\x00-\x7f]/.test(source)) continue;
    const result = asciiFile(source);
    if ("reason" in result) {
      log(`ascii-views: left ${path} as it is (${result.reason})`);
      continue;
    }
    writeFileSync(path, result.text);
    rewritten += 1;
  }
  return rewritten;
}

if (import.meta.main) {
  const folder = process.argv[2];
  const root = folder ?? process.env.ELECTROBUN_BUILD_DIR;
  if (!root) {
    console.error("Usage: bun scripts/ascii-views.ts <folder> (or run as electrobun's postBuild)");
    process.exit(1);
  }
  const started = performance.now();
  const count = asciiViews(root, !folder);
  console.log(`ascii-views: ${count} script${count === 1 ? "" : "s"} written in ASCII (${(performance.now() - started).toFixed(0)} ms)`);
}
