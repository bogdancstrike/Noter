#!/usr/bin/env bun
/**
 * Benchmarks the file-format modules (the readers and writers of .docx,
 * .pdf, .rtf, .csv, .xlsx and the zip under the Office ones) on large,
 * realistic inputs, in script and through the native module (native/,
 * Rust) when it is built.
 *
 *   bun scripts/bench-formats.ts                 every case, script and native
 *   bun scripts/bench-formats.ts --case pdf      the cases whose name holds "pdf"
 *   bun scripts/bench-formats.ts --impl ts       one implementation only
 *   bun scripts/bench-formats.ts --inputs <dir>  where the inputs are made (kept)
 *
 * Inputs are made once (default ~/.cache/noter/bench-formats): a long
 * note with headings, lists, tables and pictures, written as .docx by
 * the app's own Word export; the same note as .pdf and .rtf through
 * LibreOffice when it is installed (else the system's shared-mime-info
 * spec PDF and a generated RTF); a 50,000-row CSV; a 50,000-row workbook.
 *
 * Each case runs in its own Bun process (NOTER_NATIVE=0 for script), so
 * the memory figure is its own: after a first run (which also loads the
 * native module and its threads), the peak resident size of the runs that
 * follow (VmHWM, reset first) less the size before them. Time is the
 * median of those runs.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { deflateSync } from "node:zlib";

const root = resolve(import.meta.dir, "..");
const args = process.argv.slice(2);
const arg = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const inputs = resolve(arg("--inputs") ?? join(homedir(), ".cache", "noter", "bench-formats"));

/* ------------------------------------------------------------------ *
 * Inputs
 * ------------------------------------------------------------------ */

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc ^= bytes[i]!;
    for (let k = 0; k < 8; k += 1) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** A width × height RGB PNG of smooth noise (compresses like a photo would, roughly). */
function png(width: number, height: number, seed: number): Uint8Array {
  const raw = new Uint8Array((width * 3 + 1) * height);
  let s = seed;
  for (let y = 0; y < height; y += 1) {
    raw[y * (width * 3 + 1)] = 0;
    for (let x = 0; x < width; x += 1) {
      s = (s * 1103515245 + 12345) >>> 0;
      const at = y * (width * 3 + 1) + 1 + x * 3;
      raw[at] = (x + (s >>> 28)) & 0xff;
      raw[at + 1] = (y * 2 + (s >>> 26)) & 0xff;
      raw[at + 2] = (x ^ y) & 0xff;
    }
  }
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    out.set(new TextEncoder().encode(type), 4);
    out.set(data, 8);
    view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, width);
  v.setUint32(4, height);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", new Uint8Array(deflateSync(raw))), chunk("IEND", new Uint8Array())];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

const WORDS = "the quick brown fox jumps over a lazy dog while Noter reads every paragraph of this long report about kernels parsers rust bun webviews tables lists and pictures café naïve résumé Straße ΟΔΟΣ 日本語 数据".split(" ");

function sentence(seed: number, length: number): string {
  let out = "";
  for (let k = 0; k < length; k += 1) out += (k ? " " : "") + WORDS[(seed * 31 + k * k * 7 + k) % WORDS.length];
  return out;
}

