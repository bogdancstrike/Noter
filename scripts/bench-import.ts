#!/usr/bin/env bun
/**
 * Folder import and Markdown export of a vault (src/bun/vault.ts), each
 * figure in its own process: `readVaultFolder` on a folder of N Markdown
 * notes (made once in the temp folder: 20 paragraphs, links, tags, lists
 * and tables each, in 200 folders), then the note it makes written back
 * as a folder of Markdown (`writeMarkdownVault`) and as one file
 * (`noteToMarkdown`). Import runs with the Rust reader and in script
 * (NOTER_NATIVE=0); export is script either way.
 *
 *   bun scripts/bench-import.ts                 2,000 and 20,000 notes
 *   bun scripts/bench-import.ts --notes 5000    one size
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const args = process.argv.slice(2);
const arg = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);

/** A folder of `count` Markdown notes. */
export function markdownVault(count: number): string {
  const dir = join(tmpdir(), `noter-bench-import-${count}`);
  if (existsSync(join(dir, "done"))) return dir;
  mkdirSync(dir, { recursive: true });
  const words = "alpha beta gamma delta oauth kernel rust bun webview index search token parser graph canvas zone node link".split(" ");
  for (let i = 0; i < 3000; i += 1) words.push(`term${i.toString(36)}${["x", "qa", "lo", "mi"][i % 4]}`);
  for (let i = 0; i < count; i += 1) {
    let text = `# Note ${i}\n\n`;
    for (let p = 0; p < 20; p += 1) {
      let line = "";
      for (let k = 0; k < 25; k += 1) line += `${words[(i * 7919 + p * 131 + k * k * 17) % words.length]} `;
      text += `${line} [[Note ${(i + p * 37) % count}]] #tag${p % 9} **bold ${p}** \`code\`\n\n`;
      if (p % 7 === 3) text += `- item one\n- item two [link](http://x.y/${i})\n  - nested\n\n| a | b |\n|---|---|\n| ${i} | ${p} |\n\n`;
    }
    const folder = join(dir, `d${i % 200}`);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, `n${i}.md`), text);
  }
  writeFileSync(join(dir, "done"), "");
  return dir;
}

async function child(task: string, dir: string): Promise<void> {
  const { readVaultFolder, writeMarkdownVault } = await import("../src/bun/vault");
  const { noteToMarkdown } = await import("../src/shared/markdown");
  const started = performance.now();
  const { doc } = readVaultFolder(dir);
  const read = performance.now() - started;
  let ms = read;
  if (task === "folder") {
    const out = mkdtempSync(join(tmpdir(), "noter-bench-export-"));
    const at = performance.now();
    writeMarkdownVault(doc, out);
    ms = performance.now() - at;
    rmSync(out, { recursive: true, force: true });
  } else if (task === "file") {
    const at = performance.now();
    noteToMarkdown(doc);
    ms = performance.now() - at;
  }
  const peak = Number(/VmHWM:\s+(\d+)/.exec(await Bun.file("/proc/self/status").text())?.[1] ?? 0) / 1024;
  console.log(JSON.stringify({ ms, peak, pages: doc.pages.length }));
}

function run(task: string, dir: string, native: boolean): { ms: number; peak: number; pages: number } {
  const best: { ms: number; peak: number; pages: number }[] = [];
  for (let i = 0; i < 3; i += 1) {
    const proc = Bun.spawnSync([process.execPath, import.meta.path, "--child", task, dir], {
      env: { ...process.env, NOTER_NATIVE: native ? "1" : "0" },
      stderr: "inherit",
    });
    best.push(JSON.parse(proc.stdout.toString().trim().split("\n").pop()!));
  }
  return best.sort((a, b) => a.ms - b.ms)[0]!;
}

if (args[0] === "--child") await child(args[1]!, args[2]!);
else {
  const sizes = arg("--notes") ? [Number(arg("--notes"))] : [2000, 20000];
  console.log("| Notes | Case | TypeScript | Rust | Peak memory, TypeScript | Peak memory, Rust |");
  console.log("| ---: | --- | ---: | ---: | ---: | ---: |");
  for (const size of sizes) {
    const dir = markdownVault(size);
    const ts = run("import", dir, false);
    const rust = run("import", dir, true);
    console.log(`| ${size.toLocaleString("en")} | Import the folder (${ts.pages.toLocaleString("en")} pages) | ${Math.round(ts.ms).toLocaleString("en")} ms | **${Math.round(rust.ms).toLocaleString("en")} ms** | ${Math.round(ts.peak).toLocaleString("en")} MB | ${Math.round(rust.peak).toLocaleString("en")} MB |`);
    for (const [task, label] of [["folder", "Export as a folder of Markdown"], ["file", "Export as one Markdown file"]] as const) {
      const one = run(task, dir, true);
      console.log(`| ${size.toLocaleString("en")} | ${label} | ${Math.round(one.ms).toLocaleString("en")} ms | | | |`);
    }
  }
}
