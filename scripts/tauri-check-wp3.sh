#!/bin/bash
# Work package 3's requests in the real Tauri app, in a throwaway home:
# a Word document and a Markdown file opened from the command line, the
# note exported as PDF (WeasyPrint) and as a Markdown vault, and a folder
# of Markdown opened. Drives the view with scripts/tauri-checks/wp3.js
# (NOTER_TAURI_SCRIPT) and answers GTK's folder panels with XTest
# (scripts/tauri-checks/xtype.py); checks the files.
#
#   xvfb-run -a -s "-screen 0 1600x1000x24" dbus-run-session -- \
#     scripts/tauri-check-wp3.sh <new folder> desktop/target/release/noter-tauri
#
# Writes <folder>/wp3.{png,log} and panel-*.png; exits 1 on a failed check.
OUT=$(realpath -m "$1"); APPBIN=$(realpath "$2")
REPO=$(cd "$(dirname "$0")/.." && pwd)
HOME_DIR="$OUT/home"; VAULT="$HOME_DIR/Noter"; DOCS="$HOME_DIR/docs"
mkdir -p "$VAULT/vault/sub" "$DOCS"
# A Word document (made by Noter's own writer), a Markdown note, a small vault.
(cd "$REPO" && bun -e '
  import { writeFileSync } from "node:fs";
  import { emptyDoc, heading, newPage, paragraph, table } from "./src/shared/document";
  import { docxEntries } from "./src/shared/docx";
  import { zip } from "./test/helpers/zip";
  const doc = emptyDoc("Report");
  doc.pages = [newPage("Report", [heading("Quarterly report", 1), paragraph("Numbers went <b>up</b>."), table(2, 2)])];
  writeFileSync(process.argv[1], zip(docxEntries(doc)));
' "$DOCS/report.docx")
printf '# Ideas\n\nA Markdown note with a [[link]].\n\n- one\n- two\n' > "$DOCS/Ideas.md"
printf '# Home\n\nSee [[Other]].\n' > "$VAULT/vault/Home.md"
printf '# Other\n\nBack [[Home]].\n' > "$VAULT/vault/Other.md"
printf 'Deep note.\n' > "$VAULT/vault/sub/deep.md"
export HOME="$HOME_DIR" LIBGL_ALWAYS_SOFTWARE=1 WEBKIT_DISABLE_DMABUF_RENDERER=1 GTK_A11Y=none
export XDG_CONFIG_HOME="$HOME_DIR/.config" XDG_CACHE_HOME="$HOME_DIR/.cache" XDG_DATA_HOME="$HOME_DIR/.local/share"
# Under Xvfb, never on the desktop's own Wayland display.
unset WAYLAND_DISPLAY
export GDK_BACKEND=x11
cd "$OUT" || exit 1
FAILED=0
check() { if eval "$2"; then echo "ok   $1"; else echo "FAIL $1"; FAILED=1; fi; }

LOG="$OUT/wp3.log"
NOTER_TAURI_SCRIPT="$REPO/scripts/tauri-checks/wp3.js" "$APPBIN" "$DOCS/Ideas.md" "$DOCS/report.docx" > "$LOG" 2>&1 &
APP=$!
answered=""
for _ in $(seq 1 360); do
  grep -q -E "WP3 (DONE|FAIL)" "$LOG" && break
  for panel in export folder; do
    if grep -q "WP3 PANEL $panel" "$LOG" && [[ $answered != *"$panel"* ]]; then
      answered="$answered $panel"
      sleep 2
      ffmpeg -loglevel error -y -f x11grab -video_size 1600x1000 -i "$DISPLAY" -frames:v 1 "$OUT/panel-$panel.png"
      # The panel opens in ~/Noter. The export goes there (Enter: the folder on show); the folder to
      # open is ~/Noter/vault, typed by its name (a path typed whole would race GTK's completion,
      # which inserts the common prefix of several matches as it goes). Enter again if the panel is still up.
      if [ "$panel" = export ]; then python3 "$REPO/scripts/tauri-checks/xtype.py" "" Return
      else python3 "$REPO/scripts/tauri-checks/xtype.py" "vault" Return; fi
      sleep 1.5
      said="WP3 markdown:"; [ "$panel" = folder ] && said="WP3 folder:"
      grep -q "$said" "$LOG" || python3 "$REPO/scripts/tauri-checks/xtype.py" "" Return
    fi
  done
  sleep 0.5
done
sleep 1
ffmpeg -loglevel error -y -f x11grab -video_size 1600x1000 -i "$DISPLAY" -frames:v 1 "$OUT/wp3.png"
kill "$APP"; wait "$APP" 2>/dev/null
grep "WP3" "$LOG"

check "the Word document and the Markdown note opened in tabs" 'grep -q -E "WP3 opened .*(report.*Ideas|Ideas.*report)" "$LOG"'
check "both are in the recent list" 'grep -q "report.docx" "$VAULT/preferences.json" && grep -q "Ideas.md" "$VAULT/preferences.json"'
check "the PDF was written by WeasyPrint" 'ls "$VAULT"/*.pdf >/dev/null 2>&1 && head -c 5 "$(ls "$VAULT"/*.pdf | head -1)" | grep -q "%PDF-"'
check "the Markdown vault was written where the panel said" 'ls "$VAULT"/report/*.md >/dev/null 2>&1'
check "the folder of Markdown opened as a note" 'grep -q "WP3 folder: .*vault" "$LOG"'
check "no request failed" '! grep -h -E "WP3 FAIL|not ported" "$LOG"'
exit $FAILED
