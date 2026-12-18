const Clutter = imports.gi.Clutter;
const Gio = imports.gi.Gio;
const GLib = imports.gi.GLib;
const Meta = imports.gi.Meta;
const St = imports.gi.St;
const ByteArray = imports.byteArray;
const AppletManager = imports.ui.appletManager;
const Main = imports.ui.main;
const WorkspaceOsd = imports.ui.workspaceOsd;

const UUID = 'workspace-grid@nventuro';
const INDICATOR_UUID = 'workspace-grid-indicator@nventuro';
const EMPTY_WORKSPACE_NAME = 'empty workspace';

// Ctrl+Alt+arrows move within the grid. These keep going past its edge: down
// from the bottom row adds a row, right from the last column adds a column.
// The Shift variant carries the focused window along.
const PUSH_MODIFIERS = '<Control><Alt><Super>';
const PUSH_WINDOW_MODIFIERS = '<Control><Alt><Shift><Super>';
// Shows the grid popup without switching workspace.
const SHOW_GRID_KEY = '<Control><Alt>space';
// Removes the current row, column, or both from the bottom-right corner,
// whichever has no windows. When neither can go, renames the current
// workspace back to EMPTY_WORKSPACE_NAME if it has no windows, and refuses
// with a message in the popup otherwise.
const REMOVE_KEY = '<Control><Alt>Delete';
const MESSAGE_TIMEOUT = 2000;
// Muffin mirrors every change to the workspace names into the root window's
// _NET_DESKTOP_NAMES property and, one X round trip later, applies whatever the
// property holds back to the setting, index by index. Names changed again in
// between are overwritten by that echo, so once this long has passed without
// further changes, the names last written are checked and written again.
const NAMES_SETTLE_TIME = 250;

// The popup is drawn in the middle of the screen with cells this size. Themes
// round the cells into circles unless the radius is set here.
const POPUP_CELL_WIDTH = 64;
const POPUP_CELL_HEIGHT = 36;
const POPUP_CELL_RADIUS = 4;
const POPUP_FONT_SIZE = '16pt';
// Cells of workspaces with these names are drawn in these colours instead of
// the theme's, one for the active cell and one for the rest.
const POPUP_CELL_COLORS = new Map([
    [EMPTY_WORKSPACE_NAME, { active: '#90bbf0', inactive: '#d3d3d3' }],
]);

const DIRECTIONS = {
    Up: [-1, 0],
    Down: [1, 0],
    Left: [0, -1],
    Right: [0, 1],
};

// Kept in the runtime dir so it lasts for the login session only: a Cinnamon
// restart keeps the grid, a fresh login starts over with one workspace.
const STATE_FILE = GLib.build_filenamev([GLib.get_user_runtime_dir(), UUID + '.json']);

let columns = 1;
let wmSettings = null;
let signals = [];
let namingSuppressed = false;
let originalOsdRedisplay = null;
let writtenNames = null;
let rewriteNamesId = 0;

function loadState() {
    try {
        let [, bytes] = GLib.file_get_contents(STATE_FILE);
        let state = JSON.parse(ByteArray.toString(bytes));
        if (Number.isInteger(state.columns) && state.columns > 0)
            columns = state.columns;
        return true;
    } catch (e) {
        return false;
    }
}

function saveState() {
    GLib.file_set_contents(STATE_FILE, JSON.stringify({ columns }));
}

function resetToOneWorkspace() {
    let manager = global.workspace_manager;
    manager.get_workspace_by_index(0).activate(global.get_current_time());
    while (manager.n_workspaces > 1)
        manager.remove_workspace(manager.get_workspace_by_index(manager.n_workspaces - 1), global.get_current_time());
    writeNames([]);
    columns = 1;
}

function applyLayout() {
    global.workspace_manager.override_workspace_layout(Meta.DisplayCorner.TOPLEFT, false, -1, columns);
}

function rowCount() {
    return Math.ceil(global.workspace_manager.n_workspaces / columns);
}

// The setting padded or cut to one entry per workspace: it may be shorter, and
// entries left past the end would otherwise name the next workspaces added.
function currentNames() {
    let names = wmSettings.get_strv('workspace-names');
    let count = global.workspace_manager.n_workspaces;
    while (names.length < count)
        names.push('');
    names.splice(count);
    return names;
}

function writeNames(names) {
    wmSettings.set_strv('workspace-names', names);
    writtenNames = names.slice();
    if (rewriteNamesId)
        GLib.source_remove(rewriteNamesId);
    rewriteNamesId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, NAMES_SETTLE_TIME, rewriteNames);
}

function rewriteNames() {
    rewriteNamesId = 0;
    let names = wmSettings.get_strv('workspace-names');
    if (names.length !== writtenNames.length || names.some((name, i) => name !== writtenNames[i]))
        writeNames(writtenNames);
    return GLib.SOURCE_REMOVE;
}

function appendWorkspace() {
    global.workspace_manager.append_new_workspace(false, global.get_current_time());
}

function onWorkspaceAdded(manager, index) {
    if (namingSuppressed)
        return;
    let names = currentNames();
    names[index] = EMPTY_WORKSPACE_NAME;
    writeNames(names);
}

