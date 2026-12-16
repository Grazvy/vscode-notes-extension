import type { AnyExtension, NodeViewRenderer } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Image from '@tiptap/extension-image';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { Placeholder } from '@tiptap/extensions';
import { Markdown } from '@tiptap/markdown';

/**
 * Translates between the relative image paths stored in the markdown
 * (e.g. `assets/foo.png`) and the URLs the webview can actually load.
 */
export interface ImageResolver {
  toDisplay(src: string): string;
  fromDisplay(src: string): string;
}

const identityResolver: ImageResolver = { toDisplay: (s) => s, fromDisplay: (s) => s };
let resolver: ImageResolver = identityResolver;

export function setImageResolver(r: ImageResolver | undefined): void {
  resolver = r ?? identityResolver;
}

export function getImageResolver(): ImageResolver {
  return resolver;
}

/** Node view for images (adds the hover toolbar). Set by the editor module; absent in tests. */
let imageNodeView: NodeViewRenderer | undefined;

export function setImageNodeView(renderer: NodeViewRenderer | undefined): void {
  imageNodeView = renderer;
}

/**
 * Image node that keeps the *relative* src in the document (so the markdown stays
 * portable) and only resolves it to a webview URL when rendering to the DOM.
 */
export const NoteImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      src: {
        default: null,
        parseHTML: (el: HTMLElement) => {
          const raw = el.getAttribute('src');
          return raw ? resolver.fromDisplay(raw) : null;
        },
        renderHTML: (attrs: Record<string, unknown>) => {
          const src = attrs.src as string | null;
          return src ? { src: resolver.toDisplay(src) } : {};
        },
      },
    };
  },
  addNodeView() {
    return imageNodeView ?? null;
  },
});

export function createExtensions(placeholder = 'Start typing…'): AnyExtension[] {
  return [
    StarterKit.configure({
      link: { openOnClick: false, autolink: true },
    }),
    TaskList,
    TaskItem.configure({ nested: true }),
    NoteImage.configure({ inline: false, allowBase64: false }),
    Placeholder.configure({ placeholder }),
    Markdown.configure({ indentation: { style: 'space', size: 2 } }),
  ];
}
