/**
 * Reads the artwork out of Topology Bench, the single-file Cisco network
 * diagram editor in `topology-bench.zip`.
 *
 * The editor carries everything it draws in one JSON script tag:
 *
 *   sets[0]  "Classic (3015)" — the 294 blue topology icons Cisco drew
 *            for its 3015 icon library, cut out and re-encoded as WebP
 *   sets[1]  "Production (2016)" — the same PowerPoint library
 *            `pptx-icons.ts` reads, but with every drawn status variant
 *            (minor, major, critical …) alongside the healthy picture
 *   sets[2]  "Security & ADC" — 41 flat vector devices for firewalls,
 *            load balancers and security services, each with its states
 *   cables   the Packet Tracer cable rail, one 64px picture per cable
 *
 * The pictures are already data URIs and the vector ones are decoded so
 * they can be inlined as markup rather than as a picture of an SVG. The
 * one real conversion is `webpToPng`: a device drawing is recoloured
 * for a status or a tint by `shared/recolour.ts`, which decodes PNG in
 * plain TypeScript so that it works the same in the editor, the saved
 * file and the PDF — and WebP has no decoder small enough to carry.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { unzip } from "./cisco-icons";

export interface BenchIcon {
  id: string;
  name: string;
  /** The editor's category, e.g. "Switching" or "Load balancing". */
  cat: string;
  /** What the device is to a network: router, switch, host … */
  role: string;
  /** Short name the editor labels a new device with, when it has one. */
  short?: string;
  /** Display size in the editor, in its own units. */
  w: number;
  h: number;
  /** The healthy picture, as a data URI. */
  src: string;
  /** Drawn status variants, state id to data URI. */
  states: Record<string, string>;
}

export interface BenchSet {
  id: string;
  name: string;
  icons: BenchIcon[];
}

export interface BenchAssets {
  sets: BenchSet[];
  cables: Record<string, string>;
}

const PAGE = "cisco-topology-editor.html";

export function readTopologyBench(zipPath: string): BenchAssets {
  const files = unzip(readFileSync(zipPath));
  const page = files.get(PAGE);
  if (!page) throw new Error(`${zipPath} has no ${PAGE}`);
  const html = page.toString("utf8");
  const match = /<script type="application\/json" id="assets">([\s\S]*?)<\/script>/.exec(html);
  if (!match) throw new Error(`${PAGE} carries no assets script`);
  const raw = JSON.parse(match[1]!) as {
    sets: { id: string; name: string; icons: Record<string, unknown>[] }[];
    cables: Record<string, string>;
  };
  return {
    cables: raw.cables,
    sets: raw.sets.map((set) => ({
      id: set.id,
      name: set.name,
      icons: set.icons.map((icon) => ({
        id: String(icon.id),
        name: String(icon.name),
        cat: String(icon.cat ?? "Other"),
        role: String(icon.role ?? "other"),
        short: typeof icon.short === "string" ? icon.short : undefined,
        // Some sets store the size as strings.
        w: Number(icon.w) || 56,
        h: Number(icon.h) || 56,
        src: String(icon.src),
        states: (icon.states as Record<string, string> | undefined) ?? {},
      })),
    })),
  };
}

/** The markup inside an SVG data URI, and its view box. */
export function svgFromDataUri(uri: string): { viewBox: string; body: string } {
  const comma = uri.indexOf(",");
  const text = uri.slice(0, comma).includes(";base64")
    ? Buffer.from(uri.slice(comma + 1), "base64").toString("utf8")
    : decodeURIComponent(uri.slice(comma + 1));
  const open = /<svg\b([^>]*)>/.exec(text);
  if (!open) throw new Error("not an SVG");
  const attrs = open[1]!;
  const box = /viewBox="([^"]+)"/.exec(attrs)?.[1];
  const w = /\bwidth="([\d.]+)"/.exec(attrs)?.[1] ?? "64";
  const h = /\bheight="([\d.]+)"/.exec(attrs)?.[1] ?? "64";
  const end = text.lastIndexOf("</svg>");
  return {
    viewBox: box ?? `0 0 ${w} ${h}`,
    body: text.slice(open.index + open[0].length, end === -1 ? undefined : end).trim(),
  };
}

/**
 * WebP data URIs as PNG ones, in one go.
 *
 * `bun run icons` stays free of npm dependencies: the conversion is
 * done by Pillow, which the PDF exporter's own uv project already has
 * (WeasyPrint depends on it). Returns null — and the caller keeps the
 * WebP — when that project has not been set up, so the build still
 * runs; the pictures then show, but cannot be recoloured.
 */
export function webpToPng(root: string, uris: string[]): string[] | null {
  if (!uris.length) return [];
  const project = join(root, "tools", "pdf");
  const venv = join(project, ".venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
  const command = existsSync(venv)
    ? [venv]
    : ["uv", "run", "--project", project, "--quiet", "python"];
  const script = [
    "import base64, io, json, sys",
    "from PIL import Image",
    "out = []",
    "for uri in json.load(sys.stdin):",
    "    raw = base64.b64decode(uri.split(',', 1)[1])",
    "    image = Image.open(io.BytesIO(raw)).convert('RGBA')",
    "    buffer = io.BytesIO()",
    "    image.save(buffer, 'PNG', optimize=True)",
    "    out.append('data:image/png;base64,' + base64.b64encode(buffer.getvalue()).decode())",
    "json.dump(out, sys.stdout)",
  ].join("\n");
  try {
    const result = Bun.spawnSync([...command, "-c", script], {
      stdin: new TextEncoder().encode(JSON.stringify(uris)),
      stdout: "pipe",
      stderr: "pipe",
    });
    if (result.exitCode !== 0) {
      console.log(`WebP pictures kept as WebP: ${result.stderr.toString().trim().split("\n").pop()}`);
      return null;
    }
    return JSON.parse(result.stdout.toString()) as string[];
  } catch (error) {
    console.log(`WebP pictures kept as WebP: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}
