# ADR-0003: A file is never replaced unless the request says so

**Status:** Accepted
**Date:** 2026-12-24
**Deciders:** the audit of 2026-12-24, on the owner's brief

## Context

Writes are already safe against a crash: a temporary file takes the place of
the old one in one step (`native/src/rpc/filewrite.rs`). They were not safe
against success. *Save as* under a suggested name replaced another note without
a word, an export of shapes replaced a `.md` beside it, and a rename that only
changed case replaced a different file on Linux. Where the back end did look
first, it looked and then wrote, so a file that appeared in between was lost.

Requests may come from any view or plugin, so a check in one dialog is not
enough.

## Decision

1. **The back end refuses.** Writing under a name a person or plugin chose
   fails when something has that name. `overwrite: true` in the request is the
   only way to replace it.
2. **The window asks.** The refusal says what is there and a name that is free.
   One function in the window (`writenew.ts`) puts the question: *Replace*,
   *Save as "Name 2"*, *Cancel*. Every save and export goes through it.
3. **The refusal and the write are one step.** The finished temporary file is
   moved to its name with a call that fails if the name is taken
   (`renameat2` with `RENAME_NOREPLACE`, `renamex_np` with `RENAME_EXCL`,
   `MoveFileExW` without its replace flag). Nothing decides from an earlier
   `exists()`.
4. **"Keep both" is a loop over rule 3**, trying `Name 2`, `Name 3`, not a
   search for a free name followed by a write.
5. **Rename and move follow the same rule.** A change of case only is allowed
   when both names lead to the same file (device and inode), not when they
   merely look alike.
6. **What is replaced without asking:** a note saved to its own file (guarded by
   the stamp it was read with), and what Noter keeps for itself (drafts,
   session, settings, index, backups).

7. **Of two writes to one file, the one asked for last stays.** A disk that
   hangs can hold a save for minutes while the person saves the note again over
   the same file. Each write is numbered when it is asked for, and the last step
   of an older one is refused once a newer one has landed
   (`filewrite/order.rs`). A write that may not replace anything is not refused
   for its age: rule 3 decides. This holds within one running Noter; what
   another program writes is what the stamp is for. Two names that differ only
   in case count as two files here, also on a disk that does not tell them
   apart: a file's identity changes with each write, so it cannot name one.

## Options considered

| | Back end refuses, window asks (chosen) | The dialog checks the listing first | The system's save panel |
| --- | --- | --- | --- |
| Covers plugins and exports | Yes, all | Only that dialog | Only where it is used |
| Gap between look and write | None | Yes | Yes |
| An older or forgetful caller | Shows the message, loses nothing | Replaces silently | n/a |
| Cost | A field and an answer | Small | Another panel on each system, formats and presets lost from it |

**Always keeping both** (never asking) was also possible. It leaves a trail of
`Report 7.pdf` for someone who exports the same note daily.

## Consequences

- Every call of `filewrite::write` states what happens to an existing file; the
  compiler asks.
- Exporting the same note twice asks once more than before.
- **Known gap:** on a disk with neither a no-replace rename nor hard links (some
  network mounts, FAT), a new file is created with `create_new`, which is still
  safe; a renamed folder is looked for and then moved, which is not.

## To revisit

"Always replace" for a repeated export, if the question annoys.