// A workspace added outside the grid leaves the last row incomplete.
function completeLastRow() {
    while (global.workspace_manager.n_workspaces % columns !== 0)
        appendWorkspace();
}

function addRow() {
    for (let c = 0; c < columns; c++)
        appendWorkspace();
}

// Appends one workspace per row and moves each to the end of its row, names
// included, so every existing workspace keeps its cell as the grid widens.
function addColumn() {
    let manager = global.workspace_manager;
    let rows = rowCount();
    let oldCount = manager.n_workspaces;
    let names = currentNames();

    namingSuppressed = true;
    for (let r = 0; r < rows; r++) {
        appendWorkspace();
        names.push(EMPTY_WORKSPACE_NAME);
    }
    namingSuppressed = false;

    for (let r = 0; r < rows; r++) {
        let from = oldCount + r;
        let to = r * (columns + 1) + columns;
        if (from === to)
            continue;
        manager.reorder_workspace(manager.get_workspace_by_index(from), to);
        names.splice(to, 0, names.splice(from, 1)[0]);
    }
    writeNames(names);

    columns += 1;
    applyLayout();
    saveState();
}

function goTo(workspace, withWindow) {
    let window = withWindow ? global.display.focus_window : null;
    if (window && window.window_type !== Meta.WindowType.DESKTOP) {
        window.change_workspace(workspace);
        workspace.activate_with_focus(window, global.get_current_time());
    } else {
        workspace.activate(global.get_current_time());
    }
}

function switchWorkspace(direction) {
    let active = global.workspace_manager.get_active_workspace();
    let neighbor = active.get_neighbor(direction);
    if (neighbor && neighbor !== active)
        Main.wm.moveToWorkspace(neighbor, direction);
}

function pushWorkspace(key, withWindow) {
    let manager = global.workspace_manager;
    completeLastRow();
    let index = manager.get_active_workspace_index();
    let [dr, dc] = DIRECTIONS[key];
    let row = Math.floor(index / columns) + dr;
    let column = index % columns + dc;
    if (row < 0 || column < 0)
        return;
    if (column === columns)
        addColumn();
    else if (row === rowCount())
        addRow();
    goTo(manager.get_workspace_by_index(row * columns + column), withWindow);
}

function hasWindows(workspace) {
    return workspace.list_windows().some(window => Main.isInteresting(window) && !window.is_on_all_workspaces());
}

// Shows a message in the workspace popup, over the grid, for longer than a
// workspace switch would.
function showMessage(text) {
    let timeout = WorkspaceOsd.DISPLAY_TIMEOUT;
    WorkspaceOsd.DISPLAY_TIMEOUT = MESSAGE_TIMEOUT;
    Main.wm.showWorkspaceOSD();
    let index = global.workspace_manager.get_active_workspace_index();
    for (let osd of Object.values(Main.wm._workspaceOsds)) {
        if (osd)
            osd.display(index, text);
    }
    WorkspaceOsd.DISPLAY_TIMEOUT = timeout;
}

function removeRowOrColumn() {
    let manager = global.workspace_manager;
    completeLastRow();
    let rows = rowCount();
    let index = manager.get_active_workspace_index();
    let row = Math.floor(index / columns);
    let column = index % columns;
    if (rows === 1 && columns === 1) {
        showMessage('This is the only workspace');
        return;
    }

    let rowIndices = [];
    for (let c = 0; c < columns; c++)
        rowIndices.push(row * columns + c);
    let columnIndices = [];
    for (let r = 0; r < rows; r++)
        columnIndices.push(r * columns + column);
    let occupied = indices => indices.filter(i => hasWindows(manager.get_workspace_by_index(i)));
    let rowFree = rows > 1 && occupied(rowIndices).length === 0;
    let columnFree = columns > 1 && occupied(columnIndices).length === 0;

    let removeRow = false;
    let removeColumn = false;
    if (rowFree && columnFree && row === rows - 1 && column === columns - 1)
        removeRow = removeColumn = true;
    else if (rowFree)
        removeRow = true;
    else if (columnFree)
        removeColumn = true;
    else if (!hasWindows(manager.get_workspace_by_index(index))) {
        let names = currentNames();
        names[index] = EMPTY_WORKSPACE_NAME;
        writeNames(names);
        Main.wm.showWorkspaceOSD();
        return;
    } else {
        let blocking = [...new Set(occupied([...rowIndices, ...columnIndices]))];
        showMessage('Open windows in ' + blocking.map(i => Main.getWorkspaceName(i)).join(', '));
        return;
    }

    // Move to the cell that takes this one's place before anything goes.
    let stayRow = removeRow ? (row === rows - 1 ? row - 1 : row + 1) : row;
    let stayColumn = removeColumn ? (column === columns - 1 ? column - 1 : column + 1) : column;
    manager.get_workspace_by_index(stayRow * columns + stayColumn).activate(global.get_current_time());

    let removing = new Set();
    if (removeRow)
        rowIndices.forEach(i => removing.add(i));
    if (removeColumn)
        columnIndices.forEach(i => removing.add(i));
    let names = currentNames();
    for (let i of [...removing].sort((a, b) => b - a)) {
        manager.remove_workspace(manager.get_workspace_by_index(i), global.get_current_time());
        names.splice(i, 1);
    }
    writeNames(names);

    if (removeColumn)
        columns -= 1;
    applyLayout();
    saveState();
    // The popup that came up when the active workspace moved still shows the
    // grid from before the removals.
    Main.wm.showWorkspaceOSD();
}

