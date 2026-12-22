#!/usr/bin/env bun
/**
 * What the app is built from, besides the Rust: the view pages' bundles
 * (VIEWS, bundled by scripts/build-views.ts into Tauri's `frontendDist`,
 * embedded in the binary) and the files copied as they are (COPIES): those
 * under `views/` go beside the bundles; the rest are the files the back end
 * reads beside the app (`<prefix>/Resources/app/…`: the sample note, the
 * PDF exporter's and the project reader's uv projects), staged by
 * packaging/linux/build-deb.sh and install-linux.sh.
 *
 *   bun scripts/app-files.ts --resources   the resources, one `from<TAB>to` per line
 */
import { docScreenshotCopies } from "./doc-screenshots";

const root = `${import.meta.dir}/..`;

/** Each view page's bundle: its entry point and Bun.build's options. */
export const VIEWS: Record<string, { entrypoint: string } & Record<string, unknown>> = {
  mainview: { entrypoint: "src/mainview/index.ts" },
  // The raster icon sets' pictures (6 MB of base64), a script of their own the main view
  // loads the first time one is drawn (mainview/iconsets.ts, shared/iconraster.ts): −25 MB at start.
  iconsets: { entrypoint: "src/iconsets/index.ts" },
  // The canvas page: Excalidraw (React) in a view of its own, shown in an <iframe>,
  // so none of it enters the main bundle. docs/CANVAS.md.
  canvasview: {
    entrypoint: "src/canvasview/index.ts",
    splitting: true,
    minify: true,
    conditions: ["production"],
    define: { "process.env.NODE_ENV": '"production"' },
  },
};

/** Files copied as they are: source (from the checkout) → destination. */
export const COPIES: Record<string, string> = {
  // The graph's physics in WebAssembly (native/forcesim, built by scripts/build-native.ts);
  // without it the view runs the script physics.
  "native/forcesim.wasm": "views/mainview/forcesim.wasm",
  "src/mainview/index.html": "views/mainview/index.html",
  "src/mainview/index.css": "views/mainview/index.css",
  "src/mainview/search.css": "views/mainview/search.css",
  "src/mainview/planner.css": "views/mainview/planner.css",
  "src/mainview/code.css": "views/mainview/code.css",
  "src/mainview/embed-base.css": "views/mainview/embed-base.css",
  "src/mainview/kanban.css": "views/mainview/kanban.css",
  "src/mainview/graph.css": "views/mainview/graph.css",
  "src/mainview/vault.css": "views/mainview/vault.css",
  "src/mainview/canvas.css": "views/mainview/canvas.css",
  "src/mainview/shell.css": "views/mainview/shell.css",
  "src/mainview/splitview.css": "views/mainview/splitview.css",
  "src/mainview/commandpalette.css": "views/mainview/commandpalette.css",
  // Only the pictures the in-app Documentation shows; the README's and the UX audit's
  // stay in the repository (scripts/doc-screenshots.ts).
  ...docScreenshotCopies(root),
  "src/mainview/docs.css": "views/mainview/docs.css",
  "src/mainview/icon.png": "views/mainview/icon.png",
  // Mermaid's own prebuilt bundle, loaded only when a Mermaid code block is shown
  // (mermaidview.ts), so the main bundle stays small.
  "node_modules/mermaid/dist/mermaid.min.js": "views/mainview/mermaid.min.js",
  "src/canvasview/index.html": "views/canvasview/index.html",
  "src/canvasview/canvas.css": "views/canvasview/canvas.css",
  // Excalidraw's stylesheet and fonts, served locally so a canvas works offline
  // (index.html points EXCALIDRAW_ASSET_PATH here).
  "node_modules/@excalidraw/excalidraw/dist/prod/index.css": "views/canvasview/excalidraw.css",
  "node_modules/@excalidraw/excalidraw/dist/prod/fonts": "views/canvasview/fonts",
  "examples/sample.noter.html": "examples/sample.noter.html",
  // The PDF exporter's uv project. The environment itself is not shipped:
  // `uv run` builds it from these on first use.
  "tools/pdf/pyproject.toml": "tools/pdf/pyproject.toml",
  "tools/pdf/uv.lock": "tools/pdf/uv.lock",
  "tools/pdf/.python-version": "tools/pdf/.python-version",
  // The project-file reader (MPXJ), set up the same way on first use.
  "tools/mpp/pyproject.toml": "tools/mpp/pyproject.toml",
  "tools/mpp/uv.lock": "tools/mpp/uv.lock",
  "tools/mpp/.python-version": "tools/mpp/.python-version",
  "tools/mpp/convert.py": "tools/mpp/convert.py",
  "tools/mpp/mpxj_view.py": "tools/mpp/mpxj_view.py",
};

/** The copies outside `views/`: the files the back end reads beside the app, under Resources/app/. */
export function resourceCopies(copies = COPIES): [string, string][] {
  return Object.entries(copies).filter(([, to]) => !to.startsWith("views/"));
}

if (import.meta.main && process.argv[2] === "--resources") {
  for (const [from, to] of resourceCopies()) console.log(`${from}\t${to}`);
}
