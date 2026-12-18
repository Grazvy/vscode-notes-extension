# Development

How Notes - Sidebar Markdown is built, tested and packaged. For what the extension does, see the [README](README.md).

This extension builds on [Quick Notes](https://github.com/canderis/vscode-quick-notes-plugin). That extension shows one textarea whose content is kept in `globalState`.

## Quick start

```sh
npm install
npm run build              # type-check both projects, then bundle into dist/
npm test                   # unit tests + webview smoke tests (vitest, jsdom)
npm run test:integration   # real VS Code, headless in Docker (needs Docker running)
npm run test:integration:host  # same tests, but opens a VS Code window on this machine
npm run watch              # rebuild on change
npm run package            # build a .vsix
npm run screenshots        # regenerate docs/images/*.png
```

To try the extension, press **F5** in VS Code. This opens an Extension Development Host. The launch config builds the extension first.

`test:integration` builds a Linux image ([`test/integration/Dockerfile`](test/integration/Dockerfile)) and runs VS Code under a virtual display (Xvfb), so no window opens while you work. The downloaded VS Code is cached in the Docker volume `notes-sidebar-markdown-vscode`.

`test:integration:host` and `screenshots` run on your machine and open a VS Code window. They download a VS Code build unless you point them at an installed one:

```sh
VSCODE_EXECUTABLE="/Applications/Visual Studio Code.app/Contents/MacOS/Code" npm run test:integration:host
```

Both scripts run VS Code with a temporary profile and a temporary extensions folder. Your own settings and extensions are not touched.

## Architecture

esbuild produces two bundles:

| Bundle | Source | Runs in | Responsibilities |
|---|---|---|---|
| `dist/extension.js` | `src/` | Extension host (Node) | File system, settings, persisted UI state, native clipboard fallback |
| `dist/webview.js` + `.css` | `webview/` | Sidebar webview (Chromium) | Tab bar, one TipTap editor per note, image node view, tooltips |

The two sides talk through `postMessage`. Every message type is defined in [`src/protocol.ts`](src/protocol.ts), which both bundles import.

### Extension host (`src/`)

- **`extension.ts`** registers the view, the commands and a configuration listener. It also contains the *Choose Notes Folder…* flow. When a workspace is open, that flow asks whether the folder applies to the User or the Workspace scope.
- **`notesViewProvider.ts`** is the `WebviewViewProvider`. It:
  - builds the HTML, with a CSP that allows only scripts carrying a per-load nonce
  - routes messages
  - runs the flush handshake before switching folders
  - shows the welcome screen when no folder is set
  
  The view is registered with `retainContextWhenHidden: true`, so editors, undo history and scroll positions survive while the sidebar is hidden.
- **`notesStore.ts`** handles one notes folder:
  - lists, reads, writes, creates, renames and deletes `*.md` files (deleted notes go to the trash)
  - saves pasted images
  - runs a `FileSystemWatcher` and reports edits made outside the extension, skipping echoes of its own writes by comparing against the content it last wrote
- **`viewState.ts`** keeps the tab order, the active tab and each note's `{anchor, head, scrollTop}` in `globalState`, keyed by folder path.
- **`paths.ts`** holds pure helpers with no `vscode` import, so they can be unit tested:
  - resolving the folder setting
  - validating note names and ids
  - naming image files
  - merging the tab order
- **`imageClipboard.ts`** is the native fallback for copying an image (see below).

### Webview (`webview/`)

- **`main.ts`** bootstraps the UI and routes messages. It keeps one `NoteEditor` per opened note, creating each the first time its tab is opened, and loads note content on demand.
- **`noteEditor.ts`** wraps one TipTap editor in its own scrolling pane. It handles:
  - debounced autosave, plus an immediate flush on tab switch, blur and hide
  - capturing and restoring the cursor and scroll position
  - pasting, dropping and copying images
  - applying edits made outside the extension
- **`extensions.ts`** is the TipTap setup: StarterKit, task lists, placeholder, the official `@tiptap/markdown`, and `NoteImage` (below).
- **`imageView.ts`** draws each image with its hover toolbar (Copy, Open, Reveal).
- **`tabs.ts`** is the tab strip:
  - click a tab to switch to it
  - double-click or press F2 to rename it inline
  - click × to delete it
  - click + to add a note
  - drag tabs to reorder them
- **`help.ts`** is the Markdown cheat sheet overlay, opened with the **M↓** title-bar button. Every entry lists what typing it must produce, and `test/help.test.ts` types each one into a real editor, so the sheet can't promise a shortcut the editor doesn't support.
- **`tooltip.ts`** provides fast custom tooltips through `data-tooltip`. The browser's own `title` tooltip waits about a second and can't be styled.

## Key behaviours

### Storage

A note is a plain Markdown file in the notes folder. A note's id is its file name, for example `todo.md`.

Each message from the webview that touches files carries the folder it applies to, and the host ignores any message whose folder isn't the current one. Before the folder changes, the host asks the webview to flush and waits for its `flushed` reply. This makes sure no edit is written to the wrong folder.

A note that was opened but not edited is never rewritten. Its formatting stays exactly as it is on disk.

### Remembering positions

A note's `{anchor, head, scrollTop}` is captured whenever the selection changes or the pane scrolls, debounced. It is sent to the host, which persists it.

After a reload, the first time a note is shown:
1. The selection is restored, clamped to the document's current length.
2. `scrollTop` is set.
3. Once the note's images have decoded, `scrollTop` is set again, because images change the height of the content. This second pass is skipped if the user has scrolled in the meantime.

During a session, a hidden note keeps its editor, so switching back costs nothing.

### Pasting images

1. `handlePaste`/`handleDrop` find `image/*` files on the clipboard or in the drop.
2. The webview sends the bytes, base64-encoded, to the host.
3. The host writes `assets/<note>-<yyyymmdd-hhmmss>-<hex>.<ext>` and replies with the relative path.
4. The webview inserts the image at the paste position. That position is mapped through any edits made while the upload was in flight.

`NoteImage` stores the **relative** path in the document, so the Markdown stays portable. Only the rendered DOM uses the webview URL. `parseHTML` maps webview URLs back to relative paths, so copying and pasting content between notes keeps the links working. When the HTML on the clipboard already refers to one of our own images, the normal HTML paste runs instead of saving a duplicate file.

### Copying images

Copying starts from the toolbar's **Copy** button, or from Cmd/Ctrl+C while an image is selected.

1. The webview fetches the image and calls `navigator.clipboard.write([new ClipboardItem({'image/png': promise})])`. Passing a promise keeps the user activation the clipboard API requires. Images that aren't PNG are re-encoded through a canvas first.
2. If the webview may not use the clipboard API, the host copies the file natively. It uses `execFile`, with no shell, and the path is passed as an argument:
   - macOS: `osascript` with `«class PNGf»`
   - Windows: PowerShell `-STA` with `Clipboard.SetImage`
   - Linux: `wl-copy` or `xclip`

### Edits made outside the extension

When a note's file changes on disk, the extension checks whether that note's tab has unsaved edits:
- **No unsaved edits:** the tab reloads the new content in place and keeps the selection.
- **Unsaved edits:** the sidebar version wins. It is saved over the file, and a toast tells the user.

When note files are created or deleted outside the extension, the tab list updates to match.

### Security

- The webview CSP allows only scripts carrying the per-load nonce, plus images and fetches from the webview resource origin.
- The host validates every note id: it must be a plain `*.md` file name. It also validates every image path: it must be relative, and contain no `..` segment either as written or after URL-decoding. Only then does it touch the disk.
- `sideNotes.notesFolder` and `sideNotes.assetsFolder` are restricted in untrusted workspaces. A cloned repository therefore can't change where notes are written.

## Tests

| Suite | Command | Covers |
|---|---|---|
| `test/paths.test.ts` | `npm test` | Folder resolution, name sanitising, id and path validation, image file names, tab order |
| `test/markdown.test.ts` | `npm test` | Markdown round trip (headings, task lists, links, code, images); relative image paths when shown through webview URLs |
| `test/help.test.ts` | `npm test` | Every cheat-sheet shortcut, typed into a real editor, produces the documented Markdown |
| `test/webview.test.ts` | `npm test` | The real webview code in jsdom, driven through the message protocol: loading, tab switching, autosave and flush, position restore, edits made outside the extension, rename/create/delete, tooltips |
| `test/integration/suite.ts` | `npm run test:integration` | Inside VS Code: activation, creating the default note, switching folders, command registration, the real file store, saving images, path traversal, the file watcher |

## Screenshots

`npm run screenshots` generates `docs/images/*.png` with [`scripts/screenshots/run.mjs`](scripts/screenshots/run.mjs). The script:

1. Launches an isolated VS Code with `--remote-debugging-port`, this extension, and demo notes in a temporary folder.
2. Drives VS Code through a small file-based RPC driver ([`driver.ts`](scripts/screenshots/driver.ts)) that runs commands, opens files and changes settings.
3. Uses the Chrome DevTools Protocol ([`cdp.mjs`](scripts/screenshots/cdp.mjs)) to:
   - move the mouse and click
   - capture a region of the code editor as the demo note's "pasted screenshot"
   - capture the finished screenshots

No OS screen-recording permission is needed, and nothing else on your screen ends up in the images.

## Packaging

`npm run package` type-checks the code, bundles it minified and calls `vsce package`. The `.vsix` contains only `dist/`, `media/`, `docs/images/`, `package.json` and `README.md` (see `.vscodeignore`).

## Known limitations

- Images that no note references any more are not deleted.
- There is no search across notes yet.
- Two VS Code windows open on the same folder sync only through the file watcher. Unsaved edits are not merged: the window that saves last wins.
- Only top-level `*.md` files count as notes. Sub-folders are ignored.
