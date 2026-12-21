# Every shortcut, and its button

The rule (the user's words): *"Every shortcut should be a physical button
too somewhere."* Nobody has to know a key: whatever a key does is also a
visible menu entry, toolbar button or right-click entry, and that control
shows the key beside it (a menu entry's shortcut column, or a tooltip
such as "Next match (Enter, F3)").

How it is kept true:

- **App-wide commands** live in `src/mainview/keymap.ts` (`KEY_COMMANDS`).
  Each declares its `button`: where the same command is a control. The
  control reads the key from the keymap (`keyLabel(id)` for a menu
  entry, `withKey(label, id)` for a tooltip), so a rebound key shows the
  new key everywhere.
- **Keys of one surface** (the planner, the diagram studio, the
  explorer, code blocks, boards, the graph…) live in
  `src/mainview/surfacekeys.ts`, each with its `button`, or an `exempt`
  reason. The F1 sheet and the in-app documentation (Keyboard shortcuts ›
  Every shortcut, with a *Button or menu* column) are drawn from the
  same two lists.
- `src/mainview/keymap.test.ts` fails when a keymap command has no
  `button`, when no source file shows a command's key through
  `keyLabel`/`withKey`/a find-bar button, when a surface key has neither
  a button nor a reason, when a code-block key is missing from the
  Selection menu's list, or when this file misses a command id or a
  surface heading.

**Exempt** keys need no button because they move the caret or the
keyboard focus (arrows, `Home`, `End`, `Tab`, `F6`), answer the field or
dialog in front (`Enter`, `Esc`), are the keyboard's right-click (Menu
key, `⇧ F10`), or are a mouse gesture to begin with (drag, Ctrl click).

On a Mac, read `Cmd` for `Ctrl`. Keys rebound in Settings › Keyboard show
their new key in the same places.

## App-wide commands (keymap.ts)

### Anywhere

