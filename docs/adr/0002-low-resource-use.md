# ADR-0002: Low resource use is part of the architecture

**Status:** Accepted
**Date:** 2026-12-24
**Deciders:** the audit of 2026-12-24, on the owner's brief

## Context

Noter stays open all day beside other programs. The audit of 2026-12-24 found
no single leak, but one habit with many faces: work whose size or end nobody
had decided. A frame loop ran as long as a canvas was shown (3,733 frames in an
idle minute), each key recounted the words of the whole note (68 ms at 11.7 MB),
one expression in Find in Notes kept most cores busy until a restart, and a
439-byte Word file ended the app.

Making each of these faster would leave the habit. So these are rules a change
either keeps or breaks, checked the way types are.

## Decision

1. **Nothing runs while nothing happens.** Work starts from an event: input, a
   file change, an observer (`ResizeObserver`, `scroll`), a timer set by one of
   these. A frame loop is allowed while something moves (a drag, an animation,
   the graph settling) and ends by itself. A watcher never reacts to its own
   write.
2. **Cost follows the change.** What did not change is not rebuilt, redrawn or
   reparsed. A result that is dear to make (a drawing, a count) is kept with
   what it was made from.
3. **Typing does no whole-note work.** One key costs the block it is in. What
   needs the page or the note (counts, the page tree, a draft) waits for a pause
   in typing. The first key of a spell may take the undo step.
4. **Everything has a bound, written down.** Every reader of outside data has a
   limit on depth, cells, bytes or time; every cache and history a size; every
   child process a deadline after which it is killed. A bound that is hit is
   told to the person, and never ends the app.
5. **Nothing slow holds what others need.** A search, a parse or a child
   process does not run while holding the store's lock.
6. **No quadratic step over a person's data.** A lookup inside a loop over
   notes, pages, blocks, tasks or rows uses a map.

### What this rules out

`setInterval` in the window; a `requestAnimationFrame` callback that asks for
the next frame unconditionally; `JSON.stringify(doc)` or a word count on a key;
rebuilding a list because one row changed; a parser that calls itself without a
depth; a regular-expression engine that backtracks on patterns a person types
(ADR-0004); `child.wait()` without a deadline.

### How each rule is guarded

Tests count work; a clock is used only where a count cannot be had, and then
with a bound ten times what a slow machine needs.

| Rule | Test |
| --- | --- |
| 1 | `test/helpers/work.ts` `framesAfter(run)`: replaces `requestAnimationFrame`, runs frames until none is asked for, fails after 60. Once for each view (page, canvas, graph, studio, boards, Tasks, planner, comments margin). Rust: the open queue, emptied once, is written once |
| 2 | `callsTo(object, name, run)`: Enter on a page with three diagrams makes 0 renders; a letter in the explorer's filter keeps the same `<input>` |
| 3 | Ten keys in a note of 200 pages: 0 word counts before the pause, one after; title bar and tabs rebuilt at most once |
| 4 | One crafted file for each limit in `limits.ts` and `limits.rs`: an answer with a message, no panic. A child that never ends: an answer, and the process gone |
| 5 | A slow search on one thread; another library request answers meanwhile |
| 6 | The same input at n and 4n: visits grow by at most 5 times |

## Options considered

| | Rules with counting tests (chosen) | Benchmarks with budgets in ms | Fix what is reported |
| --- | --- | --- | --- |
| Finds a new breach | When the test runs | When the machine is quiet | When the owner's fan does |
| Flaky | No: counts repeat | Yes: machine, load, engine | n/a |
| Cost | A helper and a test for each view | A machine kept for it | None now, an audit each time |

The benchmarks in `scripts/bench-*.ts` stay: they say how fast, the counts say
whether at all.

## Consequences

- Some things appear a moment later: the word count and the page tree follow a
  pause in typing.
- Very large or strange files open in part, or not at all, with a message.
- A new view, parser or child process comes with its counting test. A review
  asks two questions: what makes it stop, and what is its largest input.

## To revisit

The limits, when a real file meets one: they are constants in one place for
each language.
