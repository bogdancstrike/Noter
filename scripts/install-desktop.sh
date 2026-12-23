#!/bin/sh
# Makes the desktop know Noter: an entry in the applications menu, and
# Microsoft Project files (.mpp, .mpt, .mpx) and Noter's own notes
# (.noter, .noter.html) opening in it with a double-click. Noter is also offered
# under "Open with" for other project formats MPXJ reads (.xer, .pod,
# .gan). It does not take over .xml, .xlsx or .csv, which belong to other
# applications; open those from Noter's Project menu.
#
#   scripts/install-desktop.sh            install for the current user
#   scripts/install-desktop.sh --remove   take it all out again
#
# Everything goes under ~/.local; nothing needs root.

set -e
here="$(cd "$(dirname "$(realpath "$0")")" && pwd)"
repo="$(dirname "$here")"
apps="$HOME/.local/share/applications"
mime="$HOME/.local/share/mime"
desktop="$apps/noter.desktop"
types="application/vnd.ms-project application/x-mpx application/x-noter-note application/x-primavera-xer application/x-projectlibre application/x-ganttproject text/markdown inode/directory"
defaults="application/vnd.ms-project application/x-mpx application/x-noter-note"

if [ "$1" = "--remove" ]; then
  rm -f "$desktop" "$mime/packages/noter.xml"
  update-mime-database "$mime" >/dev/null 2>&1 || true
  update-desktop-database "$apps" >/dev/null 2>&1 || true
  echo "Noter's desktop entry and file types are removed."
  exit 0
fi

mkdir -p "$apps" "$mime/packages"

cat > "$mime/packages/noter.xml" <<XML
<?xml version="1.0" encoding="UTF-8"?>
<mime-info xmlns="http://www.freedesktop.org/standards/shared-mime-info">
  <!-- .mpp is also Musepack audio on most systems: a heavier glob, and
       the OLE compound-file header every Project file starts with. -->
  <mime-type type="application/vnd.ms-project">
    <comment>Microsoft Project plan</comment>
    <sub-class-of type="application/x-ole-storage"/>
    <magic priority="80">
      <match type="string" value="\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1" offset="0"/>
    </magic>
    <glob pattern="*.mpp" weight="80"/>
    <glob pattern="*.mpt" weight="80"/>
  </mime-type>
  <mime-type type="application/x-mpx">
    <comment>MPX project plan</comment>
    <glob pattern="*.mpx"/>
  </mime-type>
  <mime-type type="application/x-noter-note">
    <comment>Noter note</comment>
    <sub-class-of type="text/html"/>
    <glob pattern="*.noter.html" weight="80"/>
    <glob pattern="*.noter" weight="80"/>
  </mime-type>
  <mime-type type="application/x-primavera-xer">
    <comment>Primavera project plan</comment>
    <glob pattern="*.xer"/>
  </mime-type>
  <mime-type type="application/x-projectlibre">
    <comment>ProjectLibre project plan</comment>
    <glob pattern="*.pod"/>
  </mime-type>
  <mime-type type="application/x-ganttproject">
    <comment>GanttProject plan</comment>
    <glob pattern="*.gan"/>
  </mime-type>
</mime-info>
XML

mimetypes="$(echo "$types" | tr ' ' ';');"
cat > "$desktop" <<DESKTOP
[Desktop Entry]
Version=1.0
Type=Application
Name=Noter
GenericName=Notes, diagrams and project plans
Comment=Notes with diagrams and project plans; opens Microsoft Project files
Exec="$here/noter-open" %F
Icon=$repo/assets/icon.png
Terminal=false
StartupWMClass=noter-tauri
Categories=Office;ProjectManagement;
MimeType=$mimetypes
DESKTOP

update-mime-database "$mime" >/dev/null 2>&1 || true
update-desktop-database "$apps" >/dev/null 2>&1 || true
# xdg-mime writes mimeapps.list there and fails on a fresh account without it.
mkdir -p "${XDG_CONFIG_HOME:-$HOME/.config}"
for type in $defaults; do
  xdg-mime default noter.desktop "$type"
done

echo "Noter is in your applications menu, and opens .mpp, .mpt, .mpx, .noter and .noter.html files."
echo "Check:  xdg-mime query filetype some-plan.mpp   (should say application/vnd.ms-project)"
