#!/usr/bin/env python3
"""Types into the focused window of $DISPLAY with XTest (no xdotool needed):
`xtype.py <text> [key…]` types the text, then presses each named key
(an X keysym name: Return, Escape, Tab). Used by scripts/tauri-check-wp3.sh
to answer GTK's file panels under Xvfb; never point it at a real desktop."""
import ctypes
import os
import sys
import time

# The pause after each key: GTK's location box completes as it goes, and a key that comes before the
# completion has settled is added after it instead of replacing it.
GAP = float(os.environ.get("XTYPE_GAP", "0.25"))

x11 = ctypes.cdll.LoadLibrary("libX11.so.6")
xtst = ctypes.cdll.LoadLibrary("libXtst.so.6")
x11.XOpenDisplay.restype = ctypes.c_void_p
x11.XStringToKeysym.restype = ctypes.c_ulong
x11.XKeysymToKeycode.argtypes = [ctypes.c_void_p, ctypes.c_ulong]
x11.XKeycodeToKeysym.argtypes = [ctypes.c_void_p, ctypes.c_ubyte, ctypes.c_int]
x11.XKeycodeToKeysym.restype = ctypes.c_ulong
x11.XFlush.argtypes = [ctypes.c_void_p]
xtst.XTestFakeKeyEvent.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.c_int, ctypes.c_ulong]

display = x11.XOpenDisplay(None)
if not display:
    sys.exit("no X display")

NAMES = {"/": "slash", ".": "period", "-": "minus", "_": "underscore", " ": "space", "~": "asciitilde", ":": "colon"}
SHIFT = x11.XKeysymToKeycode(display, x11.XStringToKeysym(b"Shift_L"))


def press(keysym_name: str) -> None:
    keysym = x11.XStringToKeysym(keysym_name.encode())
    code = x11.XKeysymToKeycode(display, keysym)
    if not code:
        sys.exit(f"no key for {keysym_name}")
    shifted = x11.XKeycodeToKeysym(display, code, 0) != keysym
    if shifted:
        xtst.XTestFakeKeyEvent(display, SHIFT, True, 0)
    xtst.XTestFakeKeyEvent(display, code, True, 0)
    xtst.XTestFakeKeyEvent(display, code, False, 0)
    if shifted:
        xtst.XTestFakeKeyEvent(display, SHIFT, False, 0)
    x11.XFlush(display)
    time.sleep(GAP)


for char in sys.argv[1] if len(sys.argv) > 1 else "":
    press(NAMES.get(char, char))
for key in sys.argv[2:]:
    time.sleep(0.4)
    press(key)
