#!/usr/bin/env python3
"""Installs the workspace grid on this Cinnamon desktop: links the extension,
the panel applet and the rename script into place, swaps the
workspace-grid@hernejj applet for the indicator, enables the extension and
adds the rename and Expo shortcuts. Safe to run more than once. Cinnamon's
default Ctrl+Alt+Delete (log out) is unbound to make room for the removal key."""
import os
import re
import subprocess
import sys
import time
from gi.repository import Gio

HERE = os.path.dirname(os.path.abspath(__file__))
HOME = os.path.expanduser("~")
EXTENSION = "workspace-grid@nventuro"
APPLET = "workspace-grid-indicator@nventuro"
OLD_APPLET = "workspace-grid@hernejj"
WM_SCHEMA = "org.cinnamon.desktop.wm.preferences"
LINKS = [
    (f"{HERE}/{EXTENSION}", f"{HOME}/.local/share/cinnamon/extensions/{EXTENSION}"),
    (f"{HERE}/{APPLET}", f"{HOME}/.local/share/cinnamon/applets/{APPLET}"),
    (f"{HERE}/rename-workspace", f"{HOME}/bin/rename-workspace"),
]
SHORTCUTS = [
    ("Rename workspace", f"{HOME}/bin/rename-workspace", "<Control><Alt>n"),
    ("Show Expo",
     "dbus-send --session --dest=org.Cinnamon --type=method_call /org/Cinnamon org.Cinnamon.ShowExpo",
     "<Control><Alt>e"),
]


def link(source, target):
    if os.path.islink(target):
        if os.readlink(target) == source:
            return
        os.remove(target)
    elif os.path.exists(target):
        sys.exit(f"{target} exists and is not a symlink; move it away first")
    os.makedirs(os.path.dirname(target), exist_ok=True)
    os.symlink(source, target)
    print(f"linked {target}")


def workspace_count():
    # A fresh process sees Muffin's writes; this one would need a main loop to.
    return int(subprocess.check_output(["gsettings", "get", WM_SCHEMA, "num-workspaces"]))


for source, target in LINKS:
    link(source, target)

cinnamon = Gio.Settings.new("org.cinnamon")

applets = cinnamon.get_strv("enabled-applets")
old = [a for a in applets if f":{OLD_APPLET}:" in a]
has_indicator = any(f":{APPLET}:" in a for a in applets)
if old or not has_indicator:
    count = workspace_count()
    updated = [a for a in applets if a not in old]
    if not has_indicator:
        applet_id = cinnamon.get_int("next-applet-id")
        cinnamon.set_int("next-applet-id", applet_id + 1)
        panel, zone, position = (old[0] if old else "panel1:right:0").split(":")[:3]
        updated.append(f"{panel}:{zone}:{position}:{APPLET}:{applet_id}")
        print(f"added {APPLET} to {panel} {zone}")
    cinnamon.set_strv("enabled-applets", updated)
    Gio.Settings.sync()
    if old:
        print(f"removed {OLD_APPLET}, waiting for Cinnamon to unload it")
        deadline = time.time() + 5
        while time.time() < deadline and workspace_count() >= count:
            time.sleep(0.2)
        subprocess.run(["gsettings", "set", WM_SCHEMA, "num-workspaces", str(count)], check=True)
        print(f"workspace count restored to {count}")

media_keys = Gio.Settings.new("org.cinnamon.desktop.keybindings.media-keys")
logout = media_keys.get_strv("logout")
if "<Control><Alt>Delete" in logout:
    media_keys.set_strv("logout", [b for b in logout if b != "<Control><Alt>Delete"])
    print("unbound Ctrl+Alt+Delete from Log out; the grid uses it")

extensions = cinnamon.get_strv("enabled-extensions")
if EXTENSION not in extensions:
    cinnamon.set_strv("enabled-extensions", extensions + [EXTENSION])
    print(f"enabled {EXTENSION}")

keybindings = Gio.Settings.new("org.cinnamon.desktop.keybindings")
ids = keybindings.get_strv("custom-list")


def custom(cid):
    return Gio.Settings.new_with_path("org.cinnamon.desktop.keybindings.custom-keybinding",
                                      f"/org/cinnamon/desktop/keybindings/custom-keybindings/{cid}/")


existing = {custom(i).get_string("name") for i in ids if i != "__dummy__"}
n = max([int(m.group(1)) for i in ids for m in [re.fullmatch(r"custom(\d+)", i)] if m], default=-1) + 1
for name, command, binding in SHORTCUTS:
    if name in existing:
        continue
    cid = f"custom{n}"
    n += 1
    s = custom(cid)
    s.set_string("name", name)
    s.set_string("command", command)
    s.set_strv("binding", [binding])
    ids.append(cid)
    print(f"added shortcut {name!r} on {binding}")
keybindings.set_strv("custom-list", ids)
Gio.Settings.sync()
print("done")
