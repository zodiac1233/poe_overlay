import type { LocalRates } from '../../../shared/price';
import type { OverlayVersion } from '../../../types/overlayVersion';
import { money, rateCaption, rateHint, units, values } from '../../price/comparison';

interface CurrencyBridge {
  currencyQuote(game: OverlayVersion, name: string): Promise<{ league: string; rates: LocalRates } | undefined>;
}

// No price requests while building a catalog. Only the selected currency
// needs a quote. Collapsing a card also invalidates its pending response.
export function attachCurrencyQuote(card: HTMLElement, game: OverlayVersion, name: string) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'currency-price';
  button.textContent = 'Price';
  button.title = 'Show the value of one ' + name + ' in Exalted, Chaos and Divine Orbs';
  button.setAttribute('aria-label', button.title);
  button.setAttribute('aria-expanded', 'false');
  card.firstElementChild?.append(button);
  card.classList.add('currency-card');
  let open: HTMLElement | undefined;
  card.addEventListener('click', async event => {
    if (event.target !== button && window.getSelection()?.toString()) return;
    if (open) {
      open.remove();
      open = undefined;
      button.setAttribute('aria-expanded', 'false');
      button.textContent = 'Price';
      return;
    }
    button.setAttribute('aria-expanded', 'true');
    button.textContent = 'Hide';
    const panel = open = document.createElement('div');
    panel.className = 'currency-quote';
    panel.setAttribute('role', 'status');
    panel.textContent = 'Checking exchange rates…';
    card.firstElementChild?.after(panel);
    try {
      const api = (window as unknown as { electronAPI: CurrencyBridge }).electronAPI;
      const result = await api.currencyQuote(game, name);
      if (panel !== open || !panel.isConnected) return;
      if (!result) {
        panel.textContent = 'Rates unavailable. Select the currency again to retry.';
        return;
      }
      const { league, rates } = result;
      const quotes = values(name, 1, rates);
      const caption = document.createElement('span');
      caption.textContent = [league, 'Each', rateCaption(quotes)].filter(Boolean).join(' · ');
      panel.replaceChildren(caption);
      for (const price of quotes) {
        const value = document.createElement('strong');
        const unit = document.createElement('small');
        unit.textContent = units[price.unit];
        value.append((price.amount ? money(price.amount) : 'N/A') + ' ', unit);
        value.title = rateHint(price);
        panel.append(value);
      }
      if (quotes.some(q => !q.amount)) {
        const message = document.createElement('span');
        message.textContent = 'N/A means there is no recent rate.';
        panel.append(message);
      }
    } catch {
      panel.textContent = 'Could not check exchange rates. Select the currency again to retry.';
    }
  });
}
