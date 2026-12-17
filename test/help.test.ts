// @vitest-environment jsdom
// Every cheat-sheet entry must really work: type it into the editor and check the markdown.
import { describe, expect, it } from 'vitest';
import { Editor } from '@tiptap/core';
import { createExtensions } from '../webview/extensions';
import { HelpPanel, SHORTCUT_GROUPS } from '../webview/help';

/** Types like a user would, so input rules (markdown shortcuts) fire. */
function type(editor: Editor, text: string): void {
  for (const ch of text) {
    const view = editor.view;
    const { from, to } = view.state.selection;
    const handled = view.someProp('handleTextInput', (f) =>
      f(view, from, to, ch, () => view.state.tr.insertText(ch, from, to)),
    );
    if (!handled) {
      view.dispatch(view.state.tr.insertText(ch, from, to));
    }
  }
}

describe('markdown cheat sheet', () => {
  for (const group of SHORTCUT_GROUPS) {
    for (const row of group.rows) {
      it(`${group.title}: ${row.syntax}`, () => {
        expect(row.checks.length).toBeGreaterThan(0);
        for (const check of row.checks) {
          const editor = new Editor({ extensions: createExtensions() });
          type(editor, check.typed);
          expect(editor.getMarkdown().trim(), `typing ${JSON.stringify(check.typed)}`).toBe(check.markdown);
          editor.destroy();
        }
      });
    }
  }

  it('renders every entry and toggles', () => {
    let closed = 0;
    const panel = new HelpPanel(() => closed++);
    document.body.appendChild(panel.el);
    const rows = SHORTCUT_GROUPS.flatMap((g) => g.rows);
    expect(panel.el.querySelectorAll('code.help-syntax')).toHaveLength(rows.length);
    expect(panel.visible).toBe(false);
    panel.toggle();
    expect(panel.visible).toBe(true);
    panel.el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(panel.visible).toBe(false);
    expect(closed).toBe(1);
  });
});
