# Search

Noter has two kinds of search, modelled on IntelliJ: the **Find bar** for
the page in front (Ctrl F), and **Find in Notes** for everything else
(Ctrl Shift F).

## The Find bar (Ctrl F)

The bar opens across the top of the document area. If you have words
selected, they become the query.

| Key | Does |
| --- | --- |
| Enter, F3, ↓ button | Next match |
| Shift Enter, Shift F3, ↑ button | Previous match |
| Alt C | Match case |
| Alt W | Whole words only |
| Alt X | Regular expression (JavaScript syntax) |
| Ctrl R (Ctrl H opens the bar with it) | Show or hide the Replace row |
| Enter in Replace | Replace the current match and go to the next one |
| Ctrl Alt Enter in Replace | Replace every match on the page |
| Escape | Close the bar. The caret lands on the current match |

The counter shows "3 of 12". If the pattern is not valid, it shows "Bad
pattern" and the reason appears as a tooltip. Every match on the page is
highlighted, and the current one stands out. The search runs again as you
edit the page, so the count stays right.

Search covers what the page shows: the title, text, lists, tables, quotes,
code blocks, and the words drawn in timelines and other blocks. Diagram
drawings (SVG) are not searched by the bar. Use Find in Notes for those.
All of a code block is searched, also the lines scrolled out of it; going
to a match scrolls the block to it.

A search takes at most a quarter of a second. A regular expression that is
slower than that stops, and the bar says *The pattern is slow; not everything
was searched.* **Replace all** is then refused.

**Replacing** changes the note, not just what the screen shows. Each
replacement is one undo step, and **Replace all** is one undo step for the
whole page. Only the text is changed, never the formatting: replacing `b`
will not break bold. A match that runs across formatting (`wor`**`ld`**) is
still found and replaced, and the formatting tags stay in place. You can
replace in page titles, paragraphs, headings, quotes and their citations,
list items, table cells, and code blocks. Matches inside diagrams, plans,
timelines and embeds are found but skipped, because those have editors of
their own.

When Regex is on, the replacement can use `$1`…`$99`, `$<name>`, `$&` (the
whole match) and `$$` (a dollar sign). When Regex is off, the replacement is
used exactly as typed.

## Find in Notes (Ctrl Shift F)

This is a large dialog with the following parts:

