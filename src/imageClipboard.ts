import { execFile, spawn } from 'node:child_process';
import { createReadStream } from 'node:fs';
import * as path from 'node:path';

/**
 * Native fallback for putting an image file on the system clipboard, used when
 * the webview's async clipboard API is unavailable. Arguments are passed without
 * a shell, so file names cannot inject commands.
 */
export async function copyImageFileToClipboard(file: string): Promise<void> {
  const ext = path.extname(file).toLowerCase();
  switch (process.platform) {
    case 'darwin':
      return copyMac(file, ext);
    case 'win32':
      return copyWindows(file);
    default:
      return copyLinux(file, ext);
  }
}

function run(cmd: string, args: string[], env?: NodeJS.ProcessEnv): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { env: env ?? process.env, timeout: 10_000, windowsHide: true }, (err, _stdout, stderr) => {
      if (err) {
        reject(new Error(stderr?.toString().trim() || err.message));
      } else {
        resolve();
      }
    });
  });
}

function copyMac(file: string, ext: string): Promise<void> {
  const cls = ext === '.png' ? '«class PNGf»' : ext === '.jpg' || ext === '.jpeg' ? 'JPEG picture' : '«class PNGf»';
  return run('osascript', [
    '-e',
    'on run argv',
    '-e',
    `set the clipboard to (read (POSIX file (item 1 of argv)) as ${cls})`,
    '-e',
    'end run',
    file,
  ]);
}

function copyWindows(file: string): Promise<void> {
  const script =
    'Add-Type -AssemblyName System.Windows.Forms; Add-Type -AssemblyName System.Drawing; ' +
    '$img = [System.Drawing.Image]::FromFile($env:SIDEBAR_NOTES_IMAGE); ' +
    '[System.Windows.Forms.Clipboard]::SetImage($img); $img.Dispose()';
  return run('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-Command', script], {
    ...process.env,
    SIDEBAR_NOTES_IMAGE: file,
  });
}

function copyLinux(file: string, ext: string): Promise<void> {
  const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : `image/${ext.slice(1) || 'png'}`;
  const [cmd, args] = process.env.WAYLAND_DISPLAY
    ? ['wl-copy', ['--type', mime]]
    : ['xclip', ['-selection', 'clipboard', '-t', mime]];
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args as string[], { stdio: ['pipe', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', (e) => reject(new Error(`${cmd} is not available: ${e.message}`)));
    // Both tools fork a background process that keeps owning the clipboard; the parent exits.
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(stderr.trim() || `${cmd} exited with ${code}`))));
    createReadStream(file).on('error', reject).pipe(child.stdin);
  });
}
