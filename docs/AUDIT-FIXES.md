# Fixing the audit of 2026-12-24: the shared designs

Ten reports, about a hundred findings, seven causes. Each section below removes
one cause: the module, its functions, who changes, the test that proves it.
What is not named here is a local fix: do what the report says. Decisions that
are hard to undo: [ADR-0002](adr/0002-low-resource-use.md) (low resource use),
[ADR-0003](adr/0003-writing-files.md) (writing files),
[ADR-0004](adr/0004-patterns-across-notes.md) (patterns across notes).

Read the sections with your package's number (P1 to P8), then *Packages and
waves* at the end. Delete the old way in the same commit that brings the new
one.

## a. Writing over a file (P5 back end, P3 window)

**`native/src/rpc/filewrite.rs`**

```rust
pub enum Existing { Refuse, Replace }
pub enum Written { Done, Taken }

pub fn write(path: &str, data: &[u8], existing: Existing) -> Result<Written, String>;
/// Under the first free name: "Name.md", "Name 2.md"… Tries to write each, never looks first.
pub fn write_free(folder: &str, name: &str, ext: &str, data: &[u8]) -> Result<String, String>;
/// Rename or move. Err when the name is taken, unless both names are one file (dev and inode).
pub fn rename_new(from: &str, to: &str) -> Result<Written, String>;
```

- `Refuse` publishes the temporary file with `system::put_new(from, to)`:
  `renameat2(RENAME_NOREPLACE)`, `renamex_np(RENAME_EXCL)`, `MoveFileExW`
  without `MOVEFILE_REPLACE_EXISTING`. Where the disk does not know the flag
  (`EINVAL`, `ENOSYS`, `ENOTSUP`): `hard_link` and unlink, then `create_new`.
  No in-place writing for `Refuse`.
- `save` and `save_cache` stay: a note's own file and Noter's own state.
- `free_path` goes. Free folders (`exportMarkdown`, `vaultCreate`) loop on
  `create_dir`, which fails when the name is taken.
- `with_extension` uses `filetypes::stem_without`: only a known ending is cut,
  so `Report 1.2` is `Report 1.2.noter.html`.

**The contract** (`src/shared/types.ts`). `saveFileAs`, `exportRendered`,
`exportFile`, `exportImage` and `saveWorkspace` take `overwrite?: true` and may
answer:

```ts
/** Nothing was written: the name is taken. `free` is one that is not. */
export interface Taken { directory: string; name: string; free: string }
// SaveResult and saveWorkspace's answer: taken?: Taken   (cancelled: true, message: "“a.pdf” already exists in that folder.")
```

`exportImage` with `markdown` counts as one write: either name taken refuses
both. `write_pdf` decides before it runs WeasyPrint *and* writes with `Refuse`.
`free: true` stays, on `write_free`.

**`src/mainview/writenew.ts`** (new, P3)

```ts
type How = { overwrite?: true; directory?: string; filename?: string };
/** Runs a write; when the name is taken asks Replace / Save as “free” / Cancel, and runs it again. */
export async function writeNew<T extends { taken?: Taken }>(write: (how: How) => Promise<T>): Promise<T>;
```

- Callers, each passing `how` into its request: `file.saveAs`, `file.export`,
  `exportWithType` (state.ts), `saveWorkspaceAs` (session.ts),
  `pictureexport.ts`, `canvaspage.ts` (two), `vaultops.ts`, `studiomenus.ts`,
  `exportsettings.ts`, `plugins/host.ts` (`saveText`, `saveImage`).
- `nameDialog` (index.ts): `accept` keeps the dialog open until the write has
  landed, with Save disabled meanwhile, and resolves in a `finally`; Cancel in
  the question returns to it. Its own Cancel resolves `false`.
- `modal` (dom.ts): focus goes to `[autofocus]` if there is one, then to the
  first field. "File name" gets `for` and `autofocus`, its stem selected.

**Proof.** Rust: two writes to one name, the second `Taken` and the file as it
was; 8 threads calling `write_free`, 8 files; `Note.md` and `note.md` both
survive a rename of one to the other on Linux; a case-only rename works when it
is one file. Window (real back end): save a new note twice under one name, the
first note's words still in its file; Replace, free name and Cancel.

## b. A note through awaits, and its writes in order (P3)

**Rule.** A function that awaits takes the `Session` as a parameter. After the
await it never reads "the note in front", an index or a path kept from before:
it asks `allNotes().includes(note)` and reads `note.path` anew.

