// Runs inside a real VS Code extension host (see runTest.mjs).
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { NotesStore } from '../../src/notesStore';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until<T>(fn: () => T | undefined | false, what: string, timeoutMs = 5000): Promise<T> {
  const start = Date.now();
  for (;;) {
    const v = fn();
    if (v) {
      return v;
    }
    if (Date.now() - start > timeoutMs) {
      throw new Error(`Timed out waiting for ${what}`);
    }
    await wait(50);
  }
}

const tests: [string, () => Promise<void>][] = [];
const test = (name: string, fn: () => Promise<void>) => tests.push([name, fn]);

test('extension activates and creates a default note in the configured folder', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notes-sidebar-markdown-it-'));
  await vscode.workspace.getConfiguration('sideNotes').update('notesFolder', dir, vscode.ConfigurationTarget.Global);
  await vscode.commands.executeCommand('sideNotes.view.focus');
  const ext = vscode.extensions.all.find((e) => e.packageJSON.name === 'notes-sidebar-markdown');
  assert.ok(ext, 'extension found');
  await until(() => ext.isActive, 'activation');
  await until(() => fs.existsSync(path.join(dir, 'Notes.md')), 'default Notes.md');

  // Switching the folder re-initialises the view in the new folder.
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'notes-sidebar-markdown-it2-'));
  await vscode.workspace.getConfiguration('sideNotes').update('notesFolder', dir2, vscode.ConfigurationTarget.Global);
  await until(() => fs.existsSync(path.join(dir2, 'Notes.md')), 'Notes.md in the new folder');

  const cmds = await vscode.commands.getCommands(true);
  for (const c of ['newNote', 'renameNote', 'deleteNote', 'chooseFolder', 'openFolder', 'openNoteInEditor']) {
    assert.ok(cmds.includes(`sideNotes.${c}`), `command ${c} registered`);
  }
});

test('store: create, write, rename, delete, list', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notes-sidebar-markdown-store-'));
  const store = new NotesStore(dir, 'assets');
  try {
    await store.ensureFolder();
    const id = await store.create('My: Note');
    assert.equal(id, 'My- Note.md');
    await store.write(id, '# hi\n');
    assert.equal(fs.readFileSync(path.join(dir, id), 'utf8'), '# hi\n');
    await assert.rejects(store.create('My: Note'), /already exists/);
    const renamed = await store.rename(id, 'Renamed');
    assert.equal(renamed, 'Renamed.md');
    assert.ok(fs.existsSync(path.join(dir, 'Renamed.md')));
    assert.deepEqual((await store.list()).map((n) => n.id), ['Renamed.md']);
    await store.delete('Renamed.md');
    assert.deepEqual(await store.list(), []);
  } finally {
    store.dispose();
  }
});

test('store: saves images into assets/ and rejects path traversal', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notes-sidebar-markdown-img-'));
  const store = new NotesStore(dir, 'assets');
  try {
    await store.ensureFolder();
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    );
    const rel = await store.saveImage('todo.md', png, 'image/png');
    assert.match(rel, /^assets\/todo-\d{8}-\d{6}-[0-9a-f]{4}\.png$/);
    assert.deepEqual(fs.readFileSync(path.join(dir, rel)), png);
    assert.equal(store.resolveRelative(rel).fsPath, path.join(dir, rel));
    assert.throws(() => store.resolveRelative('../x.png'));
    assert.throws(() => store.resolveRelative('%2e%2e/x.png'));
    await assert.rejects(store.saveImage('todo.md', png, 'image/svg+xml'));
  } finally {
    store.dispose();
  }
});

test('store: reports external edits but not its own writes', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notes-sidebar-markdown-watch-'));
  const store = new NotesStore(dir, 'assets');
  const events: { id: string; content: string }[] = [];
  store.onDidChangeNote((e) => events.push(e));
  try {
    await store.ensureFolder();
    const id = await store.create('w');
    await wait(500);
    await store.write(id, 'own write');
    await wait(1000);
    assert.equal(events.length, 0, 'own write ignored');
    fs.writeFileSync(path.join(dir, id), 'external edit');
    await until(() => events.length > 0, 'external change event', 8000);
    assert.deepEqual(events[0], { id, content: 'external edit' });
  } finally {
    store.dispose();
  }
});

export async function run(): Promise<void> {
  const failures: string[] = [];
  for (const [name, fn] of tests) {
    try {
      await fn();
      console.log(`  ✓ ${name}`);
    } catch (err) {
      console.log(`  ✗ ${name}\n    ${err instanceof Error ? err.stack : String(err)}`);
      failures.push(name);
    }
  }
  if (failures.length) {
    throw new Error(`${failures.length} integration test(s) failed`);
  }
}
