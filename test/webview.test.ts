// @vitest-environment jsdom
// Smoke test: drives the real webview code through the host <-> webview message protocol.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Editor } from '@tiptap/core';
import type { HostMessage, WebviewMessage } from '../src/protocol';

let posted: WebviewMessage[] = [];

function send(msg: HostMessage): void {
  window.dispatchEvent(new MessageEvent('message', { data: msg }));
}

const tick = () => new Promise((r) => setTimeout(r, 0));

function lastOfType<T extends WebviewMessage['type']>(type: T): Extract<WebviewMessage, { type: T }> | undefined {
  return [...posted].reverse().find((m) => m.type === type) as Extract<WebviewMessage, { type: T }> | undefined;
}

function panes(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('.note-pane'));
}

function editorOf(pane: HTMLElement): Editor {
  return (pane.querySelector('.ProseMirror') as unknown as { editor: Editor }).editor;
}

function tabLabels(): string[] {
  return Array.from(document.querySelectorAll('.tab .tab-label')).map((t) => t.textContent ?? '');
}

const FOLDER = '/notes';
const init = (extra: Partial<Extract<HostMessage, { state: 'ready' }>> = {}): HostMessage => ({
  type: 'init',
  state: 'ready',
  folder: FOLDER,
  baseUri: 'https://res.test/notes',
  notes: [
    { id: 'a.md', name: 'a' },
    { id: 'b.md', name: 'b' },
  ],
  activeId: 'a.md',
  positions: {},
  autosaveDelayMs: 100,
  ...extra,
});

beforeEach(async () => {
  vi.resetModules();
  // Each test's module instance gets its own sink (instances from earlier tests still listen on window).
  const sink: WebviewMessage[] = [];
  posted = sink;
  document.body.innerHTML = '<div id="app"></div>';
  (globalThis as Record<string, unknown>).acquireVsCodeApi = () => ({
    postMessage: (m: WebviewMessage) => sink.push(m),
  });
  await import('../webview/main');
});

