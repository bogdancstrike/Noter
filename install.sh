#!/bin/sh
# Installs Noter on Debian or Ubuntu, as a .deb package.
#
#   ./install.sh                    build the package, then install it (asks for sudo)
#   ./install.sh --build-only       only build build/noter_<version>_<arch>.deb
#   ./install.sh --uninstall        remove the installed package
#   ./install.sh --user             install for this user only, in ~/.local (no root)
#   ./install.sh --user --uninstall remove that per-user install
#   --skip-build                    reuse the last build instead of rebuilding
#   ./install.sh -h | --help        this help
#
# The package puts the app in /opt/noter, a `noter` command in /usr/bin,
# Noter in the applications menu, and makes .noter.html, .mpp, .mpt and
# .mpx files open in it; --user does the same under ~/.local and can be
# re-run unattended to update. Details: packaging/linux/README.md.

set -eu

repo="$(cd "$(dirname "$0")" && pwd)"
mode=install
user=0
build_args=""

usage() { sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//'; }

for arg in "$@"; do
  case "$arg" in
    --build-only) mode=build ;;
    --uninstall) mode=uninstall ;;
    --user) user=1 ;;
    --skip-build) build_args="--skip-build" ;;
    -h|--help) usage; exit 0 ;;
    *) echo "install.sh: unknown option: $arg" >&2; echo >&2; usage >&2; exit 2 ;;
  esac
done

# Headings in bold on a terminal, plain when piped to a file.
if [ -t 1 ]; then bold="$(printf '\033[1m')" plain="$(printf '\033[0m')"; else bold="" plain=""; fi
say() { printf '\n%s%s%s\n' "$bold" "$*" "$plain"; }

# ---------------------------------------------------------------- per-user install
# Everything under ~/.local, nothing needs root. Only these paths are ever
# written or removed; the wrapper and the desktop entry carry a marker so
# --user --uninstall removes them only if this script put them there.
local_root="$HOME/.local"
user_app="$local_root/opt/noter"
user_bin="$local_root/bin/noter"
user_apps="$local_root/share/applications"
user_desktop="$user_apps/noter.desktop"
user_mime="$local_root/share/mime"
user_icons="$local_root/share/icons/hicolor"
marker="Installed by noter install.sh --user"

refresh_user_caches() {
  update-mime-database "$user_mime" >/dev/null 2>&1 || true
  update-desktop-database -q "$user_apps" >/dev/null 2>&1 || true
  # No index.theme in ~/.local's hicolor: -t builds the cache anyway.
  gtk-update-icon-cache -q -t -f "$user_icons" >/dev/null 2>&1 || true
}

# Whether a Noter of this user is running for this home folder: a test
# run (NOTER_E2E, under a virtual screen with a home of its own) watches
# another queue and does not count, or clicking Noter while tests run
# would do nothing.
noter_running() {
  for pid in $(pgrep -u "$(id -u)" -f "^$user_app/bin/launcher|^/opt/noter/bin/launcher|Noter[^ ]*/bin/launcher|electrobun dev" 2>/dev/null); do
    [ -r "/proc/$pid/environ" ] || continue
    tr '\0' '\n' < "/proc/$pid/environ" | grep -q '^NOTER_E2E=' && continue
    tr '\0' '\n' < "/proc/$pid/environ" | grep -qx "HOME=$HOME" && return 0
  done
  return 1
}

user_uninstall() {
  if [ ! -d "$user_app" ] && [ ! -f "$user_bin" ]; then
    echo "Noter is not installed in ~/.local; nothing to remove."
    exit 0
  fi
  rm -rf "$user_app"
  rmdir "$local_root/opt" 2>/dev/null || true
  if grep -qs "$marker" "$user_bin"; then rm -f "$user_bin"; fi
  if grep -qs "$marker" "$user_desktop"; then rm -f "$user_desktop"; fi
  # Same name and content as scripts/install-desktop.sh's file types.
  rm -f "$user_mime/packages/noter.xml"
  for icon in "$user_icons"/*/apps/noter.png "$user_icons"/*/apps/noter.svg; do
    if [ -f "$icon" ]; then rm -f "$icon"; fi
  done
  refresh_user_caches
  say "Noter is removed from ~/.local."
  echo "Your notes are untouched. Settings stay in ~/Noter, and the PDF/.mpp helpers"
  echo "in ~/.cache/noter; delete those folders too if you want everything gone."
  if noter_running; then echo "Noter is still running; it keeps working until you close it."; fi
  exit 0
}

