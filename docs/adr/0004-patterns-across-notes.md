# ADR-0004: Every pattern across notes has a bound

**Status:** Accepted
**Date:** 2026-12-24
**Deciders:** the audit of 2026-12-24, on the owner's brief (stable, low resource use)

## Context

Find in Notes and Replace across notes read patterns with the `regex` crate,
whose time grows with the text, and gave the ones it cannot read (look-around,
back-references, `\b` without case) to `regress`, which backtracks. `(a+)+$`
with such a part pinned every core and held the library's lock until a restart.
`regress` has no limit on steps or time, and a thread cannot be stopped.

## Decision

1. `regex` stays the engine for every pattern it can read. `\b` without case is
   translated for it, so ordinary patterns never leave linear time. The file
   masks use it too.
2. Look-around and back-references go to `fancy-regex` in place of `regress`: it
   counts its backtracking and gives up at a limit (`limits.rs`). The feature stays.
3. A note on which the limit is reached is counted, and Find in Notes says so.
   Replace never changes a note it could not search to the end.
4. The search lets the store's lock go before it matches, and an answer nobody
   waits for any more stops at the next note.
5. In the window, where the engine backtracks without a count, a search has a
   time budget checked between pieces of text (`limits.ts`).

## Options considered

| | `regex` only | Keep `regress` | `fancy-regex` with a limit (chosen) |
| --- | --- | --- | --- |
| Always ends | Yes | No: the crate offers no limit | Yes |
| Look-around across notes | No: a feature lost | Yes | Yes |
| Dependencies | One less | The same | The same (one swapped) |

## Consequences

- Every search across notes ends.
- Where `fancy-regex` and JavaScript read a rare pattern differently, the page's
  own Find is JavaScript's; the known differences are listed in docs/SEARCH.md.
