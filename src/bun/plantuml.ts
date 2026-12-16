import { existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { sanitizeCanvasSvg } from "../shared/canvas";
import { noterCacheDir } from "./uvproject";

/**
 * PlantUML code blocks, drawn on this computer.
 *
 * Architecture documents are private, so a diagram is never sent to a
 * PlantUML server: the official `plantuml.jar` runs under the machine's
 * Java, reading the source on stdin and writing SVG on stdout
 * (`--svg --pipe`). The only network traffic is fetching the jar itself,
 * once, from the PlantUML project's GitHub release, the same way the PDF
 * exporter and the project-file reader fetch their tools on first use.
 *
 * - The version is pinned and the download is checked against the
 *   release's SHA-256 before it is used; it lands in
 *   `~/.cache/noter/tools/plantuml-<version>.jar` (`noterCacheDir`).
 *   Someone without network access can put that file there by hand, or
 *   point `NOTER_PLANTUML_JAR` at a copy.
 * - The jar runs with PlantUML's `SANDBOX` security profile: `!include`
 *   of a URL or a local file is refused, so a diagram cannot reach the
 *   network or read the disk. The bundled standard library
 *   (`!include <C4/C4_Container>`) still works: it is inside the jar.
 * - Graphviz is used when `dot` is on PATH; without it PlantUML's own
 *   Java layout (Smetana) draws, so Java alone is enough.
 * - Renders run one at a time, are stopped after `TIMEOUT_MS`, and are
 *   cached by a hash of the source and theme, so the editor's redraws
 *   (typing, theme changes, the light copy for the saved file) are cheap.
 */

export const PLANTUML_VERSION = "1.2026.10";
const JAR_NAME = `plantuml-${PLANTUML_VERSION}.jar`;
const JAR_URL = `https://github.com/plantuml/plantuml/releases/download/v${PLANTUML_VERSION}/${JAR_NAME}`;
/** From the release's asset digest; checked before the jar is ever run. */
const JAR_SHA256 = "e9bc9e6b2eb715e8c0c929f3dcb5fc1923be13f37599b09c293c66d354e88686";
const JAR_MB = 28;

const TIMEOUT_MS = 20_000;
const CACHE_LIMIT = 200;
/** After a failed download, wait this long before trying again. */
const RETRY_AFTER_MS = 60_000;

export interface PlantUmlResult {
  svg: string | null;
  message: string;
  /** The jar is still downloading: ask again shortly. */
  pending?: boolean;
}

/* ------------------------------------------------------------------ *
 * Pure helpers (tested in plantuml.test.ts)
 * ------------------------------------------------------------------ */

/** Where the jar lives: `NOTER_PLANTUML_JAR`, else the per-user tools folder. */
export function plantUmlJarPath(env: Record<string, string | undefined> = process.env): string {
  const override = env.NOTER_PLANTUML_JAR?.trim();
  return override || join(noterCacheDir({ env }), "tools", JAR_NAME);
}

/**
 * The source as PlantUML wants it: a block may leave out the
 * `@startuml` / `@enduml` lines, so they are added when no `@start…` is
 * there. `wrapped` says whether a line was added above (error line
 * numbers are shifted back by it).
 */
export function withStartEnd(source: string): { text: string; wrapped: boolean } {
  if (/^\s*@start\w+/m.test(source)) return { text: source, wrapped: false };
  return { text: `@startuml\n${source}\n@enduml\n`, wrapped: true };
}

/** The Java command line for one render. */
export function plantUmlCommand(jar: string, options: { dark: boolean; graphviz: boolean }): string[] {
  return [
    "java",
    "-Djava.awt.headless=true",
    // No !include of URLs or files: nothing leaves the machine, nothing is read.
    "-DPLANTUML_SECURITY_PROFILE=SANDBOX",
    "-jar",
    jar,
    "--svg",
    "--pipe",
    "--disable-metadata",
    "--charset",
    "UTF-8",
    ...(options.dark ? ["--dark-mode"] : []),
    ...(options.graphviz ? [] : ["-Playout=smetana"]),
  ];
}

/**
 * PlantUML's own words about a syntax error, from stderr:
 * `ERROR / 2 / Syntax Error? (…) / Error line 3 in standard input`.
 * Gives "Line 3: Syntax Error? (…)", counted in the block's own lines.
 */
export function plantUmlError(stderr: string, wrapped: boolean): string {
  const lines = stderr
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !/^(WARNING|Picked up|SLF4J)/.test(line));
  const at = /^Error line (\d+)/i.exec(lines.find((line) => /^Error line \d+/i.test(line)) ?? "");
  const words = lines.filter((line) => line !== "ERROR" && !/^\d+$/.test(line) && !/^Error line \d+/i.test(line));
  const what = words.join(" ").slice(0, 300) || "PlantUML could not read this diagram.";
  if (!at) return what;
  const line = Math.max(1, Number(at[1]) - (wrapped ? 1 : 0));
  return `Line ${line}: ${what}`;
}

