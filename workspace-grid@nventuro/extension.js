const Gio = imports.gi.Gio;
const GLib = imports.gi.GLib;
const Meta = imports.gi.Meta;
const St = imports.gi.St;
const ByteArray = imports.byteArray;
const Main = imports.ui.main;
const WorkspaceOsd = imports.ui.workspaceOsd;

const UUID = 'workspace-grid@nventuro';
const INITIAL_COLUMNS = 2;
const NEW_WORKSPACE_NAME = 'new workspace';

// Ctrl+Alt+arrows move within the grid. These keep going past its edge: down
// from the bottom row adds a row, right from the last column adds a column.
// The Shift variant carries the focused window along.
const PUSH_MODIFIERS = '<Control><Alt><Super>';
const PUSH_WINDOW_MODIFIERS = '<Control><Alt><Shift><Super>';
// Shows the grid popup without switching workspace.
const SHOW_GRID_KEY = '<Control><Alt>space';

const DIRECTIONS = {
    Up: [-1, 0],
    Down: [1, 0],
    Left: [0, -1],
    Right: [0, 1],
};

const STATE_FILE = GLib.build_filenamev([GLib.get_user_config_dir(), UUID, 'state.json']);

let columns = INITIAL_COLUMNS;
let wmSettings = null;
let signals = [];
let namingSuppressed = false;
let originalOsdRedisplay = null;

function loadState() {
    try {
        let [, bytes] = GLib.file_get_contents(STATE_FILE);
        let state = JSON.parse(ByteArray.toString(bytes));
        if (Number.isInteger(state.columns) && state.columns > 0)
            columns = state.columns;
    } catch (e) {
        // No state yet, or unreadable state: start from the initial width.
    }
}

function saveState() {
    GLib.mkdir_with_parents(GLib.path_get_dirname(STATE_FILE), 0o755);
    GLib.file_set_contents(STATE_FILE, JSON.stringify({ columns }));
}

function applyLayout() {
    global.workspace_manager.override_workspace_layout(Meta.DisplayCorner.TOPLEFT, false, -1, columns);
}

function rowCount() {
    return Math.ceil(global.workspace_manager.n_workspaces / columns);
}

function appendWorkspace() {
    global.workspace_manager.append_new_workspace(false, global.get_current_time());
}

function onWorkspaceAdded(manager, index) {
    if (!namingSuppressed)
        Main.setWorkspaceName(index, NEW_WORKSPACE_NAME);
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
    let names = wmSettings.get_strv('workspace-names');
    while (names.length < oldCount)
        names.push('');

    namingSuppressed = true;
    for (let r = 0; r < rows; r++) {
        appendWorkspace();
        names.push(NEW_WORKSPACE_NAME);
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
    wmSettings.set_strv('workspace-names', names);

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

// Replaces the workspace popup's single row of indicators with the grid.
// Cells past the last workspace stay invisible so the grid keeps its shape.
function redisplayOsdAsGrid() {
    if (!this._activeWorkspaceName)
        return;

    if (this._label !== null)
        this._label.destroy();
    this._label = new St.Label({ text: this._activeWorkspaceName });
    this._labelBin.set_child(this._label);

    this._list.destroy_all_children();
    let count = global.workspace_manager.n_workspaces;
    let rows = rowCount();
    for (let c = 0; c < columns; c++) {
        let column = new St.BoxLayout({ vertical: true });
        for (let r = 0; r < rows; r++) {
            let index = r * columns + c;
            let cell = new St.Bin({ style_class: 'workspace-switch-osd-indicator' });
            if (index >= count)
                cell.opacity = 0;
            else if (index === this._activeWorkspaceIndex)
                cell.add_style_pseudo_class('active');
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
    loadState();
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

    originalOsdRedisplay = WorkspaceOsd.WorkspaceOsd.prototype._redisplay;
    WorkspaceOsd.WorkspaceOsd.prototype._redisplay = redisplayOsdAsGrid;
}

function disable() {
    if (originalOsdRedisplay) {
        WorkspaceOsd.WorkspaceOsd.prototype._redisplay = originalOsdRedisplay;
        originalOsdRedisplay = null;
    }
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
