#!/usr/bin/env python3
"""X11 driver for scripts/tauri-shell-check.ts (python-xlib; the script makes
its own venv with uv): real input through XTest, window questions, and a
minimal window manager, so maximise, minimise and the close button can be
checked under Xvfb, which has none.

  xdrive.py wm <log>                 run the window manager (until killed), logging what clients ask
  xdrive.py find <name>              the id of the top-level window whose name contains <name>
  xdrive.py windows                  every top-level window: id, mapped, geometry, name
  xdrive.py geometry <id>            x y width height of a window (root coordinates)
  xdrive.py state <id>               WM_STATE and _NET_WM_STATE of a window
  xdrive.py close <id>               what a window manager's close button sends (WM_DELETE_WINDOW)
  xdrive.py configure <id> x y w h   moves and resizes a window, as a window manager would
  xdrive.py click <x> <y> [button]   a click at a root position
  xdrive.py drag <x0> <y0> <x1> <y1> press, move in steps, release
  xdrive.py move <x> <y>             the pointer to a root position
  xdrive.py key <combo>...           key presses, e.g. ctrl+a Escape Tab Return
  xdrive.py type <text>              text typed key by key
  xdrive.py clipboard <text> <secs>  owns the CLIPBOARD with <text> for <secs> seconds (GTK)
"""
import sys
import time

from Xlib import X, XK, Xatom, display, protocol
from Xlib.ext import xtest

d = display.Display()
root = d.screen().root
W, H = d.screen().width_in_pixels, d.screen().height_in_pixels


def atom(name):
    return d.intern_atom(name)


def name_of(win):
    try:
        prop = win.get_full_property(atom("_NET_WM_NAME"), atom("UTF8_STRING"))
        if prop and prop.value:
            return prop.value.decode("utf-8", "replace") if isinstance(prop.value, bytes) else str(prop.value)
        wm = win.get_wm_name()
        return wm if isinstance(wm, str) else (wm.decode("utf-8", "replace") if wm else "")
    except Exception:
        return ""


def toplevels():
    """Windows with a name, searched below the root (GTK's top-levels are the root's children)."""
    out = []
    for win in root.query_tree().children:
        try:
            attrs = win.get_attributes()
        except Exception:
            continue
        out.append((win, attrs.map_state == X.IsViewable, name_of(win)))
    return out


def geometry(win):
    g = win.get_geometry()
    at = win.translate_coords(root, 0, 0)
    return (-at.x, -at.y, g.width, g.height)


def set_state(win, state):
    win.change_property(atom("WM_STATE"), atom("WM_STATE"), 32, [state, 0])


def net_state(win):
    prop = win.get_full_property(atom("_NET_WM_STATE"), Xatom.ATOM)
    return [d.get_atom_name(a) for a in (prop.value if prop else [])]


def set_net_state(win, names):
    win.change_property(atom("_NET_WM_STATE"), Xatom.ATOM, 32, [atom(n) for n in names])


