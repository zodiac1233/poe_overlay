import { currencyId, HOUR_MS } from '../../shared/historyPrices';
import type { LocalRates, PriceCurrency, PriceListing, PriceResponse } from '../../shared/price';
import { estimate } from './comparison';

const pageSize = 10;

function pricedIn(row: PriceListing, units: PriceCurrency[]) {
  return units.some(unit => unit === currencyId(row.price.currency));
}

// Only a complete, unrestricted page proves there is nothing else to find.
// With a full page of selected offers, look up missing currencies directly.
// A short fetch, unrelated currencies or stale quotes must not trigger a pause.
export function equivalentPage(page: PriceResponse, units: PriceCurrency[], rates: LocalRates, now: number) {
  const rows = page.rows.filter(row => pricedIn(row, units));
  const full = rows.length === pageSize && new Set(rows.map(row => row.listingId).filter(Boolean)).size === pageSize;
  const remaining: PriceCurrency[] = [];
  const skipped: PriceCurrency[] = [];
  if (!page.complete) {
    for (const unit of units) {
      if (full && rows.some(row => currencyId(row.price.currency) === unit)) continue;
      const cheap = full && page.total >= 2 * pageSize && rows.every(row => {
        const { amount, at, daily } = estimate(row, unit, rates);
        return amount !== undefined && amount < 0.1 && !daily && at !== undefined &&
          at <= now && now - at < 24 * HOUR_MS;
      });
      (cheap ? skipped : remaining).push(unit);
    }
  }
  return {
    page: { ...page, rows, total: rows.length, inexact: !page.complete },
    remaining, skipped, full
  };
}

// Replace any provisional rows from the equivalent page for this currency.
// Never add the all-currency total to a currency-specific total.
export function mergePage(previous: PriceResponse, next: PriceResponse, units: PriceCurrency[]) {
  const rows = previous.rows.filter(row => !pricedIn(row, units));
  const retained = previous.total - (previous.rows.length - rows.length);
  const seen = new Set(rows.map(row => row.listingId).filter(Boolean));
  for (const row of next.rows) {
    if (row.listingId && seen.has(row.listingId)) continue;
    if (row.listingId) seen.add(row.listingId);
    rows.push(row);
  }
  return {
    rows, total: retained + next.total, rates: previous.rates,
    checkedAt: Math.min(previous.checkedAt, next.checkedAt),
    cached: previous.cached && next.cached, inexact: previous.inexact || next.inexact
  };
}
