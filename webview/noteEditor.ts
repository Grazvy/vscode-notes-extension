import { Editor } from '@tiptap/core';
import { NodeSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import type { NotePosition } from '../src/protocol';
import { createExtensions, getImageResolver } from './extensions';

export interface EditorHost {
  readonly autosaveDelayMs: number;
  save(noteId: string, content: string): void;
  savePosition(noteId: string, position: NotePosition): void;
  /** Uploads an image to the notes folder; resolves to its relative path, or undefined on failure. */
  pasteImage(noteId: string, file: File): Promise<string | undefined>;
  copyImage(src: string): void;
  toast(message: string): void;
}

/** One TipTap editor per note, living in its own scroll pane. */
export class NoteEditor {
  readonly pane: HTMLElement;
  readonly editor: Editor;

  private dirty = false;
  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  private positionTimer: ReturnType<typeof setTimeout> | undefined;
  private savedScrollTop = 0;
  /** Position to restore the first time the note is shown (after a reload/restart). */
  private initialPosition: NotePosition | undefined;
  private shownOnce = false;
  private applyingExternal = false;

  constructor(
    public id: string,
    content: string,
    private readonly host: EditorHost,
    initialPosition?: NotePosition,
  ) {
    this.initialPosition = initialPosition;
    this.pane = document.createElement('div');
    this.pane.className = 'note-pane';
    this.pane.hidden = true;
    const mount = document.createElement('div');
    mount.className = 'note-content';
    this.pane.appendChild(mount);

    this.editor = new Editor({
      element: mount,
      extensions: createExtensions(),
      content,
      contentType: 'markdown',
      editorProps: {
        attributes: { spellcheck: 'true' },
        handlePaste: (view, event) => this.handlePaste(view, event),
        handleDrop: (view, event, _slice, moved) => this.handleDrop(view, event as DragEvent, moved),
        handleDOMEvents: {
          copy: (view, event) => this.handleCopy(view, event),
        },
      },
      onUpdate: () => {
        if (!this.applyingExternal) {
          this.markDirty();
        }
      },
      onSelectionUpdate: () => this.schedulePosition(),
    });

    this.pane.addEventListener('scroll', () => this.schedulePosition(), { passive: true });
    // Clicking the empty area below the text should focus the end of the note.
    this.pane.addEventListener('mousedown', (e) => {
      if (e.target === this.pane || e.target === mount) {
        e.preventDefault();
        this.editor.commands.focus('end');
      }
    });
  }

  get visible(): boolean {
    return !this.pane.hidden;
  }

  show(focus: boolean): void {
    this.pane.hidden = false;
    if (!this.shownOnce) {
      this.shownOnce = true;
      const pos = this.initialPosition;
      this.initialPosition = undefined;
      if (pos) {
        this.restoreSelection(pos.anchor, pos.head);
        this.restoreScroll(pos.scrollTop);
      }
    } else {
      this.pane.scrollTop = this.savedScrollTop;
    }
    if (focus) {
      this.editor.commands.focus(undefined, { scrollIntoView: false });
      // Focusing can nudge the scroll position; put it back.
      this.pane.scrollTop = this.savedScrollTop || this.pane.scrollTop;
    }
  }

  hide(): void {
    if (this.pane.hidden) {
      return;
    }
    this.savedScrollTop = this.pane.scrollTop;
    this.flush();
    this.sendPosition();
    this.pane.hidden = true;
  }

  /** Sends a pending save immediately. */
  flush(): void {
    clearTimeout(this.saveTimer);
    if (this.dirty) {
      this.dirty = false;
      this.host.save(this.id, this.editor.getMarkdown());
    }
  }

  flushPosition(): void {
    if (this.positionTimer !== undefined) {
      this.sendPosition();
    }
  }

  get hasUnsavedChanges(): boolean {
    return this.dirty;
  }

  /** The file changed on disk (edited elsewhere). */
  applyExternal(content: string): void {
    if (this.dirty) {
      // Local edits win; write them back over the external change.
      this.flush();
      this.host.toast('Note changed on disk while you were editing — kept the sidebar version.');
      return;
    }
    if (content === this.editor.getMarkdown()) {
      return;
    }
    const { anchor, head } = this.editor.state.selection;
    const scrollTop = this.pane.scrollTop;
    this.applyingExternal = true;
    try {
      this.editor.commands.setContent(content, { contentType: 'markdown', emitUpdate: false });
    } finally {
      this.applyingExternal = false;
    }
    this.restoreSelection(anchor, head);
    if (this.visible) {
      this.pane.scrollTop = scrollTop;
    } else {
      this.savedScrollTop = scrollTop;
    }
  }

  focus(): void {
    this.editor.commands.focus(undefined, { scrollIntoView: false });
  }

  destroy(): void {
    clearTimeout(this.saveTimer);
    clearTimeout(this.positionTimer);
    this.editor.destroy();
    this.pane.remove();
  }

  // ---- saving & positions --------------------------------------------------

  private markDirty(): void {
    this.dirty = true;
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.flush(), this.host.autosaveDelayMs);
  }

  private schedulePosition(): void {
    clearTimeout(this.positionTimer);
    this.positionTimer = setTimeout(() => this.sendPosition(), 400);
  }

  private sendPosition(): void {
    clearTimeout(this.positionTimer);
    this.positionTimer = undefined;
    const { anchor, head } = this.editor.state.selection;
    const scrollTop = this.pane.hidden ? this.savedScrollTop : this.pane.scrollTop;
    this.host.savePosition(this.id, { anchor, head, scrollTop });
  }

  private restoreSelection(anchor: number, head: number): void {
    const size = this.editor.state.doc.content.size;
    const clamp = (n: number) => Math.max(0, Math.min(Number.isFinite(n) ? n : 0, size));
    try {
      this.editor.commands.setTextSelection({ from: clamp(anchor), to: clamp(head) });
    } catch {
      // Position no longer valid for this content; keep the default selection.
    }
  }

  /**
   * Restores the scroll offset now and again once images have loaded,
   * since they change the content height. Skips the second pass if the user scrolled meanwhile.
   */
  private restoreScroll(scrollTop: number): void {
    this.savedScrollTop = scrollTop;
    this.pane.scrollTop = scrollTop;
    const applied = this.pane.scrollTop;
    const images = Array.from(this.pane.querySelectorAll('img')).filter((img) => !img.complete);
    if (images.length === 0) {
      return;
    }
    const loaded = Promise.all(images.map((img) => img.decode().catch(() => undefined)));
    const timeout = new Promise((r) => setTimeout(r, 2000));
    void Promise.race([loaded, timeout]).then(() => {
      if (!this.pane.hidden && this.pane.scrollTop === applied) {
        this.pane.scrollTop = scrollTop;
      }
    });
  }

  // ---- images ----------------------------------------------------------------

  private handlePaste(view: EditorView, event: ClipboardEvent): boolean {
    const data = event.clipboardData;
    const files = imageFilesFrom(data);
    if (files.length === 0) {
      return false;
    }
    // Copied from within the notes (HTML references our own images): let the normal paste run.
    const html = data?.getData('text/html') ?? '';
    const base = getImageResolver().toDisplay('');
    if (html && base && html.includes(base)) {
      return false;
    }
    event.preventDefault();
    if (!view.state.selection.empty) {
      this.editor.commands.deleteSelection();
    }
    void this.insertImages(files, this.editor.state.selection.from);
    return true;
  }

  private handleDrop(view: EditorView, event: DragEvent, moved: boolean): boolean {
    if (moved) {
      return false;
    }
    const files = imageFilesFrom(event.dataTransfer);
    if (files.length === 0) {
      return false;
    }
    event.preventDefault();
    const pos = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos ?? view.state.selection.from;
    void this.insertImages(files, pos);
    return true;
  }

  private handleCopy(view: EditorView, event: ClipboardEvent): boolean {
    const sel = view.state.selection;
    if (sel instanceof NodeSelection && sel.node.type.name === 'image' && sel.node.attrs.src) {
      event.preventDefault();
      this.host.copyImage(sel.node.attrs.src as string);
      return true;
    }
    return false;
  }

  private async insertImages(files: File[], pos: number): Promise<void> {
    // Keep the insertion point valid while uploads are in flight.
    let target = pos;
    const track = ({ transaction }: { transaction: { mapping: { map(p: number): number } } }) => {
      target = transaction.mapping.map(target);
    };
    this.editor.on('transaction', track);
    try {
      for (const file of files) {
        const relPath = await this.host.pasteImage(this.id, file);
        if (!relPath || this.editor.isDestroyed) {
          continue;
        }
        const at = Math.max(0, Math.min(target, this.editor.state.doc.content.size));
        this.editor.chain().focus(undefined, { scrollIntoView: false }).setTextSelection(at).setImage({ src: relPath }).scrollIntoView().run();
        target = this.editor.state.selection.to;
      }
    } finally {
      this.editor.off('transaction', track);
    }
  }
}

function imageFilesFrom(data: DataTransfer | null | undefined): File[] {
  if (!data) {
    return [];
  }
  const files = Array.from(data.files ?? []).filter((f) => f.type.startsWith('image/'));
  if (files.length > 0) {
    return files;
  }
  return Array.from(data.items ?? [])
    .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
    .map((item) => item.getAsFile())
    .filter((f): f is File => f !== null);
}