**`src/mainview/inturn.ts`** (new)

```ts
/** Runs `work` once everything asked before under this key has ended, well or badly. */
export function inTurn<T>(key: object | string, work: () => Promise<T>): Promise<T>;
/** The same, holding the turn of several (always in the order of `allNotes()`). */
export function inTurnAll<T>(keys: readonly object[], work: () => Promise<T>): Promise<T>;
```

`work` never asks the person anything and never calls `inTurn` on the same key:
questions come before, the write inside.

| Where | Change |
| --- | --- |
| `opennote.ts` `saveNote` | Its own chain goes; `inTurn(note, …)`. `isSaving` stays, set only during a save |
| `vaultfiles.ts` rename, move, trash | `inTurnAll(open notes on or under the path, …)` around the request *and* `followTabs`, so a save lands before or after, at the right path |
| `drafts.ts` `write`, `forget` | `inTurn(note.draftKey, …)`. `forget` always queues the discard when a write is waiting or in flight, not only when `written` has the key |
| `drafts.ts` `flushDrafts` | Throws when any draft was refused, so `windowChrome` falls back to asking. While editing, a refused draft is told once until one succeeds |
| `state.ts` `tabs.close(id)` | Index looked up after `guard`; also right when the note went meanwhile |
| `renamelinks.ts` `renamePageWithLinks(note, pageId, title)` | Takes the note; renames through `changeNote(note, …)`, in front or not |
| `renamelinks.ts` `diskEdits` | Failure is not "no links": asks *Links could not be checked. Rename anyway?* |
| `renamelinks.ts` `moveWithLinks` | Returns `Promise<boolean>`; `explorercut.ts` clears the cut only on `true` |
| `settings.ts` `changeSettings` | An answer older than the last one asked for is dropped (a counter) |
| `appevents.ts` | One timer for each note (`Map<Session, …>`) |
| `windowChrome.control("close")` | Sends `refreshTitle()` first, on every press, before `if (closing) return`: the shell closes a window it has not heard from for 3 s |

**Proof.** With a request held open by the test: rename during a save, one file
with the new words; save during a draft write, no draft left; close tab B while
A's guard is up, and A closes; drafts refused at quitting, one question for each
unsaved note.

## c. One encoding module (P4)

**`src/shared/encode.ts`** (new, imports nothing)

```ts
export function escapeHtml(text: string): string;      // & < > "   element text and attributes
export function escapeXml(text: string): string;       // the same, without what XML 1.0 cannot hold
export function decodeEntities(text: string): string;  // named, decimal, hex; out of range stays as written
export function cssString(text: string): string;       // quoted; \ " newline and < (as \3c ) escaped
export function escapeRegex(text: string): string;
/** An id read from a file: letters, digits, _ - . : (others become _), 64 at most; "" when there is none. */
export function safeId(value: unknown): string;
```

**Rust:** `native/src/js.rs` (it has the two escapes already) gains
`decode_entities` (from `xml.rs`) and `safe_id`. One case file,
`test/fixtures/encode-cases.json`, is run by both.

- **Deleted for it:** the copies in `htmltext.ts`, `xml.ts`, `richtext.ts`,
  `docx.ts`, `workspaceindex.ts`, `renameplan.ts`, `replaceplan.ts`,
  `replace.ts`, `canvas.ts`, `rack.ts`, `render.ts`, `exportthemes.ts`,
  `links.ts`, `search.ts`; in Rust `escape_xml` (`filetypes.rs`, `wp3.rs`),
  `escape_attr` (`library/replace.rs`), `decode_entities` (`wp3vault.rs`), and
  the second sanitizer, `markdown/rich.rs`: the Markdown reader calls
  `render/sanitize.rs`. `richtext.ts` re-exports `escapeHtml`, so its forty
  importers do not change.
