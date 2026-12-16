// Pure helpers (no `vscode` import) so they can be unit tested.
import * as path from 'node:path';

export const NOTE_EXT = '.md';

export interface FolderContext {
  home: string;
  /** First workspace folder, if any. */
  workspaceFolder?: string;
}

export type FolderResolution = { ok: true; path: string } | { ok: false; message: string };

/** Expand `~`, `${userHome}` and `${workspaceFolder}` in the notesFolder setting. */
export function resolveNotesFolder(raw: string | undefined, ctx: FolderContext): FolderResolution {
  const value = (raw ?? '').trim();
  if (!value) {
    return { ok: false, message: 'No notes folder is configured yet.' };
  }
  if (value.includes('${workspaceFolder}') && !ctx.workspaceFolder) {
    return {
      ok: false,
      message: 'The notes folder uses ${workspaceFolder}, but no workspace folder is open.',
    };
  }
  let expanded = value
    .replace(/\$\{userHome\}/g, ctx.home)
    .replace(/\$\{workspaceFolder\}/g, ctx.workspaceFolder ?? '');
  if (expanded === '~' || expanded.startsWith('~/') || expanded.startsWith('~\\')) {
    expanded = ctx.home + expanded.slice(1);
  }
  if (!path.isAbsolute(expanded)) {
    if (ctx.workspaceFolder) {
      expanded = path.join(ctx.workspaceFolder, expanded);
    } else {
      return { ok: false, message: `The notes folder "${value}" is not an absolute path.` };
    }
  }
  let normalized = path.normalize(expanded);
  // Drop trailing separators (but keep a bare root like "/" or "C:\\") so the path is a stable key.
  while (normalized.length > 1 && /[\\/]$/.test(normalized) && !/^[a-z]:[\\/]$/i.test(normalized)) {
    normalized = normalized.slice(0, -1);
  }
  return { ok: true, path: normalized };
}

/** Turn user input into a safe file base name (without extension). Returns '' if nothing usable remains. */
export function sanitizeNoteName(input: string): string {
  let name = input.trim();
  if (name.toLowerCase().endsWith(NOTE_EXT)) {
    name = name.slice(0, -NOTE_EXT.length);
  }
  name = name
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '');
  return name.slice(0, 100);
}

export function noteIdFromName(name: string): string {
  return name + NOTE_EXT;
}

export function noteNameFromId(id: string): string {
  return id.toLowerCase().endsWith(NOTE_EXT) ? id.slice(0, -NOTE_EXT.length) : id;
}

/** A note id is a plain file name in the notes folder ending in `.md`. */
export function isValidNoteId(id: unknown): id is string {
  return (
    typeof id === 'string' &&
    id.toLowerCase().endsWith(NOTE_EXT) &&
    id.length > NOTE_EXT.length &&
    !/[/\\]/.test(id) &&
    !id.startsWith('.')
  );
}

/** A relative image path inside the notes folder, without `..` segments. */
export function isSafeRelativePath(rel: unknown): rel is string {
  if (typeof rel !== 'string' || !rel || path.isAbsolute(rel) || /^[a-z][a-z0-9+.-]*:/i.test(rel)) {
    return false;
  }
  return !rel.split(/[/\\]/).some((seg) => seg === '..');
}

const MIME_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/bmp': 'bmp',
};

export function extensionForMime(mime: string): string | undefined {
  return MIME_EXT[mime.toLowerCase()];
}

/**
 * File name for a pasted image, e.g. `todo-20261216-142301-3fa9.png`.
 * Spaces are replaced so the markdown link needs no escaping.
 */
export function imageFileName(noteName: string, date: Date, randomHex: string, ext: string): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp =
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  const base =
    noteName
      .replace(/[^\p{L}\p{N}_-]+/gu, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40) || 'image';
  return `${base}-${stamp}-${randomHex}.${ext}`;
}

/** Merge a persisted tab order with the notes that actually exist. */
export function orderNotes(existingIds: string[], savedOrder: string[] | undefined): string[] {
  const existing = new Set(existingIds);
  const ordered = (savedOrder ?? []).filter((id) => existing.has(id));
  const seen = new Set(ordered);
  const rest = existingIds.filter((id) => !seen.has(id)).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  return [...ordered, ...rest];
}