user_install() {
  deb="$1"
  version="$(dpkg-deb -f "$deb" Version)"
  stage="$repo/build/user-stage"
  rm -rf "$stage"
  mkdir -p "$stage"
  dpkg-deb -x "$deb" "$stage"
  if [ ! -x "$stage/opt/noter/bin/launcher" ]; then
    echo "install.sh: $deb has no opt/noter/bin/launcher" >&2
    exit 1
  fi

  say "Installing Noter $version into ~/.local"
  # Replace the previous app tree, and only that. A running Noter keeps
  # the files it has open (Linux unlinks them, it does not pull them away),
  # so it carries on, and the new version takes over at its next start.
  mkdir -p "$local_root/opt"
  rm -rf "$user_app"
  cp -a "$stage/opt/noter" "$user_app"

  # The wrapper, with ~/.local/opt/noter as its default prefix.
  mkdir -p "$(dirname "$user_bin")"
  sed -e "s|\${NOTER_PREFIX:-/opt/noter}|\${NOTER_PREFIX:-$user_app}|" \
      -e "s|(default /opt/noter)|(default ~/.local/opt/noter)|" \
      -e "1a # $marker" "$stage/usr/bin/noter" > "$user_bin.new"
  chmod 0755 "$user_bin.new"
  mv -f "$user_bin.new" "$user_bin"

  # The desktop entry, calling the wrapper by absolute path (~/.local/bin is
  # not on every desktop session's PATH).
  mkdir -p "$user_apps"
  sed -e "s|^Exec=noter |Exec=\"$user_bin\" |" -e "s|^TryExec=noter\$|TryExec=$user_bin|" \
      -e "1a # $marker" "$stage/usr/share/applications/noter.desktop" > "$user_desktop"

  mkdir -p "$user_mime/packages" "$user_icons"
  cp "$stage/usr/share/mime/packages/noter.xml" "$user_mime/packages/noter.xml"
  cp -R "$stage/usr/share/icons/hicolor/." "$user_icons/"

  refresh_user_caches
  rm -rf "$stage"

  say "Noter $version is installed in ~/.local."
  echo "App:      $user_app"
  echo "Command:  $user_bin"
  echo "Menu:     $user_desktop"
  case ":$PATH:" in
    *":$local_root/bin:"*) ;;
    *) echo "Note: ~/.local/bin is not on your PATH; the menu entry works regardless." ;;
  esac
  if noter_running; then
    echo "Noter is running: the new version applies the next time you start it."
  fi
  if ! command -v uv >/dev/null 2>&1; then
    echo "Optional: .mpp files and PDF export need uv:  curl -LsSf https://astral.sh/uv/install.sh | sh"
  fi
  exit 0
}

if [ "$user" -eq 1 ] && [ "$mode" = uninstall ]; then
  user_uninstall
fi

# Root for apt/dpkg: sudo unless we already are root.
if [ "$(id -u)" -eq 0 ]; then sudo=""; else sudo="sudo"; fi

if [ "$mode" = uninstall ]; then
  if ! dpkg-query -W -f='${Status}' noter 2>/dev/null | grep -q 'install ok installed'; then
    echo "Noter is not installed as a package; nothing to remove."
    exit 0
  fi
  say "Removing Noter (you may be asked for your password)"
  $sudo apt remove -y noter
  say "Noter is removed."
  echo "Your notes are untouched. Settings stay in ~/Noter, and the PDF/.mpp helpers"
  echo "in ~/.cache/noter; delete those folders too if you want everything gone."
  exit 0
fi

if ! command -v dpkg >/dev/null 2>&1; then
  echo "install.sh: this installer is for Debian and Ubuntu (no dpkg here)." >&2
  echo "Elsewhere, run 'bun run build' and scripts/install-desktop.sh instead." >&2
  exit 1
fi
if ! command -v bun >/dev/null 2>&1; then
  echo "install.sh: Bun is needed to build Noter. Install it first:" >&2
  echo "  curl -fsSL https://bun.sh/install | bash" >&2
  exit 1
fi

say "Building the Noter package"
# shellcheck disable=SC2086  # empty, or the one flag
"$repo/packaging/linux/build-deb.sh" $build_args

version="$(cd "$repo" && bun -e 'console.log(require("./package.json").version)')"
arch="$(dpkg --print-architecture)"
deb="$repo/build/noter_${version}_${arch}.deb"
[ -f "$deb" ] || { echo "install.sh: expected $deb, but it is not there." >&2; exit 1; }

if [ "$user" -eq 1 ] && [ "$mode" = install ]; then
  user_install "$deb"
fi

if [ "$mode" = build ]; then
  say "Package ready: $deb"
  echo "Install it later with:  sudo apt install $deb"
  exit 0
fi

say "Installing $(basename "$deb") (you may be asked for your password)"
# apt resolves the dependencies; plain dpkg is the fallback for systems
# whose apt cannot install a local file.
if ! $sudo apt install -y "$deb"; then
  echo "apt could not install it; trying dpkg, then letting apt fix dependencies."
  $sudo dpkg -i "$deb" || true
  $sudo apt-get -f install -y
fi

say "Noter is installed."
echo "Start it from the applications menu, or run:  noter [files...]"
echo "Double-clicking .noter.html, .mpp, .mpt or .mpx files opens them in Noter."

# A per-user entry from scripts/install-desktop.sh shadows the system one.
if [ -f "$HOME/.local/share/applications/noter.desktop" ]; then
  echo
  echo "Note: you still have the per-user desktop entry from scripts/install-desktop.sh,"
  echo "which takes precedence and starts Noter from this checkout. To use the"
  echo "installed package instead, run:  scripts/install-desktop.sh --remove"
fi

# Optional helpers the package cannot pull in on every system.
if ! command -v uv >/dev/null 2>&1; then
  echo
  echo "Optional: opening .mpp files (and PDF export, unless WeasyPrint is installed)"
  echo "needs uv:  curl -LsSf https://astral.sh/uv/install.sh | sh"
fi
