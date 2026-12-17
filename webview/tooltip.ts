/**
 * Fast custom tooltips for elements with `data-tooltip`. The native `title` tooltip
 * waits about a second and can't be styled; this one appears after a short delay and,
 * once one tooltip has been shown, switches instantly between neighbouring elements.
 */
export const TOOLTIP_DELAY_MS = 200;
const WARM_WINDOW_MS = 600;

export function installTooltips(doc: Document = document): void {
  const tip = doc.createElement('div');
  tip.className = 'tooltip';
  tip.setAttribute('role', 'tooltip');
  doc.body.appendChild(tip);

  let current: HTMLElement | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastHidden = 0;

  const hide = () => {
    clearTimeout(timer);
    if (tip.classList.contains('is-visible')) {
      lastHidden = Date.now();
    }
    tip.classList.remove('is-visible');
    current = undefined;
  };

  const show = (el: HTMLElement) => {
    const text = el.dataset.tooltip;
    if (!text || !el.isConnected) {
      return;
    }
    tip.textContent = text;
    tip.classList.add('is-visible');
    const r = el.getBoundingClientRect();
    const t = tip.getBoundingClientRect();
    const vw = doc.documentElement.clientWidth;
    const vh = doc.documentElement.clientHeight;
    const left = Math.max(4, Math.min(r.left + r.width / 2 - t.width / 2, vw - t.width - 4));
    let top = r.bottom + 6;
    if (top + t.height > vh - 4) {
      top = Math.max(4, r.top - t.height - 6);
    }
    tip.style.left = `${left}px`;
    tip.style.top = `${top}px`;
  };

  doc.addEventListener('mouseover', (e) => {
    const el = (e.target as Element | null)?.closest?.<HTMLElement>('[data-tooltip]') ?? undefined;
    if (el === current) {
      return;
    }
    hide();
    if (!el) {
      return;
    }
    current = el;
    const warm = Date.now() - lastHidden < WARM_WINDOW_MS;
    timer = setTimeout(() => show(el), warm ? 0 : TOOLTIP_DELAY_MS);
  });
  // The pointer left the webview entirely (no element to go to): mouseleave never fires on document.
  doc.addEventListener('mouseout', (e) => {
    if (!e.relatedTarget) {
      hide();
    }
  });
  doc.addEventListener('mousedown', hide, true);
  doc.addEventListener('keydown', hide, true);
  doc.addEventListener('scroll', hide, true);
  doc.addEventListener('dragstart', hide, true);
  window.addEventListener('blur', hide);
}

/** Sets a fast tooltip (and an accessible label) on an element. */
export function setTooltip(el: HTMLElement, text: string, ariaLabel = text): void {
  el.dataset.tooltip = text;
  el.setAttribute('aria-label', ariaLabel);
  el.removeAttribute('title');
}
