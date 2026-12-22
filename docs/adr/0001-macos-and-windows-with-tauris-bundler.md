# ADR-0001: Noter on macOS and Windows, built with Tauri's bundler on each system

**Status:** Accepted
**Date:** 2026-12-22
**Deciders:** bogdan

## Context

Noter was a Linux app: a `.deb`, and a back end written against Unix (paths
that start with `/`, file modes, `gio`, `gsettings`, GTK's clipboard). Tauri
runs on macOS (WKWebView) and Windows (WebView2) too, and the window's code is
the same on all three. Two things had to be decided: how paths are written on
Windows, and where the installers are built.

## Decision

1. **Paths are written with `/` on every system.** On Windows they are
   `C:/Users/Ada/Noter/a.md` in the back end, the view, the preferences and the
   links; `native/src/rpc/jsfs.rs` turns what the system gives into that, and
   back only for programs and calls that need `\`.
2. **`tauri build` makes the macOS and Windows installers, each on its own
   system:** `Noter.app` and a `.dmg`, and an NSIS setup program. It is
   done by hand: the GitHub Actions workflow that built and tested both was
   removed on 2026-12-22, after its first runs.
3. **Linux keeps its own `.deb` script.** Installed copies upgrade through it.
4. **What a system does differently is in few places:** `desktop/src/host.rs`,
   `desktop/src/platform.rs`, and `cfg` blocks beside the Unix code they replace.

## Options considered

### Paths on Windows

| | `/` everywhere (chosen) | `\` as Windows writes it | `PathBuf` throughout |
|---|---|---|---|
| Complexity | Low: one module | High: every comparison and split in Rust and TypeScript | High: the whole back end, and the view still has strings |
| Risk on Linux | None: the same code | Some | Some |
| Vaults shared between systems | Relative links stay the same | Links differ by system | As `/` once converted |

Windows' own calls take `/`. The cost is that a path shown in the app reads
`C:/…`, and that a path must pass through `jsfs` when it comes from the system.

### Building the installers

| | Each on its own system (chosen) | Both cross-compiled from Linux |
|---|---|---|
| macOS | Supported | Not possible: Apple's SDK and signing tools are needed |
| Windows | Supported | Possible (`cargo-xwin`, NSIS), which Tauri calls a last resort |
| Can be tested where it is built | Yes | No |
| Cost | A Mac and a Windows PC | None |

### The Windows installer

NSIS over MSI: it installs for one person without an administrator, and offers
the app in "Open with" through a hook. An MSI would suit managed fleets; it can
be added to `targets` when someone needs one.

## Consequences

- Easier: one back end and one view for three systems; the files shipped
  beside the app are listed once (`scripts/app-files.ts`) for all of them.
- Harder: new back-end code must not use Unix calls without a Windows
  counterpart, and nothing checks it by itself: `cargo check --target
  x86_64-pc-windows-msvc` in `native/` finds most of it from Linux.
- The installers are **not signed** by a known publisher, so macOS and Windows
  warn when a downloaded one is opened. One built on the same machine is not
  affected.
- Real keyboard and pointer scenarios still run on Linux only; the other two
  run the "Desktop:" scenarios, which need neither.
- On macOS, Quit from the Dock or at log-out ends the app without the question
  about unsaved notes (Cmd Q and the close button ask). Drafts are kept.

## To revisit

1. Signing: an Apple Developer ID with notarisation, and a Windows certificate.
2. CI on macOS and Windows again, and installers attached to a GitHub release
   per version.
3. ARM64 Windows: `--target aarch64-pc-windows-msvc`.
