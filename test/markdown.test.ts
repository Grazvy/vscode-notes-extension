// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { Editor } from '@tiptap/core';
import { createExtensions, setImageResolver } from '../webview/extensions';

function roundTrip(md: string): { out: string; editor: Editor } {
  const editor = new Editor({ extensions: createExtensions() });
  editor.commands.setContent(md, { contentType: 'markdown' });
  return { out: editor.getMarkdown(), editor };
}

afterEach(() => setImageResolver(undefined));

describe('markdown round trip', () => {
  it('preserves common note content', () => {
    const md = [
      '# Title',
      '',
      'Some **bold** and *italic* text with a [link](https://example.com).',
      '',
      '- item one',
      '- item two',
      '',
      '- [ ] open task',
      '- [x] done task',
      '',
      '![](assets/shot-20261216-120000-abcd.png)',
      '',
      '```',
      'code block',
      '```',
    ].join('\n');
    const { out } = roundTrip(md);
    expect(out.trim()).toBe(md.trim());
  });

  it('keeps image src relative even when rendered with a resolver', () => {
    const base = 'https://file+.vscode-resource.vscode-cdn.net/notes';
    setImageResolver({
      toDisplay: (s) => `${base}/${s}`,
      fromDisplay: (s) => (s.startsWith(base + '/') ? s.slice(base.length + 1) : s),
    });
    const { out, editor } = roundTrip('![](assets/a.png)');
    expect(out.trim()).toBe('![](assets/a.png)');
    expect(editor.getHTML()).toContain(`src="${base}/assets/a.png"`);

    // Pasting HTML copied from the webview maps the URL back to a relative path.
    editor.commands.setContent(`<img src="${base}/assets/b.png">`);
    expect(editor.getMarkdown().trim()).toBe('![](assets/b.png)');
  });
});
