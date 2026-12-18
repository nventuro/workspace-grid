# workspace-grid

A 2D workspace grid for Cinnamon, driven from the keyboard.

Cinnamon lays workspaces out in a single row. This adds:

- a grid that grows as you push past its edge: down from the bottom row adds
  a row, right from the last column adds a column, and existing workspaces
  never move
- Ctrl+Alt+Up/Down navigation inside the grid (Left/Right and the
  Ctrl+Alt+Shift carry-window keys are Cinnamon's own and just work)
- the grid drawn in the workspace popup and on the panel
- cells turning orange while every Claude Code session in that workspace is
  ready, be it finished or asking something; it goes by the terminals'
  titles, so it also works over ssh, but only for the visible tab of a terminal
  window
- every new workspace named "empty workspace" and drawn in lighter colours in
  the popup until renamed, and a shortcut to rename the current one
- a single workspace at login; the grid is rebuilt from there with the push
  keys (a Cinnamon restart within the session keeps it)

## Keys

| Key | Action |
| --- | --- |
| Ctrl+Alt+Arrow | move within the grid |
| Ctrl+Alt+Shift+Arrow | move, carrying the focused window |
| Ctrl+Alt+Super+Arrow | move, adding a row or column when at the bottom or right edge |
| Ctrl+Alt+Shift+Super+Arrow | same, carrying the focused window |
| Ctrl+Alt+Space | show the grid popup |
| Ctrl+Alt+Delete | remove the row or column you're in, whichever is empty; both from the bottom-right corner; if only the workspace itself is empty, rename it to "empty workspace" |
| Ctrl+Alt+N | rename the current workspace |
| Ctrl+Alt+E | Expo: Insert adds a workspace, Delete removes the selected one, Esc closes |

Ctrl+Alt+Delete tries the row first, then the column, and only removes
one with no windows on any of its workspaces. If neither can go but the
current workspace has no windows, it is renamed back to "empty workspace".
Otherwise the popup names the workspaces that have windows. Cinnamon's own
removal (Expo's Delete) still works but removes exactly one workspace, so the
grid reflows to stay a full rectangle.

## Install

Clone on the Cinnamon machine and run `python3 setup.py`. It symlinks the
extension, the panel applet and the rename script into place, replaces the
`workspace-grid@hernejj` applet with the indicator if present, enables the
extension, adds the shortcuts and unbinds Cinnamon's default Ctrl+Alt+Delete
(log out, still available from the menu). Cinnamon picks everything up live;
if a key doesn't respond, restart Cinnamon (Alt+F2, `r`, Enter). The rename
dialog needs `zenity`.

### Without the script

Copy `workspace-grid@nventuro/` into `~/.local/share/cinnamon/extensions/`,
`workspace-grid-indicator@nventuro/` into `~/.local/share/cinnamon/applets/`
and `rename-workspace` into `~/bin/` (executable). Then in System Settings:

- Applets: remove "Workspace grid (2D) and switcher" if installed (its
  removal collapses all windows onto workspace 1 once) and add "Workspace
  grid indicator" to the panel
- Extensions: enable "Workspace grid"
- Keyboard, Shortcuts, Custom Shortcuts: add `~/bin/rename-workspace` on
  Ctrl+Alt+N and
  `dbus-send --session --dest=org.Cinnamon --type=method_call /org/Cinnamon org.Cinnamon.ShowExpo`
  on Ctrl+Alt+E
- Keyboard, Shortcuts, System: clear the "Log out" binding so Ctrl+Alt+Delete
  is free

Keys, the popup's cell and text size, and the cell colours per workspace
name are constants at the top of `workspace-grid@nventuro/extension.js`. The
orange ones are at the top of `workspace-grid-indicator@nventuro/applet.js`;
the popup only shows them while that applet is on a panel.

## Layout

- `workspace-grid@nventuro/`: the extension (layout, keys, popup grid)
- `workspace-grid-indicator@nventuro/`: the panel applet
- `rename-workspace`: the rename dialog
- `setup.py`: installer

## Attribution

Inspired by the [Workspace grid (2D) and switcher](https://cinnamon-spices.linuxmint.com/applets/view/116)
applet by Jason J. Herne, which this replaces. Written from scratch so the
grid survives Cinnamon reloading applets on monitor changes, and can grow.
