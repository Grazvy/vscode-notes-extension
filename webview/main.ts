import type { HostMessage, NoteInfo, NotePosition, WebviewMessage } from '../src/protocol';
import { getImageResolver, setImageNodeView, setImageResolver } from './extensions';
import { createImageNodeView } from './imageView';
import { NoteEditor, type EditorHost } from './noteEditor';
import { HelpPanel } from './help';
import { TabBar } from './tabs';
import { installTooltips } from './tooltip';

declare function acquireVsCodeApi(): { postMessage(msg: unknown): void };
const vscode = acquireVsCodeApi();
const post = (msg: WebviewMessage) => vscode.postMessage(msg);

// ---- state -------------------------------------------------------------------

let folder = '';
let notes: NoteInfo[] = [];
let activeId: string | undefined;
let positions: Record<string, NotePosition> = {};
let autosaveDelayMs = 500;
const editors = new Map<string, NoteEditor>();
const pendingLoads = new Map<string, ((content: string | undefined) => void)[]>();
const pendingImages = new Map<number, (relPath: string | undefined) => void>();
let nextImageRequest = 1;

// ---- DOM ---------------------------------------------------------------------

const app = document.getElementById('app')!;
const tabs = new TabBar({
  select: (id) => void activate(id, true),
  create: (name) => post({ type: 'create', folder, name }),
  rename: (id, newName) => {
    editors.get(id)?.flush();
    post({ type: 'rename', folder, id, newName });
  },
  delete: (id) => {
    editors.get(id)?.flush();
    post({ type: 'delete', folder, id });
  },
  reorder: (ids) => {
    const byId = new Map(notes.map((n) => [n.id, n]));
    notes = ids.map((id) => byId.get(id)).filter((n): n is NoteInfo => !!n);
    post({ type: 'reorder', folder, ids });
  },
});
const help = new HelpPanel(() => {
  if (activeId) {
    editors.get(activeId)?.focus();
  }
});
const panes = document.createElement('div');
panes.className = 'panes';
const toastEl = document.createElement('div');
toastEl.className = 'toast';
toastEl.setAttribute('role', 'status');

let toastTimer: ReturnType<typeof setTimeout> | undefined;
function showToast(message: string): void {
  toastEl.textContent = message;
  toastEl.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('is-visible'), 2200);
}

function renderWelcome(message: string): void {
  resetEditors();
  const box = document.createElement('div');
  box.className = 'welcome';
  const p = document.createElement('p');
  p.textContent = message || 'Choose a folder to keep your notes in.';
  const hint = document.createElement('p');
  hint.className = 'hint';
  hint.textContent = 'Each note is a Markdown file in that folder; pasted images go to its assets/ sub-folder.';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'primary';
  btn.textContent = 'Choose Notes Folder…';
  btn.addEventListener('click', () => post({ type: 'chooseFolder' }));
  box.append(p, btn, hint);
  app.replaceChildren(box);
}

function renderNotesUi(): void {
  app.replaceChildren(tabs.el, panes, help.el, toastEl);
}

// ---- editors -----------------------------------------------------------------

const editorHost: EditorHost = {
  get autosaveDelayMs() {
    return autosaveDelayMs;
  },
  save: (id, content) => post({ type: 'save', folder, id, content }),
  savePosition: (id, position) => {
    positions[id] = position;
    post({ type: 'position', folder, id, position });
  },
  pasteImage: async (noteId, file) => {
    const requestId = nextImageRequest++;
    const data = await blobToBase64(file);
    return new Promise((resolve) => {
      pendingImages.set(requestId, resolve);
      post({ type: 'pasteImage', folder, requestId, noteId, mime: file.type || 'image/png', data });
    });
  },
  copyImage: (src) => void copyImage(src),
  toast: showToast,
};

setImageNodeView(
  createImageNodeView({
    copy: (src) => void copyImage(src),
    open: (src) => (isRelative(src) ? post({ type: 'openImage', folder, relPath: src }) : undefined),
    reveal: (src) => (isRelative(src) ? post({ type: 'revealImage', folder, relPath: src }) : undefined),
  }),
);

function resetEditors(): void {
  for (const ed of editors.values()) {
    ed.destroy();
  }
  editors.clear();
  for (const waiters of pendingLoads.values()) {
    waiters.forEach((w) => w(undefined));
  }
  pendingLoads.clear();
  activeId = undefined;
}

function load(id: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    const waiters = pendingLoads.get(id);
    if (waiters) {
      waiters.push(resolve);
      return;
    }
    pendingLoads.set(id, [resolve]);
    post({ type: 'load', folder, id });
  });
}

async function activate(id: string, focus: boolean): Promise<void> {
  if (!notes.some((n) => n.id === id)) {
    return;
  }
  if (activeId !== id) {
    activeId = id;
    post({ type: 'activate', folder, id });
  }
  tabs.render(notes, activeId);
  for (const [otherId, ed] of editors) {
    if (otherId !== id) {
      ed.hide();
    }
  }

  let ed = editors.get(id);
  if (!ed) {
    const content = await load(id);
    if (content === undefined || activeId !== id) {
      return; // superseded by another tab switch, or failed
    }
    ed = editors.get(id);
    if (!ed) {
      ed = new NoteEditor(id, content, editorHost, positions[id]);
      editors.set(id, ed);
      panes.appendChild(ed.pane);
    }
  }
  if (!ed.visible) {
    ed.show(focus);
  } else if (focus) {
    ed.focus();
  }
}

