# From Electrobun + Bun to Tauri + Rust

**Decision (user):** rewrite the Bun back end in Rust and move the shell
from Electrobun to Tauri v2. The view (`src/mainview`, `src/canvasview`)
stays as it is: the same HTML and TypeScript in the same system WebKitGTK.
Only the back end and the shell change.

**Why:** one instance measured `WebKit page 256 MB + Bun 213 MB + network
12 MB` PSS. Tauri on Linux uses the same WebKitGTK, so the saving is the
Bun process. First measurement (below): **~190 MB for the Tauri app
against ~317 MB for the Electrobun build**, same note, same machine.

**Rule:** the Electrobun app stays the one that is built, installed and
shipped until the Rust back end answers every request with parity tests
green and the end-to-end scenarios pass on Tauri. Then we switch (see
"The switch").

Contents: [Architecture](#architecture) · [Inventory](#inventory) ·
[Work packages](#work-packages) · [Parity tests](#parity-tests) ·
[Smoke test and memory](#smoke-test-and-memory) · [The switch](#the-switch)

---

## Architecture

```
 view (unchanged)                       back end
 ─────────────────                      ────────────────────────────────────────────
 state.ts: rpc.<request>(params)
   └─ mainview/transport.ts
        ├─ Electrobun ── Electroview RPC ──▶ src/bun/index.ts handlers (TypeScript, today)
        └─ Tauri ─ invoke("rpc", {method, params}) ─▶ desktop/src/main.rs `rpc` command
             shared/rpcshims.ts BEFORE/AFTER          └─ noter_native::rpc::Backend::dispatch
             listen("noter://message") ◀── Host::send       (native/src/rpc, Rust)
 bun test: test/helpers/rpcparity.ts ──── napi RpcBackend.dispatch ─┘  same code
```

### The Rust back end — `native/src/rpc/`

* **One entry point:** `Backend::dispatch(method, params_json) ->
  Result<String, RpcError>`. Handlers are plain functions
  `fn(&Backend, &Value) -> RpcResult` in a table (`HANDLERS` in
  `mod.rs`). A request with no handler answers `RpcError::NotPorted`.
* **State** the Bun process kept in memory lives on `Backend` (today:
  `prefs` — the recent list, the welcome flag and the settings, read from
  `~/Noter/preferences.json` at start). Each work package adds its own.
* **`Host`** (`host.rs`) is everything the OS does for a handler: Open
  panels, questions, the window (title, frame, maximise, zoom), messages
  to the view (`send`), the desktop scheme, `xdg-open`, the Trash. The
  Tauri app implements it in `desktop/src/host.rs`; the tests use
  `RecordingHost` (answers panels from queues, records every call — the
  same role as `test/fakes/electrobun-bun.ts`).
* **`jsfs.rs`**: Node's `path.join/resolve/dirname/basename/extname`,
  `mtimeMs`, and `fs` errors worded as Bun words them (`ENOENT: no such
  file or directory, open '/x'`), because the view shows those messages.
* **`collate.rs`**: `localeCompare` and the vault's `Intl.Collator`
  (numeric, base) on ICU4X's root collation, the same tables JSC uses.
* **`settings.rs`** + **`constants.json`**: settings checked as
  `normalizeSettings` does; the allowed values are generated from the
  TypeScript (`bun scripts/gen-rpc-constants.ts`) and a parity test fails
  when the file is stale.
* **Crate layout:** `native/` stays where it is (no file moved, so the
  other branches touching `native/src/*` merge cleanly). It now builds
  `crate-type = ["cdylib", "rlib"]`: the cdylib is Bun's
  `noter_native.node` (unchanged for Bun), the rlib is what
  `desktop/` links. Inside the Tauri binary the napi symbols are resolved
  at run time (`napi/dyn-symbols`) and never called. At the switch, napi
  becomes an optional feature and the cdylib goes.

### The Tauri app — `desktop/`

* Its own cargo workspace (`[workspace]` in `desktop/Cargo.toml`), so
  `bun scripts/build-native.ts` never builds it and machines without the
  WebKitGTK dev packages are unaffected.
* Build: `bun scripts/build-views.ts` (the view bundles and files exactly
  as `electrobun build` lays out `views/`, from `electrobun.config.ts`,
  into `build/tauri/views` = `frontendDist`), then
  `cd desktop && cargo build --release` → `desktop/target/release/noter-tauri`.
  (`cargo tauri build` runs the views step itself via `beforeBuildCommand`;
  bundling is off until work package 7.)
* One window, `mainview/index.html`, sized as `bun/index.ts`
  `startFrame` does; the system's frame on Linux (`NOTER_FRAME=app` or
  `NOTER_E2E` turn it off, as today); theme from the desktop as
  `bun/appearance.ts` reads it (ported: `rpc/appearance.rs`), so the page's
  `prefers-color-scheme` matches the Electrobun build.
* Commands: `rpc(method, params)` (answers off the main thread with
  `spawn_blocking`, since a request may wait on a native panel; returns
  the handler's JSON as a `RawValue`, no re-parse) and
  `rpc_message(name, payload)` (`logToBun`). Messages to the view: event
  `noter://message` with `{ name, payload }`.
* Single instance: `tauri-plugin-single-instance`; a second `noter-tauri
  file.noter.html` hands its files (resolved against its own working
  folder) to the first window as `openPaths` and exits (tested: exits in
  20 ms, the first window opens the file). Files on the first command line
  and in `~/Noter/open.queue` come through `takeOpenRequests` as today.
* Panels: `tauri-plugin-dialog` (GTK). `dialogFilter`'s GTK globs become
  the filter's extensions (`host.rs` `filter_extensions`).
* CSP (tauri.conf.json): own origin, `ipc:`, `data:`/`blob:` (pictures,
  plugins are loaded from `blob:` URLs, forcesim with
  `'wasm-unsafe-eval'`), remote images/media/frames over http(s) (notes
  embed them), `object-src 'none'`. Inline scripts are hashed by Tauri at
  build time (canvasview's asset-path script).
* No native menus, tray or global shortcuts: the app draws its own menu
  bar (Electrobun's `ApplicationMenu`, `ContextMenu`, `Tray` are unused).

### The view side

* `src/mainview/transport.ts`: `createTransport(messageHandlers)` gives
  `{ request, log }`; Electroview under Electrobun, `invoke`/`listen`
  (`@tauri-apps/api`) when `window.__TAURI_INTERNALS__` is there.
  `state.ts` uses it; nothing else in the view changed.
* `src/shared/rpcshims.ts` — **view-side shims.** Some requests need a
  pure document transform the Bun process ran and the view already
  carries. Instead of porting those renderers before the switch, the
  transport runs them on the view's side, only under Tauri:
  `BEFORE.saveFile/saveFileAs` add `html: toHtml(doc)`; `AFTER.openFile/
  openFiles` read `docText` (a note the Rust reader declines — plans,
  values it cannot carry) with `fromHtml`. Criteria for a shim: pure
  function of the params, already in the view bundle (or cheap to add),
  no file system. The parity tests go through the same shims. A shim may
  later be replaced by a Rust port (the parity test stays the same).
* `src/shared/viewurl.ts`: `viewUrl("canvasview/index.html")` is
  `views://…` under Electrobun and `tauri://localhost/…` under Tauri (the
  canvas iframe); `isAppPage()` lets forcesim's wasm load under both.
* Drag regions: the app's own bar has `electrobun-webkit-app-region-drag`
  classes; with the system frame (default on Linux) they do nothing. For
  `NOTER_FRAME=app` under Tauri add `data-tauri-drag-region` (WP5).

---

## Inventory

### Requests (`AppRPC["bun"]["requests"]`, 72 today)

`ROOT` = `~/Noter`, `CACHE` = `$XDG_CACHE_HOME/noter`. **Dlg** native
panel, **Win** window call, **N** the Rust module already covers (part
of) it, **AR** waits for a library refresh first (`afterRefresh`).
"WP" is the work package that ports it; ✅ = ported with parity tests.

| Request | Bun handler | Touches | N | WP |
|---|---|---|---|---|
| fileInfo | index.ts:191 | recent list (memory), `existsSync` | | 1 ✅ |
| clearRecent | index.ts:192 | writes preferences.json | | 1 ✅ |
| settings | index.ts:591 | settings (memory); `gsettings` ×2, kdeglobals, `GTK_THEME` | | 1 ✅ |
| updateSettings | index.ts:592 | `normalizeSettings`, writes preferences.json | | 1 ✅ |
| homeDirectory | index.ts:562 | `ROOT` if it exists, else `$HOME` | | 1 ✅ |
| listDirectory | index.ts:560 | readdir + stat (in-app file dialogs), `localeCompare` | | 1 ✅ |
| pickFolder | index.ts:558 | **Dlg** folder | | 1 ✅ |
| openFile | index.ts:199 | **Dlg**, `readAny`: note / .md .canvas folder / docx… / plans; recent; **Win** title | note reader, formats | 1 ✅ notes; 3 the rest |
| openFiles | index.ts:222 | as openFile, several | same | 1 ✅ notes; 3 the rest |
| saveFile | index.ts:366 | writes note (`toHtml`) or MSPDI; recent; **Win** title | | 1 ✅ notes; 3 MSPDI |
| saveFileAs | index.ts:378 | **Dlg** folder, as saveFile | | 1 ✅ notes; 3 MSPDI |
| takeOpenRequests | index.ts:490 | reads+empties `ROOT/open.queue`, argv files | | 1 ✅ |
| setTitle | index.ts:568 | **Win** setTitle | | 1 ✅ |
| windowFrame | index.ts:565 | `NOTER_FRAME`, `NOTER_E2E` | | 1 ✅ |
| listVault | vaultrpc.ts:119 | vault walk, collator, stamp | walk | 1 ✅ |
| openSample | index.ts:338 | bundled `examples/sample.noter.html`, `markSeen` | note reader | 2 |
| saveDraft / discardDraft / listDrafts | index.ts:623–640 | `ROOT/drafts/<key>.json` (tmp+rename), `normalizeDoc` | | 2 |
| saveSession / loadSession | index.ts:643, 652 | `ROOT/session.json` (tmp+rename), prune missing | | 2 |
| saveWorkspace / openWorkspace | index.ts:653, 661 | `<dir>/<name>.noter-workspace` | | 2 |
| listTemplates / readTemplate / saveTemplate / deleteTemplate | index.ts:595–620 | `ROOT/templates` | note reader | 2 |
| listPlugins | index.ts:597 | `ROOT/plugins/<id>/plugin.(m)js`, 2 MB cap | | 2 |
| vaultCreate / vaultMove / vaultRename | vaultrpc.ts:121–147 | mkdir, empty note (`toHtml(emptyDoc)` → shim), rename (never overwrite) | | 2 |
| vaultTrash | vaultrpc.ts:156 | `gio trash` | | 2 |
| importFile | index.ts:249 | **Dlg**, embedded doc else `docFromHtml` (shim) | note reader | 3 |
| openProject | index.ts:273 | **Dlg**, base64 drop to tmp, uv + Python + MPXJ (Java) | xlsx | 3 |
| openDocument | index.ts:329 | base64 drop; soffice / catdoc / pdftotext | formats | 3 |
| exportFile | index.ts:405 | **Dlg**; html/svg/json (shims), docx (`toDocx`), pdf (WeasyPrint via uv), mspdi/xlsx/csv, presets | zip, xlsx | 3 |
| exportImage | index.ts:451 | **Dlg**; svg/png/html + optional .md | | 3 |
| exportMarkdown / exportCanvas | vaultrpc.ts:68, 98 | **Dlg**; .md files + attachments / .canvas | | 3 |
| readForImport | vaultrpc.ts:60 | note or Markdown/canvas/folder; recent | note, markdown, walk | 3 |
| pickVaultSource | vaultrpc.ts:48 | **Dlg** filtered per kind | | 3 |
| pickImage | index.ts:532 | **Dlg**, data URI, 12 MB cap | | 3 |
| projectTools | index.ts:495 | `which java/uv`, `tools/mpp/.venv` | | 3 |
| renderPlantUml | index.ts:493 | jar download (SHA-256) to `CACHE/tools`, `java … --pipe`, LRU, queue | | 3 |
| searchLibrary | index.ts:692 **AR** | library walk + read, `CACHE/index` shards | SearchStore, readers | 4 |
| workspaceUpdate | workspacerpc.ts:36 | open notes' live copies (memory) | | 4 |
| workspaceGraph / workspaceOccurrences / workspaceSearch | workspacerpc.ts **AR** | library + `shared/workspaceindex` | kb, SearchStore | 4 |
| planReplaceInFiles / planRenameInFiles | replacerpc.ts **AR** | library, candidate reads | replace | 4 |
| replaceInFiles / undoReplace / lastReplace | replacerpc.ts | `~/.cache/noter/replace-undo/<id>`, atomic writes, mtime checks | | 4 |
| confirmDiscard | index.ts:507 | **Dlg** question (Save/Discard/Cancel) | | 5 |
| reveal / openUrl | index.ts:564, 566 | `xdg-open` | | 5 |
| windowControl | index.ts:575 | **Win** minimise/maximise/close + exit | | 5 |
| windowResizeStart / windowSetFrame | index.ts:666–676 | **Win** frame, `MIN_WINDOW` | | 5 |
| setPageZoom | index.ts:677 | **Win** zoom (no-op in Electrobun GTK; works in Tauri) | | 5 |
| clipboardText | clipboard.ts | the system clipboard's text for the menus' Paste | | 5 |
| watchVault | index.ts (vaultwatch.ts) | watches the folders the explorer shows; sends `vaultChanged` | | 5 |
| workspaceRelated | workspacerpc.ts **AR** | related pages by key terms (knowledge base) | | 4 |
| ~~workspaceStats / workspaceActivity / workspacePages~~ | workspacerpc.ts | Analytics | | **removed** |
| ~~publishSite / serveSite / serveSelection / stopServing / servedSites~~ | publishrpc.ts | Publish as website, `Bun.serve` | site | **removed** |

**Removed (Dec 2026, rows 143 and 144):** Analytics (view, analytics block, its
RPCs) and Publish as website (site builder TS + `native/src/site`,
`siteserver.ts`, `publishrpc.ts`). Not ported; do not restructure
`native/src/site`. If `workspacePages` survives the removal (the health
checks use it), it joins WP4.

### Messages

| Message | Direction | Today | Tauri |
|---|---|---|---|
| `openPaths {paths}` | back end → view | open-queue watcher (`fs.watch ~/Noter`) + `win.activate()` | single-instance callback ✅; queue watcher WP5 |
| `systemScheme {scheme}` | back end → view | `gsettings monitor` child | `WindowEvent::ThemeChanged` ✅ (+ gsettings monitor WP5 for GNOME's own setting) |
| `vaultChanged {}` | back end → view | `bun/vaultwatch.ts` (files came or went in a shown folder) | WP5 (`notify`) |
| `command {name}` | back end → view | never sent | — |
| `logToBun {msg}` | view → back end | `STARTUP …` lines, e2e `E2E {…}` | `rpc_message` ✅ (e2e: WP6) |

### Electrobun APIs in use

* Bun side (`src/bun/index.ts`): `BrowserView.defineRPC`, `new
  BrowserWindow({ url: "views://mainview/index.html", frame, titleBarStyle
  })`, `Screen.getPrimaryDisplay().workArea`; window `setTitle`,
  `minimize`, `maximize`/`unmaximize`/`isMaximized`, `close`, `activate`,
  `getFrame`/`setFrame`, `setPageZoom`/`getPageZoom`;
  `webview.executeJavascript` and `webview.on("dom-ready")` (e2e only);
  `Utils.openFileDialog`, `Utils.showMessageBox` (through the e2e
  wrappers in `e2e.ts`). Not used: menus, tray, `Utils.moveToTrash`
  (`gio trash` instead), `openExternal` (`xdg-open`), Electrobun's
  clipboard (the view uses `navigator.clipboard`), updater.
* View side: `Electroview` (now only in `transport.ts`), `views://`
  (canvas iframe → `viewUrl`; forcesim → `isAppPage`), the
  `electrobun-webkit-app-region-(no-)drag` classes (`mainview/index.ts`).
* Canvas iframe: `postMessage` only (no RPC) — unchanged under Tauri.
* Quirks we leave behind: WM_CLASS `ElectrobunKitchenSink-dev` (the
  desktop entry's `StartupWMClass`), the `bin/Resources` icon symlink,
  no resize-drag, no GTK page zoom, `patches/electrobun@1.18.1.patch`,
  `rpcretry.ts`'s re-asks (Electrobun dropped early messages; harmless
  under Tauri).

### Background work at start

preferences read (Rust: `Backend::new` ✅) · open-queue watcher (WP5) ·
library warm-up 1.5 s after start + debounced cache saves (WP4) ·
appearance watcher (WP5) · PlantUML jar download on demand (WP3).

### End-to-end harness (`scripts/e2e.ts`, `src/bun/e2e.ts`, `src/e2e/`)

Runner: builds with `electrobun build`, bundles `src/e2e/index.ts`,
starts `xvfb-run … dbus-run-session -- launcher` with `HOME`, `NOTER_E2E*`
env; reads `E2E-RESULT/DONE/RESTART/LOG` lines from stdout. In-app
(`e2e.ts`): injects the bundle with `executeJavascript` on `dom-ready`;
the page asks for input with `logToBun("E2E {op,…}")`; X11 input through
`bun:ffi` XTest, `ffmpeg x11grab` shots, scripted panels, `getFrame`;
answers with `executeJavascript("__e2eAck(…)")`.

### Packaging

`packaging/linux/build-deb.sh` (Electrobun stable build → `/opt/noter`,
wrapper `/usr/bin/noter`, desktop entry, MIME, icons, dpkg-shlibdeps),
`install.sh` (`--user`, `--build-only`, …), the wrapper (queue + `pgrep`
"already running"), `scripts/noter-open` for a checkout, `src/cli/noter.ts`
(run on the bundled Bun: `generate plugin`, `plugin list|path`).

---

## Work packages

Each package: its own module `native/src/rpc/<package>.rs` (one line in
`HANDLERS` and one `pub mod` in `mod.rs` per package — the only shared
lines), its own parity test file `src/bun/rpcparity.<package>.test.ts`,
its own rows in `docs/TASKS.md`. Packages 2–5 can run in parallel; 6
needs 5; 7 needs 6.

| WP | Scope | Needs | Parity strategy |
|---|---|---|---|
| **1 ✅** Files, settings, recent, vault listing | the 15 above | — | `rpcparity.test.ts`: 20 cases, 280+ comparisons (answers, host calls, files) |
| **2** Sessions, drafts, templates, plugins, vault ops, sample | openSample, drafts ×3, session ×4, templates ×4, listPlugins, vaultCreate/Move/Rename/Trash | WP1 | same harness; tmp+rename writes compared as files; `vaultCreate`'s empty note through a BEFORE shim (`toHtml(emptyDoc(name))`); `vaultTrash` through `Host::move_to_trash` (recorded) |
| **3** Open/import/export formats | openFile/openFiles other kinds, importFile, openDocument, openProject, readForImport, pickVaultSource, saveFile MSPDI, exportFile, exportImage, exportMarkdown, exportCanvas, pickImage, projectTools, renderPlantUml | WP1 | readers already in Rust (`importdocx/rtf/pdf/sheet`, `markdown`, `walk`): call them directly, keep the existing differential tests; renderers (`toSvg`, `toJson`, `toDocx`, Markdown/canvas writers, `docFromHtml`) as BEFORE/AFTER shims first, Rust later; child processes (soffice, catdoc, pdftotext, uv/WeasyPrint, uv/MPXJ, java) with `std::process::Command`, compared on fixtures where the tool is installed, skipped otherwise |
| **4** Workspace index, search, replace | searchLibrary, workspaceUpdate, workspaceGraph, workspaceOccurrences, workspaceSearch, workspaceRelated, planReplaceInFiles, planRenameInFiles, replaceInFiles, undoReplace, lastReplace | WP1 | the index pieces are in Rust (`searchstore`, `kb`, `replace`, note index); port `bun/workspace.ts`/`library.ts` orchestration (walk, refresh, cache shards, `afterRefresh`) to a `Library` on `Backend` with its own thread; graph/occurrence computation (`shared/workspaceindex.ts`) ported or kept view-side over data from Rust (decide by size); parity on the existing `rpc.test.ts` library fixtures, results compared after sorting where order is unspecified |
| **5** Shell: window, panels, desktop | confirmDiscard, reveal, openUrl, windowControl, windowResizeStart, windowSetFrame, setPageZoom, clipboardText, watchVault (+ `vaultChanged`); open-queue watcher, gsettings scheme watcher, `data-tauri-drag-region` for `NOTER_FRAME=app`, WM_CLASS/app id | WP1 | handlers through `Host` (RecordingHost in parity: same calls, same answers); the watchers with `notify`/a `gsettings monitor` child, tested in Rust; the real window checked with `scripts/tauri-smoke.sh` |
| **6 ✅ harness** E2E on Tauri | run `src/e2e` scenarios against `noter-tauri` | WP5 | **Built** (see [E2E on Tauri](#e2e-on-tauri)): `bun run e2e --tauri`; the app injects the bundle and relays requests, `scripts/e2e-driver.ts` does the X11 input and shots beside it with the same code as the Electrobun side (`src/bun/e2einput.ts`). Left: every scenario green on both builds, as the other packages land |
| **7 ✅ ready** Packaging | `.deb`/`install.sh` for the Tauri build | WP6 | **Built** (see [Packaging the Tauri build](#packaging-the-tauri-build)): `build-deb.sh --tauri`, `install.sh [--user] --tauri`, the same wrapper for both, `noter-tauri --cli` for the CLI (no Bun at run time), `StartupWMClass=Noter-tauri`; Electrobun stays the default until the switch |

Order: **1 (done) → 2 ∥ 5 → 3 ∥ 4 → 6 → 7 → switch.**

## E2E on Tauri

```sh
bun run e2e --tauri                    # build the views and desktop/ (dev build), run every scenario
bun run e2e --tauri --no-build --only "Row 13|Smoke"
bun run e2e --tauri --binary ~/.local/opt/noter/bin/noter-tauri   # an installed package's binary
```

Same scenarios, same throwaway HOME (plus `XDG_CONFIG/CACHE/DATA_HOME`
inside it), same Xvfb 1600×1000 and lock file as the Electrobun run; out
folder `build/e2e-tauri` (report.json, app.log, shots/, **blockers.md**).
`WAYLAND_DISPLAY` is unset and `GDK_BACKEND=x11` set, so the window can only
open in Xvfb.

```
 scripts/e2e.ts ── xvfb-run … dbus-run-session ── bun scripts/e2e-driver.ts ── noter-tauri
   reads E2E-RESULT/DONE/RESTART/LOG             relays stdout/stderr          desktop/src/e2e.rs
   lines, restarts, report + blockers.md         E2E-REQ {request, frame} ──▶  (stdout)
                                                 src/bun/e2einput.ts: XTest,
                                                 ffmpeg, xprop, home files
                                                 E2E-ACK {id, error, value} ─▶ stdin → eval(__e2eAck)
```

* **In the app** (`desktop/src/e2e.rs`, only when `NOTER_E2E` is set):
  injects `e2e_guarded(bundle)` with `WebviewWindow::eval` a second after
  each page load (`on_page_load` Finished) and at 8 s and 20 s (same guard as
  the Bun side, so once per document); the time-out (`NOTER_E2E_TIMEOUT`);
  `rpc_message` hands `E2E {…}` lines to it. It answers itself: `result`,
  `log`, `done` (exit 0/1), `restart`, `frame` (outer position + inner size,
  `zoom: null` — Tauri has no zoom getter, the scenarios read null as "the
  zoom works"), and **`dialogs`**: `TauriHost::open_dialog`/`message_box`
  ask `e2e::scripted_open/scripted_message` first, the same queue and
  "seen" list as `bun/e2e.ts` (paths inside the test home or the repo only).
* **Input** (key, type, click, move, hold, drag, shot, fs, xprop) goes out as
  `E2E-REQ {"request":…,"frame":{page's x, y, width, height}}`; the driver
  runs it inside Xvfb (it shares the app's DISPLAY and X authority) with
  `src/bun/e2einput.ts` — the code moved out of `bun/e2e.ts`, which the
  Electrobun app still runs in-process — and answers on the app's stdin.
* **Not-ported requests**: the `rpc` command prints `[rpc] not ported: X` on
  stderr; the runner attaches each to the scenario running at the time
  (`notPorted` in report.json, printed under a failure) and writes
  `blockers.md` (requests by how many failed scenarios met them, then each
  failed scenario). stdout and stderr are read side by side, so a request at
  the very end of one scenario can be counted on the next.
* Row 38 (WM_CLASS) checks the Tauri window against noter.desktop's
  `# Tauri build … StartupWMClass=` line under Tauri.

### What blocks the scenarios on Tauri

BLOCKERS_PLACEHOLDER

## Packaging the Tauri build

```sh
packaging/linux/build-deb.sh --tauri          # build/tauri/noter_<version>_<arch>.deb
./install.sh --tauri | --user --tauri [--skip-build] [--uninstall]
```

* Build: `bun scripts/build-views.ts` (Bun only as a build tool, for the
  view pages) and `cargo build --release --features custom-protocol` in
  `desktop/` with `--target-dir build/tauri/target` (Tauri's production
  mode: pages served from the binary; the dev build in `desktop/target` that
  e2e uses is not touched).
* `/opt/noter/bin/noter-tauri` + `/opt/noter/Resources/app/{examples,tools/pdf,tools/mpp}`
  (every `electrobun.config.ts` copy outside `views/`, `bun/`, `cli/`), the
  Electrobun bundle's layout: **a ported handler that needs a bundled file
  (openSample's `examples/sample.noter.html`, the uv projects) finds it as
  Bun does, `../Resources/app/…` from the working folder (the wrapper starts
  the app in `bin/`), or beside `std::env::current_exe()`'s folder.**
* Wrapper (`packaging/linux/noter`, one file for both builds): with
  `bin/noter-tauri` present it runs `noter-tauri --cli …` for `generate`,
  `plugin`, `--help-cli`, and otherwise starts `noter-tauri <absolute files>`
  in `bin/`; the single instance hands the files to an open window.
  `NOTER_NO_LAUNCH=1` still only queues (`~/Noter/open.queue`, read at start
  by `takeOpenRequests`; the live queue watcher is WP5).
* CLI: `desktop/src/cli.rs` — `generate plugin` (`--dir`, `--id`,
  `--force`, `--builtin`/`--repo`), `plugin list|ls|path|new|generate`,
  `--help-cli`; templates generated from `src/cli/noter.ts` by
  `scripts/gen-cli-templates.ts` into `desktop/templates/`;
  `src/cli/noter.tauri.test.ts` fails when they are stale and compares 17
  cases through both generators (files, stdout, stderr, exit code).
* Desktop entry `StartupWMClass=Noter-tauri` (GTK's class for the program
  `noter-tauri`; GNOME matches the class); MIME, icons, postinst/postrm
  unchanged. Depends from dpkg-shlibdeps: libc6, libcairo2, libdbus-1-3,
  libgcc-s1, libgdk-pixbuf-2.0-0, libglib2.0-0t64, libgtk-3-0t64,
  libjavascriptcoregtk-4.1-0, libsoup-3.0-0, libwebkit2gtk-4.1-0.
* **Size: 27.4 MB .deb / 36.6 MB installed** vs 73.2 MB / 179 MB for the
  Electrobun package (`bin/bun` alone is 107 MB).
* Checked (Dec 2026): `install.sh --user --tauri --skip-build` into a
  throwaway HOME; the installed `noter generate plugin`/`plugin list` with no
  Bun on PATH; launched through the installed wrapper under Xvfb with a note
  (window title `Noter  My sample.noter.html`, the note shown); a second
  `noter other.noter.html` handed its note to the window and ended (one
  process, title changed).

## Parity tests

`test/helpers/rpcparity.ts` + `src/bun/rpcparity.test.ts` (the template).

```ts
const p = await parity(seed);            // once per test file, at top level
await p.check("openFile", { path: "~/Noter/alpha.noter.html" });
await p.check("pickFolder", {}, { open: [["~/docs"]] });   // panel answers
await p.check("listVault", {}, { ignore: ["stamp"] });     // fields that legitimately differ
```

* `parity(seed)` writes the same files into two homes (the TypeScript
  side's is the test's scratch home, read by `bun/files.ts` as it loads —
  so seed **before** anything imports it; the Rust side gets its own), then
  loads `bun/index.ts` with the Electrobun fakes and makes a native
  `RpcBackend` for the other home.
* `check` sends the request to both (through JSON, as the RPC does; the
  Rust side through `rpcshims` BEFORE/AFTER like the app), then expects
  equal answers, equal host calls (panels with their options, window
  calls) and equal file trees (caches aside), with each home written `~`.
* Generate fixture bytes **once** outside `seed` (`toHtml` makes fresh
  ids each call). Use `utimes` for exact `mtime`s, or `ignoreMtime`.
* The coverage test (last in the file) lists ported/total
  (`RPC parity: 15/72 requests answered by the Rust back end`), fails if a
  ported request was never checked, and checks every other request
  answers `notPorted`. A package with its own test file adds its own
  `expect(ported ⊆ checked)` for its names.
* Rust unit tests (`cargo test`, in `native/src/rpc/tests.rs` and each
  module) cover what parity cannot reach (no Bun handler to compare,
  error paths).
* Without Rust (no `native/noter_native.node`) the parity tests are skipped.

Known, accepted differences: the vault stamp is a different hash (same
`<count>.<base36>` shape; the view only hands it back); a string cut at
200/80/40 UTF-16 units inside a surrogate pair keeps the whole pair in
Rust (JavaScript leaves half); collation is ICU4X root vs JSC's ICU for
the default locale (equal for English, tested on accented and numeric
names).

## Smoke test and memory

```sh
bun scripts/build-views.ts && (cd desktop && cargo build --release)
xvfb-run -a -s "-screen 0 1600x1000x24" dbus-run-session -- \
  scripts/tauri-smoke.sh "$(mktemp -d)" 20 desktop/target/release/noter-tauri
```

`GDK_BACKEND=x11` and no `WAYLAND_DISPLAY` are required (the script sets
them): otherwise GTK opens the window on the desktop's Wayland display,
not in Xvfb.

**First run (2026-12-20):** the window showed the explorer (the vault's
`Projects` folder and `Welcome` note with its pages) and the note given on
the command line open, title `Noter  Welcome.noter.html` — pixel for
pixel the Electrobun build's screen. PSS of every process of the
instance, 20 s after start, one note open, same Xvfb:

| Build | App process | WebKitWebProcess | WebKitNetworkProcess | Other | **Total** |
|---|---|---|---|---|---|
| Electrobun (Bun 1.4.5) | 194 MB (Bun + GTK) | 111 MB | 13 MB | gsettings 0.6 MB | **316–320 MB** |
| Tauri | 68–78 MB (Rust + GTK) | 111–147 MB | 11–12 MB | glycin svg loader 5–7 MB (first runs) | **186–228 MB** |

## The switch

When: every request ported (coverage = all minus removed), WP6 scenarios
green on Tauri, memory re-measured with a large vault. Then: install.sh
and build-deb build the Tauri app (make `--tauri` the default: `tauri=1`
in both scripts, Electrobun behind a flag or gone; noter.desktop's
`StartupWMClass=` becomes `Noter-tauri`, the `# Tauri build` line and Row
38's branch go; scripts/install-desktop.sh's class too; e2e's default
`--app tauri`; README/packaging README drop the Electrobun wording; row 148
drops Bun from install.sh's checks except as the views' build tool); `src/bun/` handlers, `electrobun`,
`patches/`, `rpcretry.ts`'s retries and the Electroview branch of
`transport.ts` go; napi becomes an optional feature of `native/` and the
TS fallbacks of the native readers are dropped where the view does not
need them. The parity tests then become plain tests of the Rust handlers
(their expected values frozen from the last TypeScript run).
