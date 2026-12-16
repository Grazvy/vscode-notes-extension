import * as vscode from 'vscode';
import * as os from 'node:os';
import { randomBytes } from 'node:crypto';
import { NotesStore } from './notesStore';
import { ViewState } from './viewState';
import { orderNotes, resolveNotesFolder } from './paths';
import { copyImageFileToClipboard } from './imageClipboard';
import type { HostCommand, HostMessage, NoteInfo, WebviewMessage } from './protocol';

const DEFAULT_NOTE_NAME = 'Notes';

export class NotesViewProvider implements vscode.WebviewViewProvider, vscode.Disposable {
  static readonly viewId = 'sidebarNotes.view';

  private view: vscode.WebviewView | undefined;
  private webviewReady = false;
  private pendingCommands: HostCommand[] = [];

  private store: NotesStore | undefined;
  private storeError = '';
  private storeDisposables: vscode.Disposable[] = [];
  private activeId: string | undefined;

  private nextFlushId = 1;
  private flushWaiters = new Map<number, () => void>();

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly viewState: ViewState,
  ) {
    this.loadStore();
  }

  dispose(): void {
    this.disposeStore();
  }

  // ---- public API used by commands ------------------------------------------

  get notesFolderUri(): vscode.Uri | undefined {
    return this.store?.folderUri;
  }

  get activeNoteUri(): vscode.Uri | undefined {
    return this.store && this.activeId ? this.store.noteUri(this.activeId) : undefined;
  }

  /** Re-reads the configuration (e.g. after the notes folder changed) and re-renders the view. */
  async reload(): Promise<void> {
    await this.flushWebview();
    this.loadStore();
    if (this.view) {
      this.render(this.view);
    }
  }

  /** Commands that need UI in the webview (inline inputs) are forwarded to it. */
  async runCommand(command: HostCommand): Promise<void> {
    if (!this.store) {
      void vscode.window.showInformationMessage('Choose a notes folder first.', 'Choose Folder…').then((choice) => {
        if (choice) {
          void vscode.commands.executeCommand('sidebarNotes.chooseFolder');
        }
      });
      return;
    }
    if (this.view && this.webviewReady) {
      this.view.show(false);
      this.post({ type: 'command', command });
    } else {
      this.pendingCommands.push(command);
      await vscode.commands.executeCommand(`${NotesViewProvider.viewId}.focus`);
    }
  }

  // ---- WebviewViewProvider ---------------------------------------------------

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.onDidReceiveMessage((msg: WebviewMessage) => {
      this.handleMessage(msg).catch((err: unknown) => {
        void vscode.window.showErrorMessage(`Sidebar Notes: ${errorMessage(err)}`);
      });
    });
    view.onDidDispose(() => {
      this.view = undefined;
      this.webviewReady = false;
    });
    this.render(view);
  }

  // ---- internals -------------------------------------------------------------

  private loadStore(): void {
    this.disposeStore();
    const config = vscode.workspace.getConfiguration('sidebarNotes');
    const resolved = resolveNotesFolder(config.get<string>('notesFolder'), {
      home: os.homedir(),
      workspaceFolder: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath,
    });
    if (!resolved.ok) {
      this.storeError = resolved.message;
      return;
    }
    const assets = (config.get<string>('assetsFolder') || 'assets').trim() || 'assets';
    const store = new NotesStore(resolved.path, assets);
    this.store = store;
    this.storeError = '';
    this.activeId = this.viewState.get(store.folder).active;
    this.storeDisposables.push(
      store,
      store.onDidChangeNote(({ id, content }) => this.post({ type: 'externalChange', id, content })),
      store.onDidChangeList(() => void this.sendNotesChanged()),
    );
  }

  private disposeStore(): void {
    this.storeDisposables.forEach((d) => d.dispose());
    this.storeDisposables = [];
    this.store = undefined;
  }

  private render(view: vscode.WebviewView): void {
    this.webviewReady = false;
    const dist = vscode.Uri.joinPath(this.context.extensionUri, 'dist');
    const roots = [dist, vscode.Uri.joinPath(this.context.extensionUri, 'media')];
    if (this.store) {
      roots.push(this.store.folderUri);
    }
    view.webview.options = { enableScripts: true, localResourceRoots: roots };
    // Keep editors, undo history and scroll positions alive while the sidebar is hidden.
    view.webview.html = this.html(view.webview, dist);
  }

  private html(webview: vscode.Webview, dist: vscode.Uri): string {
    const nonce = randomBytes(16).toString('base64');
    const script = webview.asWebviewUri(vscode.Uri.joinPath(dist, 'webview.js'));
    const style = webview.asWebviewUri(vscode.Uri.joinPath(dist, 'webview.css'));
    const csp = [
      "default-src 'none'",
      `img-src ${webview.cspSource} https: data: blob:`,
      `style-src ${webview.cspSource} 'unsafe-inline'`,
      `font-src ${webview.cspSource}`,
      `connect-src ${webview.cspSource}`,
      `script-src 'nonce-${nonce}'`,
    ].join('; ');
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="${csp}">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <link rel="stylesheet" href="${style}">
  <title>Notes</title>
</head>
<body>
  <div id="app"></div>
  <script nonce="${nonce}" src="${script}"></script>
</body>
</html>`;
  }

  private post(msg: HostMessage): void {
    if (this.view && this.webviewReady) {
      void this.view.webview.postMessage(msg);
    }
  }

  /** Ask the webview to send all pending saves, and wait (briefly) until it has. */
  private flushWebview(): Promise<void> {
    if (!this.view || !this.webviewReady) {
      return Promise.resolve();
    }
    const requestId = this.nextFlushId++;
    return new Promise((resolve) => {
      const timer = setTimeout(done, 1500);
      function done() {
        clearTimeout(timer);
        resolve();
      }
      this.flushWaiters.set(requestId, () => {
        this.flushWaiters.delete(requestId);
        done();
      });
      this.post({ type: 'flush', requestId });
    });
  }

  private async orderedNotes(store: NotesStore): Promise<NoteInfo[]> {
    const notes = await store.list();
    const byId = new Map(notes.map((n) => [n.id, n]));
    const order = orderNotes(
      notes.map((n) => n.id),
      this.viewState.get(store.folder).order,
    );
    return order.map((id) => byId.get(id)!);
  }

  private async sendInit(): Promise<void> {
    const store = this.store;
    if (!store || !this.view) {
      this.post({ type: 'init', state: 'noFolder', message: this.storeError });
      return;
    }
    let notes: NoteInfo[];
    try {
      await store.ensureFolder();
      notes = await this.orderedNotes(store);
      if (notes.length === 0) {
        await store.create(DEFAULT_NOTE_NAME);
        notes = await this.orderedNotes(store);
      }
    } catch (err) {
      this.post({
        type: 'init',
        state: 'noFolder',
        message: `Cannot open the notes folder "${store.folder}": ${errorMessage(err)}`,
      });
      return;
    }
    if (!this.activeId || !notes.some((n) => n.id === this.activeId)) {
      this.activeId = notes[0]?.id;
    }
    const config = vscode.workspace.getConfiguration('sidebarNotes');
    this.post({
      type: 'init',
      state: 'ready',
      folder: store.folder,
      baseUri: this.view.webview.asWebviewUri(store.folderUri).toString().replace(/\/+$/, ''),
      notes,
      activeId: this.activeId,
      positions: { ...this.viewState.get(store.folder).positions },
      autosaveDelayMs: Math.max(100, config.get<number>('autosaveDelayMs') ?? 500),
    });
  }

  private async sendNotesChanged(activeId?: string, renamed?: { from: string; to: string }): Promise<void> {
    const store = this.store;
    if (!store) {
      return;
    }
    let notes = await this.orderedNotes(store);
    if (notes.length === 0) {
      activeId = await store.create(DEFAULT_NOTE_NAME);
      notes = await this.orderedNotes(store);
    }
    if (activeId) {
      this.activeId = activeId;
      this.viewState.setActive(store.folder, activeId);
    }
    this.post({ type: 'notesChanged', notes, activeId, renamed });
  }

  private async handleMessage(msg: WebviewMessage): Promise<void> {
    switch (msg.type) {
      case 'ready':
        this.webviewReady = true;
        await this.sendInit();
        for (const command of this.pendingCommands.splice(0)) {
          this.post({ type: 'command', command });
        }
        return;
      case 'flushed':
        this.flushWaiters.get(msg.requestId)?.();
        return;
      case 'chooseFolder':
        await vscode.commands.executeCommand('sidebarNotes.chooseFolder');
        return;
      case 'error':
        void vscode.window.showErrorMessage(`Sidebar Notes: ${msg.message}`);
        return;
    }

    // Everything below operates on the notes folder; ignore stale messages for another folder.
    const store = this.store;
    if (!store || msg.folder !== store.folder) {
      return;
    }

    switch (msg.type) {
      case 'load': {
        try {
          this.post({ type: 'noteContent', id: msg.id, content: await store.read(msg.id) });
        } catch (err) {
          void vscode.window.showWarningMessage(`Could not read note ${msg.id}: ${errorMessage(err)}`);
          await this.sendNotesChanged();
        }
        return;
      }
      case 'save':
        await store.write(msg.id, msg.content);
        return;
      case 'activate':
        this.activeId = msg.id;
        this.viewState.setActive(store.folder, msg.id);
        return;
      case 'position':
        this.viewState.setPosition(store.folder, msg.id, msg.position);
        return;
      case 'reorder':
        this.viewState.setOrder(store.folder, msg.ids);
        return;
      case 'create': {
        const id = await store.create(msg.name);
        // Insert the new tab right after the active one.
        const ids = (await this.orderedNotes(store)).map((n) => n.id).filter((x) => x !== id);
        const activeIndex = this.activeId ? ids.indexOf(this.activeId) : -1;
        ids.splice(activeIndex >= 0 ? activeIndex + 1 : ids.length, 0, id);
        this.viewState.setOrder(store.folder, ids);
        await this.sendNotesChanged(id);
        return;
      }
      case 'rename': {
        const newId = await store.rename(msg.id, msg.newName);
        if (newId !== msg.id) {
          this.viewState.rename(store.folder, msg.id, newId);
          await this.sendNotesChanged(this.activeId === msg.id ? newId : undefined, { from: msg.id, to: newId });
        }
        return;
      }
      case 'delete': {
        const name = msg.id.replace(/\.md$/i, '');
        const choice = await vscode.window.showWarningMessage(
          `Delete note "${name}"?`,
          { modal: true, detail: 'The file will be moved to the trash. Its images are kept.' },
          'Delete',
        );
        if (choice !== 'Delete') {
          return;
        }
        await store.delete(msg.id);
        this.viewState.remove(store.folder, msg.id);
        await this.sendNotesChanged();
        return;
      }
      case 'pasteImage': {
        try {
          const relPath = await store.saveImage(msg.noteId, Buffer.from(msg.data, 'base64'), msg.mime);
          this.post({ type: 'imageSaved', requestId: msg.requestId, relPath });
        } catch (err) {
          this.post({ type: 'imageFailed', requestId: msg.requestId, message: errorMessage(err) });
          void vscode.window.showErrorMessage(`Could not save the pasted image: ${errorMessage(err)}`);
        }
        return;
      }
      case 'copyImage': {
        try {
          await copyImageFileToClipboard(store.resolveRelative(msg.relPath).fsPath);
          this.post({ type: 'toast', message: 'Image copied' });
        } catch (err) {
          void vscode.window.showErrorMessage(`Could not copy the image: ${errorMessage(err)}`);
        }
        return;
      }
      case 'openImage':
        await vscode.commands.executeCommand('vscode.open', store.resolveRelative(msg.relPath));
        return;
      case 'revealImage':
        await vscode.commands.executeCommand('revealFileInOS', store.resolveRelative(msg.relPath));
        return;
    }
  }
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
