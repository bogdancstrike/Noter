# ADR-0004: Patterns across notes run in linear time

**Status:** Accepted
**Date:** 2026-12-24
**Deciders:** bogdan

## Context

Find in Notes and Replace across notes read patterns with the `regex` crate,
whose time grows with the text, and gave the ones it cannot read (look-around,
back-references, `\b` without case) to `regress`, which backtracks. `(a+)+$`
with such a part pinned every core and held the library's lock until a restart.
`regress` has no limit on steps or time, and a thread cannot be stopped.

## Decision

1. Patterns over the notes on disk run in `regex` only. `regress` is removed,
   the file masks too move to `regex`.
2. `\b` without case is written `(?-u:\b)`. JavaScript's handling of `ſ` and the
   Kelvin sign is given up.
3. Look-around and back-references are refused in words: *Across notes, a
   pattern cannot look around ((?=, (?<=) or repeat a group (\1). Find on this
   page can.*
4. In the window, where the engine backtracks, a search has a time budget
   checked between pieces of text (`limits.ts`).

## Options considered

| | `regex` only (chosen) | Keep `regress`, count its steps | Run it in a process that can be killed |
| --- | --- | --- | --- |
| Always ends | Yes | Not offered by the crate; a fork to keep | Yes |
| Look-around across notes | No | Yes | Yes, until the deadline |
| Cost | A dependency less | High | A program more, the notes sent to it |

## Consequences

- A documented ability is lost (TASKS 133.11.2, docs/PERFORMANCE-HISTORY.md).
- Every search across notes ends, in time that follows the size of the vault.

## To revisit

If someone needs look-around across notes: the separate process.
