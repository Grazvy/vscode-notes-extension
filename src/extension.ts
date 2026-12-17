import * as vscode from 'vscode';
import * as os from 'node:os';
import { NotesViewProvider } from './notesViewProvider';
import { ViewState } from './viewState';

let viewState: ViewState | undefined;

export function activate(context: vscode.ExtensionContext): void {
  viewState = new ViewState(context.globalState);
  const provider = new NotesViewProvider(context, viewState);

  context.subscriptions.push(
    provider,
    vscode.window.registerWebviewViewProvider(NotesViewProvider.viewId, provider, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('sidebarNotes')) {
        void provider.reload();
      }
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(() => {
      const folder = vscode.workspace.getConfiguration('sidebarNotes').get<string>('notesFolder') ?? '';
      if (folder.includes('${workspaceFolder}')) {
        void provider.reload();
      }
    }),
    vscode.commands.registerCommand('sidebarNotes.newNote', () => provider.runCommand('newNote')),
    vscode.commands.registerCommand('sidebarNotes.renameNote', () => provider.runCommand('renameNote')),
    vscode.commands.registerCommand('sidebarNotes.deleteNote', () => provider.runCommand('deleteNote')),
    vscode.commands.registerCommand('sidebarNotes.toggleHelp', () => provider.runCommand('toggleHelp')),
    vscode.commands.registerCommand('sidebarNotes.chooseFolder', () => chooseFolder(provider)),
    vscode.commands.registerCommand('sidebarNotes.openFolder', async () => {
      const uri = provider.notesFolderUri;
      if (uri) {
        await vscode.env.openExternal(uri);
      } else {
        void vscode.window.showInformationMessage('No notes folder is configured.');
      }
    }),
    vscode.commands.registerCommand('sidebarNotes.openNoteInEditor', async () => {
      const uri = provider.activeNoteUri;
      if (uri) {
        await vscode.commands.executeCommand('vscode.open', uri);
      }
    }),
  );
}

export async function deactivate(): Promise<void> {
  await viewState?.flush();
}

async function chooseFolder(provider: NotesViewProvider): Promise<void> {
  const picked = await vscode.window.showOpenDialog({
    canSelectFiles: false,
    canSelectFolders: true,
    canSelectMany: false,
    openLabel: 'Use as Notes Folder',
    title: 'Choose the folder for your notes',
    defaultUri: provider.notesFolderUri ?? vscode.Uri.file(os.homedir()),
  });
  const folder = picked?.[0];
  if (!folder) {
    return;
  }

  const config = vscode.workspace.getConfiguration('sidebarNotes');
  let target = vscode.ConfigurationTarget.Global;
  if (vscode.workspace.workspaceFolders?.length) {
    const inspected = config.inspect<string>('notesFolder');
    const items: (vscode.QuickPickItem & { target: vscode.ConfigurationTarget })[] = [
      {
        label: 'All workspaces',
        description: 'User settings',
        detail: inspected?.workspaceValue
          ? 'Note: this workspace currently overrides the folder, so the override stays in effect here.'
          : undefined,
        target: vscode.ConfigurationTarget.Global,
      },
      {
        label: 'This workspace only',
        description: 'Workspace settings',
        target: vscode.ConfigurationTarget.Workspace,
      },
    ];
    const choice = await vscode.window.showQuickPick(items, {
      title: 'Use this notes folder for…',
      placeHolder: folder.fsPath,
    });
    if (!choice) {
      return;
    }
    target = choice.target;
  }
  await config.update('notesFolder', folder.fsPath, target);
}