/** The long note: 40 pages, each a heading, 50 paragraphs (some bold or linked), a list, a 20 × 6 table and a picture. */
async function bigDoc() {
  const { heading, image, list, newPage, paragraph, table, tableRow, defaultPrint } = await import(join(root, "src/shared/document.ts"));
  const { DOC_VERSION } = await import(join(root, "src/shared/types.ts"));
  const pages = [];
  for (let p = 0; p < 40; p += 1) {
    const blocks = [heading(`Chapter ${p + 1}: ${sentence(p, 4)}`, 1)];
    for (let i = 0; i < 50; i += 1) {
      const text = sentence(p * 100 + i, 60);
      blocks.push(paragraph(i % 7 === 0 ? `<b>${text.slice(0, 30)}</b> ${text.slice(30)} <a href="https://example.com/${i}">link</a>` : text));
      if (i % 10 === 5) blocks.push(heading(sentence(i, 5), 2));
    }
    blocks.push(list(p % 2 ? "ordered" : "bullet", Array.from({ length: 10 }, (_, i) => sentence(p + i, 12))));
    const tb = table(0, 0, "grid");
    tb.rows = Array.from({ length: 20 }, (_, r) => tableRow(Array.from({ length: 6 }, (_, c) => (r === 0 ? `Column ${c + 1}` : sentence(r * 6 + c, 4)))));
    blocks.push(tb);
    const bytes = png(320, 240, p + 1);
    blocks.push(image(`data:image/png;base64,${Buffer.from(bytes).toString("base64")}`, `Figure ${p + 1}`));
    pages.push(newPage(`Chapter ${p + 1}`, blocks));
  }
  return { version: DOC_VERSION, title: "Bench report", print: defaultPrint(), pages };
}

function csvText(rows: number): string {
  const lines = ["id,name,city,amount,date,notes,flag,code"];
  for (let r = 1; r < rows; r += 1) {
    const note = r % 5 === 0 ? `"said ""hello"", then left"` : r % 7 === 0 ? `"two\nlines"` : sentence(r, 6);
    lines.push(`${r},${sentence(r, 2)},${["Bucureşti", "Zürich", "Köln", "東京", "Paris"][r % 5]},${(r * 13.37).toFixed(2)},2026-${String((r % 12) + 1).padStart(2, "0")}-${String((r % 28) + 1).padStart(2, "0")},${note},${r % 2 ? "TRUE" : "FALSE"},C${r.toString(36)}`);
  }
  return lines.join("\r\n") + "\r\n";
}

function rtfText(paragraphs: number): string {
  let out = "{\\rtf1\\ansi\\ansicpg1252\\deff0{\\fonttbl{\\f0 Calibri;}}{\\colortbl;\\red0\\green0\\blue0;}\n";
  out += "{\\stylesheet{\\s1\\outlinelevel0 heading 1;}{\\s2 heading 2;}}\n";
  for (let i = 0; i < paragraphs; i += 1) {
    if (i % 25 === 0) out += `\\pard\\s1 Section ${i / 25}\\par\n`;
    out += `\\pard\\plain ${sentence(i, 30)} {\\b bold ${i}} {\\i italic} caf\\'e9 \\u8364? end.\\par\n`;
    if (i % 50 === 10) {
      for (let r = 0; r < 5; r += 1) out += `\\trowd\\intbl ${sentence(r, 2)}\\cell ${r}\\cell more\\cell\\row\n`;
      out += "\\pard\n";
    }
  }
  return out + "}";
}

function soffice(): string | null {
  return Bun.which("soffice") ?? Bun.which("libreoffice");
}

function convert(file: string, to: string): boolean {
  const office = soffice();
  if (!office) return false;
  const profile = join(inputs, "lo-profile");
  const run = Bun.spawnSync([office, `-env:UserInstallation=file://${profile}`, "--headless", "--convert-to", to, "--outdir", inputs, file], { stdout: "ignore", stderr: "ignore" });
  return run.exitCode === 0;
}

