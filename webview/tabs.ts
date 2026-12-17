import type { NoteInfo } from '../src/protocol';
import { setTooltip } from './tooltip';

export interface TabCallbacks {
  select(id: string): void;
  create(name: string): void;
  rename(id: string, newName: string): void;
  delete(id: string): void;
  reorder(ids: string[]): void;
}

/** Tab strip: click to switch, double-click to rename, × to delete, + to add, drag to reorder. */
export class TabBar {
  readonly el: HTMLElement;
  private notes: NoteInfo[] = [];
  private activeId: string | undefined;
  private editing: { kind: 'create' } | { kind: 'rename'; id: string } | undefined;
  private dragId: string | undefined;
  /** True while the DOM is rebuilt, so the removed name input's blur is not taken as "commit". */
  private rendering = false;

  constructor(private readonly cb: TabCallbacks) {
    this.el = document.createElement('div');
    this.el.className = 'tabs';
    this.el.setAttribute('role', 'tablist');
  }

  render(notes: NoteInfo[], activeId: string | undefined): void {
    this.notes = notes;
    this.activeId = activeId;
    if (this.editing?.kind === 'rename' && !notes.some((n) => n.id === (this.editing as { id: string }).id)) {
      this.editing = undefined;
    }
    // Keep whatever the user already typed if we re-render while a name input is open.
    const typed = this.el.querySelector('input')?.value;
    this.rendering = true;
    try {
      this.el.replaceChildren();
    } finally {
      this.rendering = false;
    }

    for (const note of notes) {
      if (this.editing?.kind === 'rename' && this.editing.id === note.id) {
        this.el.appendChild(this.inputTab(note.name, typed, (value) => this.cb.rename(note.id, value)));
        continue;
      }
      this.el.appendChild(this.tab(note));
    }

    if (this.editing?.kind === 'create') {
      this.el.appendChild(this.inputTab('', typed, (value) => this.cb.create(value)));
    } else {
      const add = document.createElement('button');
      add.type = 'button';
      add.className = 'tab-add';
      setTooltip(add, 'New note');
      add.textContent = '+';
      add.addEventListener('click', () => this.startCreate());
      this.el.appendChild(add);
    }
  }

  startCreate(): void {
    this.editing = { kind: 'create' };
    this.render(this.notes, this.activeId);
  }

  startRename(id: string | undefined): void {
    if (!id || !this.notes.some((n) => n.id === id)) {
      return;
    }
    this.editing = { kind: 'rename', id };
    this.render(this.notes, this.activeId);
  }

  private tab(note: NoteInfo): HTMLElement {
    const tab = document.createElement('div');
    tab.className = 'tab' + (note.id === this.activeId ? ' is-active' : '');
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-selected', String(note.id === this.activeId));
    tab.tabIndex = 0;
    setTooltip(tab, `${note.name}\nDouble-click to rename · drag to reorder`, note.name);
    tab.draggable = true;
    tab.dataset.id = note.id;

    const label = document.createElement('span');
    label.className = 'tab-label';
    label.textContent = note.name;
    tab.appendChild(label);

    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'tab-close';
    setTooltip(close, `Delete "${note.name}"`);
    close.textContent = '×';
    close.addEventListener('click', (e) => {
      e.stopPropagation();
      this.cb.delete(note.id);
    });
    tab.appendChild(close);

    tab.addEventListener('click', () => this.cb.select(note.id));
    tab.addEventListener('dblclick', (e) => {
      e.preventDefault();
      this.startRename(note.id);
    });
    tab.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        this.cb.select(note.id);
      } else if (e.key === 'F2') {
        e.preventDefault();
        this.startRename(note.id);
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        const tabs = Array.from(this.el.querySelectorAll<HTMLElement>('.tab'));
        const i = tabs.indexOf(tab) + (e.key === 'ArrowRight' ? 1 : -1);
        tabs[(i + tabs.length) % tabs.length]?.focus();
      }
    });

    // Drag & drop reordering.
    tab.addEventListener('dragstart', (e) => {
      this.dragId = note.id;
      e.dataTransfer?.setData('text/x-sidebar-note', note.id);
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
      }
      tab.classList.add('is-dragging');
    });
    tab.addEventListener('dragend', () => {
      this.dragId = undefined;
      this.clearDropMarkers();
    });
    tab.addEventListener('dragover', (e) => {
      if (!this.dragId || this.dragId === note.id) {
        return;
      }
      e.preventDefault();
      const after = this.isAfter(tab, e);
      this.clearDropMarkers();
      tab.classList.add(after ? 'drop-after' : 'drop-before');
    });
    tab.addEventListener('dragleave', () => tab.classList.remove('drop-before', 'drop-after'));
    tab.addEventListener('drop', (e) => {
      const dragged = this.dragId;
      if (!dragged || dragged === note.id) {
        return;
      }
      e.preventDefault();
      const after = this.isAfter(tab, e);
      const ids = this.notes.map((n) => n.id).filter((id) => id !== dragged);
      ids.splice(ids.indexOf(note.id) + (after ? 1 : 0), 0, dragged);
      this.dragId = undefined;
      this.clearDropMarkers();
      const byId = new Map(this.notes.map((n) => [n.id, n]));
      this.render(ids.map((id) => byId.get(id)!), this.activeId);
      this.cb.reorder(ids);
    });

    return tab;
  }

  private inputTab(initial: string, typed: string | undefined, commit: (value: string) => void): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'tab is-editing';
    const input = document.createElement('input');
    input.type = 'text';
    input.value = typed ?? initial;
    input.placeholder = 'Note name';
    input.spellcheck = false;
    input.size = Math.max(8, input.value.length + 2);
    wrap.appendChild(input);

    let done = false;
    const finish = (save: boolean) => {
      if (done) {
        return;
      }
      done = true;
      this.editing = undefined;
      const value = input.value.trim();
      this.render(this.notes, this.activeId);
      if (save && value && value !== initial) {
        commit(value);
      }
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        finish(true);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        finish(false);
      }
    });
    input.addEventListener('input', () => (input.size = Math.max(8, input.value.length + 2)));
    input.addEventListener('blur', () => {
      if (!this.rendering) {
        finish(true);
      }
    });
    queueMicrotask(() => {
      input.focus();
      if (typed === undefined) {
        input.select();
      }
    });
    return wrap;
  }

  private isAfter(tab: HTMLElement, e: DragEvent): boolean {
    const rect = tab.getBoundingClientRect();
    return e.clientX > rect.left + rect.width / 2;
  }

  private clearDropMarkers(): void {
    this.el.querySelectorAll('.drop-before, .drop-after, .is-dragging').forEach((el) => {
      el.classList.remove('drop-before', 'drop-after', 'is-dragging');
    });
  }
}
