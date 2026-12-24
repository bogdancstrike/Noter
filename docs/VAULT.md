# Markdown, vaults and JSON Canvas

A Noter note is one `.noter.html` file. That suits printing and sharing,
but it should never be the only way out. Noter reads and writes
**Markdown** the way Obsidian does, a **folder of Markdown** (an Obsidian
vault, or any part of one), and **JSON Canvas** (`.canvas`, Obsidian's
open format for drawings). It also has a **Files** explorer over a folder
of notes.

## For people using Noter

### Opening

| Command (File menu) | What you get |
| --- | --- |
| File › Open file… (Ctrl O) | Also takes `.md`, `.markdown` and `.canvas` files, and Word, RTF, PDF, CSV and Excel files (see *Opening Word, PDF and spreadsheet files* in the in-app documentation) |
| Open a Markdown file (.md) … | One page, titled after the file |
| Open a folder of Markdown (Obsidian vault) … | One note: the folders become directories and the files become pages |
| Open a JSON Canvas (.canvas) … | One page holding the canvas as a drawing |

You can also drop a `.md` or `.canvas` file (or a `.docx`, `.doc`, `.rtf`, `.pdf`, `.csv` or `.xlsx`) on the window, or open one from
the file manager ("Open with Noter").

What you open arrives as a **new, untitled note**. Saving it makes a
`.noter.html` and leaves the Markdown alone: Noter never writes over a `.md`
or `.canvas` file.

How Markdown is read:

- YAML front matter becomes the page's **properties**. Each is typed by its
  value: `true`/`false` is a checkbox, a number is a number, `2025-03-01` is
  a date, a list (`[a, b]` or `- a` lines) is a list. Anything in quotes stays
  text.
- `[[Page]]`, `[[Page|label]]` and `[[Folder/Page#Heading]]` become links to
  the page with that title, as long as it is part of the same import. A link
  to a note that was not imported stays as `[[Page]]` text, so it is still a
  link when you export again.
- Headings (H4 to H6 become H3), paragraphs, bullet, numbered and task lists
  (nested), tables, quotes, code blocks, `---` and `$$ … $$` (as a `math`
  code block) are all read. So are `**bold**`, `*italic*`, `~~strike~~`,
  `==highlight==`, `` `code` ``, links and `#tags`.
- Callouts (`> [!note] Title`) become quotes, with the title as the
  attribution. `%% comments %%` are dropped.
- Pictures: `![[photo.png]]` and `![](img/photo.png)` are read into the note
  (a note carries its own pictures). Noter looks next to the note, then from
  the vault's top folder, then for a file with that name anywhere in the
  vault, which is how Obsidian finds them. Web pictures (`https://…`) stay
  as links.
- `![[board.canvas]]` becomes a drawing.
- A first `# Heading` that only repeats the file name is dropped, because the
  page already shows its title.

How a folder is read:

- Each folder becomes a **directory** page (of kind *Folder*), with the
  files and folders inside it as its sub-pages. Folders come first, then
  files, both sorted by name, as in Obsidian's file list.
- A folder's own text is its **folder note**: `Projects/Projects.md` inside
  it, or `Projects.md` beside it. If that note has `kind: Project` in its
  front matter, the directory has that kind.
- `.canvas` files become pages with a drawing.
- `.obsidian/`, `.git/` and every other hidden file or folder are skipped. A
  folder with no notes anywhere in it is left out.
- No cap on notes or depth: the whole folder is read, each folder once by
  its real path (a link back up the tree cannot loop). Pictures are embedded
  up to 150 MB in all (12 MB per picture). The message after the import says
  what was not found and which pictures stayed links. A Markdown file that
  cannot be read (no permission, a dangling link) is counted as missing; the
  rest of the folder still comes in.