async function makeInputs(): Promise<void> {
  if (existsSync(join(inputs, "done"))) return;
  mkdirSync(inputs, { recursive: true });
  console.log(`making inputs in ${inputs} …`);
  const { toDocx } = await import(join(root, "src/bun/docx.ts"));
  const { tablesToXlsx } = await import(join(root, "src/bun/xlsx.ts"));
  const doc = await bigDoc();
  writeFileSync(join(inputs, "doc.json"), JSON.stringify(doc));
  writeFileSync(join(inputs, "big.docx"), toDocx(doc));
  writeFileSync(join(inputs, "big.csv"), csvText(50_000));
  const rows = csvText(50_000).trim().split("\r\n").map((line) => line.split(","));
  writeFileSync(join(inputs, "rows.json"), JSON.stringify(rows));
  writeFileSync(join(inputs, "big.xlsx"), tablesToXlsx([{ name: "Data", rows, header: true }, { name: "Small", rows: rows.slice(0, 50), header: true }]));
  if (!convert(join(inputs, "big.docx"), "pdf")) {
    const spec = "/usr/share/doc/shared-mime-info/shared-mime-info-spec.pdf";
    if (existsSync(spec)) writeFileSync(join(inputs, "big.pdf"), readFileSync(spec));
  }
  if (!convert(join(inputs, "big.docx"), "rtf")) writeFileSync(join(inputs, "big.rtf"), rtfText(5000));
  // The same table as LibreOffice writes a workbook (shared strings, its own styles).
  if (convert(join(inputs, "big.csv"), "xlsx")) {
    const lo = join(inputs, "big.xlsx");
    // convert wrote over big.xlsx: keep ours as the export's, LibreOffice's as the import's.
    writeFileSync(join(inputs, "lo.xlsx"), readFileSync(lo));
    writeFileSync(lo, tablesToXlsx([{ name: "Data", rows, header: true }, { name: "Small", rows: rows.slice(0, 50), header: true }]));
  }
  rmSync(join(inputs, "lo-profile"), { recursive: true, force: true });
  writeFileSync(join(inputs, "done"), "");
}

/* ------------------------------------------------------------------ *
 * Cases
 * ------------------------------------------------------------------ */

type Case = { name: string; file?: string; setup: () => Promise<() => unknown> };

const read = (name: string) => new Uint8Array(readFileSync(join(inputs, name)));
const src = (path: string) => import(join(root, "src", path));

const CASES: Case[] = [
  {
    name: "unzip (docx, 40 pictures)",
    file: "big.docx",
    setup: async () => {
      const { unzip } = await src("bun/zip.ts");
      const bytes = read("big.docx");
      return () => unzip(bytes);
    },
  },
  {
    name: "zip (the docx's parts)",
    setup: async () => {
      const { unzip, zip } = await src("bun/zip.ts");
      const entries = [...(unzip(read("big.docx")) as Map<string, Uint8Array>)].map(([name, data]) => ({ name, data: new Uint8Array(data) }));
      return () => zip(entries);
    },
  },
  {
    name: "docx import",
    file: "big.docx",
    setup: async () => {
      const { readDocx } = await src("bun/importdocx.ts");
      const bytes = read("big.docx");
      return () => readDocx(bytes, "big.docx", []);
    },
  },
  {
    name: "docx export",
    setup: async () => {
      const { toDocx } = await src("bun/docx.ts");
      const doc = JSON.parse(readFileSync(join(inputs, "doc.json"), "utf8"));
      return () => toDocx(doc);
    },
  },
  {
    name: "pdf import (built-in reader)",
    file: "big.pdf",
    setup: async () => {
      const { readPdf } = await src("bun/importpdf.ts");
      const bytes = read("big.pdf");
      return () => readPdf(bytes, "big.pdf");
    },
  },
  {
    name: "pdf text to note (pdftotext's output)",
    file: "big.pdf",
    setup: async () => {
      const { pdfTextToDoc, splitPdftotext } = await src("bun/importpdf.ts");
      const tool = Bun.which("pdftotext");
      const text = tool ? Bun.spawnSync([tool, "-enc", "UTF-8", join(inputs, "big.pdf"), "-"]).stdout.toString() : "";
      const pages = splitPdftotext(text);
      return () => pdfTextToDoc(pages, "big.pdf");
    },
  },
  {
    name: "rtf import",
    file: "big.rtf",
    setup: async () => {
      const { readRtf } = await src("bun/importrtf.ts");
      const bytes = read("big.rtf");
      return () => readRtf(bytes, "big.rtf", []);
    },
  },
  {
    name: "csv import (50k rows)",
    file: "big.csv",
    setup: async () => {
      const { readCsv } = await src("bun/importsheet.ts");
      const bytes = read("big.csv");
      return () => readCsv(bytes, "big.csv", []);
    },
  },
  {
    name: "csv rows (50k rows)",
    file: "big.csv",
    setup: async () => {
      const { csvRows } = await src("bun/importsheet.ts");
      const bytes = read("big.csv");
      return () => csvRows(bytes);
    },
  },
  {
    name: "xlsx import (50k rows, Noter's)",
    file: "big.xlsx",
    setup: async () => {
      const { readXlsx } = await src("bun/importsheet.ts");
      const bytes = read("big.xlsx");
      return () => readXlsx(bytes, "big.xlsx", []);
    },
  },
  {
    name: "xlsx import (50k rows, LibreOffice's)",
    file: "lo.xlsx",
    setup: async () => {
      const { readXlsx } = await src("bun/importsheet.ts");
      const bytes = read("lo.xlsx");
      return () => readXlsx(bytes, "lo.xlsx", []);
    },
  },
  {
    name: "xlsx export (50k rows)",
    setup: async () => {
      const { tablesToXlsx } = await src("bun/xlsx.ts");
      const rows = JSON.parse(readFileSync(join(inputs, "rows.json"), "utf8"));
      return () => tablesToXlsx([{ name: "Data", rows, header: true }]);
    },
  },
];

