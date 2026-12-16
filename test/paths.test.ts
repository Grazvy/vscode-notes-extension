import { describe, expect, it } from 'vitest';
import {
  imageFileName,
  isSafeRelativePath,
  isValidNoteId,
  orderNotes,
  resolveNotesFolder,
  sanitizeNoteName,
} from '../src/paths';

describe('resolveNotesFolder', () => {
  const ctx = { home: '/Users/me', workspaceFolder: '/work/proj' };

  it('requires a value', () => {
    expect(resolveNotesFolder('', ctx).ok).toBe(false);
    expect(resolveNotesFolder('   ', ctx).ok).toBe(false);
  });

  it('expands ~ and ${userHome}', () => {
    expect(resolveNotesFolder('~/Notes', ctx)).toEqual({ ok: true, path: '/Users/me/Notes' });
    expect(resolveNotesFolder('~', ctx)).toEqual({ ok: true, path: '/Users/me' });
    expect(resolveNotesFolder('${userHome}/n', ctx)).toEqual({ ok: true, path: '/Users/me/n' });
  });

  it('expands ${workspaceFolder} and resolves relative paths against it', () => {
    expect(resolveNotesFolder('${workspaceFolder}/.notes', ctx)).toEqual({ ok: true, path: '/work/proj/.notes' });
    expect(resolveNotesFolder('.notes', ctx)).toEqual({ ok: true, path: '/work/proj/.notes' });
  });

  it('fails for ${workspaceFolder} or relative paths without a workspace', () => {
    expect(resolveNotesFolder('${workspaceFolder}/.notes', { home: '/h' }).ok).toBe(false);
    expect(resolveNotesFolder('notes', { home: '/h' }).ok).toBe(false);
  });

  it('keeps absolute paths', () => {
    expect(resolveNotesFolder('/data/notes/', ctx)).toEqual({ ok: true, path: '/data/notes' });
    expect(resolveNotesFolder('/', ctx)).toEqual({ ok: true, path: '/' });
  });
});

describe('sanitizeNoteName', () => {
  it('strips the extension, illegal characters and surrounding dots/space', () => {
    expect(sanitizeNoteName('  todo.md ')).toBe('todo');
    expect(sanitizeNoteName('a/b:c*?')).toBe('a-b-c--');
    expect(sanitizeNoteName('..hidden..')).toBe('hidden');
    expect(sanitizeNoteName('multi   space')).toBe('multi space');
    expect(sanitizeNoteName('   ')).toBe('');
  });
});

describe('note ids and paths', () => {
  it('validates note ids', () => {
    expect(isValidNoteId('todo.md')).toBe(true);
    expect(isValidNoteId('My Note.MD')).toBe(true);
    expect(isValidNoteId('../x.md')).toBe(false);
    expect(isValidNoteId('a/b.md')).toBe(false);
    expect(isValidNoteId('.md')).toBe(false);
    expect(isValidNoteId('.hidden.md')).toBe(false);
    expect(isValidNoteId('x.txt')).toBe(false);
  });

  it('accepts only relative paths inside the folder', () => {
    expect(isSafeRelativePath('assets/a.png')).toBe(true);
    expect(isSafeRelativePath('assets/../../etc/passwd')).toBe(false);
    expect(isSafeRelativePath('/etc/passwd')).toBe(false);
    expect(isSafeRelativePath('https://x/y.png')).toBe(false);
    expect(isSafeRelativePath('')).toBe(false);
  });
});

describe('imageFileName', () => {
  it('builds a timestamped, link-safe name', () => {
    const d = new Date(2026, 11, 16, 9, 5, 7);
    expect(imageFileName('My Note', d, 'ab12', 'png')).toBe('My-Note-20261216-090507-ab12.png');
    expect(imageFileName('***', d, 'ab12', 'jpg')).toBe('image-20261216-090507-ab12.jpg');
    expect(imageFileName('Заметки', d, '0000', 'png')).toBe('Заметки-20261216-090507-0000.png');
  });
});

describe('orderNotes', () => {
  it('keeps saved order, drops missing notes and appends new ones alphabetically', () => {
    expect(orderNotes(['b.md', 'a.md', 'c.md', 'd.md'], ['c.md', 'gone.md', 'a.md'])).toEqual([
      'c.md',
      'a.md',
      'b.md',
      'd.md',
    ]);
    expect(orderNotes(['b.md', 'A.md'], undefined)).toEqual(['A.md', 'b.md']);
  });
});