/** The cache key: the theme and the source, hashed. */
export function plantUmlKey(source: string, dark: boolean): string {
  return new Bun.CryptoHasher("sha256").update(`${dark ? "dark" : "light"}\n${source}`).digest("hex");
}

/* ------------------------------------------------------------------ *
 * The jar
 * ------------------------------------------------------------------ */

let downloading: Promise<void> | null = null;
let failure: { message: string; at: number } | null = null;

/** Fetches the pinned jar, checks its SHA-256, and moves it into place. */
async function download(target: string): Promise<void> {
  mkdirSync(dirname(target), { recursive: true });
  const part = `${target}.part`;
  try {
    const response = await fetch(JAR_URL, { redirect: "follow" });
    if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    const sum = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
    if (sum !== JAR_SHA256) throw new Error("the download did not match PlantUML's published checksum");
    await Bun.write(part, bytes);
    renameSync(part, target);
  } finally {
    rmSync(part, { force: true });
  }
}

/**
 * The jar's path if it is ready. Otherwise starts the download (once)
 * and says what is happening.
 */
function jarOrStatus(): { jar: string } | PlantUmlResult {
  const jar = plantUmlJarPath();
  if (existsSync(jar)) return { jar };
  if (process.env.NOTER_PLANTUML_JAR?.trim()) {
    return { svg: null, message: `NOTER_PLANTUML_JAR points at ${jar}, which does not exist.` };
  }
  if (failure && Date.now() - failure.at < RETRY_AFTER_MS) {
    return { svg: null, message: failure.message };
  }
  if (!downloading) {
    failure = null;
    downloading = download(jar)
      .catch((error) => {
        const why = error instanceof Error ? error.message : String(error);
        failure = {
          message:
            `Could not download PlantUML ${PLANTUML_VERSION}: ${why}. ` +
            `It is tried again in a minute; or save ${JAR_URL} as ${jar}.`,
          at: Date.now(),
        };
      })
      .finally(() => {
        downloading = null;
      });
  }
  return {
    svg: null,
    pending: true,
    message:
      `Downloading PlantUML ${PLANTUML_VERSION} (about ${JAR_MB} MB, once) from GitHub… ` +
      "Only the program is downloaded: diagrams are drawn on this computer.",
  };
}

/* ------------------------------------------------------------------ *
 * Rendering
 * ------------------------------------------------------------------ */

const cache = new Map<string, PlantUmlResult>();

function remember(key: string, result: PlantUmlResult): PlantUmlResult {
  cache.delete(key);
  cache.set(key, result);
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value!);
  return result;
}

/** Renders run one at a time: each is a JVM. */
let queue: Promise<unknown> = Promise.resolve();

async function run(jar: string, source: string, dark: boolean): Promise<PlantUmlResult & { cacheable: boolean }> {
  const { text, wrapped } = withStartEnd(source);
  const command = plantUmlCommand(jar, { dark, graphviz: Bun.which("dot") !== null });
  let timedOut = false;
  try {
    const child = Bun.spawn(command, {
      stdin: new TextEncoder().encode(text),
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env, PLANTUML_SECURITY_PROFILE: "SANDBOX" },
    });
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, TIMEOUT_MS);
    const [code, stdout, stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);
    clearTimeout(timer);
    if (timedOut) {
      return { svg: null, message: `PlantUML took longer than ${TIMEOUT_MS / 1000} s and was stopped.`, cacheable: false };
    }
    if (code !== 0) {
      // 200 is "a syntax error": the same source always fails the same way.
      return { svg: null, message: plantUmlError(stderr, wrapped), cacheable: code === 200 };
    }
    const svg = sanitizeCanvasSvg(stdout.slice(stdout.indexOf("<svg")));
    if (!svg) return { svg: null, message: "PlantUML did not return a picture.", cacheable: false };
    return { svg, message: "", cacheable: true };
  } catch (error) {
    return { svg: null, message: error instanceof Error ? error.message : String(error), cacheable: false };
  }
}

/** The `renderPlantUml` RPC: an SVG, or why there is none. */
export async function renderPlantUml(source: string, dark: boolean): Promise<PlantUmlResult> {
  if (!source.trim()) return { svg: null, message: "" };
  const key = plantUmlKey(source, dark);
  const hit = cache.get(key);
  if (hit) return remember(key, hit);
  if (!Bun.which("java")) {
    return {
      svg: null,
      message:
        "PlantUML needs Java 11 or later: install `default-jre` (Debian, Ubuntu) " +
        "or a JDK from adoptium.net, then edit the diagram to draw it again.",
    };
  }
  const ready = jarOrStatus();
  if (!("jar" in ready)) return ready;
  const job = queue.then(() => run(ready.jar, source, dark));
  queue = job.catch(() => undefined);
  const { cacheable, ...result } = await job;
  return cacheable ? remember(key, result) : result;
}
