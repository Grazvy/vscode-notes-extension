/**
 * The Markdown cheat sheet overlay. Every entry lists `checks`: what typing it must produce.
 * test/help.test.ts types each one into a real editor, so the sheet can't drift from the editor.
 */

export interface ShortcutCheck {
  /** Characters typed into an empty note. */
  typed: string;
  /** Markdown the note must contain afterwards. */
  markdown: string;
}

export interface Shortcut {
  /** What to type, shown in code font. */
  syntax: string;
  /** Rendered example of the result. */
  sample: () => HTMLElement;
  checks: ShortcutCheck[];
}

export interface ShortcutGroup {
  title: string;
  rows: Shortcut[];
}

function el(tag: string, text: string, className?: string): HTMLElement {
  const e = document.createElement(tag);
  e.textContent = text;
  if (className) {
    e.className = className;
  }
  return e;
}

export const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    title: 'Start a line with',
    rows: [
      {
        syntax: '#  ##  ###',
        sample: () => el('span', 'Heading', 'sample-heading'),
        checks: [
          { typed: '# x', markdown: '# x' },
          { typed: '## x', markdown: '## x' },
          { typed: '### x', markdown: '### x' },
        ],
      },
      {
        syntax: '-  or  *',
        sample: () => el('span', '• List', 'sample-plain'),
        checks: [
          { typed: '- x', markdown: '- x' },
          { typed: '* x', markdown: '- x' },
        ],
      },
      {
        syntax: '1.',
        sample: () => el('span', '1. Numbered list', 'sample-plain'),
        checks: [{ typed: '1. x', markdown: '1. x' }],
      },
      {
        syntax: '[ ]  or  [x]',
        sample: () => el('span', '☐ Checklist', 'sample-plain'),
        checks: [
          { typed: '[ ] x', markdown: '- [ ] x' },
          { typed: '[x] x', markdown: '- [x] x' },
        ],
      },
      {
        syntax: '>',
        sample: () => el('span', 'Quote', 'sample-quote'),
        checks: [{ typed: '> x', markdown: '> x' }],
      },
      {
        syntax: '```',
        sample: () => el('code', 'Code block', 'sample-codeblock'),
        checks: [{ typed: '``` x', markdown: '```\nx\n```' }],
      },
      {
        syntax: '---',
        sample: () => el('span', 'Divider', 'sample-divider'),
        checks: [{ typed: '---', markdown: '---' }],
      },
    ],
  },
  {
    title: 'Inline',
    rows: [
      {
        syntax: '**bold**',
        sample: () => el('strong', 'bold'),
        checks: [{ typed: '**bold** ', markdown: '**bold**' }],
      },
      {
        syntax: '*italic*',
        sample: () => el('em', 'italic'),
        checks: [
          { typed: '*italic* ', markdown: '*italic*' },
          { typed: '_italic_ ', markdown: '*italic*' },
        ],
      },
      {
        syntax: '~~strike~~',
        sample: () => el('s', 'strike'),
        checks: [{ typed: '~~strike~~ ', markdown: '~~strike~~' }],
      },
      {
        syntax: '`code`',
        sample: () => el('code', 'code', 'sample-code'),
        checks: [{ typed: '`code` ', markdown: '`code`' }],
      },
      {
        syntax: 'https://…',
        sample: () => el('span', 'Link', 'sample-link'),
        checks: [{ typed: 'https://example.com ', markdown: '[https://example.com](https://example.com)' }],
      },
    ],
  },
];

const EXTRAS: [string, string][] = [
  ['Paste / drop image', 'Saved to assets/'],
  ['Tab  ⇧Tab', 'Indent list item'],
];

/** The cheat sheet overlay; toggled from the view's title bar. */
export class HelpPanel {
  readonly el: HTMLElement;

  constructor(private readonly onClose: () => void) {
    this.el = document.createElement('div');
    this.el.className = 'help';
    this.el.hidden = true;
    this.el.setAttribute('role', 'dialog');
    this.el.setAttribute('aria-label', 'Markdown shortcuts');

    const header = document.createElement('div');
    header.className = 'help-header';
    header.appendChild(el('span', 'Markdown shortcuts', 'help-title'));
    const close = el('button', '×', 'help-close');
    (close as HTMLButtonElement).type = 'button';
    close.dataset.tooltip = 'Close (Esc)';
    close.setAttribute('aria-label', 'Close');
    close.addEventListener('click', () => this.hide());
    header.appendChild(close);
    this.el.appendChild(header);

    for (const group of SHORTCUT_GROUPS) {
      this.el.appendChild(el('div', group.title, 'help-group'));
      const table = document.createElement('div');
      table.className = 'help-table';
      for (const row of group.rows) {
        table.appendChild(el('code', row.syntax, 'help-syntax'));
        const result = document.createElement('div');
        result.className = 'help-result';
        result.appendChild(row.sample());
        table.appendChild(result);
      }
      this.el.appendChild(table);
    }

    this.el.appendChild(el('div', 'Also', 'help-group'));
    const extras = document.createElement('div');
    extras.className = 'help-table';
    for (const [what, result] of EXTRAS) {
      extras.appendChild(el('span', what, 'help-syntax help-plain'));
      extras.appendChild(el('div', result, 'help-result'));
    }
    this.el.appendChild(extras);

    this.el.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        this.hide();
      }
    });
  }

  get visible(): boolean {
    return !this.el.hidden;
  }

  toggle(): void {
    if (this.visible) {
      this.hide();
    } else {
      this.el.hidden = false;
      this.el.tabIndex = -1;
      this.el.focus();
    }
  }

  hide(): void {
    if (!this.el.hidden) {
      this.el.hidden = true;
      this.onClose();
    }
  }
}
