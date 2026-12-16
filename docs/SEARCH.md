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
In a code block, the current match is outlined because a text area cannot
be highlighted. Its text is selected when you close the bar.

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
    everything under it. If you are on a top-level page, this is the project.
  - *This page*.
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
- **Replace / Replace all in open notes…**: asks once to confirm, then
  replaces in every open note in scope, with one undo step per note. Notes
  that are only on disk are labelled "Open to replace". Open them (click a
  result) to replace in them.

The status line shows the number of matches and notes, how many saved notes
were searched, and how long it took. Screen readers hear the same summary
through a live region. Results are capped at 1000 lines, but every match is
still counted.

## How the index works

The search code lives in `src/shared/search.ts`, which works without a DOM.
Both the view and the Bun process run it, so a query means the same thing
everywhere.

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
- **Notes on disk** are indexed by the Bun process (`bun/library.ts`). The
  index is cached per path and keyed by modification time and size. A repeat
  search reads only a `stat` per file. The open notes' paths are sent as
  `exclude`, so the unsaved version of a note is the one searched. The File
  mask is sent as `mask` and applied to the paths
  (`searchLibrary({ query, options, exclude, limit, mask })`).

Results from open notes appear immediately. Results from disk are merged in
when they arrive. Typing is debounced by 120 ms, and an answer for an older
query is dropped.

### Files

- `src/shared/search.ts`: units, index, matcher (`compilePattern`,
  `compileMatcher`), `query`, snippets, rows, scopes (`scopePageIds`).
- `src/shared/replace.ts`: `compileReplacer`, `replaceInText`,
  `replaceInHtml` (text-only and tag-safe), `replaceInBlock`,
  `replaceInPage`, `replaceInDoc`.
- `src/shared/glob.ts`: `parseMask`, `compileGlob`, `compileMask`.
- `src/bun/library.ts`: the on-disk library and its cache.
- `src/mainview/findbar.ts`: the Find bar. It uses the CSS Custom Highlight
  API (`::highlight(noter-find)` and `::highlight(noter-find-current)`).
  Where that API is missing, it selects the current match instead.
- `src/mainview/findinnotes.ts`: the dialog.
- `src/mainview/search.css`: styles for both, using theme variables only.