function peakMb(): number {
  const status = readFileSync("/proc/self/status", "utf8");
  return Number(/VmHWM:\s+(\d+)/.exec(status)?.[1] ?? 0) / 1024;
}

function rssMb(): number {
  return process.memoryUsage().rss / 1048576;
}

async function child(name: string): Promise<void> {
  const entry = CASES.find((c) => c.name === name)!;
  const run = await entry.setup();
  const times: number[] = [];
  let started = performance.now();
  run(); // the first run: warms up, and loads the native module and its threads when there is one
  times.push(performance.now() - started);
  // Memory is what one run takes on top of what is already there: the
  // peak (VmHWM, reset here) less the resident size before it.
  Bun.gc(true);
  writeFileSync("/proc/self/clear_refs", "5");
  const base = rssMb();
  started = performance.now();
  while (times.length < 15 && performance.now() - started < 8000) {
    const t = performance.now();
    run();
    times.push(performance.now() - t);
  }
  const warm = times.slice(1).sort((a, b) => a - b);
  const median = warm.length ? warm[warm.length >> 1]! : times[0]!;
  console.log(JSON.stringify({ ms: median, first: times[0], runs: times.length, mb: Math.max(0, peakMb() - base) }));
}

async function main(): Promise<void> {
  if (args[0] === "--child") return child(args[1]!);
  await makeInputs();
  const { buildNative } = await import(join(root, "scripts/build-native.ts"));
  const native = buildNative(() => {});
  const only = arg("--case");
  const impls = (arg("--impl") ? [arg("--impl")!] : ["ts", "native"]).filter((impl) => impl === "ts" || native);
  const rows: string[] = ["| Case | Input | " + impls.map((i) => `${i} ms | ${i} MB`).join(" | ") + " |", "|---|---|" + impls.map(() => "---:|---:").join("|") + "|"];
  for (const entry of CASES) {
    if (only && !entry.name.includes(only)) continue;
    if (entry.file && !existsSync(join(inputs, entry.file))) continue;
    const size = entry.file ? `${(readFileSync(join(inputs, entry.file)).length / 1048576).toFixed(1)} MB` : "";
    const cells: string[] = [];
    for (const impl of impls) {
      const env = { ...process.env, NOTER_NATIVE: impl === "ts" ? "0" : "1" };
      const out = Bun.spawnSync([process.execPath, import.meta.path, "--child", entry.name, "--inputs", inputs], { env, stderr: "inherit" });
      const line = out.stdout.toString().trim().split("\n").pop() ?? "";
      try {
        const result = JSON.parse(line);
        cells.push(`${result.ms.toFixed(1)} | ${result.mb.toFixed(0)}`);
      } catch {
        cells.push("failed | ");
      }
    }
    rows.push(`| ${entry.name} | ${size} | ${cells.join(" | ")} |`);
    console.log(rows[rows.length - 1]);
  }
  console.log(`\n${rows.join("\n")}`);
}

await main();
