// Builds the integration suite and runs it in an isolated VS Code instance
// (temporary user-data and extensions dirs; your normal profile is untouched).
import * as esbuild from 'esbuild';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runTests } from '@vscode/test-electron';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const out = path.join(root, 'dist-test');
await esbuild.build({
  entryPoints: [path.join(root, 'test/integration/suite.ts')],
  outfile: path.join(out, 'suite.js'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  external: ['vscode'],
  logLevel: 'warning',
});

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nsm-vscode-'));
// Use a locally installed VS Code if given (VSCODE_EXECUTABLE), otherwise download one.
const vscodeExecutablePath = process.env.VSCODE_EXECUTABLE || undefined;
try {
  await runTests({
    vscodeExecutablePath,
    extensionDevelopmentPath: root,
    extensionTestsPath: path.join(out, 'suite.js'),
    launchArgs: [
      // In the Docker image (see Dockerfile) VS Code runs as root under Xvfb.
      ...(process.env.NSM_IN_CONTAINER ? ['--no-sandbox', '--disable-gpu'] : []),
      '--disable-extensions',
      '--disable-workspace-trust',
      `--user-data-dir=${path.join(tmp, 'user')}`,
      `--extensions-dir=${path.join(tmp, 'ext')}`,
    ],
  });
} catch (err) {
  console.error('Integration tests failed');
  process.exit(1);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