def run_wm(log_path):
    log = open(log_path, "a", buffering=1)
    root.change_attributes(event_mask=X.SubstructureRedirectMask | X.SubstructureNotifyMask)
    check = root.create_window(-10, -10, 1, 1, 0, X.CopyFromParent)
    check.change_property(atom("_NET_WM_NAME"), atom("UTF8_STRING"), 8, b"xdrive-wm")
    for win in (root, check):
        win.change_property(atom("_NET_SUPPORTING_WM_CHECK"), Xatom.WINDOW, 32, [check.id])
    supported = ["_NET_WM_STATE", "_NET_WM_STATE_MAXIMIZED_VERT", "_NET_WM_STATE_MAXIMIZED_HORZ", "_NET_WM_STATE_HIDDEN",
                 "_NET_WM_STATE_FULLSCREEN", "_NET_WM_STATE_FOCUSED", "_NET_ACTIVE_WINDOW", "_NET_SUPPORTING_WM_CHECK",
                 "_NET_WM_NAME", "_NET_CLOSE_WINDOW", "_NET_WM_MOVERESIZE", "_NET_FRAME_EXTENTS", "_NET_WORKAREA"]
    root.change_property(atom("_NET_SUPPORTED"), Xatom.ATOM, 32, [atom(n) for n in supported])
    root.change_property(atom("_NET_WORKAREA"), Xatom.CARDINAL, 32, [0, 0, W, H])
    d.sync()
    saved = {}

    def activate(win):
        win.map()
        set_state(win, 1)
        states = [s for s in net_state(win) if s != "_NET_WM_STATE_HIDDEN"]
        set_net_state(win, list(dict.fromkeys(states + ["_NET_WM_STATE_FOCUSED"])))
        win.set_input_focus(X.RevertToPointerRoot, X.CurrentTime)
        root.change_property(atom("_NET_ACTIVE_WINDOW"), Xatom.WINDOW, 32, [win.id])

    print("wm ready", file=log)
    while True:
        e = d.next_event()
        try:
            if e.type == X.MapRequest:
                e.window.change_property(atom("_NET_FRAME_EXTENTS"), Xatom.CARDINAL, 32, [0, 0, 0, 0])
                activate(e.window)
                print(f"map {e.window.id:#x} {name_of(e.window)!r}", file=log)
            elif e.type == X.ConfigureRequest:
                values = {}
                for flag, key in ((X.CWX, "x"), (X.CWY, "y"), (X.CWWidth, "width"), (X.CWHeight, "height")):
                    if e.value_mask & flag:
                        values[key] = getattr(e, key)
                if values:
                    e.window.configure(**values)
            elif e.type == X.ClientMessage:
                kind = d.get_atom_name(e.client_type)
                data = e.data[1]
                win = e.window
                print(f"message {kind} {win.id:#x} {list(data)[:3]}", file=log)
                if kind == "_NET_WM_STATE":
                    action, props = data[0], [d.get_atom_name(a) for a in data[1:3] if a]
                    states = net_state(win)
                    for prop in props:
                        on = prop in states
                        want = (action == 1) or (action == 2 and not on)
                        if want and not on:
                            states.append(prop)
                        elif not want and on:
                            states.remove(prop)
                    maximized = "_NET_WM_STATE_MAXIMIZED_VERT" in states and "_NET_WM_STATE_MAXIMIZED_HORZ" in states
                    full = "_NET_WM_STATE_FULLSCREEN" in states
                    if (maximized or full) and win.id not in saved:
                        saved[win.id] = geometry(win)
                        win.configure(x=0, y=0, width=W, height=H)
                    elif not (maximized or full) and win.id in saved:
                        x, y, w, h = saved.pop(win.id)
                        win.configure(x=x, y=y, width=w, height=h)
                    set_net_state(win, states)
                elif kind == "WM_CHANGE_STATE" and data[0] == 3:
                    win.unmap()
                    set_state(win, 3)
                    set_net_state(win, [s for s in net_state(win) if s != "_NET_WM_STATE_FOCUSED"] + ["_NET_WM_STATE_HIDDEN"])
                elif kind == "_NET_ACTIVE_WINDOW":
                    activate(win)
                elif kind == "_NET_CLOSE_WINDOW":
                    send_delete(win)
            d.flush()
        except Exception as error:  # a window gone mid-request
            print(f"error {error}", file=log)


def send_delete(win):
    event = protocol.event.ClientMessage(window=win, client_type=atom("WM_PROTOCOLS"), data=(32, [atom("WM_DELETE_WINDOW"), X.CurrentTime, 0, 0, 0]))
    win.send_event(event)
    d.flush()