| Key | Command | Does | Button or menu entry |
| --- | --- | --- | --- |
| `Ctrl ⇧ P` | `palette` | Command palette | View › Command palette |
| `Ctrl P` | `go.page` | Go to a page | View › Go to › Page… |
| `Ctrl R` | `go.heading` | Go to a heading on this page | View › Go to › Heading on this page… |
| `Ctrl Alt P` | `go.file` | Open a file from the vault | View › Go to › File in the vault… |
| `Ctrl ,` | `settings` | Settings | Settings in the menu bar (and the compact Menu) |
| `F1` | `shortcuts` | Keyboard shortcuts | View › Keyboard shortcuts |
| `⇧ F1` | `docs.open` | Documentation | Documentation in the menu bar (and the compact Menu) |
| `Ctrl \` | `sidebar` | Show or hide the sidebar | View › Show or hide the sidebar; the sidebar's hide button; the show-sidebar button |
| `Ctrl G` | `graph` | Graph view | View › Graph view |
| `Ctrl ⇧ G` | `graph.local` | This page's local graph | View › Local graph |
| `Ctrl +` | `zoom.in` | Bigger interface | View › Interface size › Bigger |
| `Ctrl −` | `zoom.out` | Smaller interface | View › Interface size › Smaller |
| `Ctrl 0` | `zoom.reset` | Interface at 100% | View › Interface size › 100% |

### Notes

| Key | Command | Does | Button or menu entry |
| --- | --- | --- | --- |
| `Ctrl N` | `note.new` | New note | File › New note |
| `Ctrl ⇧ T` | `note.template` | New note from a template | File › New note from a template… |
| `Ctrl Alt N` | `note.add` | Add to this note: page, directory, canvas, plan, daily note | File › New › Page or directory in this note… |
| `Ctrl Alt D` | `note.daily` | Today's daily note | File › New › Today's daily note |
| `Ctrl ⇧ N` | `plan.new` | New project plan | File › New › Project plan; Project › New project plan |
| `Ctrl O` | `note.open` | Open a file | File › Open file… |
| `Ctrl S` | `note.save` | Save | File › Save; a tab's right-click menu › Save |
| `Ctrl ⇧ S` | `note.saveAs` | Save as | File › Save as… |
| `Ctrl W` | `note.close` | Close the note | File › Close note; a tab's right-click menu › Close |
| `F2` | `note.rename` | Rename the note | File › This note › Rename…; the note's title in the title bar |
| `Ctrl Tab` | `tabs.next` | Next note | View › Next note (with two or more notes open) |
| `Ctrl ⇧ Tab` | `tabs.previous` | Previous note | View › Previous note (with two or more notes open) |
| `Ctrl Z` | `undo` | Undo | Edit › Undo |
| `Ctrl ⇧ Z` | `redo` | Redo | Edit › Redo |

### Find

| Key | Command | Does | Button or menu entry |
| --- | --- | --- | --- |
| `Ctrl F` | `find` | Find on this page | Edit › Find on this page |
| `Ctrl H` | `replace` | Replace on this page | Edit › Replace on this page; the find bar's ⇄ button |
| `F3` | `find.next` | Next match | The find bar's ↓ button |
| `⇧ F3` | `find.previous` | Previous match | The find bar's ↑ button |
| `Ctrl ⇧ F` | `find.notes` | Find in notes | Edit › Find in notes… |
| `Ctrl ⇧ H` | `replace.notes` | Replace across notes | Edit › Replace across notes… |
| `Alt C` | `findbar.case` | Find bar: match case | The find bar's Cc button |
| `Alt W` | `findbar.words` | Find bar: whole words | The find bar's W button |
| `Alt X` | `findbar.regex` | Find bar: regular expression | The find bar's .* button |
| `Enter` | `findbar.next` | Find bar: next match | The find bar's ↓ button |
| `⇧ Enter` | `findbar.previous` | Find bar: previous match | The find bar's ↑ button |
| `Ctrl Alt Enter` | `findbar.replaceAll` | Find bar: replace all | The find bar's Replace all button |
| `Esc` | `findbar.close` | Find bar: close | The find bar's × button |

### Panes and comments

| Key | Command | Does | Button or menu entry |
| --- | --- | --- | --- |
| `Ctrl Alt \` | `split.right` | Split view: the page again, on the right | View › Split view › Split right |
| `Ctrl Alt W` | `pane.close` | Close the active pane | View › Split view › Close pane |
| `Ctrl Alt →` | `pane.next` | Next pane | View › Split view › Next pane |
| `Ctrl Alt ←` | `pane.previous` | Previous pane | View › Split view › Previous pane |
| `Ctrl Alt M` | `comments.add` | Add a comment on the selection | The selection toolbar's comment button; right-click on selected words › Add comment |
| `Ctrl Alt ↓` | `comments.next` | Next comment | View › Comments › Next comment |
| `Ctrl Alt ↑` | `comments.previous` | Previous comment | View › Comments › Previous comment |

### Text

| Key | Command | Does | Button or menu entry |
| --- | --- | --- | --- |
| `Ctrl B` | `text.bold` | Bold | The selection toolbar's B; right-click on selected words › Bold |
| `Ctrl I` | `text.italic` | Italic | The selection toolbar's I; right-click on selected words › Italic |
| `Ctrl U` | `text.underline` | Underline | The selection toolbar's U; right-click on selected words › Format › Underline |
| `Ctrl C` | `edit.copy` | Copy (the words, or the block) | Edit › Copy block (Copy in the diagram studio); right-click › Copy |
| `Ctrl X` | `edit.cut` | Cut (the words, or the block) | Edit › Cut block (Cut in the diagram studio); right-click › Cut |
| `Ctrl V` | `edit.paste` | Paste | Edit › Paste block (Paste in the diagram studio); right-click › Paste |
| `Ctrl D` | `edit.duplicate` | Duplicate the block | Edit › Duplicate block (Duplicate in the diagram studio) |
| `Ctrl A` | `edit.selectAll` | Select all, then every block | Right-click on the page › Select every block; Edit › Select all in the diagram studio |
| `Alt ⇧ ↑` | `block.up` | Move the block (or the picked blocks) up | Edit › Move block up; the block's handle menu › Move up |
| `Alt ⇧ ↓` | `block.down` | Move the block (or the picked blocks) down | Edit › Move block down; the block's handle menu › Move down |
| `Ctrl ⇧ Backspace` | `block.delete` | Delete the block (or the picked blocks) | Edit › Delete block; the block's handle menu › Delete |

## Keys of one surface (surfacekeys.ts)

### Getting about

| Key | Does | Button or menu entry |
| --- | --- | --- |
| `?` | Keyboard shortcuts (outside a text field) | View › Keyboard shortcuts |
| `Ctrl 1 … 9` | Jump to a note by number | View › the numbered notes (two or more open); the tabs |
| `F6` | Between the page and its comments | *Exempt:* Moves the keyboard focus or the pick; with a mouse, click where you want to be |
| `Drag a page or tab onto the page` | Split view: drop on an edge, the centre, or a layout at the top | View › Split view › Split view… |
| `Ctrl hover` | Preview a link: a page link, @mention or backlink (Esc closes) | *Exempt:* A mouse gesture already |
| `/ on an empty line` | Pick a block to put there | The + beside a block; Insert; right-click the page |
| `Alt ⇧ ← → ↑ ↓ (page tree)` | Outdent, indent, move a page (past the first or last sub-page: out of its parent) | Right-click a page › Move |
| `↓, Enter or Space on a menu button` | Open its menu; the arrows move, Esc closes | *Exempt:* Opens a menu from the keyboard; a click opens it |

### Explorer

| Key | Does | Button or menu entry |
| --- | --- | --- |
| `Enter / Space` | Open the page or note | *Exempt:* A click on the row opens it |
| `F2` | Rename the page, note or folder in place | Right-click a row › Rename |
| `Insert / ⇧ Insert` | A page right after the page (Shift: inside it), named in place | The row's + › New page; New inside |
| `Del` | Delete the page (the picked pages, when several are) | Right-click a row › Delete…; the selection bar's delete button |
| `Ctrl A` | Pick every page shown | The selection bar's Select every page (after the Select several button) |
| `Ctrl X` | Cut the row (the picked rows) to move it | Right-click a row › Cut (a page: Move and copy › Cut) |
| `Ctrl V` | Move what was cut here: into a directory or folder, after a page, to the note's top level on its row | Right-click a row › Paste here; the note's row › Paste at the top level |
| `Ctrl Z (on a file row)` | Undo the last move or rename of files | The Undo button on the move's toast |
| `Esc` | Drop the pick, or forget what was cut | The selection bar's Done (×) |
| `Menu key / ⇧ F10` | The row's menu | *Exempt:* The keyboard's right-click; with a mouse, right-click |
| `↑ ↓ ← → Home End` | Move about the tree, fold and unfold | *Exempt:* Moves the keyboard focus or the pick; with a mouse, click where you want to be |

### Markdown

| Key | Does | Button or menu entry |
| --- | --- | --- |
| `# / ## / ### then space` | Heading 1, 2, 3 (in a heading: change its level) | Right-click the text › Turn into › Heading; Insert › Heading |
| `- / 1. / [ ] / > then space` | Bulleted, numbered or to-do list, quote | Right-click the text › Turn into; Insert |
| `` ``` or ```lang, then Enter `` | Code block (```mermaid, ```plantuml or ```c4 draws a diagram) | Insert › Code; right-click the text › Turn into › Code |
| `--- / \| a \| b \|, then Enter` | Divider, or a table with that header | Insert › Divider, Table |
| `` **b** *i* `c` ~~s~~ ==h== `` | Bold, italic, code, strike, highlight | The selection toolbar (B, I, S, <>, highlight) |
| `[text](https://…)` | A link | The selection toolbar's link button; right-click › Format › Link to a web address… |
| `Ctrl Z right after` | Back to the typed characters | Edit › Undo |
| `Backspace at the start` | A heading, quote or list item back to text | Right-click the text › Turn into › Text |
| `Ctrl ⇧ V` | Paste as plain text | Right-click the text › Paste as plain text |

### Code blocks

| Key | Does | Button or menu entry |
| --- | --- | --- |
| `Ctrl D` | Select the next occurrence | The code block's Selection menu (the button in its head) |
| `Alt F3` | Select every occurrence | The code block's Selection menu |
| `Ctrl ⇧ L` | A caret on every selected line | The code block's Selection menu |
| `Ctrl Alt ↑ / Ctrl Alt ↓` | Add a caret above, below | The code block's Selection menu |
| `Ctrl L` | Select the line | The code block's Selection menu |
| `Ctrl /` | Comment or uncomment | The code block's Selection menu |
| `Ctrl ⇧ ↑ / Ctrl ⇧ ↓` | Move the line up, down | The code block's Selection menu |
| `Ctrl ⇧ D` | Copy the line down | The code block's Selection menu |
| `Ctrl ⇧ K` | Delete the line | The code block's Selection menu |
| `Ctrl ] / Ctrl [` | Indent, outdent | The code block's Selection menu |
| `F9 / Ctrl F9` | Sort lines (case sensitive with Mod) | Edit › Sort Lines |
| `Ctrl K Ctrl U / Ctrl K Ctrl L` | Upper case, lower case | Edit › Convert Case |
| `Ctrl J` | Join lines | Edit › Line › Join Lines |
| `Ctrl Enter / Ctrl ⇧ Enter` | Insert a line after, before | Edit › Text |
| `Ctrl T` | Transpose | Edit › Text › Transpose |
| `Ctrl K Ctrl K / Ctrl K Ctrl Backspace` | Delete to the end, to the beginning of the line | Edit › Text |
| `Ctrl ⇧ /` | Toggle a block comment | Edit › Comment |
| `Ctrl ⇧ V` | Paste and indent | Edit › Paste and Indent |
| `Ctrl U / Ctrl ⇧ U` | Soft undo, soft redo (the selection) | Edit › Undo Selection |
| `Alt . / Ctrl ⇧ A / Alt ⇧ W` | Close tag, expand to tag, wrap with tag | Edit › Tag |
| `Ctrl K Ctrl Space / Ctrl K Ctrl A / Ctrl K Ctrl W` | Set mark, select to mark, delete to mark | Edit › Mark |
| `Ctrl ⇧ [ / Ctrl ⇧ ] / Ctrl K Ctrl 1…5 / Ctrl K Ctrl J` | Fold, unfold, fold a level, unfold all | Edit › Code Folding |
| `Alt Q` | Wrap the paragraph at 80 | Edit › Wrap |
| `Ctrl Space` | Show completions (words in the block) | Edit › Show Completions |
| `Tab / ⇧ Tab` | Indent, outdent (or insert an indent) | *Exempt:* Typing in the code; the Selection menu has Indent and Outdent |
| `Esc` | Back to one caret | *Exempt:* A click puts one caret |
| `Alt drag` | A rectangular selection | *Exempt:* A mouse gesture already |

### Planner: tasks

| Key | Does | Button or menu entry |
| --- | --- | --- |
| `Insert` | New task below the picked one | The planner toolbar's Add task; right-click a task › Insert task below |
| `⇧ Insert` | New milestone below the picked one | The planner toolbar's Milestone; right-click a task › Insert other › Milestone below |
| `Del / Backspace` | Delete the picked tasks (with their subtasks), or the picked link | The planner toolbar's Delete; right-click a task › Delete; right-click a link › Remove dependency |
| `F2, Enter, or just type` | Edit the picked task's name | Right-click a task › Rename; double-click the cell |
| `↑ / ↓` | Pick the task above or below | *Exempt:* Moves the keyboard focus or the pick; with a mouse, click where you want to be |
| `⇧ ↑ / ⇧ ↓` | Extend the pick | *Exempt:* Shift+click picks a run |
| `Home / End` | Pick the first or last task | *Exempt:* Moves the keyboard focus or the pick; with a mouse, click where you want to be |
| `Ctrl click / ⇧ click` | Add a task to the pick, or pick a run | *Exempt:* A mouse gesture already |
| `Ctrl A` | Pick every task on show | Right-click the chart's empty space › Select every task |
| `Ctrl D` | Duplicate the picked tasks, subtasks and all | Right-click a task › Duplicate |
| `Ctrl C / Ctrl X / Ctrl V` | Copy, cut, paste tasks after the pick | Right-click a task › Copy, Cut, Paste after it |
| `Menu key / ⇧ F10` | The picked task's menu | *Exempt:* The keyboard's right-click; with a mouse, right-click |
| `Esc` | Disarm Split, drop the pick, then close the planner | The planner toolbar's Done |

### Planner: outline

| Key | Does | Button or menu entry |
| --- | --- | --- |
| `Alt ⇧ → / Alt ⇧ ←` | Indent, outdent | The planner toolbar's Indent and Outdent; right-click a task › Indent, Outdent |
| `Alt ⇧ ↑ / Alt ⇧ ↓` | Move among its siblings, subtasks and all | The planner toolbar's Move up and Move down; right-click a task › Move up, Move down |
| `Alt → / Alt ←` | Unfold, fold the picked summary | The fold arrow on a summary task's row |
| `Alt ⇧ −` | Fold the picked summaries | Right-click a task › Outline › Fold selected |
| `Alt ⇧ +` | Unfold the picked summaries, all levels | Right-click a task › Outline › Unfold selected |
| `Alt ⇧ *` | Unfold everything | Right-click a task › Outline › Unfold all |
| `Drag a row` | Move it before or after a task, or onto one to put it inside | *Exempt:* A mouse gesture already |
| `Pick rows, then drag` | Move them together, in order; Esc gives up | *Exempt:* A mouse gesture already |

### Planner: links

| Key | Does | Button or menu entry |
| --- | --- | --- |
| `Ctrl F2` | Link the picked tasks, in the order picked | The planner toolbar's Link; right-click a task › Link in a chain |
| `Ctrl ⇧ F2` | Remove their links | The planner toolbar's Unlink; right-click a task › Unlink them |
| `Drag a bar's dot onto a task` | Link them, finish to start | *Exempt:* A mouse gesture already |
| `Click a link` | Pick it (Del removes it) | *Exempt:* A mouse gesture already |
| `Double-click a link` | Set its type and lag | *Exempt:* A mouse gesture already |

### Planner: editing a cell

| Key | Does | Button or menu entry |
| --- | --- | --- |
| `Enter / ⇧ Enter` | Save, and go to the row below or above | *Exempt:* Answers the field or dialog in front (Enter, Esc, Tab); it has its own buttons |
| `Tab / ⇧ Tab` | Save, and edit the next or previous column | *Exempt:* Answers the field or dialog in front (Enter, Esc, Tab); it has its own buttons |
| `Esc` | Leave the cell as it was | *Exempt:* Answers the field or dialog in front (Enter, Esc, Tab); it has its own buttons |
| `Alt ↓ in Start or Finish` | Into the calendar beside the cell | *Exempt:* The calendar opens by itself under a date cell; click a day |
| `Duration` | 5, 5d, 2w, 1.5d, 4h, 90m, 0 for a milestone | *Exempt:* What to type, not a key |
| `Start, Finish` | 2026-10-19, 19.10.2026, 2026-10-19 13:00 | *Exempt:* What to type, not a key |
| `Predecessors` | 3, 5SS+2d, 7FF-4h — rows by number | *Exempt:* What to type, not a key |
| `Resource Names` | Ana, Dan[50%] — new names become resources | *Exempt:* What to type, not a key |

### Planner: chart (mouse)

| Key | Does | Button or menu entry |
| --- | --- | --- |
| `Drag a bar` | Move the task (an auto task gets start no earlier than) | *Exempt:* A mouse gesture already |
| `Drag a bar's right or left end` | Change its finish or its start, and so its duration | *Exempt:* A mouse gesture already |
| `Drag the handle at a bar's foot` | Set its % complete | *Exempt:* A mouse gesture already |
| `Split, then click a bar` | Pause the task there | *Exempt:* A mouse gesture already |
| `Double-click a bar` | Open its details | *Exempt:* A mouse gesture already |
| `Right-click a row or a bar` | The task menu (a link, a heading or empty space have their own) | *Exempt:* A mouse gesture already |
| `Click the Timeline strip` | Scroll the chart there | *Exempt:* A mouse gesture already |

### Planner: views and files

| Key | Does | Button or menu entry |
| --- | --- | --- |
| `Ctrl + / Ctrl −` | Zoom in, zoom out (Day, Week, Month) | Right-click the chart's empty space › Zoom › Zoom in, Zoom out |
| `Ctrl F` | Filter the tasks | The planner toolbar's Filter tasks field |
| `Ctrl Z / Ctrl ⇧ Z` | Undo, redo | The planner toolbar's Undo and Redo |
| `Ctrl S / Ctrl ⇧ S` | Save, save as (Noter note or MS Project XML) | The planner toolbar's Save; File › Save, Save as… |
| `Ctrl ⇧ N` | New project plan | Project › New project plan |
| `Date picker: arrows` | A day, or a week up and down | *Exempt:* Moves the keyboard focus or the pick; with a mouse, click where you want to be |
| `Date picker: Page Up / Page Down` | A month back or on | The date picker's month arrows |
| `Date picker: Home / End` | Monday, Sunday of the week | *Exempt:* Moves the keyboard focus or the pick; with a mouse, click where you want to be |
| `Date picker: Enter / Esc` | Pick, close | *Exempt:* Answers the field or dialog in front (Enter, Esc, Tab); it has its own buttons |
| `? or F1` | This list | The planner toolbar's Shortcuts |
| `Tab, ← / →` | Between the toolbars, then along one; Enter or Space presses | *Exempt:* Moves the keyboard focus or the pick; with a mouse, click where you want to be |

### Blocks

| Key | Does | Button or menu entry |
| --- | --- | --- |
| `Ctrl C / Ctrl X` | Copy, cut the block the caret is in | Edit › Copy block, Cut block; the block's ⠿ menu |
| `Ctrl V` | Paste blocks below it — any open note | Edit › Paste block |
| `Ctrl ⇧ V` | Paste blocks while typing | Edit › Paste block |
| `Ctrl D` | Duplicate the block | Edit › Duplicate block |
| `Drag ⠿` | Move a block; drop it on a page in the sidebar to send it there | *Exempt:* A mouse gesture already |
| `Ctrl drag` | Copy instead of move — blocks, rows, columns, pages | *Exempt:* A mouse gesture already |
| `Drag across blocks` | Pick every block from there to here; Shift+click extends | *Exempt:* A mouse gesture already |
| `Ctrl A` | Pick every block (twice while typing) | Right-click the page › Select every block |
| `Ctrl C / X / V / D` | Copy, cut, paste over, duplicate the picked blocks | Right-click the picked blocks › Copy, Cut, Paste over them, Duplicate them |
| `Del / Esc` | Delete the picked blocks, drop the pick | Right-click the picked blocks › Delete, Clear the selection |
| `Esc` | Pick the block the caret is in (a second Esc after words were picked) | *Exempt:* A click beside a picture, table or diagram picks it |
| `Enter / ↑ ↓` | With one block picked: back to writing in it, or pick the block above or below | *Exempt:* Moves the keyboard focus or the pick |
| `Click blank space` | Write there: above the first block, between two, below the last, or beside a line | *Exempt:* A mouse gesture already |
| `← → ↑ ↓` | Run on across blocks, into and out of code blocks and lists, keeping the column | *Exempt:* Moves the keyboard focus or the pick |
| `Ctrl Home / Ctrl End` | To the start or end of the page (a new line there before or after a code block or picture) | *Exempt:* Moves the keyboard focus or the pick |
| `Enter / Backspace / Del` | Split a line at the caret; join a line to the one above or below | *Exempt:* Typing itself |
| `Right-click` | What the block, the words or the page offer | *Exempt:* A mouse gesture already |

### Timelines

| Key | Does | Button or menu entry |
| --- | --- | --- |
| `Drag a bar` | Slide it along its row, or into another row | *Exempt:* A mouse gesture already |
| `Drag a bar's end` | Stretch or shrink it | *Exempt:* A mouse gesture already |
| `Drag across a row` | Draw a new bar; double-click drops a one-column one | *Exempt:* A mouse gesture already |
| `Ctrl drag a bar` | Put down a copy | *Exempt:* A mouse gesture already |
| `Drag ⠇` | Move the row | *Exempt:* A mouse gesture already |
| `Esc` | Give the drag up | *Exempt:* Ends a mouse drag; let go where it began |

### Table rows and columns

| Key | Does | Button or menu entry |
| --- | --- | --- |
| `Click a grip` | Pick the row or column; Shift+click extends | *Exempt:* A mouse gesture already |
| `Ctrl C / Ctrl X / Ctrl V` | Copy, cut, paste after the pick | The pick's bar: Copy, Cut, Paste |
| `Ctrl D / Del` | Duplicate, delete the pick | The pick's bar: Duplicate, Delete |
| `Drag a grip` | Reorder, or drop into another table, a list, between blocks | *Exempt:* A mouse gesture already |
| `Ctrl V in a cell` | Copied rows land below it; spreadsheet cells fill from it | Right-click the cell › Paste |

### Selected words

| Key | Does | Button or menu entry |
| --- | --- | --- |
| `Select words` | The toolbar: colour, highlight, tags, links | *Exempt:* A mouse gesture already |

### Boards

| Key | Does | Button or menu entry |
| --- | --- | --- |
| `Enter / Space` | Open the card | *Exempt:* A click on the card opens it |
| `Ctrl ← / Ctrl →` | Move the card to the column before or after | Right-click a card › Move to … |
| `Ctrl ↑ / Ctrl ↓` | Move the card up or down its column | Right-click a card › Move up, Move down |
| `Arrows` | Between the cards | *Exempt:* Moves the keyboard focus or the pick; with a mouse, click where you want to be |

### Graph

| Key | Does | Button or menu entry |
| --- | --- | --- |
| `Arrows` | To the nearest page that way | *Exempt:* Moves the keyboard focus or the pick; with a mouse, click where you want to be |
| `Enter / Ctrl Enter` | Open the page; beside the graph, keeping it | *Exempt:* A click on the page opens it; the page's panel has the rest |
| `Space` | Pick the page, or drop it from the pick | *Exempt:* Shift+click picks |
| `Home` | To the open page | *Exempt:* Moves the keyboard focus or the pick; with a mouse, click where you want to be |
| `+ / −` | Zoom in, zoom out | Right-click the graph › Zoom in, Zoom out; the wheel |
| `Menu key / ⇧ F10` | The page's menu | *Exempt:* The keyboard's right-click; with a mouse, right-click |
| `Esc` | Clear the field, the pick, then close the graph | The graph's close button (×) |

### Diagram tools

| Key | Does | Button or menu entry |
| --- | --- | --- |
| `V N E R T Z L H` | Select, node, entity, rack, text, zone, link, pan | The studio's tool palette |
| `C` | Wire with a cable: the last one picked, or automatic | The palette's cable rail (Automatic) |
| `Double-click` | Edit a heading | *Exempt:* A mouse gesture already |
| `⇧ double-click` | Edit a node's body text | *Exempt:* A mouse gesture already |
| `Enter / F2` | Edit what is selected | *Exempt:* Double-click edits it |
| `Drag a blue dot` | Draw a link from that side | *Exempt:* A mouse gesture already |
| `Drag with the link tool` | A line between nodes, or floating free | *Exempt:* A mouse gesture already |
| `Drag a device in a picked rack` | Move it to another slot, or into another rack | *Exempt:* A mouse gesture already |
| `Double-click a device` | Name it | *Exempt:* A mouse gesture already |

### Diagram editing

| Key | Does | Button or menu entry |
| --- | --- | --- |
| `Ctrl C / Ctrl X / Ctrl V` | Copy, cut, paste elements | Edit › Cut, Copy, Paste; right-click the canvas |
| `Ctrl D` | Duplicate | Edit › Duplicate; right-click › Duplicate; the inspector's Duplicate |
| `Ctrl A` | Select everything | Edit › Select all; right-click the canvas › Select all |
| `Ctrl G / Ctrl ⇧ G` | Group, ungroup | Right-click › Group, Ungroup; the inspector's Group, Ungroup |
| `Del` | Delete | Edit › Delete; the inspector's Delete |
| `[ / ]` | Send to back, bring to front | Right-click › Send to back, Bring to front; the inspector's Back, Front |
| `Arrows` | Nudge by one grid step | *Exempt:* Drag the element |
| `⇧ arrows` | Nudge by five | *Exempt:* Drag the element |
| `Alt arrows` | Nudge by one unit | *Exempt:* Alt+drag the element |
| `Esc` | Drop the selection, then close the diagram | The studio's Done |

### While dragging

| Key | Does | Button or menu entry |
| --- | --- | --- |
| `Alt` | Ignore the grid and the alignment guides | Right-click the canvas › Snap to grid |
| `⇧ click` | Add to or remove from the selection | *Exempt:* A mouse gesture already |

### Getting around

| Key | Does | Button or menu entry |
| --- | --- | --- |
| `Space-drag, middle-drag` | Pan | The palette's Pan tool |
| `Ctrl wheel` | Zoom | The studio's − and + buttons; View › Diagram zoom |
| `Ctrl 0 / Ctrl 1` | Actual size, fit to window | View › Diagram zoom › Actual size, Fit diagram to window; the studio's % and Fit view buttons |
| `G` | Show or hide the grid | Right-click the canvas › Show grid |
| `?` | This list | View › Keyboard shortcuts |

### Find in notes

| Key | Does | Button or menu entry |
| --- | --- | --- |
| `Alt C / Alt W / Alt X` | Match case, whole words, regular expression | The Cc, W and .* buttons in the search field |
| `Alt P / Alt L` | Preserve case, include link targets (Replace) | The Aa→ and [[]] buttons in the Replace field |
| `Ctrl ⇧ H` | Show or hide Replace | The ⇄ button |
| `↑ ↓ / Page Up / Page Down` | Move through the results | *Exempt:* Moves the keyboard focus or the pick; with a mouse, click where you want to be |
| `Enter / Ctrl Enter` | Open the result; open it and keep the list | *Exempt:* A click on a result opens it |
