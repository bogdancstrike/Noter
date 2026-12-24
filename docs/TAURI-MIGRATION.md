# From Electrobun + Bun to Tauri + Rust

> **Done (2026-12-21).** Noter is a Tauri 2 app with a Rust back end:
> `desktop/` (the shell and the `noter` CLI) and `native/` (every request,
> `Backend::dispatch`). The Electrobun shell, the Bun back end (`src/bun/`)
> and the TypeScript `noter` CLI are deleted; Bun remains only as the
> developer's build and test tool. The parity tests that held each Rust
> handler to the TypeScript one were recorded and are replayed by
> `native/tests/rpc_replay/`; the CLI's by `desktop/tests/cli_golden.rs`.
> Current docs: [README](../README.md), [ARCH.md](../ARCH.md),
> [TESTING.md](TESTING.md). The rest of this file is the plan and log as it
> was written, kept as history (its `src/shared/rpcshims.ts` is now
> `src/shared/requests.ts`, and what crosses is declared in `wire.ts`).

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
  values it cannot carry) with `fromHtml`; work packages 2 and 3 add
  theirs (listed in their sections). Criteria for a shim: pure
  function of the params, already in the view bundle (or cheap to add),
  no file system. The parity tests go through the same shims. A shim may
  later be replaced by a Rust port (the parity test stays the same).
  `CONTINUE[method](params, answer, call)` (`settle`) finishes a request
  Rust answers **in steps** (WP4): an answer carrying `$plan`, `$rename`
  or `$render` is worked on in the view, which then calls the same
  request again (`$continue`, `$rendered`); see Work package 4.
* `src/shared/viewurl.ts`: `viewUrl("canvasview/index.html")` is
  `views://…` under Electrobun and `tauri://localhost/…` under Tauri (the
  canvas iframe); `isAppPage()` lets forcesim's wasm load under both.
