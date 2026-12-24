# Testing

Noter is a Tauri 2 app with a Rust back end; Bun only bundles the window's
code and runs its tests. The test set, one command each:

| What | Command | Where |
| --- | --- | --- |
| The window's TypeScript: unit and DOM tests, against the Rust core in process | `bun test` | `src/**/*.test.ts`, `scripts/*.test.ts`, `test/` |
| The Rust core, and what every request answers | `cd native && cargo test` | `native/src/**`, `native/tests/rpc_replay/`, `native/tests/cases/` |
| The Tauri shell and the `noter` CLI | `cd desktop && cargo test` | `desktop/src/**`, `desktop/tests/cli_golden.rs` |
| Coverage over all of `src/` | `bun run coverage` | `scripts/coverage.ts`, report in `coverage/` |
| End-to-end, in the real app | `bun run e2e` | `src/e2e/`, `scripts/e2e.ts`, `scripts/e2e-driver.ts`, `scripts/e2einput.ts`, `desktop/src/e2e.rs` |
| README and documentation pictures | `bun run screenshots` | `scripts/screenshots.ts`, `src/e2e/scenarios/screenshots.ts` |

`bun test -t "name"` runs tests by name; `bun test src/shared` runs one folder.

## How a test run is set up

`bunfig.toml` preloads `test/preload.ts` before every test file. It does four
things:

0. **One fresh global per file.** The view's modules keep state and put
   listeners on `document`, so two test files must never share a module
   registry. `bun test --parallel` (and `--isolate`) give each file its own;
   a plain `bun test` would not, and `bunfig.toml` has no switch for it, so
   the preload re-runs a plain `bun test …` as `bun test --parallel …` (same
   arguments) and exits with its code. On a 32-core machine the whole suite
   takes about a second or two.
1. **A scratch home folder.** `os.homedir()` and `$HOME`/`$XDG_*` point at
   a new temporary folder, so nothing a test does can reach your real
   `~/Noter`, `~/.config` or `~/.cache` (the back end builds those paths
   from the home folder it is given).
