# Packaging

| System | Installer script | What it builds | How |
| --- | --- | --- | --- |
| Debian, Ubuntu | [`install-linux.sh`](../install-linux.sh) | `build/noter_<version>_<arch>.deb` | [`linux/build-deb.sh`](linux/README.md) |
| macOS 12 or newer | [`install-mac.sh`](../install-mac.sh) | `Noter.app` and a `.dmg` | Tauri's bundler, [`scripts/bundle.ts`](../scripts/bundle.ts) |
| Windows 10, 11 | [`install-windows.ps1`](../install-windows.ps1) | `Noter_<version>_x64-setup.exe` (NSIS) | the same |

Why it is done this way: [ADR-0001](../docs/adr/0001-macos-and-windows-with-tauris-bundler.md).

## Building on macOS and Windows

```bash
bun install
bun scripts/bundle.ts                                    # into build/tauri/target/release/bundle/
bun scripts/bundle.ts --target universal-apple-darwin    # macOS: Intel and Apple silicon in one app
```

Each is built on its own system. The settings are
`desktop/tauri.macos.conf.json` and `desktop/tauri.windows.conf.json`; the files
the app reads beside itself (`examples/`, `tools/pdf`, `tools/mpp`) come from
`scripts/app-files.ts`, as the `.deb`'s do.

`.github/workflows/desktop.yml` does this on every push, runs the tests,
installs and drives the result, and keeps both installers under the run's
**Artifacts** (`Noter-macOS`, `Noter-Windows`).

## What is installed

| | macOS | Windows |
| --- | --- | --- |
| The app | `/Applications/Noter.app` (or `~/Applications`) | `%LOCALAPPDATA%\Noter`, for one person, no administrator |
| The files beside it | `Contents/Resources/app/` | `app\` |
| The `noter` command | a link in Homebrew's folder, `/usr/local/bin` or `~/.local/bin` | `noter.cmd`; `install-windows.ps1` puts its folder on your `PATH` (the setup program alone does not) |
| Opens on double-click | `.noter`, and `.mpp` `.mpt` `.mpx` when no other app has them | `.noter`, `.mpp` `.mpt` `.mpx` |
| In "Open with" | `.html` (so `.noter.html`), `.md`, `.canvas`, `.xer`, `.pod`, `.gan` | the same |
| Settings, session, drafts, plugins | `~/Noter` | `%USERPROFILE%\Noter` |
| Caches | `~/.cache/noter` | `%USERPROFILE%\.cache\noter` |

`.noter.html` files keep opening in the browser on a double-click: both systems
go by the last ending, `.html`.

## Unsigned installers

There is no Apple or Windows signing certificate yet. An app built on your own
machine opens normally; one that was downloaded is stopped the first time:

- **macOS:** after the warning, *System Settings › Privacy & Security › Open Anyway*.
- **Windows:** *More info › Run anyway* in the SmartScreen window.

## PDF export and `.mpp`

Both use [uv](https://docs.astral.sh/uv/), which the installer scripts install.
Reading `.mpp` also needs Java 11 or newer. PDF export needs Pango, which only
Linux desktops have already:

- **macOS:** `brew install pango`
- **Windows:** [MSYS2](https://www.msys2.org), then `pacman -S mingw-w64-x86_64-pango`
  in its shell (WeasyPrint looks for it in `C:\msys64\mingw64\bin`).