- **Query** with the same three toggles (Alt C / Alt W / Alt X).
- **Scope**, which is remembered. Use ← / → to move between scopes.
  - *Everywhere* (default): open notes, plus every note saved under `~/Noter`
    (up to 5 folders deep) and every note on the recent list.
  - *Open notes*: every tab.
  - *This note*: every page of the note in front.
  - *This project*: the current page's top-level page, and everything under it.
  - *This module*: the current page's ancestor at the second level, and
    everything under it. Greyed out on a top-level page.
  - *This directory*: the nearest directory (the page itself, or the
    directory above it) and everything under it. Greyed out when there is none.
  - *This page*.
  - *Folder*: the notes saved in a folder and below it: the vault folder,
    or one typed or picked with **Choose…**.
  - *These items*: offered when the dialog is opened from the explorer's
    **Find in these…** / **Replace in these…** (right-click, or the
    selection's menu) on folders, notes, pages and directories. Saved notes
    are narrowed in the Rust core with `scope_pages`.
- **File mask**: comma-separated globs. A leading `-` or `!` excludes, for
  example `*.noter.html, -*/archive/*`.
  - A pattern without `/` matches the file name. A pattern with `/` matches
    the path from any folder boundary. A trailing `/` means everything under
    that folder.
  - `*`, `**`, `?`, `[abc]`, `[!abc]` and `{a,b}` work. Case is ignored.
  - An open note that has never been saved is matched by its title.
- **Results**: grouped by note. Inside each note they are grouped by page,
  shown as project › module › page. Each line shows what kind of text it is
  (Text, Table, Diagram…), a snippet with the match marked, and how many
  times it matches.
  - ↑ / ↓ / Page Up / Page Down move through the list.
  - **Enter** or a click opens the result: the note (opened from disk if
    needed), the page, the block flashed, and the match selected.
  - **Ctrl Enter** or Ctrl click opens the result and keeps the dialog open.
  - After you jump to a result, F3 keeps going through that page with the
    same query.
- **Replace** (Ctrl Shift H opens the dialog with it shown; the ⇄ button
  shows or hides it): the replacement, **Preserve case** (Alt P) and
  **Include link targets** (Alt L), and **Replace…** (or Enter), which opens
  the preview described below. The button states the count ("Replace 12 in
  3 notes…") and is off until there are matches.
- Scopes that don't apply to the page in front (no project, module or
  directory around it) are greyed out with a tooltip saying why, and This
  note is searched instead.

The status line shows the number of matches and notes, how many saved notes
were searched, and how long it took. Screen readers hear the same summary
through a live region. Results are capped at 1000 lines, but every match is
still counted.

## Replace across notes

Sublime's Find in Files replace, with a preview:

1. **Plan.** Every match in scope is planned with
   `shared/replaceplan.ts`: open notes here in the view, from their live
   documents; saved notes that are not open by the Rust core
   (`planReplaceInFiles`, open notes' paths excluded). Fields are what the
   Find bar replaces in (titles, text, headings, quotes, list items, table
   cells, code); diagrams, plans and timelines keep their words. Rich text is
   read as the screen shows it, so tags and attributes are never touched; a
   Markdown file is changed in its raw text.
2. **Preview.** A dialog lists every change by note › page: the line, the
   old words struck through and the new ones beside them. Each change, page
   and note has a box, all ticked; the heading counts what will change
   ("42 replacements in 7 notes"). A double-click on a change in an open
   note reveals it.
3. **Apply.** The ticked matches become field changes (`{ loc, before,
   after }`). An open note gets them through the editor, as one undo step,
   only if every field still reads what the preview read. Files go to
   `replaceInFiles({ edits })`: a file whose modification time changed
   since the preview, or whose fields no longer match, is refused; the rest
   are backed up to `~/.cache/noter/replace-undo/<timestamp>/` (with a
   `manifest.json`), then written atomically (a flushed temporary file
   renamed over the note). The newest 30 batches are kept.
4. **Undo.** The toast "Replaced 42 in 7 notes · Undo", or **Edit › Undo
   last replace across notes** (also in the command palette, with
   "Replace across notes…"). Open notes go back through their history (a
   plain undo when nothing was typed since, otherwise the changed fields are
   put back where they still read as replaced); files are restored from
   their backups by `undoReplace({ id })`, each only if it is unchanged since
   the replace. After a restart, the undo offers the newest batch of files.

Options:

- **Regex** replacements use `$1`…`$99`, `$<name>`, `$&` and `$$`.
- **Preserve case**: the replacement takes the shape of the match:
  "service" → "api", "SERVICE" → "API", "Service" → "Api"; a match of
  mixed case gets the replacement as typed.
- **Include link targets** (off by default): also replace in what links
  point at: the target of `[[Target|alias]]` (the alias is words and is
  always replaced), a link's `href` (decoded, so `#wiki:Old%20name`
  matches "Old name"), a Markdown destination, an autolink or a bare web
  address. Off, these are never changed, so a replace cannot break a link.

## Rename with links

Renaming a page (double-click or F2 in the explorer, or the page menu's
Rename) first plans the link edits with `shared/renameplan.ts`
`planPageRename`: open notes in the view, saved notes in Bun
(`planRenameInFiles`), where only notes the workspace index says link to
the page (`occurrences`), or that have `[[` and the title in their words,
are read. When any link would change, a dialog says "Rename “Old” to
“New”? 12 links in 4 notes point to it." with **Update links** (default),
**Rename only** and **Cancel**, and the list folded below.

- Rewritten: `[[Old]]` → `[[New]]`; `[[Old|alias]]` keeps its alias;
  `[[Old#Heading]]`; `[[Note#Old]]` (Note being the page's note); pending
  `#wiki:` links. In another note, `[[Old]]` is left alone when that note
  has a page called Old of its own.
- Links by id (`#pg…`, `file:…#pg…`) need no change; their label is
  updated when it read the old title exactly (`@Old` for a mention).

Renaming or moving a file or folder in the explorer (rename, drag and
drop, Move to…) does the same with `planFileMoves`: `file:` links,
relative links (`../a/x.md`, Markdown `[label](x.md)`) and absolute paths
to what moved are pointed at its new place; a moved note's own relative
links are re-anchored from its new folder; a renamed file's
`[[OldName…]]` becomes `[[NewName…]]`. The edits are planned against the
name the vault will give it; the move happens first, then the edits apply.

Updates go through the same apply as Replace across notes, so they are
checked, atomic, backed up, and undone by the same Undo.

### Patterns

A regular expression is JavaScript's (the `u` flag), in the window and on
disk. The back end reads it in `native/src/pattern/`:

- Most patterns run in an engine whose time grows with the text and nothing
  else, so they cannot hang.
- **Look-around** (`(?=…)`, `(?!…)`, `(?<=…)`, `(?<!…)`) and
  **back-references** (`\1`, `\k<name>`) need an engine that tries again. It
  counts its steps and gives up at a limit (`native/src/limits.rs`), and the
  search has a time limit for each note and for all of them.

What a search left out is said under its count, with the names:

- *The pattern is slow; 2 notes were not searched to the end: a.md, b.md.*
  Replace across notes leaves such a note as it is, and says so in the preview.
- *The pattern is slow; not everything was searched.* The open notes are
  searched in the window, which stops 250 ms after it began
  (`src/shared/limits.ts`), between two pieces of text.
- *1 note could not be read: a.md.* The file may not be read, or is no note.

`test/fixtures/pattern-cases.json` holds patterns with what JavaScript finds;
the window's matcher and the back end's both run it. Two differences are known,
both in patterns that look back at a group:

| Pattern | In the page | Across notes |
| --- | --- | --- |
| A back-reference inside a repeated group's pattern, to a group the last round skipped: `(?:(a)\|b)*\1` | The group is empty again in each round | The group keeps what an earlier round found |
| A back-reference inside a look-behind, to a group of the same look-behind: `(?<=(\w)\1)x` | The look-behind is read from right to left, so `\1` comes before its group and is empty | Read from left to right: a doubled character |

A pattern with half of a surrogate pair (`\uD83D`) cannot be searched for
across notes; the dialog says so.

## How the index works

The search code lives in `src/shared/search.ts`, which works without a DOM.
The view runs it; the Rust core's port of it (`native/src/rpc/library/`)
gives the same hits, so a query means the same thing everywhere.

1. **Units.** A note is cut into units: a page title, or one piece of text
   in a block (a paragraph, a table cell, a diagram label, a task name).
   Markup is removed. Only fields that hold typed words are read, not ids,
   colours or picture bytes.
2. **Inverted index.** `buildIndex` maps every lower-cased word to the units
   that contain it.
3. **Query.** Each word of the query is looked up in the vocabulary as a
   substring, so `auth` finds `OAuth`. Only units that contain all the words
   go on to the real matcher, which handles case, whole words and regex and
   reports positions for the snippet. A regular expression cannot be
   narrowed by words, so it scans every unit. That is still a scan of plain
   strings that were extracted once.

Indexes are rebuilt only when a note changes:

- **Open notes** are indexed in the view (`mainview/findinnotes.ts`). The
  index is cached per tab and keyed by the session's `revision`, which every
  edit bumps.
- **Notes on disk** are indexed by the Rust core (`native/src/rpc/library/`). The
  index is cached per path and keyed by modification time and size. A repeat
  search reads only a `stat` per file. The open notes' paths are sent as
  `exclude`, so the unsaved version of a note is the one searched. The File
  mask is sent as `mask` and applied to the paths
  (`searchLibrary({ query, options, exclude, limit, mask })`).

Results from open notes appear immediately. Results from disk are merged in
when they arrive. Typing is debounced by 120 ms; Enter does not wait for it, it
searches and opens the first result. An answer for an older query is dropped,
and its search on disk stops at the next note.

### Files

- `src/shared/search.ts`: units, index, matcher (`compilePattern`,
  `compileMatcher`), `query`, snippets, rows, scopes (`scopePageIds`).
- `src/shared/replace.ts`: `compileReplacer`, `replaceInText`,
  `replaceInHtml` (text-only and tag-safe), `replaceInBlock`,
  `replaceInPage`, `replaceInDoc`.
- `src/shared/replaceplan.ts`: replace across notes planned
  (`planDocReplace`, `planMarkdownReplace`, `preserveCase`, `noteEditOf`,
  `applyChanges`), and the RPC's shapes.
- `src/shared/renameplan.ts`: `planPageRename`, `planFileMoves`,
  `planFileMove`.
- `src/shared/glob.ts`: `parseMask`, `compileGlob`, `compileMask`.
- `src/shared/limits.ts`, `native/src/limits.rs`: how long a search may take.
- `native/src/pattern/`: a JavaScript pattern in Rust (`translate.rs`), the
  engine with a step limit (`bounded.rs`).
- `native/src/rpc/library/`: the on-disk library and its cache (`store.rs`),
  search (`search.rs`; it runs over `native/src/searchstore/find.rs`'s
  snapshot, with the library free for other requests), the File mask
  (`mask.rs`), the workspace index (`workspace.rs`).
- `src/mainview/findbar.ts`: the Find bar. It uses the CSS Custom Highlight
  API (`::highlight(noter-find)` and `::highlight(noter-find-current)`).
  Where that API is missing, it selects the current match instead.
- `src/mainview/findinnotes.ts`: the dialog.
- `src/mainview/replaceacross.ts`: the preview, apply and undo.
- `src/mainview/renamelinks.ts`: the rename dialog and its flows.
- `src/mainview/replaceactions.ts`: Find in these… / Replace in these….
- `native/src/rpc/library/replace.rs`: the disk side (plan and apply);
  `native/src/replace.rs` searches the files in scope first, on every core,
  so only those with a match are planned.
- `src/mainview/search.css`: styles for both, using theme variables only.