* Drag regions: the app's own bar has `electrobun-webkit-app-region-drag`
  classes; with the system frame (default on Linux) they do nothing. For
  `NOTER_FRAME=app` under Tauri the bar also has `data-tauri-drag-region="deep"` (WP5 ✅).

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
| openFile | index.ts:199 | **Dlg**, `readAny`: note / .md .canvas folder / docx… / plans; recent; **Win** title | note reader, formats | 1 ✅ notes; 3 ✅ the rest |
| openFiles | index.ts:222 | as openFile, several | same | 1 ✅ notes; 3 ✅ the rest |
| saveFile | index.ts:366 | writes note (`toHtml`) or MSPDI; recent; **Win** title | | 1 ✅ notes; 3 ✅ MSPDI |
| saveFileAs | index.ts:378 | **Dlg** folder, as saveFile | | 1 ✅ notes; 3 ✅ MSPDI |
| takeOpenRequests | index.ts:490 | reads+empties `ROOT/open.queue`, argv files | | 1 ✅ |
| setTitle | index.ts:568 | **Win** setTitle | | 1 ✅ |
| windowFrame | index.ts:565 | `NOTER_FRAME`, `NOTER_E2E` | | 1 ✅ |
| listVault | vaultrpc.ts:119 | vault walk, collator, stamp | walk | 1 ✅ |
| openSample | index.ts:338 | bundled `examples/sample.noter.html`, `markSeen` | note reader | 2 ✅ |
| saveDraft / discardDraft / listDrafts | index.ts:623–640 | `ROOT/drafts/<key>.json` (tmp+rename), `normalizeDoc` | | 2 ✅ |
| saveSession / loadSession | index.ts:643, 652 | `ROOT/session.json` (tmp+rename), prune missing | | 2 ✅ |
| saveWorkspace / openWorkspace | index.ts:653, 661 | `<dir>/<name>.noter-workspace` | | 2 ✅ |
| listTemplates / readTemplate / saveTemplate / deleteTemplate | index.ts:595–620 | `ROOT/templates` | note reader | 2 ✅ |
| listPlugins | index.ts:597 | `ROOT/plugins/<id>/plugin.(m)js`, 2 MB cap | | 2 ✅ |
| vaultCreate / vaultMove / vaultRename | vaultrpc.ts:121–147 | mkdir, empty note (`toHtml(emptyDoc)` → shim), rename (never overwrite) | | 2 ✅ |
| vaultTrash | vaultrpc.ts:156 | `gio trash` (Tauri host: `wp2::vaultops::gio_trash`) | | 2 ✅ |
| importFile | index.ts:249 | **Dlg**, embedded doc else `docFromHtml` (shim) | note reader || 3 ✅ |
| openProject | index.ts:273 | **Dlg**, base64 drop to tmp, uv + Python + MPXJ (Java) | xlsx || 3 ✅ |
| openDocument | index.ts:329 | base64 drop; soffice / catdoc / pdftotext | formats || 3 ✅ |
| exportFile | index.ts:405 | **Dlg**; html/svg/json (shims), docx (`toDocx`), pdf (WeasyPrint via uv), mspdi/xlsx/csv, presets | zip, xlsx || 3 ✅ |
| exportImage | index.ts:451 | **Dlg**; svg/png/html + optional .md | || 3 ✅ |
| exportMarkdown / exportCanvas | vaultrpc.ts:68, 98 | **Dlg**; .md files + attachments / .canvas | || 3 ✅ |
| readForImport | vaultrpc.ts:60 | note or Markdown/canvas/folder; recent | note, markdown, walk || 3 ✅ |
| pickVaultSource | vaultrpc.ts:48 | **Dlg** filtered per kind | || 3 ✅ |
| pickImage | index.ts:532 | **Dlg**, data URI, 12 MB cap | || 3 ✅ |
| projectTools | index.ts:495 | `which java/uv`, `tools/mpp/.venv` | || 3 ✅ |
| renderPlantUml | index.ts:493 | jar download (SHA-256) to `CACHE/tools`, `java … --pipe`, LRU, queue | || 3 ✅ |
| searchLibrary | index.ts:692 **AR** | library walk + read, `CACHE/index` shards | SearchStore, readers | 4 ✅ |
| workspaceUpdate | workspacerpc.ts:36 | open notes' live copies (memory) | | 4 ✅ |
| workspaceGraph / workspaceOccurrences / workspaceSearch | workspacerpc.ts **AR** | library + `shared/workspaceindex` | kb, SearchStore | 4 ✅ |
| planReplaceInFiles / planRenameInFiles | replacerpc.ts **AR** | library, candidate reads | replace | 4 ✅ |
| replaceInFiles / undoReplace / lastReplace | replacerpc.ts | `~/.cache/noter/replace-undo/<id>`, atomic writes, mtime checks | | 4 ✅ |
| confirmDiscard | index.ts:507 | **Dlg** question (Save/Discard/Cancel) | | 5 ✅ |
| reveal / openUrl | index.ts:564, 566 | `xdg-open` | | 5 ✅ |
| windowControl | index.ts:575 | **Win** minimise/maximise/close + exit | | 5 ✅ |
| windowResizeStart / windowSetFrame | index.ts:666–676 | **Win** frame, `MIN_WINDOW` | | 5 ✅ |
| setPageZoom | index.ts:677 | **Win** zoom (no-op in Electrobun GTK; works in Tauri) | | 5 ✅ |
| clipboardText | clipboard.ts | the system clipboard's text for the menus' Paste | | 5 ✅ |
| watchVault | index.ts (vaultwatch.ts) | watches the folders the explorer shows; sends `vaultChanged` | | 5 ✅ |
| workspaceRelated | workspacerpc.ts **AR** | related pages by key terms (knowledge base) | | 4 ✅ |
| workspacePages | workspacerpc.ts **AR** | page facts in scope (the health checks, the explorer's page lists) | | 4 ✅ |
| ~~workspaceStats / workspaceActivity~~ | workspacerpc.ts | Analytics | | **removed** |
| ~~publishSite / serveSite / serveSelection / stopServing / servedSites~~ | publishrpc.ts | Publish as website, `Bun.serve` | site | **removed** |

**Removed (Dec 2026, rows 143 and 144):** Analytics (view, analytics block, its
RPCs) and Publish as website (site builder TS + `native/src/site`,
`siteserver.ts`, `publishrpc.ts`). Not ported; do not restructure
`native/src/site`. `workspacePages` survived the removal (the health
checks use it) and was ported with WP4.

### Messages

| Message | Direction | Today | Tauri |
|---|---|---|---|
| `openPaths {paths}` | back end → view | open-queue watcher (`fs.watch ~/Noter`) + `win.activate()` | single-instance callback ✅; queue watcher ✅ (`rpc/watch.rs` `QueueWatch`) |
| `systemScheme {scheme}` | back end → view | `gsettings monitor` child | `gsettings monitor` child ✅ (`SchemeWatch`, ended at quit) + `WindowEvent::ThemeChanged` ✅; the window's theme follows too |
| `vaultChanged {}` | back end → view | `bun/vaultwatch.ts` (files came or went in a shown folder) | ✅ `rpc/watch.rs` `FolderWatch` (`notify`) |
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

preferences read (Rust: `Backend::new` ✅) · open-queue watcher (✅ WP5) ·
library warm-up 1.5 s after start + debounced cache saves (✅ WP4: `library::warm_up`, saves 2 s after a change) ·
appearance watcher (✅ WP5) · PlantUML jar download on demand (✅ WP3: a thread running `curl`).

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
| **2 ✅** Sessions, drafts, templates, plugins, vault ops, sample | openSample, drafts ×3, session ×4, templates ×4, listPlugins, vaultCreate/Move/Rename/Trash | WP1 | same harness; tmp+rename writes compared as files; `vaultCreate`'s empty note through a BEFORE shim (`toHtml(emptyDoc(name))`); `vaultTrash` through `Host::move_to_trash` (recorded) |
| **3 ✅** Open/import/export formats | openFile/openFiles other kinds, importFile, openDocument, openProject, readForImport, pickVaultSource, saveFile MSPDI, exportFile, exportImage, exportMarkdown, exportCanvas, pickImage, projectTools, renderPlantUml | WP1 | readers already in Rust (`importdocx/rtf/pdf/sheet`, `markdown`, `walk`): call them directly, keep the existing differential tests; renderers (`toSvg`, `toJson`, `toDocx`, Markdown/canvas writers, `docFromHtml`) as BEFORE/AFTER shims first, Rust later; child processes (soffice, catdoc, pdftotext, uv/WeasyPrint, uv/MPXJ, java) with `std::process::Command`, compared on fixtures where the tool is installed, skipped otherwise |
| **4 ✅** Workspace index, search, replace | searchLibrary, workspaceUpdate, workspaceGraph, workspaceOccurrences, workspacePages, workspaceSearch, workspaceRelated, planReplaceInFiles, planRenameInFiles, replaceInFiles, undoReplace, lastReplace | WP1 | the index pieces are in Rust (`searchstore`, `kb`, `replace`, note index); port `bun/workspace.ts`/`library.ts` orchestration (walk, refresh, cache shards, `afterRefresh`) to a `Library` on `Backend` with its own thread; graph/occurrence computation (`shared/workspaceindex.ts`) ported or kept view-side over data from Rust (decide by size); parity on the existing `rpc.test.ts` library fixtures, results compared after sorting where order is unspecified |
| **5** Shell: window, panels, desktop | confirmDiscard, reveal, openUrl, windowControl, windowResizeStart, windowSetFrame, setPageZoom, clipboardText, watchVault (+ `vaultChanged`); open-queue watcher, gsettings scheme watcher, `data-tauri-drag-region` for `NOTER_FRAME=app`, WM_CLASS/app id | WP1 | handlers through `Host` (RecordingHost in parity: same calls, same answers); the watchers with `notify`/a `gsettings monitor` child, tested in Rust; the real window checked with `scripts/tauri-smoke.sh` |
| **6 ✅ harness** E2E on Tauri | run `src/e2e` scenarios against `noter-tauri` | WP5 | **Built** (see [E2E on Tauri](#e2e-on-tauri)): `bun run e2e --tauri`; the app injects the bundle and relays requests, `scripts/e2e-driver.ts` does the X11 input and shots beside it with the same code as the Electrobun side (`src/bun/e2einput.ts`). Left: every scenario green on both builds, as the other packages land |
| **7 ✅ ready** Packaging | `.deb`/`install.sh` for the Tauri build | WP6 | **Built** (see [Packaging the Tauri build](#packaging-the-tauri-build)): the default of `build-deb.sh` and `install.sh [--user]` (`--electrobun` for the old build until it is removed), the same wrapper for both, `noter-tauri --cli` for the CLI (no Bun at run time), `StartupWMClass=Noter-tauri`; upgrading an Electrobun install keeps ~/Noter (checked) |

Order: **1 (done) → 2 (done) ∥ 5 (done) → 3 (done) ∥ 4 (done) → 6 → 7 → switch.**

### Work package 2 — done (Dec 2026)

17 requests in `native/src/rpc/wp2/` (`drafts`, `session`, `templates`,
`plugins`, `vaultops`, `sample`); **coverage 32/65**.
`src/bun/rpcparity.wp2.test.ts` (21 tests, 370+ comparisons) and
`native/src/rpc/wp2/tests.rs` (12). In the real app:
`scripts/tauri-check-wp2.sh` (below).

Decisions:

* **Key order.** `serde_json` in `native/` now has `preserve_order`:
  objects keep their keys in the order they came (JavaScript's order, as
  the view sends JSON). Drafts are written byte for byte as the Bun
  process wrote them (`JSON.stringify` through `note::json::J`, numbers by
  ryu-js), and documents read by the Rust note reader reach the view in
  their own key order (before, WP1's `openFile` answers had their keys
  sorted). Everything else is unaffected (all cargo and bun tests green).
* **JSON on disk** goes through `note::json` (`J`): `JSON.parse`
  semantics (duplicate keys, index keys first) and `JSON.stringify(v,
  null, 2)` for the session (`wp2::stringify_pretty`). What that exact
  parser declines (`__proto__`, numbers beyond a double) is read by
  serde_json instead.
* **Shims** (`src/shared/rpcshims.ts`): `BEFORE.vaultCreate` (the blank
  note's page, under the name `createInVault` gives it — the shim runs
  `safeFileName` too), `BEFORE.saveTemplate` (the page with the template's
  name as title); `AFTER.openSample` / `readTemplate` / `listTemplates` /
  `listDrafts` read what the Rust reader declined (`docText`: plans,
  values it cannot carry; `fileText`: a draft file with a lone surrogate
  escape, which no Rust string holds — the view reads the whole file and
  re-sorts the list).
* **Trash** goes through `Host::move_to_trash`, which returns the message
  shown; the Tauri host runs `gio trash` with the Bun handler's messages
  (`wp2::vaultops::gio_trash`). The recording host records `moveToTrash`;
  the parity test stands in for `gio` on the TypeScript side and checks
  both asked for the same path.
* **Concurrency.** The Tauri app answers requests on several threads;
  draft and session writes take one lock (`drafts::WRITES`), so two saves
  of one draft never interleave in its `.tmp` (cargo test: 8 threads × 10
  saves of 200 KB).
* **The sample** is looked for where the Bun build looks (beside the
  working folder, the app's Resources), then beside the Tauri program
  (`examples/` next to it, `../share/noter/examples/`, and the checkout it
  was built in) — WP7 puts it next to the program.
* **`NOTER_TAURI_SCRIPT=<file>`** (`desktop/src/devscript.rs`): a script
  the page runs as it loads, driving the view through its DOM as the view
  tests do and reporting with `logToBun`. `scripts/tauri-check-wp2.sh`
  uses it for three runs: create a note in a folder, rename it in place
  (F2), move it (Move into…), Delete a file (to `~/.local/share/Trash`),
  type into the note (a draft); restart → the tabs come back with the
  unsaved note ("Restored 1 unsaved note"); a fresh home → the sample.
  WP6 replaces it with the full e2e harness.
* The coverage test in `rpcparity.test.ts` leaves to a package's own file
  the requests it lists in `const COVERS = [...]` (that file checks each).

Known differences, accepted:

* `openWorkspace` on a file that is not JSON: the message names the
  reason as JavaScriptCore does for an empty file, a word or markup
  ("Unexpected EOF", `Unexpected identifier "x"`, `Unrecognized token
  '<'`), and says "Unable to parse JSON string" for any other syntax error
  (JavaScriptCore's wording varies by position).
* Params of the wrong type (a number for a name) answer the request's
  usual failure, not JavaScriptCore's `TypeError` text.
* A session or workspace file holding a lone surrogate escape reads as
  damaged (no tabs) in Rust; JavaScript would keep it. Paths and page ids
  never hold one.

### Work package 3 — done (Dec 2026)

12 requests in `native/src/rpc/wp3.rs` (handlers, documents, plans,
exports), `wp3vault.rs` (Markdown, canvases, folders) and `wp3tools.rs`
(the programs outside the app: LibreOffice, catdoc, pdftotext, uv +
WeasyPrint, uv + MPXJ, Java + PlantUML), plus the other kinds of
`openFile`/`openFiles` and MSPDI in `saveFile`/`saveFileAs` (files.rs
hands them over); **coverage 44/65** with WP2, **53/65** with WP2 and WP5. `src/bun/rpcparity.wp3.test.ts`
(33 tests, 360+ comparisons); Rust tests in the three modules (14). In the
real app: `scripts/tauri-check-wp3.sh` (below).

How it is split:

* **Opening: the readers in Rust, the note made by the view.** The Rust
  readers that Bun already called through Node-API (`importdocx`,
  `importrtf`, `importpdf`, `importsheet`, `importxlsx`, `markdown::import`, `walk`)
  read the file; the answer carries a *recipe* (`build`: blocks + pictures,
  text, task rows, a CSV plan, MS Project XML, an HTML page, or a vault
  bundle) and `AFTER` makes the note with the same factories the Bun side
  uses (`shared/importbuild.ts` `buildDoc`), so ids, defaults and plans
  come out the same. A recipe that does not build is the open's failure,
  worded by the very code that throws on the Bun side.
* **Markdown, canvases and folders** are read by `shared/vaultread.ts`
  (moved out of `bun/vault.ts`; the Bun side runs it over the disk,
  `diskFs`). Rust gathers what that code will ask for (`VaultBundle`: the
  walk, the pages the native reader reads whole, the texts it leaves to
  the script, canvases, `stat`s, the embedded pictures as data URIs) and
  the view reads the bundle (`bundleFs`). Each Markdown text is searched
  for references generously (`![[…]]`, `![…](…)`, `<img src>`, both
  decoded and not) and each is resolved as `findFile` does.
* **Exports: rendered by the view, written by Rust.** `BEFORE.exportFile`
  renders by format (`shared/exportrender.ts`: HTML, SVG, JSON, the page
  to print — with and without comments, Rust picks by the setting —, Word
  and Excel parts as zip entries, MS Project XML, CSV, presets);
  `BEFORE.exportMarkdown` sends the vault's plan (`shared/vaultwrite.ts`
  `planMarkdownVault`: mkdir / write / attachment steps) or one file's
  text; `BEFORE.exportCanvas` the `.canvas` text. Rust picks the folder,
  finds the free name, zips (`crate::zip`), prints the PDF and writes; the
  doc itself is not sent (only its title). The MS Project XML is rendered
  with a placeholder name that Rust replaces with the file's name.
  `shared/docx.ts` and `shared/xlsx.ts` (moved from `bun/`) give zip
  entries; `bun/docx.ts`/`bun/xlsx.ts` zip them as before.
* **PlantUML**: Rust runs the jar (same command, 20 s timeout, LRU of
  200, one render at a time), downloads it with `curl` on first use
  (checked against the pinned SHA-256, a hand-written SHA-256 in Rust),
  and `AFTER.renderPlantUml` sanitizes the SVG as the Bun side does.
* **Programs**: the same command lines and messages. Each has a time limit
  (`native/src/limits.rs`; the PDF export's is 120 s) after which it and what
  it started are stopped, and so are those still running when the app
  quits (`rpc/child.rs`). Bun's spawn errors are reproduced (`Executable not found in $PATH: "x"`, `ENOENT: …
  posix_spawn '…'`, code 143 for a stopped program). Tools are found
  relative to the working folder as on the Bun side (`tools/pdf`,
  `tools/mpp`, `../Resources/app/tools`, `build/tools`); WP7 must put
  `tools/` where the Tauri build looks.
* **Environment**: `Backend::env` holds variables over the process's for
  the programs it runs (the parity tests set `NOTER_PLANTUML_JAR`;
  `parity(seed, { env })`): Bun's own `process.env` changes never reach
  the native module.
* **Prediction**: where the Bun handler would throw before its side
  effects (a canvas that is not JSON Canvas, MS Project XML that does not
  parse, a folder with nothing to read), Rust predicts it and neither
  remembers the file nor sets the title; the view still builds the recipe
  so the message is the script's own.
* **Real app**: `scripts/tauri-check-wp3.sh` starts the app with a `.docx`
  and a `.md` on the command line (both open in tabs, remembered), exports
  the note as PDF through the in-app name dialog (real WeasyPrint) and as
  a Markdown vault through GTK's folder panel, and opens a folder of
  Markdown through the same panel. The panels are answered with XTest
  (`scripts/tauri-checks/xtype.py`, under Xvfb only): Enter in the
  starting folder, or a folder's name typed — never a long path, which
  races GTK's location completion.

Known differences, accepted:

* Inputs only the *script* readers take (a native reader's FALLBACK: a
  workbook or PDF construct the Rust reader declines) answer "… could not
  be read here: it holds something only the script reader takes in."
  The Bun side reads them with its script reader.
* Pictures embedded by a vault are shipped up to ~200 MB in all (the
  script's budget is 150 MB on the pages it reads); a vault beyond that
  shows its last pictures as missing.
* PlantUML: an SVG that sanitizes to nothing is cached on the Rust side
  (the answer is the same: no picture).

### Work package 4 — done (Dec 2026)

12 requests in `native/src/rpc/library/` (searchLibrary, workspaceUpdate,
workspaceGraph, workspaceOccurrences, workspacePages, workspaceSearch,
workspaceRelated, planReplaceInFiles, planRenameInFiles, replaceInFiles,
undoReplace, lastReplace); **coverage 53/65** with WP2 and WP5, **65/65** with WP3 too: every request the window sends has a Rust handler.
`src/bun/rpcparity.wp4.test.ts` (18 tests, 300+ comparisons of answers
and files) and `native/src/rpc/library/tests.rs` (4).

Where things are:

* `store.rs` — **the library** (bun/workspace.ts `WorkspaceStore`): the
  notes under the vault folder and `~/Noter` (any depth, templates left
  out) and the recent list, each read once (Markdown by the native reader,
  Noter notes by the note reader; project plans indexed leniently, as the
  script does) and read again only when its mtime or size moves; records
  in the order the Bun store keeps them (a Map's insertion order). Units
  live in the `SearchStore`, link facts in a `kb.rs` mirror. **The index
  on disk**: 256 shards `CACHE/index/rust-workspace-<n>.json` + `.units`
  (the units file named by a token in the JSON, so a torn pair is
  ignored), stamped with the package version and the program's mtime,
  written 2 s after a change on a thread of its own. The Bun cache files
  are left alone (the first Tauri start indexes once).
* `mod.rs` — one library per home for the life of the process (a static
  registry: nothing added to `Backend`), the handlers, the **freshness
  rule**: Find in notes and the Replace plans walk the disk first every
  time; the workspace queries reuse a walk younger than `FRESH_MS` (1.5 s);
  a walk that ended while a request waited for the lock counts as its own
  (callers share it, as `refreshingHandlers` did). `warm_up` indexes 1.5 s
  after start (desktop/src/main.rs).
* `workspace.rs` — `buildWorkspace` (sites, the resolved link graph
  through `kb::Lookups`/`kb::edges`), the graph in every mode, occurrences,
  `scopePages`, page facts, text search (`SearchStore::text_pages`), related
  pages and unlinked mentions (`kbtext.rs` `content_relations`/`reasons`),
  snippets in UTF-16 as the script cuts them.
* `search.rs` — Find in notes (`SearchStore::find_with` on every core) and
  the File mask (`glob.ts` → `mask.rs`).
* `replace.rs` — the Replace plans, rename, the writes, backups and undo
  (replacefiles.ts: `~/.cache/noter/replace-undo/<id>/`, manifest written
  before each file, atomic writes keeping the mode, 30 batches kept).

Decisions:

* **JavaScript regular expressions.** Patterns the `regex` crate reads go
  there; look-around and back-references through `fancy-regex`, which gives
  up at a step limit (`native/src/pattern/`, ADR-0004; it took the place of
  `regress`, which had none). A pattern that compiles in neither is
  reported in JavaScriptCore's own words: the view adds `patternError`
  (`BEFORE.searchLibrary`, `compilePattern`).
* **Requests answered in steps** (`CONTINUE` in rpcshims.ts). The
  planners (`shared/replaceplan.ts`, `renameplan.ts`) and `toHtml` stay in
  the view, which already carries them:
  - `planReplaceInFiles`: Rust picks the candidates (scope, File mask, open
    notes left out), counts matches on every core, and sends the notes with
    one a part at a time (`$plan`: ≤ 2048 notes looked at or 8 MB a part;
    a Noter note's document already read, `doc`, or its JSON for `fromHtml`
    where the Rust reader declines, `docText`); the view plans each and asks
    for the next part (`$continue: {token, from}`) until 5000 matches or the
    end; `fileCount` as the script counts it.
  - `planRenameInFiles`: Rust picks the notes that can hold a link to
    change (a page: those the index says link to it, `[[…]]` typed with its
    title, its own note; moved files: those naming a moved file or folder
    in any spelling — raw, `encodeURI`, `encodeURIComponent`, attribute
    escaped, case ignored — and the notes that move); the view plans.
  - `replaceInFiles`: Markdown edits are applied in Rust; for a Noter note
    the view gets its document and a stamp of the file (`$render`), applies
    the changes, writes the page with `toHtml` and sends it back
    (`$rendered`); Rust checks the stamp (a file changed in between is
    refused), backs up and writes.
* **Time zone.** Page dates use the C library's local time (`localtime_r`,
  `mktime`); `tzset` is called before each walk. `bun test` runs script
  dates in UTC whatever the machine's zone, so the parity file sets `TZ`
  in the C environment too.
* `serde_json` reads numbers exactly (`float_roundtrip`): mtimes written
  to the index on disk read back bit for bit.

Known differences, accepted:

* A date property in a shape `Date.parse` reads but is neither ISO nor
  one of the common ones (`March 7, 2024`, `7 Mar 2024`, `2024/03/07`,
  `3/7/2024`, an RFC 2822 date, each maybe with a time) gives the page no
  date from the property.
* A Noter note the Rust reader declines for a reason other than a project
  plan (values JSON cannot carry exactly, a lone surrogate) is left out of
  the index (the script read it with `fromHtml`).
* A few patterns read a little differently across notes than in the page:
  docs/SEARCH.md › Patterns. `test/fixtures/pattern-cases.json` is run by both.
* Markdown pages' ids are made afresh by each reader (as on every Bun
  restart); the parity file names them by first appearance.
* A replace batch's id has the same shape (`YYYYMMDD-HHMMSS-mmm-NNNN-xxxxx`)
  with a different random tail.

Checked in the real app (Xvfb, XTest input, `desktop/target/release/
noter-tauri`): Find in notes (3 matches in 3 notes), the graph (Vault: 6
notes, 10 pages, 2 links), a note's foot (Related pages 4 with their
shared terms, Unlinked mentions 1), Replace across notes (10 replacements
in 5 notes, Markdown and Noter notes on disk, the open one in its tab;
files changed, a batch under `~/.cache/noter/replace-undo`), then Undo
from the toast (every file back, the manifest marked undone).

Benchmarks (`bun scripts/bench-index.ts` vs `--rust`, synthetic Markdown
vaults of 20 paragraphs a note with links and tags, 32 cores, machine
shared with other agents' builds; each size run twice, each run in fresh
processes, the mean of the two shown). Bun store = today's Electrobun back
end (its Rust indexer included); Rust store = the Tauri back end through
its requests, after 133.11.6 (pages held packed, the graph written as
text). "Find" in the Bun column is the search alone (its walk of the disk
is the "walk" column, which the app adds before each Find); in the Rust
column it is the whole request, walk included. Both found the same
matches at every size.

| | 2,000 notes Bun / Rust | 20,000 Bun / Rust | 100,000 Bun / Rust |
|---|---|---|---|
| cold index | 80 / 56 ms | 686 / 567 ms | 3,669 / 2,959 ms |
| restart (index on disk) | 31 / 16 ms | 262 / 161 ms | 1,404 / 895 ms |
| walk, nothing changed | 2.2 / 1.7 ms | 24.8 / 13.1 ms | 145 / 86 ms |
| Find "kernel" (app: walk + search) | 1.2 + 2.2 / 3.1 ms | 4.8 + 24.8 / 19.7 ms | 18.0 + 145 / 100 ms |
| Find, regex `term1[0-9]+x` | 3.7 + 2.2 / 6.1 ms | 24.1 + 24.8 / 39.1 ms | 105 + 145 / 191 ms |
| graph, whole vault (≤ 5,000 nodes), through JSON | 13.7 / 7.9 ms | 36.2 / 25.7 ms | 41.0 / 23.3 ms |
| RSS after (restart), process holding the store | 172 / 106 MB | 482 / 348 MB | 1,866 / 1,339 MB |
| peak RSS (cold) | 244 / 160 MB | 713 / 485 MB | 2,738 / 1,395 MB |

The Rust store is now at or below the Bun store everywhere the app feels
it: faster to index, restart and walk, Find as the app runs it faster at
20k and 100k (the walk dominates), the graph 40–45 % faster, and 28–38 %
less memory held (half the peak at 100k). Before 133.11.6 the Rust column
held 131 / 600 / 2,224 MB and drew the graph in 26 / 63 / 79 ms:

* **Pages held packed** (`model.rs` `PageEntry`): every string of a page
  (ids, title, dates, trail, tags, block ids, link targets, texts and
  items, headings, features) in one buffer, each distinct string once,
  the lists as spans into it; read through accessors (`links()`,
  `tags()`, …) that lend `&str`s. The readers' and the index file's form
  is `PageWire` (unchanged on disk); pages are dated and packed on every
  core as they are read. Before, a page was ~11 KB of small `String`s and
  half-empty `Vec`s (serde's growth, and buffers collected in place):
  220 MB of the 374 MB the 20k store held; now 47 MB of 202 MB
  (`heap_profile` in `library/tests.rs`, ignored: run it with
  `NOTER_HEAP_VAULT=<folder>` to see the heap by part).
* **The graph written as JSON text** (`workspace.rs` `graph`): straight
  into a buffer, each kept page's node id, note key and group escaped
  once, no `serde_json::Value` tree; answered through `TEXT_HANDLERS` in
  `rpc/mod.rs`. 57 → 10 ms in Rust at 20k; byte-identical to the old
  answer on the 2k/20k vaults and `~/Noter` in nine option sets (checked
  before the old code went), and to the script's in the parity file.

Find's search alone is still 1–2 ms behind the script at 2k/20k (the
request also builds its 500 result rows); the walk it runs first more
than makes up for it. The Rust column runs inside a Bun process (the
bench), so it carries Bun's own ~40 MB that the Tauri app does not.
### Work package 5 — done (Dec 2026)

9 requests in `native/src/rpc/shell.rs` (`confirmDiscard`, `reveal`,
`openUrl`, `windowControl`, `windowResizeStart`, `windowSetFrame`,
`setPageZoom`, `clipboardText`, `watchVault`) and the watchers in
`native/src/rpc/watch.rs`; **coverage 41/65** with WP2.
`src/bun/rpcparity.wp5.test.ts` (12 tests, 140+ comparisons: answers, the
window calls, the opener, the clipboard, and the `vaultChanged` messages
counted after real file changes on both homes); cargo tests in
`watch.rs` and `shell.rs` (14: batching of 500 events into one, rapid
churn on disk, a deleted watched folder, folders with dots, the 200 cap,
the root filter, the queue's settle time, the scheme monitor and its
half-minute fallback, the window's saved place). In the real app:
`scripts/tauri-shell-check.sh` (below).

Decisions:

* **Host** gained `clipboard_text()` (`Some("")` empty, `None` unreadable)
  and `messenger()` — a `Fn(name, payload)` the watchers keep, since they
  outlive the request that started them. The recording host records
  `setFrame`/`setPageZoom` and starts with the Electrobun fake's frame
  (10, 20, 1200 × 800). Its `calls` are an `Arc` so the watchers' messages
  land there too.
* **`Backend::shell`** (`shell::Shell`) keeps the toggle's `maximized`
  (index.ts answers the last toggle, not the window, for minimise), the
  explorer's `FolderWatch` (made on the first non-empty `watchVault`), the
  queue and scheme watchers, and `quit()` (the quit hook: watches dropped,
  the `gsettings monitor` child killed — the Bun build `unref`s it, and
  copies outlive the app, reparented to systemd).
* **The watcher** (`FolderWatch`): one `notify` watcher, a non-recursive
  watch per folder, `EventKindMask::CORE` (no open/close events: reading
  a note never counts — as Node's inotify mask), the first listable event
  starts a 250 ms clock and the rest ride along, at most 200 folders,
  only folders inside the vault root. The watcher's event thread and
  `set()` never hold the same lock (notify's `watch()` waits on that
  thread).
* **Fixed in both back ends:** a deleted folder whose name has a dot
  ("v1.2") was taken for a file and only showed at the next focus
  refresh; each watched folder now remembers the folders it holds (read
  when the watch starts, updated by events), so one that goes is told
  whatever its name. And a deleted *watched* folder lets its watch go
  (Node gives no error on Linux; the TypeScript watcher kept a dead one
  and counted it).
* **Closing.** The desktop's close button is held (`prevent_close`) and
  becomes `command {name:"close"}` to the view, which runs its own close:
  the unsaved-notes question (or the drafts), the session, then
  `windowControl close` → `destroy()` (not `close()`, which would come
  back as a close request). If the page sends no request within 3 s of
  the close request (a hung page), the window goes anyway. View side:
  a second close while the questions are up asks nothing more, and a
  `beforeQuit` hook that fails (drafts that cannot be written) falls back
  to asking about each unsaved note instead of leaving the window open.
* **Clipboard** read through GTK on the main thread
  (`gtk::Clipboard::wait_for_text`, 1.8 s cap) — no WebKit permission
  prompt; `gtk = "0.19"` is the GTK tauri already links.
* **The window's place and size** are kept in `~/Noter/window.json`
  (written when the window goes; maximised kept as a flag) and restored
  if a screen still shows its title bar (clamped to that screen, at least
  `MIN_WINDOW`); else the first start's frame. The Electrobun build always
  centres.
* **Theme.** The scheme watcher sets the window's theme as well as
  sending `systemScheme`, so the page's `prefers-color-scheme` and GTK's
  own widgets (dialogs, cursor) follow; `ThemeChanged` and the watcher
  share one "last sent" so the view is told once per change.
* **Edges and drag.** With `NOTER_FRAME=app` the window has no
  decorations; tao itself resizes it from the outer 5 px (asking the
  window manager, `_NET_WM_MOVERESIZE`), the view's grips still work
  inside that (corners: `windowSetFrame`). The bar is a
  `data-tauri-drag-region="deep"` (buttons excluded; double click
  maximises); capabilities `core:window:allow-start-dragging` and
  `allow-internal-toggle-maximize`.
* **Zoom works** under Tauri (`set_zoom`), unlike Electrobun's GTK webview.
* No fullscreen action, native menus, tray or global shortcuts: the app
  has none. WM_CLASS is `noter-tauri` / `Noter-tauri` (checked with
  `xprop`), the desktop entry's `StartupWMClass` for WP7.
* `NOTER_RPC_LOG=1` prints every request and message to the view (the
  shell check reads them).

Known differences, accepted:

* `windowSetFrame`/`setPageZoom` with a param that is not a number answer
  bad params; the Bun handler sets a `NaN` frame.
* A watched folder whose own attributes change: Node reports its own
  name (a change); notify's event for the folder itself is ignored unless
  it went.

### Shell check

```sh
bun scripts/build-views.ts && (cd desktop && cargo build --release)
scripts/tauri-shell-check.sh "$(mktemp -d)"
```

Runs the app twice on a throwaway home under Xvfb with its own D-Bus
session and runtime folder made before that session starts (so
`gsettings set` writes the throwaway home's dconf, never the person's),
a minimal EWMH window manager and XTest input (`scripts/xdrive.py`,
python-xlib in a uv venv under `build/tauri/`), a recording `xdg-open`
on `PATH`. 29 checks, screenshots `NN-*.png`, logs `app-*.log`,
`wm.log`, `results.txt`:

1. system frame — the first frame (1280 × 850, centred); a file made
   outside is listed again within a second (watcher ~260 ms + listing);
   settings and hidden files set nothing off; *Show in file manager* hands
   the folder to `xdg-open`; the context menu's Paste reads the clipboard
   (text pasted, no prompt); the desktop's dark setting reaches the page
   and back (~20 ms); a file in `open.queue` opens (~160 ms); a second
   launch hands its file over and quits (~20–70 ms); the window manager's
   close asks about the unsaved note in a native dialog, Cancel keeps the
   window, Discard closes it and the app; `window.json` written; no
   `gsettings monitor` left;
2. own bar (`NOTER_FRAME=app`) — the window comes back where it was; the
   bar's maximise and restore; a corner grip resizes (1200×800 →
   1100×700); the edge and the bar ask the window manager to resize/move;
   Ctrl + zooms (uiZoom +0.1); minimise, and a second launch brings the
   window back with its file; the bar's close quits; no child left.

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
  `StartupWMClass=` under Tauri, and the Electrobun window against its
  `# Electrobun build … StartupWMClass=` line.
* **The page zoom**: Tauri zooms the page (the interface size; Electrobun's
  Linux webview cannot), so page coordinates are CSS pixels times the zoom.
  The host notes the zoom the window took (`e2e::zoom_set`), the relay's
  frame carries it and `src/bun/e2einput.ts` scales clicks, moves and drags
  by it; the `frame` op reports it as Electrobun's `getPageZoom()` does.

### What blocks the scenarios on Tauri

Latest (Dec 2026, everything merged, `bun run e2e --tauri`): **full run 358
passed, 4 failed of 362; no request is not ported.** The four rerun in a fresh
batch: three pass (UI tour: light split view and comments; Row 57; Row A9:
long-run flakes), one fails again:

| Scenario | On Tauri | Why |
| --- | --- | --- |
| Platform: drawing elements are picked into the Selection, and Go to opens the drawing at one | fails (fresh batch too) | Ctrl A in the drawing selects both elements and the Selection bar says "2 elements selected", but the click on its More actions button shows it pressed and no menu opens ("timed out waiting for the selection's menu"). Passes on Electrobun. Likely the canvas frame (same origin under Tauri) giving up the focus as the click lands closes the menu as it opens; not yet confirmed. |

Batches before that (fresh, Tauri): Audit group 139/139; Settings audit +
UI tour split view 9/9 (after the page-zoom fix); Rows 23/24/29/32/96/100-103/A5/A9/A26
+ Documentation pictures 18/19, then Row 29 fixed (2/2); UI tour 24/24 after the
canvas passes Ctrl P / Ctrl Shift P up. History: first full run (before WP2-5)
245 passed / 99 failed with many not-ported requests; run 6 (all merged, before
these fixes) 256/106.

## Packaging the Tauri build

The Tauri build is what `install.sh` builds and installs (user, Dec 2026:
"update the readme.md and install.sh to install the tauri version").

```sh
packaging/linux/build-deb.sh                  # build/noter_<version>_<arch>.deb (Tauri)
./install.sh | --user [--skip-build] [--uninstall] [--build-only]
./install.sh --electrobun …                   # the old build, build/electrobun/…, until it is removed
```

* Build: `bun scripts/build-views.ts` (Bun only as a build tool, for the
  view pages, and to read the resource list from `electrobun.config.ts`)
  and `cargo build --release --features custom-protocol` in `desktop/` with
  `--target-dir build/tauri/target` (Tauri's production mode: pages served
  from the binary; the dev build in `desktop/target` that e2e uses is not
  touched). `--skip-build` repackages the last binary and needs no Rust.
* Package version `<package.json version>+<UTC build time>`: every build
  upgrades the installed one, the Electrobun `0.1.0` included; install.sh
  passes `--allow-downgrades` to apt for the way back (`--electrobun`).
* `/opt/noter/bin/noter-tauri` + `/opt/noter/Resources/app/{examples,tools/pdf,tools/mpp}`
  (every `electrobun.config.ts` copy outside `views/`, `bun/`, `cli/`), the
  Electrobun bundle's layout: **a handler that needs a bundled file
  (openSample's `examples/sample.noter.html`, the uv projects) finds it
  `../Resources/app/…` from the working folder (the wrapper starts the app
  in `bin/`), or beside `std::env::current_exe()`'s folder.**
* Wrapper (`packaging/linux/noter`, one file for both builds): with
  `bin/noter-tauri` present it runs `noter-tauri --cli …` for `generate`,
  `plugin`, `--help-cli`, and otherwise starts `noter-tauri <absolute files>`
  in `bin/`; the single instance hands the files to an open window.
  `NOTER_NO_LAUNCH=1` still only queues (`~/Noter/open.queue`, taken at
  start and watched while the app runs). Without `bin/noter-tauri` (an
  Electrobun install) it starts `bin/launcher` as before.
* CLI: `desktop/src/cli.rs` — `generate plugin` (`--dir`, `--id`,
  `--force`, `--builtin`/`--repo`, `--kind`), `plugin list|ls|path|new|generate`,
  `--help-cli`; templates generated from `src/cli/noter.ts` by
  `scripts/gen-cli-templates.ts` into `desktop/templates/`;
  `src/cli/noter.tauri.test.ts` fails when they are stale and compares 24
  cases through both generators (files, stdout, stderr, exit code).
* Desktop entry `StartupWMClass=Noter-tauri` (GTK's class for the program
  `noter-tauri`; GNOME matches the class); `--electrobun` writes in the class
  from the entry's `# Electrobun build` line. MIME, icons, postinst/postrm
  unchanged. Depends from dpkg-shlibdeps: libc6, libcairo2, libdbus-1-3,
  libgcc-s1, libgdk-pixbuf-2.0-0, libglib2.0-0t64, libgtk-3-0t64,
  libjavascriptcoregtk-4.1-0, libsoup-3.0-0, libwebkit2gtk-4.1-0.
* **Size: 28.1 MB .deb / 39 MB installed** (every request ported) vs
  73.9 MB / 179 MB for the Electrobun package (`bin/bun` alone is 107 MB).
* Checked (Dec 2026), all in throwaway homes under Xvfb:
  * fresh `install.sh --user`: the installed `noter generate plugin` /
    `plugin list` with no Bun on PATH; launched through the installed wrapper
    with a note (title `Noter  My sample.noter.html`); a second
    `noter other.noter.html` handed its note to the window and ended (one
    process, title changed);
  * **upgrade over Electrobun, per user**: the Electrobun package installed
    with `--user --electrobun`, run for real with a note (it wrote
    `session.json`, `preferences.json`), a draft tab and the dark theme
    added; then `./install.sh --user --skip-build`: `~/.local/opt/noter`
    replaced (no `launcher`, `bun`), the menu entry's class `Noter-tauri`,
    `~/Noter` byte-identical; the wrapper with no arguments started the Tauri
    app, which reopened both tabs (the note and the draft with its unsaved
    text) in the dark theme; `noter generate plugin` worked;
  * **upgrade over Electrobun, system package**: in a scratch dpkg root
    (`dpkg --root … --unpack`, no sudo), 0.1.0 (Electrobun) then
    0.1.0+<stamp> (Tauri): "Unpacking noter (0.1.0+…) over (0.1.0)", the
    Electrobun files (launcher, bun, the .so files) removed, `bin/noter-tauri`
    and `Resources/app/{examples,tools}` in place.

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
* `canonIds: true` names generated ids (Markdown page/block ids, made
  afresh by each reader) by first appearance before comparing (WP4).
* Generate fixture bytes **once** outside `seed` (`toHtml` makes fresh
  ids each call). Use `utimes` for exact `mtime`s, or `ignoreMtime`.
* The coverage test (last in the file) lists ported/total
  (`RPC parity: 53/65 requests answered by the Rust back end`), fails if a
  ported request was never checked, and checks every other request
  answers `notPorted`. A package with its own test file adds its own
  `expect(ported ⊆ checked)` for its names and lists them in `const COVERS =
  [...]`, which the coverage test here leaves to it.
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
| Tauri after WP2 + WP5 (watchers running) | 64 MB | 102–117 MB | 10 MB | gsettings monitor 0.6 MB | **177–191 MB** (3 runs) |

## The switch

When: every request ported (coverage = all minus removed), WP6 scenarios
green on Tauri, memory re-measured with a large vault. **Done (Dec 2026,
row 133.13.5):** install.sh and build-deb.sh build the Tauri app by default
(`--electrobun` for the old one), noter.desktop's `StartupWMClass=` is
`Noter-tauri` (the Electrobun class is in its `# Electrobun build` line, for
`--electrobun` and Row 38's Electrobun branch), README and the packaging
README describe the Tauri build. **Left, with the removal:** the
`--electrobun` flag and that line, scripts/install-desktop.sh's class (the
checkout's entry still starts the Electrobun dev build), e2e's default
`--app tauri`, `bun run dev`; row 148
drops Bun from install.sh's checks except as the views' build tool; `src/bun/` handlers, `electrobun`,
`patches/`, `rpcretry.ts`'s retries and the Electroview branch of
`transport.ts` go; napi becomes an optional feature of `native/` and the
TS fallbacks of the native readers are dropped where the view does not
need them. The parity tests then become plain tests of the Rust handlers
(their expected values frozen from the last TypeScript run).