- The folder walk (the explorer's listing, the picture index, an import) is
  done in Rust (`native/src/walk.rs`): every folder read and its entries
  `stat`ed on every core, each real folder once, names of printable ASCII
  sorted in the app's collator order (`native/src/rpc/collate.rs`).

### Exporting

| Command (File menu) | What it writes |
| --- | --- |
| Export as Markdown vault (folder) … | A folder named after the note (`My Note`, or `My Note 2` if that exists), ready to open as an Obsidian vault |
| Export Markdown (single file) … | One `.md` file with every page as a heading and every picture inline |
| Export JSON Canvas of a drawing … | One drawing as a `.canvas` file |

In a **vault export**:

- A page with sub-pages, and every directory, becomes a folder, with a
  folder note of the same name (`Plans/Plans.md`) holding the page's own
  content. A directory's kind is written in its front matter as `kind:`.
  Empty folder notes are left out.
- Properties are YAML front matter. Links between pages are `[[File name]]`
  (or `[[Folder/File name]]` when two pages share a name).
- Pictures, drawings, sequence diagrams and project plans go into
  `attachments/`. Drawings, sequences and plans are saved as SVG pictures,
  and a plan also gets a table of its tasks.
- Covers become a heading, the subtitle and the fields as a list. Contents
  blocks become a list of links. Timelines become tables.
- Underlines, subscripts and superscripts are written as HTML (`<u>`,
  `<sub>`, `<sup>`), which Obsidian shows. Text colours are left out.

### Part of a note

From a page's menu in the sidebar:

- **Export this page and everything under it …**: as a Markdown folder,
  as one Markdown file, as a note of its own (`.noter.html`, with this page
  at the top), as a PDF or as a Word document.
- **Import here …**: a folder of Markdown (it becomes a directory under the
  page), a Markdown file, another Noter note (all its pages, in their tree)
  or a JSON Canvas. The imported pages go under the page you chose, as one
  step you can undo.

### JSON Canvas

| Canvas | Noter |
| --- | --- |
| text card | a box: the first line is its label, the rest its text |
| file card | a *document* box named after the file |
| link card | a *cloud* box holding the address |
| group | a zone |
| edge | a link, with its sides, arrowheads and label |
| colours `1`–`6` | red, orange, yellow, green, cyan, purple |

Exporting works the other way round. Captions, database tables, racks and
legends go out as text cards holding their words. Lines with a loose end are
left out, because in a canvas a line always joins two cards. Icons, shapes
and line styles are lost.

### The explorer

The sidebar's explorer shows the **vault folder**: `~/Noter` unless you choose
another, such as an Obsidian vault. It lists folders and every
file in them; hidden ones, `node_modules` and Noter's own files in `~/Noter`
are left out. Click a note to open it. The note in front is highlighted.
A file Noter does not read (code, a picture) opens in the desktop's
application for it; a program is never started, its folder is shown instead
(`src/mainview/openany.ts`).

A folder becomes the vault with **File › Open folder…**, `noter <folder>`, or
*Open with › Noter* in the file manager.

The note in front unfolds into its pages right under its row, and notes
open from outside the vault (or not saved yet) are listed at the top under
**Open notes**. One filter box narrows files and pages together.

The header's **+** offers **New note file** (in the folder you last
clicked) and **New folder** beside the kinds of page; its **⋯** has
**Refresh**, **Reveal in file manager** and **Change vault folder**.
Files and folders can be picked with Ctrl- and Shift-click, together with
pages, and moved, copied or deleted (to the Trash) from the selection bar.

Keys: ↑ and ↓ move, → opens a folder, ← closes it, and Enter opens.

### What does not come back

A Markdown round trip keeps the words, structure, links, properties and
pictures. What Markdown cannot hold does not come back:

- A drawing comes back as a **picture**, not an editable drawing. To edit a
  drawing elsewhere, export it as JSON Canvas.
- Plans and sequence diagrams also come back as pictures.
- Table styles, picture sizes and captions, and text colours are lost. A
  list of plain lines comes back as a bullet list.
- An embed goes out as a quote of what it shows, under a link to it, and a
  base as the table of the pages it finds. Both come back as that quote and
  that table.
- A page that only holds other pages comes back as a *Folder* directory.

## For developers

