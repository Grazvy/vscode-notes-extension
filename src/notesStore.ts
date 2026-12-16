import * as vscode from 'vscode';
import { randomBytes } from 'node:crypto';
import {
  extensionForMime,
  imageFileName,
  isSafeRelativePath,
  isValidNoteId,
  NOTE_EXT,
  noteIdFromName,
  noteNameFromId,
  sanitizeNoteName,
} from './paths';
import type { NoteInfo } from './protocol';

const decoder = new TextDecoder();
const encoder = new TextEncoder();

/**
 * File-system access for one notes folder: lists, reads and writes `*.md` notes,
 * stores pasted images, and reports changes made outside the extension.
 */
export class NotesStore implements vscode.Disposable {
  readonly folderUri: vscode.Uri;
  private readonly watcher: vscode.FileSystemWatcher;
  /** Content we last wrote/read per note, to ignore watcher echoes of our own writes. */
  private readonly known = new Map<string, string>();
  private listChangeTimer: ReturnType<typeof setTimeout> | undefined;

  private readonly _onDidChangeNote = new vscode.EventEmitter<{ id: string; content: string }>();
  readonly onDidChangeNote = this._onDidChangeNote.event;
  private readonly _onDidChangeList = new vscode.EventEmitter<void>();
  readonly onDidChangeList = this._onDidChangeList.event;

  constructor(
    readonly folder: string,
    readonly assetsFolder: string,
  ) {
    this.folderUri = vscode.Uri.file(folder);
    this.watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(this.folderUri, '*' + NOTE_EXT));
    this.watcher.onDidCreate(() => this.scheduleListChange());
    this.watcher.onDidDelete(() => this.scheduleListChange());
    this.watcher.onDidChange((uri) => void this.handleExternalChange(uri));
  }

  dispose(): void {
    this.watcher.dispose();
    this._onDidChangeNote.dispose();
    this._onDidChangeList.dispose();
    clearTimeout(this.listChangeTimer);
  }

  async ensureFolder(): Promise<void> {
    await vscode.workspace.fs.createDirectory(this.folderUri);
  }

  noteUri(id: string): vscode.Uri {
    if (!isValidNoteId(id)) {
      throw new Error(`Invalid note id: ${id}`);
    }
    return vscode.Uri.joinPath(this.folderUri, id);
  }

  resolveRelative(relPath: string): vscode.Uri {
    let decoded: string;
    try {
      decoded = decodeURI(relPath);
    } catch {
      decoded = relPath;
    }
    // Validate the decoded form so encoded `..` segments cannot escape the folder.
    if (!isSafeRelativePath(relPath) || !isSafeRelativePath(decoded)) {
      throw new Error(`Invalid path: ${relPath}`);
    }
    return vscode.Uri.joinPath(this.folderUri, ...decoded.split(/[/\\]/));
  }

  async list(): Promise<NoteInfo[]> {
    const entries = await vscode.workspace.fs.readDirectory(this.folderUri);
    return entries
      .filter(([name, type]) => type === vscode.FileType.File && isValidNoteId(name))
      .map(([name]) => ({ id: name, name: noteNameFromId(name) }));
  }

  async read(id: string): Promise<string> {
    const content = decoder.decode(await vscode.workspace.fs.readFile(this.noteUri(id)));
    this.known.set(id, content);
    return content;
  }

  async write(id: string, content: string): Promise<void> {
    this.known.set(id, content);
    await vscode.workspace.fs.writeFile(this.noteUri(id), encoder.encode(content));
  }

  async exists(id: string): Promise<boolean> {
    try {
      await vscode.workspace.fs.stat(this.noteUri(id));
      return true;
    } catch {
      return false;
    }
  }

  /** Creates a new empty note and returns its id. */
  async create(rawName: string): Promise<string> {
    const id = await this.validateNewName(rawName);
    await this.write(id, '');
    return id;
  }

  async rename(id: string, rawName: string): Promise<string> {
    const newId = await this.validateNewName(rawName, id);
    if (newId === id) {
      return id;
    }
    await vscode.workspace.fs.rename(this.noteUri(id), this.noteUri(newId), { overwrite: false });
    const content = this.known.get(id);
    this.known.delete(id);
    if (content !== undefined) {
      this.known.set(newId, content);
    }
    return newId;
  }

  async delete(id: string): Promise<void> {
    await vscode.workspace.fs.delete(this.noteUri(id), { useTrash: true });
    this.known.delete(id);
  }

  /** Saves pasted image bytes into the assets folder; returns the path relative to the notes folder. */
  async saveImage(noteId: string, bytes: Uint8Array, mime: string): Promise<string> {
    const ext = extensionForMime(mime);
    if (!ext) {
      throw new Error(`Unsupported image type: ${mime}`);
    }
    const assetsUri = vscode.Uri.joinPath(this.folderUri, this.assetsFolder);
    await vscode.workspace.fs.createDirectory(assetsUri);
    const fileName = imageFileName(noteNameFromId(noteId), new Date(), randomBytes(2).toString('hex'), ext);
    await vscode.workspace.fs.writeFile(vscode.Uri.joinPath(assetsUri, fileName), bytes);
    return `${this.assetsFolder.replace(/\\/g, '/').replace(/\/+$/, '')}/${fileName}`;
  }

  private async validateNewName(rawName: string, currentId?: string): Promise<string> {
    const name = sanitizeNoteName(rawName);
    if (!name) {
      throw new Error('Please enter a valid note name.');
    }
    const id = noteIdFromName(name);
    if (id === currentId) {
      return id;
    }
    // Case-insensitive file systems: allow pure case changes of the current note.
    const caseChangeOnly = currentId !== undefined && id.toLowerCase() === currentId.toLowerCase();
    if (!caseChangeOnly && (await this.exists(id))) {
      throw new Error(`A note named "${name}" already exists.`);
    }
    return id;
  }

  private scheduleListChange(): void {
    clearTimeout(this.listChangeTimer);
    this.listChangeTimer = setTimeout(() => this._onDidChangeList.fire(), 150);
  }

  private async handleExternalChange(uri: vscode.Uri): Promise<void> {
    const id = uri.path.slice(uri.path.lastIndexOf('/') + 1);
    if (!isValidNoteId(id)) {
      return;
    }
    let content: string;
    try {
      content = decoder.decode(await vscode.workspace.fs.readFile(uri));
    } catch {
      return; // deleted in the meantime
    }
    if (this.known.get(id) === content) {
      return; // our own write
    }
    this.known.set(id, content);
    this._onDidChangeNote.fire({ id, content });
  }
}
