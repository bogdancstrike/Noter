# Glossary

The words Noter's code and docs use for its own ideas. Where each lives is in [ARCH.md](ARCH.md).

**Note**: a document with pages, saved as one file (`.noter.html`). _Avoid_: document, for the file.

**Open note**: a note in a tab, with its unsaved changes, undo history and saving (`opennote.ts`). The one being edited is the note _in front_.

**Unsaved**: no file holds the note as it is now. A note whose file went to the Trash is unsaved whatever is undone.

**Stamp**: a few characters that name a file's content: the same content, the same stamp (`filewrite.rs`). An open note keeps the one its file had when it was read or saved, so a save can tell that another program wrote the file.

**Task**: a to-do, a board's card with a deadline, or any card of the note "Tasks" (`worklist.ts`). Its stage is to do, in progress or done: a card's by its column (first, between, last), a to-do's by its tick. _Avoid_: task, for a row of a project plan where both could be meant.

**Database**: a base over every page of the vault, opened from the View menu and kept by the Database plugin (`plugins/database`). As a block of a note it is a base with the scope "every page of the vault". _Avoid_: database, for a base of one note.

**Draft**: the copy of an unsaved note kept in `~/Noter/drafts`, brought back at the next start.

**Spell**: one stretch of typing or dragging in a control bound to the note, from the first change to leaving it. One spell is one undo step (`spell.ts`).

**Vault**: the folder the explorer shows. **Vault files** are its files and folders, and what is done with them (`vaultfiles.ts`).

**Row**: one visible line of the explorer: a folder, a file, a page or a heading (`explorertree.ts`).

**Landing**: where a dragged row would go if let go now, shown by the preview (`treemoves.ts`).

**Request**: one thing the window asks of the back end. Its **window's part** (drawing a page, reading a note) is in `shared/requests.ts`; what crosses is in `shared/wire.ts`.

**Case**: one scenario of requests with the answers they must give (`native/tests/cases`). To **bless** is to take this run's answers as the right ones, for review.
