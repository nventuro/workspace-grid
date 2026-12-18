const Clutter = imports.gi.Clutter;
const St = imports.gi.St;
const Applet = imports.ui.applet;

// Claude Code starts its terminal's title with one of these: the first while it
// waits for the user, be it for a new prompt or for an answer, the others while
// it works. Titles get through ssh, so this also covers sessions on other
// machines.
const CLAUDE_READY_SYMBOL = '✳';
const CLAUDE_WORKING_SYMBOLS = ['◐', '◑'];
// Cells of workspaces where every Claude session is ready, and there is at least
// one, are drawn in these colours instead of the theme's, one for the active cell
// and one for the rest.
const READY_CELL_COLORS = { active: '#ffb84d', inactive: '#d9730d' };

// Draws the workspace grid as Muffin lays it out, one cell per workspace,
// assuming workspaces fill rows left to right, Cinnamon's reading order.
class WorkspaceGridIndicator extends Applet.Applet {
    constructor(metadata, orientation, panelHeight, instanceId) {
        super(orientation, panelHeight, instanceId);
        this.actor.set_style_class_name('workspace-switcher');
        this._cells = [];
        this._signals = [];
        // Windows showing a Claude session, and whether it is ready.
        this._claudeWindows = new Map();

        let manager = global.workspace_manager;
        this._connect(global.window_manager, 'switch-workspace', () => this._highlight());
        for (let name of ['notify::n-workspaces', 'workspaces-reordered', 'notify::layout-columns', 'notify::layout-rows'])
            this._connect(manager, name, () => this._rebuild());
        this._connect(global.display, 'window-created', (display, window) => this._watchWindow(window));
        for (let actor of global.get_window_actors())
            this._watchWindow(actor.meta_window);
        this._rebuild();
    }

    _connect(object, name, callback) {
        this._signals.push([object, object.connect(name, callback)]);
    }

    _watchWindow(window) {
        this._connect(window, 'notify::title', () => this._updateClaudeWindow(window));
        this._connect(window, 'workspace-changed', () => {
            if (this._claudeWindows.has(window))
                this._highlight();
        });
        this._connect(window, 'unmanaged', () => {
            this._signals = this._signals.filter(([object, id]) => {
                if (object === window)
                    object.disconnect(id);
                return object !== window;
            });
            if (this._claudeWindows.delete(window))
                this._highlight();
        });
        this._updateClaudeWindow(window);
    }

    _updateClaudeWindow(window) {
        let title = window.get_title() || '';
        let ready = title.includes(CLAUDE_READY_SYMBOL);
        let working = CLAUDE_WORKING_SYMBOLS.some(symbol => title.includes(symbol));
        let previous = this._claudeWindows.get(window);
        if (ready || working)
            this._claudeWindows.set(window, ready);
        else
            this._claudeWindows.delete(window);
        // Titles change about once a second while Claude works.
        if (this._claudeWindows.get(window) !== previous)
            this._highlight();
    }

    // The colour for the cell of the workspace at this index if its Claude
    // sessions make it ready, null if it should keep its usual one.
    readyCellColor(index, active) {
        // Null past the last workspace.
        let workspace = global.workspace_manager.get_workspace_by_index(index);
        if (!workspace)
            return null;
        let sessions = [...this._claudeWindows].filter(([window]) => window.located_on_workspace(workspace));
        if (sessions.length === 0 || sessions.some(([, ready]) => !ready))
            return null;
        return active ? READY_CELL_COLORS.active : READY_CELL_COLORS.inactive;
    }

    on_panel_height_changed() {
        this._rebuild();
    }

    on_applet_removed_from_panel() {
        for (let [object, id] of this._signals)
            object.disconnect(id);
        this._signals = [];
    }

    _rebuild() {
        this.actor.destroy_all_children();
        this._cells = [];

        let manager = global.workspace_manager;
        let count = manager.n_workspaces;
        let columns = manager.layout_columns;
        let rows = manager.layout_rows;
        if (columns > 0)
            rows = Math.ceil(count / columns);
        else if (rows > 0)
            columns = Math.ceil(count / rows);
        else
            [rows, columns] = [1, count];
        let height = Math.floor(this._panelHeight / rows);
        let width = Math.floor(height * 1.25);

        let grid = new St.BoxLayout();
        for (let c = 0; c < columns; c++) {
            let column = new St.BoxLayout({ vertical: true });
            for (let r = 0; r < rows; r++) {
                let index = r * columns + c;
                // Hover tracking stays off to keep the theme's hover highlight away, and
                // St.Button only reports a click while it tracks the pointer as hovering,
                // so the release is handled directly. Letting it propagate lets the button
                // drop the pointer grab it takes on press.
                let cell = new St.Button({ style_class: 'workspace-button', reactive: index < count, track_hover: false });
                cell.set_size(width, height);
                if (index < count) {
                    cell.connect('button-release-event', (actor, event) => {
                        if (event.get_button() === 1)
                            manager.get_workspace_by_index(index).activate(global.get_current_time());
                        return Clutter.EVENT_PROPAGATE;
                    });
                } else {
                    cell.opacity = 0;
                }
                column.add_actor(cell);
                this._cells[index] = cell;
            }
            grid.add_actor(column);
        }
        this.actor.add_actor(grid);
        this._highlight();
    }

    _highlight() {
        let active = global.workspace_manager.get_active_workspace_index();
        this._cells.forEach((cell, index) => {
            let color = this.readyCellColor(index, index === active);
            cell.style = color ? `background-color: ${color};` : null;
            if (index === active)
                cell.add_style_pseudo_class('outlined');
            else
                cell.remove_style_pseudo_class('outlined');
        });
    }
}

function main(metadata, orientation, panelHeight, instanceId) {
    return new WorkspaceGridIndicator(metadata, orientation, panelHeight, instanceId);
}