- **Sanitizer**, both languages: attributes are decoded before they are checked
  and escaped when written; text between tags is written with `<` and `>`
  escaped; a `<` with no `>` after it ends the scan for tags (remember "none
  left", do not look again).
- **Ids:** every id goes through `safeId` where a document is read
  (`normalizeDoc` and what it calls, `note/norm.rs`), and so does every field
  that names one (link ends, embeds, `#…` links). The same input gives the same
  id, so references hold without a table. Printing then needs no escape for ids;
  `render.ts` ids are built from them.
- **CSS:** `pageCss`'s runner and `slotContent` use `cssString`; a font or
  colour from a file must match `/^[\w\s,'"#().%-]*$/` or the default is used.
- **Saved HTML** gets `<meta http-equiv="Content-Security-Policy">`:
  `default-src 'none'; img-src data: https: http:; style-src 'unsafe-inline'`.
  The note's JSON is data and not affected. Check a page with
  every block kind in a browser and in WeasyPrint.
- **PDF:** every WeasyPrint recipe gets `--allowed-protocols data,http,https`,
  `tools/pdf/pyproject.toml` asks for a version that has it. Tried with 69.0:
  the linked local file is embedded without it and refused with it. A system
  copy too old for the option fails, and the next recipe is tried.
- **`String.replace` with a person's text** always takes a function,
  `replace(x, () => text)`: `renameplan.ts` (six), `replaceplan.ts:356`,
  `exportthemes.ts:366`, `serialize.ts:482`. `regex-tools` means it.
- **Links already damaged:** `&amp;amp;` in an `href` is read back to one `&amp;`
  when a note is opened.

**Proof.** Both sanitizers over the shared cases: `f(f(x)) == f(x)`, and
tinyhtml5/happy-dom finds no element outside the allowed list. `$&` and `$$` as
a new name. 100 KB of `<a ` visited once. A PDF from the hostile page has no
attachment.

## d. Finish editing, then repaint (P3 makes it, P7 and P8 use it)

Two faults: a repaint removed the field in use, and a repaint between press and
release removed the button being clicked.

**`src/mainview/finishedit.ts`** (new, imports nothing)

```ts
/** Commits the field in use inside `root`, as leaving it would. True when there was one. */
export function finishField(root: HTMLElement): boolean;
/** Runs `repaint` when no mouse button is held (at once, or after the release and its click), once for each key; the field with the focus keeps focus and caret by its id. */
export function afterRelease(key: object, repaint: () => void): void;
```

The pointer tracking moves here from state.ts and waits for the event: the
100 ms poll in `typed()` goes.

| Where | Change |
| --- | --- |
| `state.ts` `typed()` | `afterRelease` for the sidebar |
| `vaultview.ts` | The filter field is built once; typing in it repaints the rows only |
| `kanban.ts` `detailDialog` | `finishField` then `afterRelease`; the unposted comment lives in the dialog's state |
| `exportsettings.ts` | A pending save is flushed before settings are read again |
| Planner | Its chart presses call `finishField` first, its repaints go through `afterRelease`. P2 has its own step inside `bridge.ts`; P7 exposes these two as `api.ui.finishField` and `api.ui.afterRelease`, and swaps it out |

**Proof.** Press on a button, change a field, release: the click arrives, the
change is kept. Three letters in the filter, the same `<input>` element.

## e. Limits (P5 Rust, each owner in the window)

**`native/src/limits.rs`** (new), with today's scattered constants moved in:

| Constant | Value | Used by | When it is hit |
| --- | --- | --- | --- |
| `XML_DEPTH` | 256 | `xml::parse` | Error: *too deeply nested* |
| `PDF_DEPTH` | 100 | `importpdf.rs` | The part is skipped |
| `COLUMNS`, `ROWS` | 100, 2,000 | sheets, and now Word and RTF tables | *“x” has N rows; the first 2,000 were kept* |
| `CELLS` | 200,000 a file | all importers | The same sentence |
| `INFLATED` | 256 MB a file | `zip.rs` | Error: *too big when unpacked* |
| `CHILD` | 90 s, PDF export 120 s | `tools::run` | *… took longer than 120 s and was stopped* |

- `zip::Archive::open(bytes)?.read(name)?` replaces `unzip`: only the part asked
  for is inflated, counted against `INFLATED` as it goes.
- `run`: `timeout` is no longer optional. Its own process group; at the deadline
  SIGTERM, after 2 s SIGKILL to the group; pipes are not waited for longer.
- Recursion counts its depth in a parameter. No stack-size tricks.

**`src/shared/limits.ts`** (new, P5): `REGEX_MS = 250`, `MARKDOWN_DEPTH = 100`
(P1's constant moves here in wave 2, by P4), `COMPARE_STEPS = 60_000_000` (P7).

- `search.ts` `query`: between two texts, past `REGEX_MS` it stops, `truncated`,
  and Find says *The pattern is slow; not everything was searched.*
- `findbar.ts` `findMatches` (P6) does the same for the page, and says so in the
  bar. `limits.ts` is P5's first commit; P6 takes that commit into its branch.
- `diff.ts`: past `COMPARE_STEPS` steps unequal stretches are shown whole, and the view says it compared coarsely.
- Files that could not be read for search are counted in the answer, and Find in
  Notes says *2 notes could not be read* with their names.
- Patterns on disk: ADR-0004 (`fancy-regex` with a step limit takes the place of
  `regress`; look-around and back-references keep working). The search copies what it needs and lets the
  store's lock go before it matches.

**Proof.** The crafted files of the parsers report, small, in the test: a message
and no abort. `(a+)+$` over 1,000 notes while another library request answers.

## f. What the keys reach (P6 makes it, P3 uses it)

**`src/mainview/reach.ts`** (new)

```ts
/** What a key acts on: the page; the note through an editor over it (studio, planner); or neither (a dialog or a view covers it). */
export function keysReach(): "page" | "note" | "nothing";
```

`nothing`: `#modal-root .backdrop`, `body > .graph`, or the body class
`settings-open`, `docs-open` or `view-open`. `note`: `studioOpen()` or
`modeOpen()`.

- index.ts keydown asks once at its top. Undo, redo and save need not `nothing`;
  picks, delete, `blockModKey`, `block.*`, find, heading and rename need `page`.
  All `modeOpen() || studioOpen()` pairs in `KEY_ACTIONS` and the menus go. With
  a dialog open only the dialog's keys work.
- Undo and Redo in the Edit menu are off under `nothing`.
- `splitview.ts` `available()` is `keysReach() === "page"` (P8).
- In Tasks, Ctrl Z presses its own Undo when one is offered (P7, in the view).

**Proof.** One table test: each cover × {Ctrl Z, Delete, Alt Shift ↑, Ctrl W} leaves
the note's revision as it was.

## g. The page without row icons, task 176 (P6)

The handle, the "+" and their column go. Nothing replaces them on the page.

| Need | How it is done |
| --- | --- |
| Add a block | "/" on an empty line, "+ Add a block" at the foot, the Insert menu |
| Block menu | Right-click. Keyboard: the Menu key or Shift F10, on the picked blocks, or at the caret (its text menu has Block › More options…) |
| Pick blocks | Esc, then Shift ↑ ↓. Mouse: a box from blank space, a drag across blocks, Shift-click |
| Move blocks | Alt Shift ↑ ↓, the menu's Move up and Move down, cut and paste (also to another page) |
| Dragging blocks | Goes. Only the handle could start it; a press on a picked block starts a text selection, and should |

- **Screen reader:** each `.blk` is `role="group"`, `tabindex="-1"`,
  `aria-label` from `blockLabel(block)`. Picking puts the focus on the block
  (with Shift ↑ ↓ on the last one reached), so it is read out; after a repaint
  the focus goes back to it. Today it goes to `body`, silently. The picked wash
  needs an edge of 3:1 contrast, as it is now also the focus mark.
- **Menu key:** one `keydown` in `editor.ts` on the document, only when
  `keysReach()` is `page`; it opens the menu at the block or the caret.
- **Margin:** left as right. `--gutter` goes; `.sheet` padding 48 px on paper,
  `clamp(16px, 6cqi, 88px)` when wide, 14 px when narrow; the same in
  `splitview.css`. `.blk` is a plain block with 8 px padding and −8 px margin,
  for the wash.

**Goes.** *editor.ts:* the handle and "+" in `blockShell`, `blockMenuAtHandle`,
`insertMenuAt`, the `typing` class with its `mousemove` listener, `.blk__gutter`
in `blankOfShell` and `sweepable`, Shift-click on the handle; menus and picker
anchor to the block. *dnd.ts, draglife.ts:* the `block` payload, its landing on
the sheet and on a page row. *CSS:* every `.blk__gutter`, `.blk__handle`,
`.blk__add`, `.typing` rule in `index.css`, `shell.css`, `splitview.css`; the
15 unused classes of ux 9 and `--selected`. *findbar.ts:40:* the skip selector.
*Texts:* `keymap.ts` 121-123, `surfacekeys.ts` 52, 122, 126, with them
`docs/SHORTCUTS.md` (`keymap.test.ts` compares the two), `docs/PLUGINS.md` 400,
the in-app pages `mainview/docs/content/` writing 31 and 375, basics 184,
tutorials 28, the comments in `plugins/api.ts` and `blockpicker.ts`.
*Tests:* `editor.menus`, `dnd`, `splitview` 524, `blockpicker` 243, `editor.text`
58, `editor.blockkeys` 172, `findbar` 394: the ones on the handle go, the ones
that used it to reach a menu right-click instead. *e2e:* `rows-writing.ts`
"Row 101" and the two handle-drag scenarios (`audit-editor.ts` 598,
`page-steady.ts` 123) go; `audit-editor.ts` 645 and 899, `rows-explorer.ts` 1816,
`page-steady.ts` 84, `uiaudit.ts` 44 and 133, `uitour.ts` 139 change.

**Proof.** `grep -r "blk__\(gutter\|handle\|add\)" src docs` is empty. By keyboard
alone: pick three blocks, move them, open their menu, delete them, undo. Menu key
in a paragraph, a table and on a picked picture. `#doc` text starts 48 px from
the sheet's edge.

## Local designs worth a word

- **Canvas page** (P6): `watch()` becomes a `ResizeObserver` on the placeholder and
  `#doc`, plus `scroll` (captured) and `afterPaint`; one frame for each event.
  The baseline signature is taken from the first `onChange` after a load.
- **Mermaid** (P6): drawings kept by language, theme and text, 100 at most; a
  queued render checks `view.isConnected` first.
- **Comments margin** (P6): width decided from `offsetWidth`, which the scrollbar
  does not change.
- **Word count and chrome** (P3): kept for each text block with the string it was
  counted from; recounted at the sidebar's pause. `typed()` paints the chrome
  only when the note becomes unsaved, and at the pause.
- **Open menu marker** (P3): `markOpenMenu`'s frame loop becomes a callback from
  dom.ts when the menu closes.
- **Open queue** (P5): emptied only when it held something.

## Packages and waves

```mermaid
flowchart LR
  subgraph W1[Wave 1]
    P1[P1 Markdown reader]
    P2[P2 Planner]
    P5[P5 Back end, importers, search]
    P6[P6 Page editor]
  end
  subgraph W2[Wave 2]
    P3[P3 Window core, saving]
    P4[P4 Encoding, exports, PDF]
  end
  subgraph W3[Wave 3]
    P7[P7 Plugins]
    P8[P8 Graph, studio, bases, explorer]
  end
  P5 -->|"taken"| P3
  P6 -->|"reach.ts, editor.ts"| P3
  P1 -->|"markdown/"| P4
  P5 -->|"native/"| P4
  P4 -->|"encode.ts"| P7
  P3 -->|"finishedit.ts"| P7
  P2 -->|"planner/"| P7
  P3 -->|"finishedit.ts"| P8
  P6 -->|"css"| P8
```

Merge a whole wave before the next starts. If P1 or P2 is late, P3 may start as
soon as P5 and P6 are in. Until P3 is in, a taken name shows the refusal and
nothing is lost.

**Files.** Tests, e2e scenarios and docs go with the file they are about. Nobody
edits `ARCH.md`, `docs/TASKS.md`, `docs/README.md` or `README.md`: say in the final report
which lines change.

| | Owns, in its wave |
| --- | --- |
| P1 | `shared/markdown.ts`, `shared/worklist.ts`, `native/src/markdown/` |
| P2 | `plugins/planner/` |
| P5 | `native/` but `markdown/`, `note/`, `render/`; `desktop/src/`; `shared/types.ts`, `requests.ts`, `wire.ts`, `search.ts`, new `limits.ts`; `mainview/findinnotes.ts`, `replaceacross.ts`, `transport.ts`; `tools/mpp` |
| P6 | `mainview/`: `editor.ts`, `dnd.ts`, `draglife.ts`, `blockpicker.ts`, `mermaidview.ts`, `commentsview.ts`, `markdowninput.ts`, `sublimecode.ts`, `codeeditor.ts`, `findbar.ts`, `reveal.ts`, `canvaspage.ts`, `keymap.ts`, `surfacekeys.ts`, new `reach.ts`, `index.css`, `shell.css`, `splitview.css`, `docs/`; `canvasview/`; `shared/comments.ts`, `clip.ts`, `structurizr.ts`; new `test/helpers/work.ts` |
| P3 | `mainview/`: `state.ts`, `index.ts`, `index.html`, `dom.ts`, `opennote.ts`, `drafts.ts`, `session.ts`, `settings.ts`, `appevents.ts`, `filechange.ts`, `renamelinks.ts`, `vaultfiles.ts`, `explorercut.ts`, new `writenew.ts`, `inturn.ts`, `finishedit.ts`; the `writeNew` callers of section a; `shared/document.ts`, `types.ts`, `requests.ts` |
| P4 | `native/`, `tools/pdf`; `shared/`: new `encode.ts`, `richtext.ts`, `htmltext.ts`, `xml.ts`, `serialize.ts`, `blocks.ts`, `render.ts`, `rack.ts`, `canvas.ts`, `links.ts`, `search.ts`, `import.ts`, `docx.ts`, `export*.ts`, `renameplan.ts`, `replaceplan.ts`, `replace.ts`, `workspaceindex.ts`, `limits.ts`, `markdown.ts` (only to call the module) |
| P7 | `plugins/` with the planner, `mainview/plugins/`, `shared/limits.ts` |
| P8 | `mainview/`: `graphview.ts`, `canvas.ts`, `inspector.ts`, `diagramops.ts`, `baseview.ts`, `kanban.ts`, `vaultview.ts`, `explorertree.ts`, `exportsettings.ts`, `settingsview.ts`, `splitview.ts`, `templategallery.ts`, `pageheader.ts`, all CSS; `shared/bases.ts`, `properties.ts`, `dates.ts`, `kanban.ts` |

A file nobody owns in a wave and that must change: ask, do not take it.

**Findings.** Numbers are the reports' own; `plugins` and `backend` are numbered
here in the order they appear.

| Report | P1 | P2 | P3 | P4 | P5 | P6 | P7 | P8 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| core | | | 1-10, 12 | | | 11 | | |
| editor | | | | 1, 4, 6, 7, Low: Google Docs bold | | 2, 3, 5, 8-10, Low: Join Lines, link dialog, sheet cells, `hasSpans` | | |
| explorer | | | 2, 9: failed link planning, cut files | 3, 4, 9: `C#` | 1, 9: Enter in Find in Notes | 5, 9: slow pattern | | 6-8, 9: gallery |
| visual | | | | 10 | | 1, 9, 13 | | 2-8, 11, 12, 14 |
| formats | 1, 4, 5, 8, 10, 11, 12: ticking | | 9 | 2, 3, 7, 12: `$` | | | | 6 |
| planner | | 1-12, all Low | | | | | | |
| plugins | 10 | | | | | | 1-9, 11, 12 | |
| backend | | | 5, 8 | | 1-4, 6, 7, 9-11 | | | |
| parsers | 1, 2, 5 | | | 3, 9 | 4, 6-8 | | | |
| ux | | | 1, 3, 4: live region | | 4: message | 5, 6, 9: classes, checkbox accent | 2, 8 | 7, 9: "entitys" |

- core 1 is the window's half of section a, backend 1 the back end's.
- plugins: 1 CSV, 2 Compare, 3 Extract matches, 4 tag rename, 5 JSON numbers,
  6 Number headings, 7 Format XML, 8 CRLF, 9 `settings.onChange`, 10 ticking,
  11 small outputs, 12 Enter in Tasks.
- backend: 1 Save As, 2 patterns, 3 shapes export, 4 case rename, 5 second close,
  6 open queue, 7 watcher, 8 draft outlives, 9 export panic, 10 child programs,
  11 second instance.

**Done, for each package.** Its findings have a test seen to fail first; the
proofs of its sections pass; the views it touches have their row in the
frame-count test (ADR-0002, rule 1); `bun run typecheck` prints nothing for
`src/` and `scripts/`, `bun test` and `cargo test --release` pass; its texts and
docs are true. Then code review and QA, before the wave is merged.

## Risks

| Risk | What is done |
| --- | --- |
| `inTurn` inside `inTurn` on one note waits for ever | The rule in section b; in tests, a turn older than 5 s throws with its key |
| The CSP breaks a saved page | Every block kind opened in a browser before merge; the policy is one constant |
| Moving a block by mouse is missed | Cut and paste, keys and menu are in the in-app docs; dragging a picked block could come back without a handle |
| P4 is wide in wave 2 | First commit: `encode.ts` and the sanitizers. The rest is deletion, file by file |
| Old ids changed by `safeId` break a link from another file | Only ids no version of Noter has written are changed |