2. **A DOM.** [happy-dom](https://github.com/capricorn86/happy-dom) is
   registered globally, keeping Bun's own `fetch`, timers, `URL`, `Blob`,
   streams and encoders. Layout is not computed (sizes and positions are
   zero) and there is no canvas 2D context; tests that depend on geometry
   stub it locally.
3. **The Rust core, in process.** The view's transport (`test/fakes/view.ts`)
   hands each request to `test/fakes/backend.ts`, which answers it with the
   real Rust back end (`native/src/rpc`, loaded as the Node-API module
   `native/noter_native.node` that `bun scripts/build-native.ts` builds;
   `test/helpers/native.ts`), as the Tauri app's `rpc` command does. What
   the core asks of the desktop goes to `test/fakes/host.ts`: no window or
   native dialog is ever opened.

Tests never use the network or a GUI.

## Unit tests

Pure modules (`src/shared/`, `src/plugins/`, the view's helpers) are
tested directly: call them, check what comes back.

A request can be sent straight to the Rust core, and the native panels
answered from queues:

```ts
import { backend } from "../../test/fakes/backend";
import { dialogs, windowCalls } from "../../test/fakes/host";

dialogs.open.push(["/tmp/x/plan.noter.html"]); // the next Open panel's answer
const result = await backend.real("openFile", {}); // the Rust handler, overrides skipped
```

`dialogs.open` and `dialogs.message` queue the answers of the native Open
panel and message box (an empty queue means "cancelled"); `windowCalls`
records what was asked of the window (title, frame, zoom…).

`src/plugins/generated.test.ts` loads what `noter generate plugin` writes
(every `--kind`, as a user plugin and a built-in, taken from
`test/fixtures/cli-golden.json`) against the plugin API.

### The Rust tests

`cd native && cargo test` (or `bun scripts/build-native.ts --test`) runs
the core's unit tests and `native/tests/rpc_replay/`, which sends every
request through `Backend::dispatch` on a fresh home: each answer, each call
to the host and every file written or removed must be the stated one.

- **Cases**, `native/tests/cases/<group>/<name>.json`: one readable
  scenario each. A new request gets one: write the starting files and the
  calls, run `NOTER_RPC_BLESS=1 cargo test --test rpc_replay -- <group>/<name>`
  to fill in the rest, and review it. The format is in
  [native/tests/cases/README.md](../native/tests/cases/README.md).
- **Recorded sessions**, `native/tests/fixtures/rpc/*.json.gz`: importing
  and exporting other formats, and search and Replace, as the parity tests
  recorded them against the TypeScript back end this one replaced, before
  that was deleted. Blessing one prints what changed.

`cargo test --test rpc_replay -- vault/` runs the tests with that text in
their name. A case or recorded call that needs a program this machine lacks
(java, uv, weasyprint) is reported as ignored, with its reason;
`NOTER_RPC_NO_SKIPS=1` makes that a failure. What `preferences.json` holds
is compared in the settings cases only.

How a file is written (what a failed write leaves, links, permissions, a
folder that is not writable) is in `native/src/rpc/filewrite_tests.rs`;
those checks need an ordinary user, as root is refused nothing.

`cd desktop && cargo test` (after `bun scripts/build-views.ts`, which
Tauri's build needs) runs the shell's tests and `desktop/tests/cli_golden.rs`:
`noter-tauri --cli` in 24 cases must print, write and exit exactly as
`test/fixtures/cli-golden.json` says (recorded from the former TypeScript
`noter`).

Without Rust, the `bun test` cases that need the core are skipped.

## DOM tests: the whole app in process

`test/app.ts` boots the real view: it puts `src/mainview/index.html`'s body
into the DOM and imports `src/mainview/index.ts`. Every request the view
makes is answered by the **real** Rust back end, in the same process, over
the scratch home folder; a test can override any request instead.

```ts
import { beforeAll, expect, test } from "bun:test";
import { backend, boot, click, key, settle, $ } from "../../../test/app";
import { runCommand } from "../commands";
import { state, tabs } from "../state";

beforeAll(boot);

test("Ctrl N opens a new note in a tab", async () => {
  const before = tabs.list().length;
  key("n", { ctrl: true });
  await settle();
  expect(tabs.list().length).toBe(before + 1);
});

test("a cancelled Open changes nothing", async () => {
  backend.on("openFiles", () => ({ cancelled: true, opened: [], message: "" }));
  await runCommand("menu.file.open-note");
  expect(backend.callsTo("openFiles")).toHaveLength(1);
});
```

- Modules a test imports after `boot()` are the same instances the app
  uses, so a test can build a document through the state API
  (`src/mainview/state.ts`), paint, and then drive the DOM.
- Helpers in `test/app.ts`: `settle()` (let promises and zero-delay timers
  run), `until(check)`, `$`, `$$`, `byText`, `click`, `contextMenu`,
  `key(name, { ctrl, shift, alt })`, `type(input, value)`.
- `backend.on(name, fn)` answers a request; `backend.callsTo(name)` lists
  the params of every call; `sendToView(name, payload)` delivers a message
  from the back end (`openPaths`, `systemScheme`, `command`).
- Every command, including every menu entry, is in the registry
  (`allCommands()`, `runCommand(id)` in `src/mainview/commands.ts`).

A module can also be tested on its own without booting the app: import it,
build the bit of DOM it needs, and check the result.

## End-to-end tests

`bun run e2e` builds the Tauri app and runs the scenarios in `src/e2e/` inside it,
under a virtual X screen (Xvfb) with a fresh home folder. Input is real:
keys and clicks go through X11's XTest extension, so they pass through GTK
and WebKit as a person's would. Options: `--only "<text>"`, `--no-build`,
`--out <dir>`, `--seed demo` (start on the demo vault of
`scripts/demo-vault.ts`: notes in `~/Notes`, settings and the session in
`~/Noter`), `--binary <path>` (another `noter-tauri`, e.g. an installed
package's). `--tauri` and `--app tauri`, from before the switch, are still
accepted. The whole suite in a sixth of the time: build once, then run
`bun run e2e --no-build --part 1/6 --out <a folder of its own>` … `6/6` at
the same time. See the header of `scripts/e2e.ts`.

**macOS and Windows** run the scenarios that need no real keys or pointer:
`bun scripts/e2e.ts --only "Desktop:" --binary <the installed noter-tauri>`
(paths, saving, the watcher, links, the Trash, the clipboard, light and dark,
PDF export). Nothing runs this by itself: install Noter with the system's own
script, then run it and the Rust tests (`cargo test --lib` in `native/`, `cargo
test` in `desktop/`) on a Mac and a Windows PC after a change to system code.

`--wayland` runs the app on a headless GNOME Shell of its own instead
(`scripts/e2e-wayland.py`; needs `gnome-shell` and Python's `gi`), with the
mouse and keys sent through the shell. **Run the drag scenarios both ways**
(`--only "Row 169"`, `161`, `162`, `73`, `46`, `168`): GTK's drags send other
events on Wayland than on X11, and a drop lost only there once passed every
Xvfb run.

What a scenario gets (`T` in `src/e2e/harness.ts`), besides keys, typing,
clicks, drags and screenshots:

| Call | What it does |
| --- | --- |
| `t.file("~/Noter/session.json")` | Reads a file or lists a folder in the throwaway home (paths outside it are refused) |
| `t.writeFile(path, text)` | Writes a file there, to set a scenario up or to remember something across a restart |
| `t.frame()` | The window's frame on screen, as the app sees it |
| `t.windowProperty("WM_CLASS")` | An X11 property of the app window (`xprop`), e.g. what the dock matches |
| `t.quitAndRestart(name, quit)` | Quits the app the way a person does (`quit` clicks the title bar's ×), then the runner starts it again with the same home and the scenario runs again with `t.restarted` true: drafts, the session, settings that must survive a restart |

A drag is fixed in screen space when it starts, so dragging the window's own
edge grips (which move and resize the window under the pointer) works. Xvfb
has no window manager: maximising, snapping, the dock and window decorations
can't be shown there.

### Screenshots

`bun run screenshots` retakes the README and in-app documentation pictures:
it runs the "Screenshots:" scenarios (`src/e2e/scenarios/screenshots.ts`,
which run only when asked for by name) with `--seed demo` into
`/tmp/noter-screenshots/`, then copies `readme/*.png` into
`docs/screenshots/`, quantised to a palette with ffmpeg to keep each small.
`--no-build` reuses the last build; `--only "<text>"` retakes only the
Screenshots scenarios whose name has the text. Each shot is the window only
(1280×850, no pointer); the documentation's pictures (`editor`, `table`,
`split`, `code`, `palette`, `studio`, `board`, `base`, `graph`, `planner`)
show the practice note, because their captions describe it.

Only the pictures a documentation chapter names (`screenshot: { name }` in
`src/mainview/docs/content/*.ts`) go into the app bundle: `scripts/app-files.ts`
copies the list `scripts/doc-screenshots.ts` reads from those files, so the
README's other pictures stay out of the package. `src/mainview/docs/shipped.test.ts`
checks the list, and the e2e scenario "Row 32" checks in the real app that every
chapter's pictures load and that a README-only picture is not there.

## Coverage

```sh
bun run coverage            # run the suite with coverage, then report
bun run coverage --report   # report on the last run (coverage/lcov.info)
bun run coverage --min=95   # exit 1 below 95% of lines
```

`bun test --coverage` lists only the files some test loaded, so a file no
test imports would silently drop out of the total. `scripts/coverage.ts`
lists every `src/**/*.ts` instead and counts a file missing from the report
as 0% (its non-blank, non-comment lines). `src/allmodules.test.ts` imports
every module, so normally every number is Bun's own. The report prints the
files with the most uncovered lines, the totals for lines and functions,
and writes `coverage/summary.json`; `coverage/lcov.info` is there for
editors and CI tools.

What is not measured, and why:

| Path | Why |
| --- | --- |
| `src/e2e/**` | The end-to-end scenarios: test code that runs inside the real app (`bun run e2e`). |

The other half of the end-to-end harness (real X11 input, screenshots) is
`scripts/e2einput.ts` and `scripts/e2e-driver.ts`, outside `src/`. The
entry points are measured like everything else: the view's
(`src/mainview/index.ts`) through the booted app, and the canvas view's
(`src/canvasview/index.ts`) with Excalidraw replaced by a stand-in.

## Writing tests

- Test behaviour: the DOM a click produces, the document after a key, the
  request the view sent. A loop that runs every entry of a menu and checks
  that none fails is a useful extra, not a substitute.
- Name a test file after its module (`foo.test.ts`, or
  `foo.<topic>.test.ts` when it grows); whole-app tests live in
  `src/mainview/app/`.
- No sleeps: `await settle()` or `await until(() => …)`.
- Keep a file under a few seconds; the suite should stay well under two
  minutes.
- happy-dom quirks met so far:
  - its `FileReader` reads only happy-dom's own `File` and `Blob` (`import { File } from "happy-dom"`);
  - patching `Storage.prototype` does not reach the app after boot, so put the methods on `localStorage` itself (see `breakStorage()` in test/helpers/findreplace.ts);
  - `CSS` is a fresh object on each read, so pin one with `Object.defineProperty` before `boot()`;
  - iframes do not load, so a canvas page's window is a stand-in (see src/mainview/canvaspage.test.ts).
- Never let a test reach the real desktop: override `vaultTrash` (it runs `gio trash`) and anything else that leaves the scratch home.

## Test plan: the sidebar and the page

The two surfaces most used, and the two redrawn whole on every change. What
is easy to get wrong there is seldom a result, it is what happens *between*
two states: a row replaced under a pressed button, a list back at its top, a
drop that jumps. A DOM test cannot see those (it has no layout and no real
pointer), so they are checked in the real app.

| Area | Unit and DOM tests (`bun test`) | Real app (`bun run e2e`) | Must hold |
| --- | --- | --- | --- |
| Where a drop may land | `treemoves.test.ts`, `explorer.vaultmove.test.ts` | Rows 46, 73, 161, 162 | Every placement and every refusal, with its reason |
| Clicks and presses | `explorer.*.test.ts` | Row 168 "a click is not lost", "a drag begins" | None lost when the list is redrawn under the press |
| Staying put | `pagescroll.test.ts` | Row 168 "stays scrolled" (explorer, page), "another page opens" | Nothing moves that the person did not move |
| After a drop | `dnd.test.ts` | Row 168 "dropped in a folder" | It lands where the preview or the line said, with no jump back |
| Nothing beside a line | `editor.text.test.ts` | Row 176 | No control shows on hover or click; the words do not move |
| A big vault | `explorer.big.test.ts` | "Explorer: a vault of 3,000 files" | A letter in the filter on screen within 50 ms, no gap over 100 ms while typing or scrolling, under 200 rows in the page |
| Bases, studio, graph bar, split pane, export presets | `baseview.test.ts`, `canvas.test.ts`, `graphlist.test.ts`, `ownids.test.ts`, `exportsettings.test.ts`, `dates.test.ts` (three time zones) | "Views:" | A press that changes nothing writes nothing; what was just typed is kept |
| At rest | `framesAfter` in `test/helpers/work.ts`; Tasks: `src/plugins/tasks/view.test.ts` | "At rest:" | No animation frame while nothing happens; no diagram drawn twice |
| Keys, caret, selection | `src/mainview/app/` | "Audit:" (139 scenarios) | Undo after each kind of edit |
| The planner in use | `src/plugins/planner/app/` | "Planner by hand" | What is typed is kept, in its own note, whatever is clicked or pressed next; dates it cannot hold are said |
| Time by the length | `costGrowth` in `test/helpers/work.ts` (`mdreader.test.ts`, `fuzzy.test.ts`) | | Something 16 times as long costs under 48 times the processor time: a busy machine does not change it, a quadratic step does |
| No stall | `mdreader.test.ts` | "Frames:" (run them alone: a busy machine adds gaps) | Never 200 ms without a frame, on Markdown full of open marks and a plan of 1,000 tasks; `planner.large.test.ts` counts what a pick touches |
| Files on disk | `state.files.test.ts`, `cargo test` | Row 161 "files and folders" | Nothing written over, nothing lost |
| Saves, drafts, renames and closing at the same time | `saving.test.ts` (each race with its request held open: `hold` in `test/helpers/hold.ts`), `inturn.test.ts`, `shell.taken.test.ts` | "Saving:", Row 23, Row 24 | No word lost, no file replaced unasked, and the window can always be closed |
| Keys under what covers the page | `shell.reach.test.ts` | "Saving: Ctrl Z, Delete…" | The note is as it was |
| What a key costs | `shell.typing.test.ts` | "Saving: typing in a 10 MB note" | No words counted before a pause |
| Looks | `themecontrast.test.ts`, `darksvg.test.ts` | "UI tour" pictures, light and dark | Text at 4.5:1 on every page colour |

A bug in one of these gets a test that fails first, at the lowest level that
can show it.

Not covered: touch and pen input, dragging between two windows, a screen
reader's own reading of the tree (its roles and names are tested), and a
picture-by-picture comparison: the tour's pictures are looked at by a person.
