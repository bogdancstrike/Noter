#!/usr/bin/env python3
"""Real Wayland for the end-to-end tests (`bun run e2e --wayland`).

Run inside a private D-Bus session with a throwaway HOME and runtime dir:
starts a headless GNOME Shell of its own (never the desktop's), then the
command given, and carries out the input scripts/e2einput.ts writes to the
FIFO $NOTER_E2E_WL_INPUT, one JSON object a line, through Mutter's
RemoteDesktop interface: what the app gets is what a mouse on a GNOME
Wayland desktop sends it. Points are in the app window, whose place only
the shell knows.
"""
import ctypes
import json
import os
import subprocess
import sys
import time

import gi

gi.require_version("Gio", "2.0")
from gi.repository import Gio, GLib  # noqa: E402

SIZE = "1600x1000"
SOCKET = "noter-e2e"
BUTTONS = {1: 0x110, 2: 0x112, 3: 0x111}

x11 = ctypes.CDLL("libX11.so.6")
x11.XStringToKeysym.restype = ctypes.c_ulong
x11.XStringToKeysym.argtypes = [ctypes.c_char_p]

subprocess.run(["gsettings", "set", "org.gnome.shell", "welcome-dialog-last-shown-version", "999"], check=False)
shell = subprocess.Popen(
    ["gnome-shell", "--headless", "--no-x11", "--unsafe-mode", f"--virtual-monitor={SIZE}", f"--wayland-display={SOCKET}"],
    stdout=open(os.environ["NOTER_E2E_OUT"] + "/shell.log", "w"),
    stderr=subprocess.STDOUT,
)
bus = Gio.bus_get_sync(Gio.BusType.SESSION)


def call(name, path, iface, method, args=None):
    return bus.call_sync(name, path, iface, method, args, None, Gio.DBusCallFlags.NONE, 10000, None)


def ready(run, seconds=30):
    end = time.time() + seconds
    while True:
        try:
            return run()
        except GLib.Error:
            if time.time() > end or shell.poll() is not None:
                raise
            time.sleep(0.2)


def js(code):
    ok, value = call("org.gnome.Shell", "/org/gnome/Shell", "org.gnome.Shell", "Eval", GLib.Variant("(s)", (code,))).unpack()
    if not ok:
        raise RuntimeError(f"shell: {value}")
    return json.loads(value) if value else None


RD = "org.gnome.Mutter.RemoteDesktop"
ready(lambda: js("1"))
session = ready(lambda: call(RD, "/org/gnome/Mutter/RemoteDesktop", RD, "CreateSession")).unpack()[0]


def remote(method, signature=None, *args):
    call(RD, session, RD + ".Session", method, GLib.Variant(signature, args) if signature else None)


remote("Start")
js("Main.overview.hide(); 1")

pointer = None


def window():
    return js(
        "(() => { const w = global.get_window_actors().map(a => a.meta_window).find(w => w.get_window_type() === 0);"
        " if (!w) return null; if (Main.overview.visible) Main.overview.hide(); if (!w.has_focus()) w.activate(global.get_current_time());"
        " const r = w.get_frame_rect(); return [r.x, r.y]; })()"
    )


def move(x, y):
    global pointer
    at = place()
    to = (at[0] + x, at[1] + y)
    if pointer is None:
        pointer = tuple(js("global.get_pointer().slice(0, 2)"))
    remote("NotifyPointerMotionRelative", "(dd)", to[0] - pointer[0], to[1] - pointer[1])
    pointer = to


where = None


def place():
    """Where the window is; asked for once it is there."""
    global where
    while where is None:
        where = window()
        if where is None:
            time.sleep(0.1)
    return where


def do(request):
    op = request["op"]
    if op == "move":
        move(request["x"], request["y"])
    elif op == "button":
        remote("NotifyPointerButton", "(ib)", BUTTONS[request["button"]], request["down"])
    elif op == "key":
        remote("NotifyKeyboardKeysym", "(ub)", x11.XStringToKeysym(request["sym"].encode()), request["down"])
    elif op == "shot":
        call("org.gnome.Shell", "/org/gnome/Shell/Screenshot", "org.gnome.Shell.Screenshot", "Screenshot", GLib.Variant("(bbs)", (False, False, request["file"])))


fifo = os.environ["NOTER_E2E_WL_INPUT"]
os.mkfifo(fifo)
env = {**os.environ, "WAYLAND_DISPLAY": SOCKET, "GDK_BACKEND": "wayland"}
env.pop("DISPLAY", None)
child = subprocess.Popen(sys.argv[1:], env=env)
code = 1
try:
    fd = os.open(fifo, os.O_RDONLY | os.O_NONBLOCK)
    rest = b""
    while child.poll() is None:
        try:
            chunk = os.read(fd, 65536)
        except BlockingIOError:
            chunk = b""
        if not chunk:
            time.sleep(0.002)
            continue
        *lines, rest = (rest + chunk).split(b"\n")
        for line in lines:
            try:
                do(json.loads(line))
            except Exception as error:  # the run goes on; the scenario says what it missed
                print(f"E2E-LOG wayland input: {error}", flush=True)
    code = child.returncode
finally:
    shell.terminate()
sys.exit(code)
