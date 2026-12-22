#!/bin/sh
# Installs Noter on macOS (12 or newer), as Noter.app.
#
#   ./install-mac.sh                build Noter.app, then install or update it in Applications
#   ./install-mac.sh --build-only   only build Noter.app and the .dmg, into build/
#   ./install-mac.sh --uninstall    remove the app and the noter command
#   --skip-build                    reuse the last build instead of rebuilding
#   --no-deps                       don't install what is missing, only say so
#   ./install-mac.sh -h | --help    this help
#
# On a fresh Mac it first installs what is missing: Apple's command line
# tools (a system window asks), Rust (rustup), Bun and uv (each from its own
# site, in your home folder). What is there already is left alone, and
# nothing needs root: without the right to write /Applications the app goes
# to ~/Applications.
#
# Your notes and ~/Noter (settings, session, drafts) are never touched.
# Details: packaging/README.md.

set -eu

repo="$(cd "$(dirname "$0")" && pwd)"
mode=install
skip=0
deps=1

usage() { sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'; }

for arg in "$@"; do
  case "$arg" in
    --build-only) mode=build ;;
    --uninstall) mode=uninstall ;;
    --skip-build) skip=1 ;;
    --no-deps) deps=0 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "install-mac.sh: unknown option: $arg" >&2; echo >&2; usage >&2; exit 2 ;;
  esac
done

if [ -t 1 ] && [ -z "${NO_COLOR:-}" ]; then
  esc="$(printf '\033')"
  bold="$esc[1m" plain="$esc[0m" accent="$esc[38;5;209m" green="$esc[32m" red="$esc[31m" yellow="$esc[33m"
else
  bold="" plain="" accent="" green="" red="" yellow=""
fi
step() { printf '\n%s==>%s %s%s%s\n' "$accent" "$plain" "$bold" "$*" "$plain"; }
ok() { printf '  %s✓%s %s\n' "$green" "$plain" "$*"; }
warn() { printf '  %s!%s %s\n' "$yellow" "$plain" "$*"; }
die() { printf '  %s✗%s %s\n' "$red" "$plain" "$*" >&2; exit 1; }
have() { command -v "$1" >/dev/null 2>&1; }

[ "$(uname -s)" = Darwin ] || die "this installer is for macOS (Linux: ./install-linux.sh, Windows: install-windows.ps1)"

PATH="$PATH:$HOME/.cargo/bin:$HOME/.bun/bin:$HOME/.local/bin"
export PATH
built="$repo/build/tauri/target/release/bundle/macos/Noter.app"
rust_needs=1.94.0

# Closing it is left to the person: a quit sent from here would not ask about unsaved notes.
not_running() {
  ! pgrep -x noter-tauri >/dev/null 2>&1 || die "Noter is running: quit it (Cmd Q), then run this again${1:-}"
}

# Where the noter command goes: Homebrew's folder or /usr/local/bin when writable (both on the PATH), else ~/.local/bin.
command_folder() {
  for dir in /opt/homebrew/bin /usr/local/bin; do
    if [ -d "$dir" ] && [ -w "$dir" ]; then echo "$dir"; return; fi
  done
  echo "$HOME/.local/bin"
}

if [ "$mode" = uninstall ]; then
  step "Removing Noter"
  not_running
  for link in /opt/homebrew/bin/noter /usr/local/bin/noter "$HOME/.local/bin/noter"; do
    # Only the link this script made, never another program of that name.
    case "$(readlink "$link" 2>/dev/null || true)" in
      */Noter.app/Contents/Resources/app/noter) rm -f "$link" && ok "removed $link" ;;
    esac
  done
  for app in /Applications/Noter.app "$HOME/Applications/Noter.app"; do
    if [ -d "$app" ]; then rm -rf "$app" && ok "removed $app"; fi
  done
  ok "your notes and ~/Noter are where they were"
  exit 0
fi

