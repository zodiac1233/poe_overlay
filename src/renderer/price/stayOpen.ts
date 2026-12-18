import type { PriceBridge, PriceContext, PricePanel } from '../../shared/price';

// Stay open uses a real panel-sized window. Its dialogs and hover cards
// stay inside that window, so they never take input over the rest of PoE.
export function setupStayOpen(api: PriceBridge, context: PriceContext) {
  const panel = document.getElementById('panel')!;
  const pin = document.getElementById('pin')!;
  const workbench = document.getElementById('workbench')!;
  // The preference and native resize arrive in separate frames. Keep the
  // docked layout until Chromium actually has a panel-sized viewport, and
  // drop it before the first full-width paint when expanding again.
  function syncWindow() {
    const view = context.viewport;
    if (!view) return;
    const fullWidth = (view.gameArea ?? view.display).width / view.scaleFactor;
    const body = document.body.classList;
    const resizing = context.stayOpen || body.contains('panel-window');
    body.toggle('panel-window', !!resizing && innerWidth < fullWidth - 1);
  }
  window.addEventListener('resize', syncWindow);
  syncWindow();
  let last = '';
  function update() {
    if (!context.stayOpen) return;
    const layout: PricePanel = {
      side: panel.dataset.side === 'left' ? 'left' : 'right',
      welcome: workbench.hidden,
      currencyHeight: panel.classList.contains('currency-item') ? Math.ceil(panel.getBoundingClientRect().height) : undefined
    };
    const key = JSON.stringify(layout);
    if (key !== last) api.panelLayout(layout);
    last = key;
  }
  new ResizeObserver(update).observe(panel);
  const changes = new MutationObserver(update);
  changes.observe(panel, { attributes: true, attributeFilter: ['class','data-side'] });
  changes.observe(workbench, { attributes: true, attributeFilter: ['hidden'] });
  return () => {
    last = '';
    document.body.classList.toggle('stay-open', !!context.stayOpen);
    pin.setAttribute('aria-pressed', String(!!context.stayOpen));
    pin.title = context.stayOpen ? 'Stay open is on. Click to unpin.' : 'Stay open until closed with X';
    document.getElementById('close')!.title = context.stayOpen ? 'Close Price Check' : 'Close (Esc)';
    document.getElementById('login')!.title = context.stayOpen ? 'Open the official sign-in window' : 'Close this panel and open the official sign-in window';
    update();
  };
}
