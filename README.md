# Session Groups

An OpenCode Desktop GUI plugin that organizes sessions into colored groups and nested subgroups from a side panel.

Built for the new Desktop plugin API (`plugin.toml` + CommonJS `init.js`, contract `1.15`). Tested on OpenCode Desktop 2.6.3.

## Features

- **Groups and subgroups** with an expandable tree.
- **Colors**: Blue, Green, Purple, Orange, Cyan, Pink, Yellow, Red, Accent.
- **Panel** in the session side panel (and a toggle button in the tab strip).
- **Drag and drop**:
  - drag a session onto a group (or onto **Ungrouped**) to move it;
  - drag a group onto another group to nest it, or between groups to reorder it (cycle-safe).
- **Move to group…** dialog from the session context menu, plus **Remove from group**.
- **Group menu**: New subgroup, Rename, Color, Delete (returns sessions and nested groups to Ungrouped), Expand all / Collapse all.
- **Search** by session title, workspace folder, and group name.
- **Status indicators** on sessions: spinner while working, `?` while waiting for input, red dot on error, unread dot for activity since you last opened it; collapsed groups show an aggregate count.
- **Click a session** to open it in a tab.
- **Collapse/expand** individual groups or all at once.

## Install

1. Copy this folder into your OpenCode config directory, for example:

   ```text
   ~/.config/opencode/local-plugins/session-groups/
   ```

2. Add it to the `plugins` array in your global `~/.config/opencode/opencode.json`:

   ```jsonc
   {
     "plugins": [
       "./local-plugins/session-groups"
     ]
   }
   ```

   Relative paths resolve from the config file that contains the entry. Do not also place it in `~/.config/opencode/plugins/`, or it will be discovered twice.

3. Reload the Desktop app (or reopen the window). On first run, Desktop asks you to enable the plugin — confirm it.

The plugin requests no privileged capabilities.

## Usage

- Open the panel via the side-panel **+** menu → **Session Groups**, the toggle icon in the side-panel tab strip, the command palette entry **Session Groups: Open panel**, or the slash command `/groups` in a session.
- Press **+** in the panel header to create a group. Type `Work/Client` as the name to create a nested subgroup in one step.
- Right-click a session or a group for its context menu.
- Drag sessions and groups to organize them.

## State

Groups, assignments, collapse state, and read markers are saved in the plugin store named `session-groups`.

## Files

```text
plugin.toml        Plugin manifest (id, contract, store)
init.js            Window half: panel, commands, slot, drag & drop, menus
icons/*.svg        Custom icons
```

## License

MIT