describe('webview', () => {
  it('shows the welcome screen when no folder is configured', () => {
    expect(posted).toEqual([{ type: 'ready' }]);
    send({ type: 'init', state: 'noFolder', message: 'No notes folder is configured yet.' });
    expect(document.body.textContent).toContain('No notes folder is configured yet.');
    (document.querySelector('button.primary') as HTMLButtonElement).click();
    expect(lastOfType('chooseFolder')).toBeTruthy();
  });

  it('loads the active note, switches tabs and autosaves markdown', async () => {
    send(init());
    expect(tabLabels()).toEqual(['a', 'b']);
    expect(lastOfType('load')).toEqual({ type: 'load', folder: FOLDER, id: 'a.md' });
    send({ type: 'noteContent', id: 'a.md', content: '# A\n\nhello ![](assets/x.png)' });
    await tick();
    expect(panes()).toHaveLength(1);
    expect(panes()[0].hidden).toBe(false);
    expect(panes()[0].querySelector('h1')?.textContent).toBe('A');
    // Image src is resolved for display only.
    expect(panes()[0].querySelector('img')?.getAttribute('src')).toBe('https://res.test/notes/assets/x.png');

    // Switch to b.
    (document.querySelectorAll('.tab')[1] as HTMLElement).click();
    expect(lastOfType('activate')).toEqual({ type: 'activate', folder: FOLDER, id: 'b.md' });
    send({ type: 'noteContent', id: 'b.md', content: 'second' });
    await tick();
    const [paneA, paneB] = panes();
    expect(paneA.hidden).toBe(true);
    expect(paneB.hidden).toBe(false);

    // Edit b -> debounced save of markdown.
    editorOf(paneB).commands.insertContentAt(editorOf(paneB).state.doc.content.size - 1, ' note');
    expect(lastOfType('save')).toBeUndefined();
    await new Promise((r) => setTimeout(r, 150));
    expect(lastOfType('save')).toEqual({ type: 'save', folder: FOLDER, id: 'b.md', content: 'second note' });

    // Switching back reuses the existing editor (no reload) and keeps its selection.
    const editorA = editorOf(paneA);
    editorA.commands.setTextSelection(3);
    const loadsBefore = posted.filter((m) => m.type === 'load').length;
    (document.querySelectorAll('.tab')[1] as HTMLElement).click();
    (document.querySelectorAll('.tab')[0] as HTMLElement).click();
    await tick();
    expect(posted.filter((m) => m.type === 'load').length).toBe(loadsBefore);
    expect(editorA.state.selection.from).toBe(3);
  });

  it('flushes pending edits immediately when switching tabs', async () => {
    send(init({ autosaveDelayMs: 10_000 }));
    send({ type: 'noteContent', id: 'a.md', content: 'x' });
    await tick();
    const ed = editorOf(panes()[0]);
    ed.commands.insertContentAt(2, 'y');
    (document.querySelectorAll('.tab')[1] as HTMLElement).click();
    expect(lastOfType('save')).toEqual({ type: 'save', folder: FOLDER, id: 'a.md', content: 'xy' });
    expect(lastOfType('position')?.id).toBe('a.md');
  });

  it('restores the saved cursor position after a reload', async () => {
    send(init({ positions: { 'a.md': { anchor: 5, head: 5, scrollTop: 0 } } }));
    send({ type: 'noteContent', id: 'a.md', content: 'hello world' });
    await tick();
    expect(editorOf(panes()[0]).state.selection.from).toBe(5);
  });

  it('applies external changes unless there are unsaved local edits', async () => {
    send(init());
    send({ type: 'noteContent', id: 'a.md', content: 'one' });
    await tick();
    const ed = editorOf(panes()[0]);
    send({ type: 'externalChange', id: 'a.md', content: 'two' });
    expect(ed.getMarkdown()).toBe('two');
    expect(lastOfType('save')).toBeUndefined();

    ed.commands.insertContentAt(1, 'local ');
    send({ type: 'externalChange', id: 'a.md', content: 'three' });
    expect(ed.getMarkdown()).toBe('local two');
    expect(lastOfType('save')?.content).toBe('local two');
  });

  it('handles rename, create and delete notifications from the host', async () => {
    send(init());
    send({ type: 'noteContent', id: 'a.md', content: 'aaa' });
    await tick();
    const paneA = panes()[0];

    send({
      type: 'notesChanged',
      notes: [
        { id: 'renamed.md', name: 'renamed' },
        { id: 'b.md', name: 'b' },
      ],
      renamed: { from: 'a.md', to: 'renamed.md' },
    });
    await tick();
    expect(tabLabels()).toEqual(['renamed', 'b']);
    expect(panes()[0]).toBe(paneA); // same editor kept
    editorOf(paneA).commands.insertContentAt(1, 'z');
    (document.querySelectorAll('.tab')[1] as HTMLElement).click();
    expect(lastOfType('save')?.id).toBe('renamed.md');

    // Delete the active note (b): the neighbour becomes active.
    send({ type: 'noteContent', id: 'b.md', content: 'bbb' });
    await tick();
    send({ type: 'notesChanged', notes: [{ id: 'renamed.md', name: 'renamed' }] });
    await tick();
    expect(lastOfType('activate')?.id).toBe('renamed.md');
    expect(panes()).toHaveLength(1);
  });

  it('creates a note from the inline + input', async () => {
    send(init());
    (document.querySelector('.tab-add') as HTMLButtonElement).click();
    await tick();
    const input = document.querySelector('.tabs input') as HTMLInputElement;
    input.value = 'Ideas';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(lastOfType('create')).toEqual({ type: 'create', folder: FOLDER, name: 'Ideas' });
  });

  it('answers flush requests after sending pending saves', async () => {
    send(init({ autosaveDelayMs: 10_000 }));
    send({ type: 'noteContent', id: 'a.md', content: 'q' });
    await tick();
    editorOf(panes()[0]).commands.insertContentAt(2, '!');
    send({ type: 'flush', requestId: 7 });
    const i = posted.findIndex((m) => m.type === 'save');
    const j = posted.findIndex((m) => m.type === 'flushed');
    expect(i).toBeGreaterThan(-1);
    expect(j).toBeGreaterThan(i);
  });

  it('shows fast tooltips on the tab bar buttons', async () => {
    send(init());
    const add = document.querySelector('.tab-add') as HTMLElement;
    expect(add.getAttribute('title')).toBeNull();
    const tip = document.querySelector('.tooltip') as HTMLElement;
    add.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    expect(tip.classList.contains('is-visible')).toBe(false);
    await new Promise((r) => setTimeout(r, 250));
    expect(tip.classList.contains('is-visible')).toBe(true);
    expect(tip.textContent).toBe('New note');

    // Moving to a neighbouring button switches instantly.
    const tab = document.querySelector('.tab') as HTMLElement;
    tab.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    await tick();
    expect(tip.classList.contains('is-visible')).toBe(true);
    expect(tip.textContent).toContain('Double-click to rename');

    // Leaving the webview hides it.
    tab.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: null }));
    expect(tip.classList.contains('is-visible')).toBe(false);
  });

  it('toggles the markdown cheat sheet from the host command', async () => {
    send(init());
    const help = document.querySelector('.help') as HTMLElement;
    expect(help.hidden).toBe(true);
    send({ type: 'command', command: 'toggleHelp' });
    expect(help.hidden).toBe(false);
    expect(help.textContent).toContain('**bold**');
    send({ type: 'command', command: 'toggleHelp' });
    expect(help.hidden).toBe(true);
  });
});