| File | Role |
| --- | --- |
| `src/shared/markdown.ts` | DOM-free Markdown writer (`pageToMarkdown`, `noteToMarkdown`) and reader (`markdownToPages`, `markdownToDoc`, `parseFrontMatter`, `resolveWikiLinks`), plus `freshPages` for moving pages between notes |
| `src/shared/mdinline.ts` | The inline reader (`parseInline`): one pass, with `mdemphasis.ts` (which marks pair), `mdlinks.ts` (`[text](url)`) and `mdscan.ts` (looking ahead) |
| `src/shared/mdtable.ts`, `mdhtml.ts`, `mdpages.ts` | A pipe table's lines; block HTML as blocks; embeds and bases written |
| `native/src/markdown/` | The same reader in Rust, for the index of the notes and folder imports: `page.rs`, `blocks.rs`, and a file for each `md*.ts` of the reader |
| `src/shared/jsoncanvas.ts` | `diagramToCanvas`, `canvasToDiagram`, `canvasJson` |
| `native/src/rpc/wp3vault.rs` | Reading Markdown files, `.canvas` files and folders for opening and import (`markdown_bundle`, `canvas_bundle`, `folder_bundle`) |
| `native/src/rpc/vault.rs` | `listVault`: the explorer's listing and its `stamp` |
| `native/src/rpc/wp3.rs` | `readForImport`, `pickVaultSource`, `exportMarkdown`, `exportCanvas` |
| `native/src/rpc/wp2/vaultops.rs` | `vaultCreate`, `vaultMove`, `vaultRename`, `vaultTrash` |
| `native/src/walk.rs` | The folder walk, on every core |
| `src/mainview/vaultops.ts` | The view's commands: open, drop, export, `exportSubtreeDialog(pageId)`, `importIntoDialog(parentPageId)` |
| `src/mainview/vaultview.ts` | `paintVault(host)`, the explorer: vault folders › notes › pages (styles in `vault.css`) |

**RPC** (`AppRPC` in `types.ts`):

- `pickVaultSource({kind})`
- `readForImport({path})`
- `exportMarkdown({doc, mode: "vault" | "file", directory?, filename?})`
- `exportCanvas({doc, blockId?, directory?, filename?})`
- `listVault({path?, stamp?})`: the listing with its `stamp`; asked with the
  stamp of the listing the view shows, an unchanged vault answers
  `unchanged` and no tree (a big vault's listing is megabytes)
- `vaultCreate({folder, kind, name})`

Opening needs no request of its own. `read_any` (`native/src/rpc/files.rs`)
reads a `.md` file, a `.canvas` file or a folder as a vault source, and returns
it with no path, so `file.open(path)` works for all three.
`AppSettings.vaultFolder` (default `~/Noter`, normalised in `files.ts`) is
the explorer's folder.

**Links are read in two passes.** `parseInline` turns `[[Target|alias]]`
into `<a href="#wiki:Target">alias</a>`; the sanitizer keeps it, because it
keeps `#` links. When every page of an import exists, `resolveWikiLinks`
does one of two things with each such link:

- It rewrites the link to `<a href="#pg…">` (the note's own link format,
  see `links.ts`), matching the title exactly first, then without case.
- If no page has that title, it writes `[[Target]]` back as text.

The writer emits `[[…]]` text unescaped, so an unresolved link stays a link
in the vault.

**Emphasis** pairs as in CommonMark, from the inside out (`***x***`,
`**a *b***`), with one freedom: punctuation beside a mark does not stop it, so
`**Note:**text` is bold. The time follows the length of the text, whatever is
in it, and nesting stops at 100 links or marks: deeper ones stay as typed.
`mdreader.test.ts` holds both.

**Both readers give the same.** `native/tests/markdown/cases.json` is run by
`mdreader.test.ts` and by `native/src/markdown/tests.rs`. A change to one
reader is made in the other, with a case there.

**Escaping.** `escapeMd` escapes inline syntax in text: backslash, backtick, `*`, `[`, `]`, `<`,
doubled `~~` and `==`, an `_` that is not inside a word, a `#` that would
start a tag, `%%` and `$`. `escapeLineStart` escapes what would start a
block at the beginning of a line (a heading, a list, a quote, a rule, the line
under a table's head). The reader understands every backslash
escape of ASCII punctuation. The round-trip tests in `markdown.test.ts` hold
the supported subset to `md → note → md` with no changes. A new construct
needs a case there.

**A new block kind** shows up in Markdown as an `> [!info] Kind: summary`
callout until `blockToMarkdown` learns it.