// Replaces the workspace popup's single row of indicators with the grid.
// Cells past the last workspace stay invisible so the grid keeps its shape.
function redisplayOsdAsGrid() {
    if (!this._activeWorkspaceName)
        return;

    this.y_align = Clutter.ActorAlign.CENTER;

    if (this._label !== null)
        this._label.destroy();
    this._label = new St.Label({
        text: this._activeWorkspaceName,
        style: `font-size: ${POPUP_FONT_SIZE};`,
    });
    this._labelBin.set_child(this._label);

    this._list.destroy_all_children();
    // The panel applet keeps track of the Claude sessions. Without it on a panel
    // the cells keep their usual colours.
    let [indicator] = AppletManager.getRunningInstancesForUuid(INDICATOR_UUID);
    let count = global.workspace_manager.n_workspaces;
    let rows = rowCount();
    for (let c = 0; c < columns; c++) {
        let column = new St.BoxLayout({ vertical: true });
        for (let r = 0; r < rows; r++) {
            let index = r * columns + c;
            let cell = new St.Bin({
                style_class: 'workspace-switch-osd-indicator',
                style: `width: ${POPUP_CELL_WIDTH}px; height: ${POPUP_CELL_HEIGHT}px; border-radius: ${POPUP_CELL_RADIUS}px;`,
            });
            if (index >= count) {
                cell.opacity = 0;
            } else {
                let active = index === this._activeWorkspaceIndex;
                let colors = POPUP_CELL_COLORS.get(Main.getWorkspaceName(index));
                let readyColor = indicator ? indicator.readyCellColor(index, active) : null;
                if (active)
                    cell.add_style_pseudo_class('active');
                if (readyColor)
                    cell.style += ` background-color: ${readyColor};`;
                else if (colors)
                    cell.style += ` background-color: ${active ? colors.active : colors.inactive};`;
            }
            column.add_actor(cell);
        }
        this._list.add_actor(column);
    }
}

function restoreHandler(name) {
    Meta.keybindings_set_custom_handler(name, (d, w, b) => Main.wm._showWorkspaceSwitcher(d, w, b));
}

function init(metadata) {
}

function enable() {
    wmSettings = new Gio.Settings({ schema_id: 'org.cinnamon.desktop.wm.preferences' });
    if (!loadState()) {
        resetToOneWorkspace();
        saveState();
    }
    applyLayout();
    signals.push(global.workspace_manager.connect('workspace-added', onWorkspaceAdded));

    Meta.keybindings_set_custom_handler('switch-to-workspace-up', () => switchWorkspace(Meta.MotionDirection.UP));
    Meta.keybindings_set_custom_handler('switch-to-workspace-down', () => switchWorkspace(Meta.MotionDirection.DOWN));
    for (let key in DIRECTIONS) {
        Main.keybindingManager.addHotKey(`workspace-grid-push-${key}`, PUSH_MODIFIERS + key,
            () => pushWorkspace(key, false));
        Main.keybindingManager.addHotKey(`workspace-grid-push-window-${key}`, PUSH_WINDOW_MODIFIERS + key,
            () => pushWorkspace(key, true));
    }
    Main.keybindingManager.addHotKey('workspace-grid-show', SHOW_GRID_KEY, () => Main.wm.showWorkspaceOSD());
    Main.keybindingManager.addHotKey('workspace-grid-remove', REMOVE_KEY, removeRowOrColumn);

    originalOsdRedisplay = WorkspaceOsd.WorkspaceOsd.prototype._redisplay;
    WorkspaceOsd.WorkspaceOsd.prototype._redisplay = redisplayOsdAsGrid;
}

function disable() {
    if (rewriteNamesId) {
        GLib.source_remove(rewriteNamesId);
        rewriteNamesId = 0;
    }
    if (originalOsdRedisplay) {
        WorkspaceOsd.WorkspaceOsd.prototype._redisplay = originalOsdRedisplay;
        originalOsdRedisplay = null;
    }
    Main.keybindingManager.removeHotKey('workspace-grid-remove');
    Main.keybindingManager.removeHotKey('workspace-grid-show');
    for (let key in DIRECTIONS) {
        Main.keybindingManager.removeHotKey(`workspace-grid-push-${key}`);
        Main.keybindingManager.removeHotKey(`workspace-grid-push-window-${key}`);
    }
    restoreHandler('switch-to-workspace-up');
    restoreHandler('switch-to-workspace-down');
    for (let id of signals)
        global.workspace_manager.disconnect(id);
    signals = [];
    global.workspace_manager.override_workspace_layout(Meta.DisplayCorner.TOPLEFT, false, 1, -1);
    wmSettings = null;
}
