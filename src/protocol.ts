// Messages exchanged between the extension host and the notes webview.
// Imported by both bundles: keep this file free of runtime dependencies.

export interface NoteInfo {
  /** File name within the notes folder, e.g. `todo.md`. Unique per folder. */
  id: string;
  /** Display name (file name without extension). */
  name: string;
}

export interface NotePosition {
  anchor: number;
  head: number;
  scrollTop: number;
}

export type HostCommand = 'newNote' | 'renameNote' | 'deleteNote' | 'toggleHelp';

// ---- host -> webview ------------------------------------------------------

export type HostMessage =
  | {
      type: 'init';
      state: 'ready';
      /** Absolute path of the notes folder; echoed back on writes. */
      folder: string;
      /** Webview URI of the notes folder (no trailing slash). */
      baseUri: string;
      notes: NoteInfo[];
      activeId: string | undefined;
      positions: Record<string, NotePosition>;
      autosaveDelayMs: number;
    }
  | { type: 'init'; state: 'noFolder'; message: string }
  | { type: 'notesChanged'; notes: NoteInfo[]; activeId?: string; renamed?: { from: string; to: string } }
  | { type: 'noteContent'; id: string; content: string }
  | { type: 'externalChange'; id: string; content: string }
  | { type: 'imageSaved'; requestId: number; relPath: string }
  | { type: 'imageFailed'; requestId: number; message: string }
  | { type: 'command'; command: HostCommand }
  | { type: 'flush'; requestId: number }
  | { type: 'toast'; message: string };

// ---- webview -> host ------------------------------------------------------

export type WebviewMessage =
  | { type: 'ready' }
  | { type: 'load'; folder: string; id: string }
  | { type: 'save'; folder: string; id: string; content: string }
  | { type: 'activate'; folder: string; id: string }
  | { type: 'position'; folder: string; id: string; position: NotePosition }
  | { type: 'create'; folder: string; name: string }
  | { type: 'rename'; folder: string; id: string; newName: string }
  | { type: 'delete'; folder: string; id: string }
  | { type: 'reorder'; folder: string; ids: string[] }
  | { type: 'pasteImage'; folder: string; requestId: number; noteId: string; mime: string; data: string }
  | { type: 'copyImage'; folder: string; relPath: string }
  | { type: 'openImage'; folder: string; relPath: string }
  | { type: 'revealImage'; folder: string; relPath: string }
  | { type: 'chooseFolder' }
  | { type: 'flushed'; requestId: number }
  | { type: 'error'; message: string };
