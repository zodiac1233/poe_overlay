import { currencyId, HOUR_MS, type PriceQuery } from '../../shared/historyPrices.js';
import { comparisonUnits, type LocalRates } from '../../shared/price.js';
import type { HistoryPrices } from '../services/historyPrices.js';
import type { OverlayVersion } from '../../types/overlayVersion.js';

// History stores Divine per unit, by game and league. Never send the item,
// account or seller to a price provider. Refreshes fetch a league price list.
export async function readLocalRates(source: Pick<HistoryPrices, 'read'>, game: OverlayVersion,
    league: string, currencies: string[], now = Date.now(), refresh = false): Promise<LocalRates> {
  const hour = Math.floor(now / HOUR_MS);
  const hours = Array.from({ length: 24 }, (_, i) => hour - 1 - i);
  const units = new Set([...comparisonUnits, ...currencies.map(currencyId)]);
  const query: PriceQuery = [...units].filter(id => id && id !== 'divine').map(id => [id, hours]);
  const rates: LocalRates = { divine: { value: 1, time: now } };
  const result = await source.read(game, league, query, refresh ? 'snapshot' : false);
  for (const [id] of query) {
    for (const h of hours) {
      const quote = result.prices[id]?.[h];
      if (Number.isFinite(quote) && quote > 0) {
        rates[id] = { value: quote, time: h * HOUR_MS };
        break;
      }
    }
    if (rates[id] || game !== 'poe1') continue;
    const day = Math.floor(hour / 24) - 1;
    const estimate = result.daily?.[id]?.[day];
    if (estimate && Number.isFinite(estimate) && estimate > 0) {
      rates[id] = { value: estimate, time: day * 24 * HOUR_MS, daily: true };
    }
  }
  return rates;
}
