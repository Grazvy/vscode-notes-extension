// Generates the README screenshots in docs/images/.
//
// Launches an isolated VS Code (temporary profile, so your own settings and extensions
// are untouched) with this extension and a set of demo notes, then captures the window
// through the Chrome DevTools Protocol. No OS screen-recording permission is needed,
// and nothing else on your screen ends up in the images.
//
//   VSCODE_EXECUTABLE="/Applications/Visual Studio Code.app/Contents/MacOS/Code" npm run screenshots
//
// Without VSCODE_EXECUTABLE, @vscode/test-electron downloads a VS Code build.
import * as esbuild from 'esbuild';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runTests } from '@vscode/test-electron';
import { connect } from './cdp.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const outDir = path.join(root, 'docs/images');
const PORT = 9300 + Math.floor(Math.random() * 600);
const IMAGE_NAME = 'Sprint-42-20261216-143012-4f2a.png';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- demo content -------------------------------------------------------------

// Phase 1 (hero shot): everyday use, a single plain note being typed into.
const CASUAL_NOTES = {
  'Monday.md': `# Monday

Release branch gets cut on Thursday, so the flaky upload test has to be fixed before then.

- check why CI is slow on Windows
- move the config docs to the wiki
- reply to the design review comments

Maybe cache the build artifacts between CI jo
`,
  'Ideas.md': `# Ideas

- Search across all notes
- Pin a note per workspace
- Export a note as PDF
`,
};
// Typed live before the hero capture, so the caret is visible (blinking restarts on input).
const TYPED = 'bs?';

// Phase 2 (feature shots): checklists, headings, code and a pasted screenshot.
const FEATURE_NOTES = {
  'Sprint 42.md': `# Sprint 42 — standup

- [x] Tab reordering
- [x] Remember cursor position per note
- [ ] Review PR #128 (image paste)
- [ ] Update the changelog

## Bug: encoded path traversal

The \`..\` check ran before URL-decoding. Fixed by validating the decoded path too:

![](assets/${IMAGE_NAME})

Follow-up: add a test for \`%2e%2e/\` paths.
`,
  'Snippets.md': `# Snippets

Rebase on the latest main:

\`\`\`sh
git fetch && git rebase origin/main
\`\`\`
`,
  'Reading.md': `# Reading

- [ ] ProseMirror guide
- [ ] VS Code webview API guide
`,
};

// ---- setup --------------------------------------------------------------------

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nsm-shots-'));
const ipc = path.join(tmp, 'ipc');
const notesDir = path.join(tmp, 'notes');
fs.mkdirSync(ipc);
fs.mkdirSync(path.join(notesDir, 'assets'), { recursive: true });
fs.mkdirSync(path.join(tmp, 'user/User'), { recursive: true });
fs.mkdirSync(outDir, { recursive: true });
for (const [name, content] of Object.entries(CASUAL_NOTES)) {
  fs.writeFileSync(path.join(notesDir, name), content);
}
fs.writeFileSync(
  path.join(tmp, 'user/User/settings.json'),
  JSON.stringify(
    {
      'workbench.colorTheme': 'Default Dark Modern',
      'workbench.startupEditor': 'none',
      'workbench.tips.enabled': false,
      'workbench.secondarySideBar.defaultVisibility': 'hidden',
      'workbench.layoutControl.enabled': false,
      'workbench.editor.enablePreview': false,
      'chat.disableAIFeatures': true,
      'git.enabled': false,
      'scm.countBadge': 'off',
      'editor.minimap.enabled': false,
      'editor.stickyScroll.enabled': false,
      'editor.fontSize': 13,
      'update.mode': 'none',
      'telemetry.telemetryLevel': 'off',
      'extensions.ignoreRecommendations': true,
      'security.workspace.trust.enabled': false,
      'sideNotes.notesFolder': notesDir,
    },
    null,
    2,
  ),
);

