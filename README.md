# Sidebar Notes

A notes panel in the VS Code sidebar. It is inspired by
[Quick Notes](https://github.com/canderis/vscode-quick-notes-plugin) and adds these features:

- **Tabs.** Each tab is one note, stored as one Markdown file. To change notes:
  - Click **+** to add a note.
  - Double-click a tab (or press F2 on it) to rename it.
  - Click **×** to delete a note. The file goes to the trash.
  - Drag tabs to reorder them.
- **A folder you choose.** Notes are plain `.md` files in a folder you pick, so you can sync them, back them up or keep them in git.
- **Remembered position.** Each note keeps its cursor and scroll position. They are restored when you switch tabs, hide the sidebar, reload the window or restart VS Code.
- **Pasteable screenshots.** Paste (or drop) an image, and it is saved as a PNG in `<notesFolder>/assets/` and shown inline. Hover over an image for these actions:
  - **Copy**: puts the image back on the clipboard. Selecting the image and pressing Cmd/Ctrl+C does the same.
  - **Open**: opens the image file in an editor tab.
  - **Reveal**: shows the image file in your file manager.
- **WYSIWYG Markdown.** Headings, lists, task lists (`- [ ]`), code, quotes and links render as you type, and are saved as ordinary Markdown.

## Settings

| Setting | Default | Description |
|---|---|---|
| `sidebarNotes.notesFolder` | *(empty)* | Folder for the notes. Supports `~`, `${userHome}` and `${workspaceFolder}`. Set it in **User** settings for one global folder, or in **Workspace** settings to give a project its own notes. |
| `sidebarNotes.assetsFolder` | `assets` | Sub-folder for pasted images. |
| `sidebarNotes.autosaveDelayMs` | `500` | How long to wait after the last keystroke before saving. |

You can also run **Sidebar Notes: Choose Notes Folder…** from the view's title bar or the Command Palette. When a workspace is open, it asks whether the folder is for all workspaces or only the current one.

## Commands

- Sidebar Notes: New Note
- Sidebar Notes: Rename Current Note
- Sidebar Notes: Delete Current Note
- Sidebar Notes: Choose Notes Folder…
- Sidebar Notes: Reveal Notes Folder in OS
- Sidebar Notes: Open Current Note as Markdown File

## Development

```sh
npm install
npm run build      # type-check, then bundle into dist/
npm test           # unit tests + webview smoke tests (vitest/jsdom)
npm run watch      # rebuild on change
npm run package    # build a .vsix
```

To try the extension, press **F5** in VS Code. This starts an Extension Development Host.

### Layout

- `src/` is the extension host. It contains:
  - the view provider
  - file storage and the file watcher
  - persisted tab and position state
  - the native clipboard fallback
- `webview/` is the sidebar UI: TipTap editors, the tab bar and the image node view.
- `src/protocol.ts` holds the typed messages the host and the webview send each other.

### Notes on image copying

The webview first tries the browser clipboard API. If that is unavailable, the extension host copies the file with a platform tool:

- macOS: `osascript`
- Windows: PowerShell
- Linux: `wl-copy` or `xclip`, which must be installed
