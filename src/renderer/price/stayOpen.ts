import type { PriceBridge, PriceContext } from '../../shared/price';

// Clip the native window to the surfaces actually being drawn. CSS
// pointer-events alone would still swallow clicks intended for the game.
export function setupStayOpen(api: PriceBridge, context: PriceContext) {
  const panel = document.getElementById('panel')!;
  const overlays = ['tooltip','tradeLimits'].map(id => document.getElementById(id)!);
  let last = '';
  function update() {
    if (!context.stayOpen) return;
    // A modal needs its full backdrop until it closes.
    const rects = document.querySelector('dialog[open]') ? [] :
      [panel, ...overlays].filter(el => !el.hidden).map(el => {
        const r = el.getBoundingClientRect();
        const x = Math.floor(r.left), y = Math.floor(r.top);
        return { x, y, width: Math.ceil(r.right) - x, height: Math.ceil(r.bottom) - y };
      }).filter(r => r.width && r.height);
    const key = JSON.stringify(rects);
    if (key !== last) api.regions(rects);
    last = key;
  }
  const resize = new ResizeObserver(update);
  const changes = new MutationObserver(update);
  for (const el of [panel, ...overlays]) {
    resize.observe(el);
    changes.observe(el, { attributes: true, attributeFilter: ['hidden','style','data-side'] });
  }
  changes.observe(document.body, { attributes: true, attributeFilter: ['data-source','style'] });
  new MutationObserver(update).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] });
  window.addEventListener('resize', update);
  return () => {
    last = '';
    document.body.classList.toggle('stay-open', !!context.stayOpen);
    document.getElementById('close')!.title = context.stayOpen ? 'Close Price Check' : 'Close (Esc)';
    document.getElementById('login')!.title = context.stayOpen ? 'Open the official sign-in window' : 'Close this panel and open the official sign-in window';
    update();
  };
}
