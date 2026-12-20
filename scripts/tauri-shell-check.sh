#!/bin/bash
# The shell of the Tauri app checked in the real window (docs/TAURI-MIGRATION.md
# › "Shell check"): window controls, close with unsaved changes, the clipboard,
# the explorer's live refresh, the open queue, a second launch handing its file
# over, the desktop's light/dark setting, zoom, the window's place kept between
# runs. Screenshots and logs land in <folder>; exits 1 when a check fails.
#
#   scripts/tauri-shell-check.sh <new folder> [desktop/target/release/noter-tauri]
#
# Everything runs in a throwaway home under Xvfb, with its own D-Bus session and
# runtime folder made *before* that session starts, so the desktop settings it
# changes (gsettings → dconf) are the throwaway home's, never the person's. Input
# goes through XTest and a minimal window manager (scripts/xdrive.py, python-xlib
# in a venv made with uv under build/tauri/).
set -e
OUT=$(mkdir -p "$1" && cd "$1" && pwd)
REPO=$(cd "$(dirname "$0")/.." && pwd)
BIN=$(cd "$(dirname "${2:-$REPO/desktop/target/release/noter-tauri}")" && pwd)/$(basename "${2:-noter-tauri}")
VENV="$REPO/build/tauri/xdrive-venv"
if ! "$VENV/bin/python" -c "import Xlib, gi" 2>/dev/null; then
  uv venv --system-site-packages --python /usr/bin/python3 -q "$VENV"
  uv pip install -q --python "$VENV/bin/python" python-xlib
fi
mkdir -p "$OUT/home" "$OUT/run" "$OUT/bin"
chmod 700 "$OUT/run"
# The desktop's opener, recorded instead of run.
printf '#!/bin/sh\necho "$@" >> "%s/xdg-open.log"\n' "$OUT" > "$OUT/bin/xdg-open"
chmod +x "$OUT/bin/xdg-open"
export HOME="$OUT/home" XDG_CONFIG_HOME="$OUT/home/.config" XDG_CACHE_HOME="$OUT/home/.cache" \
  XDG_DATA_HOME="$OUT/home/.local/share" XDG_RUNTIME_DIR="$OUT/run" PATH="$OUT/bin:$PATH" \
  LIBGL_ALWAYS_SOFTWARE=1 WEBKIT_DISABLE_DMABUF_RENDERER=1 GTK_A11Y=none GDK_BACKEND=x11 NOTER_RPC_LOG=1 \
  XDRIVE_PYTHON="$VENV/bin/python"
# Never the desktop's own displays or session bus.
unset WAYLAND_DISPLAY DISPLAY DBUS_SESSION_BUS_ADDRESS NOTER_FRAME NOTER_E2E
cd "$OUT"
exec xvfb-run -a -s "-screen 0 1600x1000x24 -nolisten tcp" dbus-run-session -- bun "$REPO/scripts/tauri-shell-check.ts" "$OUT" "$BIN"