await esbuild.build({
  entryPoints: [path.join(root, 'scripts/screenshots/driver.ts')],
  outfile: path.join(tmp, 'driver.js'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  external: ['vscode'],
  logLevel: 'warning',
});

const vscodeRun = runTests({
  vscodeExecutablePath: process.env.VSCODE_EXECUTABLE || undefined,
  extensionDevelopmentPath: root,
  extensionTestsPath: path.join(tmp, 'driver.js'),
  extensionTestsEnv: { SCREENSHOT_IPC: ipc },
  launchArgs: [
    root,
    `--user-data-dir=${path.join(tmp, 'user')}`,
    `--extensions-dir=${path.join(tmp, 'ext')}`,
    `--remote-debugging-port=${PORT}`,
  ],
});

// ---- helpers ------------------------------------------------------------------

let reqCount = 0;
async function rpc(msg) {
  const n = reqCount++;
  fs.writeFileSync(path.join(ipc, `req-${n}.json`), JSON.stringify(msg));
  const res = path.join(ipc, `res-${n}.json`);
  while (!fs.existsSync(res)) {
    await sleep(50);
  }
  const { error } = JSON.parse(fs.readFileSync(res, 'utf8'));
  if (error) {
    throw new Error(`${msg.op} failed: ${error}`);
  }
}

async function until(fn, what, timeoutMs = 20000) {
  const start = Date.now();
  for (;;) {
    try {
      const v = await fn();
      if (v) {
        return v;
      }
    } catch {
      // retry
    }
    if (Date.now() - start > timeoutMs) {
      throw new Error(`Timed out waiting for ${what}`);
    }
    await sleep(200);
  }
}

const targets = () => fetch(`http://127.0.0.1:${PORT}/json/list`).then((r) => r.json());

const pageTarget = await until(
  async () => (await targets()).find((t) => t.type === 'page' && t.url.includes('workbench')),
  'the workbench window',
);
const page = await connect(pageTarget.webSocketDebuggerUrl);
const browserInfo = await fetch(`http://127.0.0.1:${PORT}/json/version`).then((r) => r.json());
const browser = await connect(browserInfo.webSocketDebuggerUrl);

async function evalPage(expression) {
  const { result, exceptionDetails } = await page.send('Runtime.evaluate', { expression, returnByValue: true });
  if (exceptionDetails) {
    throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
  }
  return result.value;
}

const rectOf = (selector) =>
  evalPage(`(() => { const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return null; const r = el.getBoundingClientRect();
    return { x: r.left, y: r.top, width: r.width, height: r.height }; })()`);

/** Evaluates `fn(doc)` inside the notes webview's content document; returns the result plus the frame offset. */
async function evalNotes(fnSource) {
  const webview = await until(
    async () => (await targets()).find((t) => t.type === 'iframe' && t.url.startsWith('vscode-webview://')),
    'the notes webview',
  );
  const { sessionId } = await browser.send('Target.attachToTarget', { targetId: webview.id, flatten: true });
  try {
    const expression = `(() => {
      const frame = document.getElementById('active-frame');
      const doc = frame && frame.contentDocument;
      if (!doc || !doc.querySelector('.tabs')) return null;
      const f = frame.getBoundingClientRect();
      return { offset: { x: f.left, y: f.top }, value: (${fnSource})(doc) };
    })()`;
    const { result } = await browser.send('Runtime.evaluate', { expression, returnByValue: true }, sessionId);
    return result.value;
  } finally {
    await browser.send('Target.detachFromTarget', { sessionId }).catch(() => {});
  }
}

/** Page coordinates of an element inside the notes webview. */
async function notesElementRect(selector, textMatch) {
  const host = await until(() => rectOf('iframe.webview.ready'), 'the webview iframe');
  const res = await until(
    () =>
      evalNotes(`(doc) => {
        const els = [...doc.querySelectorAll(${JSON.stringify(selector)})];
        const el = els.find((e) => ${JSON.stringify(textMatch ?? '')} === '' || e.textContent.includes(${JSON.stringify(textMatch ?? '')}));
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: r.left, y: r.top, width: r.width, height: r.height };
      }`).then((v) => (v?.value ? v : null)),
    `${selector} in the notes webview`,
  );
  return {
    x: host.x + res.offset.x + res.value.x,
    y: host.y + res.offset.y + res.value.y,
    width: res.value.width,
    height: res.value.height,
  };
}

async function mouseMove(x, y) {
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
}

async function click(x, y) {
  await mouseMove(x, y);
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
}

/**
 * Moves the pointer off any hover targets. Synthetic CDP mouse events don't send the webview
 * iframe a "leave", so first move to an empty spot inside the notes pane, then over the code.
 */
async function parkMouse(editor, leaveNotes = true) {
  const sidebar = await rectOf('.part.sidebar');
  await mouseMove(sidebar.x + sidebar.width / 2, sidebar.y + sidebar.height - 40);
  await sleep(150);
  if (leaveNotes) {
    await mouseMove(editor.x + editor.width * 0.7, editor.y + editor.height * 0.6);
    await sleep(150);
  }
}

/** Clicks a tab until it is really active (the tab strip may re-render while new notes appear). */
async function selectTab(name) {
  const isActive = async () =>
    (await evalNotes(`(doc) => doc.querySelector('.tab.is-active .tab-label')?.textContent`))?.value === name;
  for (let attempt = 0; attempt < 5 && !(await isActive()); attempt++) {
    const tab = await notesElementRect('.tab', name);
    await click(tab.x + tab.width / 2, tab.y + tab.height / 2);
    await sleep(600);
  }
  if (!(await isActive())) {
    throw new Error(`Could not select the "${name}" tab`);
  }
  await sleep(400);
}

async function capture(file, clip, scale = 1) {
  const { data } = await page.send('Page.captureScreenshot', {
    format: 'png',
    clip: { ...clip, scale },
    captureBeyondViewport: false,
  });
  fs.writeFileSync(file, Buffer.from(data, 'base64'));
  console.log(`  saved ${path.relative(root, file)}`);
}

/** How much of the code editor (CSS px) stays visible next to the sidebar, so it reads as a sidebar. */
const CODE_PEEK = 200;

/** Activity bar + the Notes sidebar + a slice of the code, cut off a little below `bottom`. */
async function sidebarClip(bottom) {
  const sb = await rectOf('.part.sidebar');
  const clampedBottom = Math.min(sb.y + sb.height, Math.round(bottom));
  return { x: 0, y: sb.y, width: Math.round(sb.x + sb.width + CODE_PEEK), height: clampedBottom - sb.y };
}

/** sidebarClip ending a little below the visible note's content. */
async function toolClip(extraBottom = 28) {
  const content = await notesElementRect('.note-pane:not([hidden]) .ProseMirror');
  return sidebarClip(content.y + content.height + extraBottom);
}

// ---- scenario -----------------------------------------------------------------

try {
  await until(() => evalPage(`!!document.querySelector('.monaco-workbench .part.editor')`), 'workbench layout');
  await rpc({ op: 'command', command: 'workbench.action.closePanel' });
  await rpc({ op: 'command', command: 'workbench.action.closeAuxiliaryBar' });
  await rpc({ op: 'command', command: 'notifications.clearAll' });

  // 1. A code "screenshot" to paste into the demo note.
  await rpc({ op: 'open', path: path.join(root, 'src/notesStore.ts'), line: 61 });
  await sleep(1500);
  const editor = await rectOf('.part.editor .monaco-editor');
  await capture(path.join(notesDir, 'assets', IMAGE_NAME), {
    x: editor.x,
    y: editor.y,
    width: Math.min(640, editor.width),
    height: 19 * 15,
  });

  // 2. Open the notes sidebar and make it a little wider.
  await rpc({ op: 'command', command: 'sideNotes.view.focus' });
  await sleep(800);
  {
    // Drag the sash between the sidebar and the editor to widen the sidebar.
    const sb = await rectOf('.part.sidebar');
    const x = sb.x + sb.width + 2;
    const y = sb.y + sb.height / 2;
    await mouseMove(x, y);
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    for (let dx = 10; dx <= 90; dx += 10) {
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x + dx, y, button: 'left', buttons: 1 });
    }
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x + 90, y, button: 'left', clickCount: 1 });
    // Move off the sash and let its hover highlight fade.
    await mouseMove(editor.x + editor.width * 0.7, editor.y + editor.height * 0.6);
    await sleep(1000);
  }

  // The sidebar sash draws a grip in its middle; hide it so it doesn't show in the crops.
  await evalPage(`document.head.appendChild(Object.assign(document.createElement('style'), {
    textContent: '.primary-sidebar-sash, .primary-sidebar-sash::before, .primary-sidebar-sash::after { opacity: 0 !important; }' }))`);

  // 3. Hero shot: a plain note, mid-sentence, with the caret blinking at the end.
  await selectTab('Monday');
  await rpc({ op: 'command', command: 'notifications.clearAll' });
  const lastLine = await notesElementRect('.ProseMirror > p:last-of-type');
  await click(lastLine.x + lastLine.width - 4, lastLine.y + lastLine.height - 6);
  await sleep(300);
  await parkMouse(editor, false);
  for (const ch of TYPED) {
    await page.send('Input.insertText', { text: ch });
    await sleep(90);
  }
  await capture(path.join(outDir, 'casual-dark.png'), await toolClip());

  // 4. Everything at once: more notes, checklists and a pasted screenshot.
  for (const [name, content] of Object.entries(FEATURE_NOTES)) {
    fs.writeFileSync(path.join(notesDir, name), content);
  }
  await selectTab('Sprint 42');
  fs.rmSync(path.join(notesDir, 'Monday.md'));
  await until(
    async () => !(await evalNotes(`(doc) => [...doc.querySelectorAll('.tab-label')].some((t) => t.textContent === 'Monday')`))?.value,
    'the Monday tab to disappear',
  );
  await parkMouse(editor);
  await rpc({ op: 'command', command: 'notifications.clearAll' });
  await sleep(500);
  {
    // Hover the pasted screenshot so its Copy / Open / Reveal toolbar shows.
    const img = await notesElementRect('.note-image img');
    await mouseMove(img.x + img.width * 0.3, img.y + img.height * 0.7);
    await sleep(400);
  }
  await capture(path.join(outDir, 'features-dark.png'), await toolClip());

  // 5. The Markdown cheat sheet, opened from the view's title bar.
  await parkMouse(editor);
  await rpc({ op: 'command', command: 'sideNotes.toggleHelp' });
  await sleep(500);
  {
    const helpRect = await notesElementRect('.help');
    await capture(path.join(outDir, 'markdown-help.png'), await sidebarClip(helpRect.y + helpRect.height + 16));
  }
  await rpc({ op: 'command', command: 'sideNotes.toggleHelp' });

  // 6. Light theme.
  await parkMouse(editor);
  await rpc({ op: 'config', key: 'workbench.colorTheme', value: 'Default Light Modern' });
  await sleep(1500);
  await capture(path.join(outDir, 'features-light.png'), await toolClip());
} finally {
  await rpc({ op: 'finish' }).catch(() => {});
  page.close();
  browser.close();
  await vscodeRun.catch(() => {});
  fs.rmSync(tmp, { recursive: true, force: true });
}
