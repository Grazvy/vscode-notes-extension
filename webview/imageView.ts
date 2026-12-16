import type { NodeViewRenderer } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { getImageResolver } from './extensions';

export interface ImageActions {
  copy(src: string): void;
  open(src: string): void;
  reveal(src: string): void;
}

/** Renders an image with a small hover toolbar: Copy / Open / Reveal. */
export function createImageNodeView(actions: ImageActions): NodeViewRenderer {
  return ({ node }) => {
    let current: PMNode = node;

    const dom = document.createElement('div');
    dom.className = 'note-image';
    dom.contentEditable = 'false';

    const img = document.createElement('img');
    img.draggable = false;
    dom.appendChild(img);

    const bar = document.createElement('div');
    bar.className = 'note-image-bar';
    const buttons: [string, string, (src: string) => void][] = [
      ['Copy', 'Copy image to the clipboard', actions.copy],
      ['Open', 'Open the image file in an editor tab', actions.open],
      ['Reveal', 'Reveal the image file in the file manager', actions.reveal],
    ];
    for (const [label, title, run] of buttons) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = label;
      btn.title = title;
      // Don't move the editor selection when pressing a toolbar button.
      btn.addEventListener('mousedown', (e) => e.preventDefault());
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const src = current.attrs.src as string | null;
        if (src) {
          run(src);
        }
      });
      bar.appendChild(btn);
    }
    dom.appendChild(bar);

    const apply = (n: PMNode) => {
      const src = (n.attrs.src as string | null) ?? '';
      const display = src ? getImageResolver().toDisplay(src) : '';
      if (img.getAttribute('src') !== display) {
        img.src = display;
      }
      img.alt = (n.attrs.alt as string | null) ?? '';
      img.title = (n.attrs.title as string | null) ?? src;
    };
    apply(node);

    return {
      dom,
      update(n: PMNode) {
        if (n.type !== current.type) {
          return false;
        }
        current = n;
        apply(n);
        return true;
      },
      selectNode() {
        dom.classList.add('is-selected');
      },
      deselectNode() {
        dom.classList.remove('is-selected');
      },
      stopEvent(event: Event) {
        return bar.contains(event.target as Node);
      },
      ignoreMutation() {
        return true;
      },
    };
  };
}