def keycode(name):
    names = {"ctrl": "Control_L", "shift": "Shift_L", "alt": "Alt_L", "super": "Super_L", "plus": "plus", "minus": "minus",
             "equal": "equal", "esc": "Escape", "enter": "Return", "space": "space"}
    sym = XK.string_to_keysym(names.get(name, name))
    if sym == 0 and len(name) == 1:
        sym = ord(name)
    code = d.keysym_to_keycode(sym)
    if not code:
        raise SystemExit(f"no key for {name!r}")
    return code


def press(codes):
    for code in codes:
        xtest.fake_input(d, X.KeyPress, code)
    for code in reversed(codes):
        xtest.fake_input(d, X.KeyRelease, code)
    d.sync()
    time.sleep(0.05)


def type_text(text):
    shift = keycode("shift")
    for ch in text:
        sym = XK.string_to_keysym({" ": "space", "\n": "Return", ".": "period", ",": "comma", "-": "minus", "'": "apostrophe", "!": "exclam"}.get(ch, ch))
        code = d.keysym_to_keycode(sym)
        needs_shift = ch.isupper() or ch in "!"
        press(([shift] if needs_shift else []) + [code])


def pointer(x, y):
    xtest.fake_input(d, X.MotionNotify, x=int(x), y=int(y))
    d.sync()


def button(which, down):
    xtest.fake_input(d, X.ButtonPress if down else X.ButtonRelease, int(which))
    d.sync()


def own_clipboard(text, seconds):
    import gi
    gi.require_version("Gtk", "3.0")
    from gi.repository import GLib, Gtk, Gdk
    clipboard = Gtk.Clipboard.get(Gdk.SELECTION_CLIPBOARD)
    clipboard.set_text(text, -1)
    GLib.timeout_add(int(float(seconds) * 1000), Gtk.main_quit)
    print("clipboard set", flush=True)
    Gtk.main()


def main(argv):
    cmd, args = argv[0], argv[1:]
    if cmd == "wm":
        run_wm(args[0])
    elif cmd == "find":
        for win, mapped, name in toplevels():
            if args[0] in name:
                print(f"{win.id}")
                return
        raise SystemExit(1)
    elif cmd == "windows":
        for win, mapped, name in toplevels():
            if name:
                print(win.id, "mapped" if mapped else "unmapped", *geometry(win), repr(name))
    elif cmd == "geometry":
        print(*geometry(d.create_resource_object("window", int(args[0]))))
    elif cmd == "state":
        win = d.create_resource_object("window", int(args[0]))
        prop = win.get_full_property(atom("WM_STATE"), atom("WM_STATE"))
        print("WM_STATE", prop.value[0] if prop else "-", *net_state(win))
    elif cmd == "close":
        send_delete(d.create_resource_object("window", int(args[0])))
    elif cmd == "configure":
        win = d.create_resource_object("window", int(args[0]))
        x, y, w, h = map(int, args[1:5])
        win.configure(x=x, y=y, width=w, height=h)
        d.sync()
    elif cmd == "move":
        pointer(args[0], args[1])
    elif cmd == "click":
        pointer(args[0], args[1])
        time.sleep(0.05)
        which = int(args[2]) if len(args) > 2 else 1
        button(which, True)
        time.sleep(0.05)
        button(which, False)
    elif cmd == "drag":
        x0, y0, x1, y1 = map(float, args[:4])
        pointer(x0, y0)
        time.sleep(0.1)
        button(1, True)
        for step in range(1, 21):
            pointer(x0 + (x1 - x0) * step / 20, y0 + (y1 - y0) * step / 20)
            time.sleep(0.03)
        time.sleep(0.2)
        button(1, False)
    elif cmd == "key":
        for combo in args:
            press([keycode(part) for part in combo.split("+")])
    elif cmd == "type":
        type_text(" ".join(args))
    elif cmd == "clipboard":
        own_clipboard(args[0], args[1])
    else:
        raise SystemExit(__doc__)


if __name__ == "__main__":
    main(sys.argv[1:])