# ---------------------------------------------------------------- what the build needs
version_at_least() { [ "$(printf '%s\n%s\n' "$2" "$1" | sort -t. -k1,1n -k2,2n -k3,3n | head -n 1)" = "$2" ]; }
rust_version() { rustc --version 2>/dev/null | cut -d' ' -f2 | cut -d- -f1; }
rust_ok() { have cargo && version_at_least "$(rust_version)" "$rust_needs"; }
# An installer from its own site, downloaded whole before it runs.
run_installer() {
  name="$1" url="$2" shell="$3"
  shift 3
  file="$(mktemp)"
  curl -fsSL "$url" -o "$file" || die "could not download $name's installer ($url)"
  "$shell" "$file" "$@" || die "$name did not install"
  rm -f "$file"
}

if [ "$skip" -eq 0 ]; then
  step "Checking what the build needs"
  lacks=""
  xcode-select -p >/dev/null 2>&1 || lacks="$lacks xcode"
  rust_ok || lacks="$lacks rust"
  have bun || lacks="$lacks bun"
  if [ "$deps" -eq 0 ]; then
    [ -z "$lacks" ] || die "missing:$lacks (Apple's tools: xcode-select --install; Rust $rust_needs: https://rustup.rs; Bun: https://bun.sh)"
  else
    for tool in $lacks; do
      case "$tool" in
        xcode)
          xcode-select --install >/dev/null 2>&1 || true
          warn "Apple's command line tools are needed: finish their installation in the window that opened"
          until xcode-select -p >/dev/null 2>&1; do sleep 5; done
          ;;
        rust)
          if have rustup; then
            rustup toolchain install stable --profile minimal
            RUSTUP_TOOLCHAIN=stable
            export RUSTUP_TOOLCHAIN
          else
            run_installer "Rust" https://sh.rustup.rs sh -y --profile minimal --no-modify-path
          fi
          PATH="$HOME/.cargo/bin:$PATH"
          rust_ok || die "Rust $rust_needs or newer is needed; found: $(rust_version)"
          ;;
        bun) run_installer "Bun" https://bun.sh/install bash; have bun || die "Bun did not install; see https://bun.sh" ;;
      esac
    done
    # For .mpp files and PDF export; Noter works without it.
    if ! have uv; then
      (run_installer "uv" https://astral.sh/uv/install.sh sh) || warn "uv did not install: .mpp files and PDF export need it (https://docs.astral.sh/uv/)"
    fi
  fi
  ok "Rust $(rust_version), Bun $(bun --version)"

  step "Building Noter"
  cd "$repo"
  bun install --frozen-lockfile
  if [ "$mode" = build ]; then bun scripts/bundle.ts; else bun scripts/bundle.ts --bundles app; fi
fi
[ -d "$built" ] || die "no build at $built; run without --skip-build"

if [ "$mode" = build ]; then
  mkdir -p "$repo/build"
  for dmg in "$repo"/build/tauri/target/release/bundle/dmg/*.dmg; do
    if [ -f "$dmg" ]; then cp "$dmg" "$repo/build/" && ok "build/$(basename "$dmg")"; fi
  done
  ok "$built"
  exit 0
fi

# ---------------------------------------------------------------- install
if [ -w /Applications ]; then apps=/Applications; else apps="$HOME/Applications"; fi
step "Installing into $apps"
mkdir -p "$apps"
not_running " with --skip-build"
# The new app is copied whole before the old one goes.
rm -rf "$apps/.Noter.app.new"
ditto "$built" "$apps/.Noter.app.new"
rm -rf "$apps/Noter.app"
mv "$apps/.Noter.app.new" "$apps/Noter.app"
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$apps/Noter.app" >/dev/null 2>&1 || true
ok "$apps/Noter.app"

bin="$(command_folder)"
mkdir -p "$bin"
if [ -e "$bin/noter" ] && [ ! -L "$bin/noter" ]; then
  warn "$bin/noter is another program; the noter command was not added"
else
  ln -sf "$apps/Noter.app/Contents/Resources/app/noter" "$bin/noter"
  ok "the noter command, in $bin"
  case ":$PATH:" in *":$bin:"*) ;; *) warn "$bin is not on your PATH" ;; esac
fi

step "Done"
echo "  Open Noter from Launchpad or Spotlight, or run: noter"