function flushAll(): void {
  for (const ed of editors.values()) {
    ed.flush();
    ed.flushPosition();
  }
}

function applyNotesChanged(next: NoteInfo[], newActive?: string, renamed?: { from: string; to: string }): void {
  if (renamed) {
    const ed = editors.get(renamed.from);
    if (ed) {
      editors.delete(renamed.from);
      ed.id = renamed.to;
      editors.set(renamed.to, ed);
    }
    if (positions[renamed.from]) {
      positions[renamed.to] = positions[renamed.from];
      delete positions[renamed.from];
    }
    if (activeId === renamed.from) {
      activeId = renamed.to;
    }
  }

  const previous = notes;
  notes = next;
  const ids = new Set(next.map((n) => n.id));
  for (const [id, ed] of editors) {
    if (!ids.has(id)) {
      ed.destroy();
      editors.delete(id);
    }
  }

  let target = newActive && ids.has(newActive) ? newActive : activeId;
  if (!target || !ids.has(target)) {
    // Active note disappeared: pick its neighbour.
    const oldIndex = target ? previous.findIndex((n) => n.id === target) : 0;
    target = next[Math.min(Math.max(oldIndex, 0), next.length - 1)]?.id;
    activeId = undefined;
  }
  tabs.render(notes, activeId);
  if (target) {
    void activate(target, !!newActive);
  }
}

// ---- images ------------------------------------------------------------------

function isRelative(src: string): boolean {
  return !/^[a-z][a-z0-9+.-]*:/i.test(src) && !src.startsWith('/');
}

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

async function fetchAsPng(url: string): Promise<Blob> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const blob = await res.blob();
  if (blob.type === 'image/png' || (!blob.type && /\.png(\?|$)/i.test(url))) {
    return new Blob([blob], { type: 'image/png' });
  }
  // The clipboard reliably accepts only PNG: re-encode other formats.
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
  bitmap.close();
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encoding failed'))), 'image/png'),
  );
}

async function copyImage(src: string): Promise<void> {
  const url = getImageResolver().toDisplay(src);
  try {
    // Passing a promise keeps the user-activation needed by the clipboard API.
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': fetchAsPng(url) })]);
    showToast('Image copied');
  } catch (err) {
    if (isRelative(src)) {
      // Fall back to the OS clipboard via the extension host.
      post({ type: 'copyImage', folder, relPath: src });
    } else {
      showToast(`Could not copy image: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

// ---- messages from the host --------------------------------------------------

window.addEventListener('message', (event: MessageEvent<HostMessage>) => {
  const msg = event.data;
  switch (msg.type) {
    case 'init': {
      resetEditors();
      if (msg.state === 'noFolder') {
        folder = '';
        notes = [];
        setImageResolver(undefined);
        renderWelcome(msg.message);
        return;
      }
      folder = msg.folder;
      notes = msg.notes;
      positions = msg.positions;
      autosaveDelayMs = msg.autosaveDelayMs;
      const base = msg.baseUri;
      setImageResolver({
        toDisplay: (s) => {
          if (!isRelative(s)) {
            return s;
          }
          let encoded = s;
          try {
            encoded = encodeURI(decodeURI(s));
          } catch {
            encoded = encodeURI(s);
          }
          return `${base}/${encoded}`;
        },
        fromDisplay: (s) => (s.startsWith(base + '/') ? s.slice(base.length + 1) : s),
      });
      renderNotesUi();
      tabs.render(notes, undefined);
      const initial = msg.activeId ?? notes[0]?.id;
      if (initial) {
        void activate(initial, false);
      }
      return;
    }
    case 'notesChanged':
      applyNotesChanged(msg.notes, msg.activeId, msg.renamed);
      return;
    case 'noteContent': {
      const waiters = pendingLoads.get(msg.id);
      pendingLoads.delete(msg.id);
      waiters?.forEach((w) => w(msg.content));
      return;
    }
    case 'externalChange':
      editors.get(msg.id)?.applyExternal(msg.content);
      return;
    case 'imageSaved':
    case 'imageFailed': {
      const resolve = pendingImages.get(msg.requestId);
      pendingImages.delete(msg.requestId);
      resolve?.(msg.type === 'imageSaved' ? msg.relPath : undefined);
      return;
    }
    case 'command':
      if (msg.command === 'newNote') {
        tabs.startCreate();
      } else if (msg.command === 'renameNote') {
        editors.get(activeId ?? '')?.flush();
        tabs.startRename(activeId);
      } else if (msg.command === 'toggleHelp') {
        help.toggle();
      } else if (msg.command === 'deleteNote' && activeId) {
        editors.get(activeId)?.flush();
        post({ type: 'delete', folder, id: activeId });
      }
      return;
    case 'flush':
      flushAll();
      post({ type: 'flushed', requestId: msg.requestId });
      return;
    case 'toast':
      showToast(msg.message);
      return;
  }
});

// Esc closes the cheat sheet, wherever the focus is.
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && help.visible) {
    e.preventDefault();
    help.hide();
  }
});

// Save promptly whenever focus leaves the sidebar.
window.addEventListener('blur', flushAll);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    flushAll();
  }
});
window.addEventListener('beforeunload', flushAll);

installTooltips();
post({ type: 'ready' });
