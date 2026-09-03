const Gio = imports.gi.Gio;
const St = imports.gi.St;
const Applet = imports.ui.applet;
const Main = imports.ui.main;
const Tooltips = imports.ui.tooltips;

// Draws the workspace grid as Muffin lays it out, one cell per workspace,
// assuming workspaces fill rows left to right, Cinnamon's reading order.
class WorkspaceGridIndicator extends Applet.Applet {
    constructor(metadata, orientation, panelHeight, instanceId) {
        super(orientation, panelHeight, instanceId);
        this.actor.set_style_class_name('workspace-switcher');
        this._cells = [];
        this._signals = [];
        this._wmSettings = new Gio.Settings({ schema_id: 'org.cinnamon.desktop.wm.preferences' });

        let manager = global.workspace_manager;
        this._connect(global.window_manager, 'switch-workspace', () => this._highlight());
        for (let name of ['notify::n-workspaces', 'workspaces-reordered', 'notify::layout-columns', 'notify::layout-rows'])
            this._connect(manager, name, () => this._rebuild());
        this._connect(this._wmSettings, 'changed::workspace-names', () => this._rebuild());
        this._rebuild();
    }

    _connect(object, name, callback) {
        this._signals.push([object, object.connect(name, callback)]);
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
                let cell = new St.Button({ style_class: 'workspace-button', reactive: index < count });
                cell.set_size(width, height);
                if (index < count) {
                    cell.connect('clicked', () => manager.get_workspace_by_index(index).activate(global.get_current_time()));
                    new Tooltips.Tooltip(cell, Main.getWorkspaceName(index));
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
