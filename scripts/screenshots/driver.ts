// Runs inside the VS Code extension host during `npm run screenshots`.
// A tiny file-based RPC server: the runner writes req-N.json, we answer with res-N.json.
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';

type Request =
  | { op: 'command'; command: string; args?: unknown[] }
  | { op: 'open'; path: string; line?: number; column?: number }
  | { op: 'config'; key: string; value: unknown }
  | { op: 'finish' };

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function run(): Promise<void> {
  const dir = process.env.SCREENSHOT_IPC;
  if (!dir) {
    throw new Error('SCREENSHOT_IPC not set');
  }
  for (let n = 0; ; n++) {
    const reqFile = path.join(dir, `req-${n}.json`);
    while (!fs.existsSync(reqFile)) {
      await wait(50);
    }
    const req = JSON.parse(fs.readFileSync(reqFile, 'utf8')) as Request;
    let error: string | undefined;
    try {
      switch (req.op) {
        case 'command':
          await vscode.commands.executeCommand(req.command, ...(req.args ?? []));
          break;
        case 'open': {
          const doc = await vscode.workspace.openTextDocument(req.path);
          const editor = await vscode.window.showTextDocument(doc, { preview: false, viewColumn: req.column });
          if (req.line !== undefined) {
            const pos = new vscode.Position(req.line, 0);
            editor.selection = new vscode.Selection(pos, pos);
            editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.AtTop);
          }
          break;
        }
        case 'config':
          await vscode.workspace.getConfiguration().update(req.key, req.value, vscode.ConfigurationTarget.Global);
          break;
        case 'finish':
          fs.writeFileSync(path.join(dir, `res-${n}.json`), '{}');
          return;
      }
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
    fs.writeFileSync(path.join(dir, `res-${n}.json`), JSON.stringify({ error }));
  }
}
