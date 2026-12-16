import type * as vscode from 'vscode';
import type { NotePosition } from './protocol';

interface FolderState {
  order: string[];
  active?: string;
  positions: Record<string, NotePosition>;
}

const KEY_PREFIX = 'sidebarNotes.folderState:';

/**
 * Per-folder UI state (tab order, active tab, cursor/scroll position per note),
 * persisted in globalState so it survives window reloads and restarts.
 */
export class ViewState {
  private cache = new Map<string, FolderState>();
  private pendingWrites = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(private readonly memento: vscode.Memento) {}

  get(folder: string): FolderState {
    let state = this.cache.get(folder);
    if (!state) {
      const stored = this.memento.get<Partial<FolderState>>(KEY_PREFIX + folder);
      state = {
        order: Array.isArray(stored?.order) ? stored.order : [],
        active: stored?.active,
        positions: stored?.positions && typeof stored.positions === 'object' ? stored.positions : {},
      };
      this.cache.set(folder, state);
    }
    return state;
  }

  setOrder(folder: string, order: string[]): void {
    this.get(folder).order = order;
    this.persist(folder);
  }

  setActive(folder: string, id: string | undefined): void {
    this.get(folder).active = id;
    this.persist(folder);
  }

  setPosition(folder: string, id: string, position: NotePosition): void {
    this.get(folder).positions[id] = position;
    this.persist(folder, 1000);
  }

  rename(folder: string, from: string, to: string): void {
    const state = this.get(folder);
    state.order = state.order.map((id) => (id === from ? to : id));
    if (state.active === from) {
      state.active = to;
    }
    if (state.positions[from]) {
      state.positions[to] = state.positions[from];
      delete state.positions[from];
    }
    this.persist(folder);
  }

  remove(folder: string, id: string): void {
    const state = this.get(folder);
    state.order = state.order.filter((x) => x !== id);
    delete state.positions[id];
    if (state.active === id) {
      state.active = undefined;
    }
    this.persist(folder);
  }

  /** Write everything still pending (call on deactivate). */
  async flush(): Promise<void> {
    const folders = [...this.pendingWrites.keys()];
    for (const t of this.pendingWrites.values()) {
      clearTimeout(t);
    }
    this.pendingWrites.clear();
    await Promise.all(folders.map((f) => this.write(f)));
  }

  private persist(folder: string, delayMs = 0): void {
    const existing = this.pendingWrites.get(folder);
    if (existing) {
      clearTimeout(existing);
    }
    this.pendingWrites.set(
      folder,
      setTimeout(() => {
        this.pendingWrites.delete(folder);
        void this.write(folder);
      }, delayMs),
    );
  }

  private write(folder: string): Thenable<void> {
    return this.memento.update(KEY_PREFIX + folder, this.cache.get(folder));
  }
}
