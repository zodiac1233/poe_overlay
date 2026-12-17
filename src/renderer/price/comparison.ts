import { currencyId } from '../../shared/historyPrices';
import type { ComparisonUnit, LocalRates, PriceRow } from '../../shared/price';

export interface Estimate {
  unit: ComparisonUnit;
  amount?: number;
  at?: number;
  daily?: boolean;
}

export const units = { exalted: 'Ex', chaos: 'C', divine: 'Div' };
export const quoteUnits = ['exalted', 'chaos', 'divine'] as const;

export function money(amount: number) {
  if (amount < 1e-6) return '<0.000001';
  return amount.toLocaleString(undefined, {
    maximumFractionDigits: amount < 0.01 ? 6 : amount < 1 ? 4 : amount < 10 ? 3 : 2
  });
}

export function rateHint(price: Estimate) {
  if (price.amount === undefined) return 'No recent exchange rate for this league.';
  if (price.at === undefined) return 'Original amount';
  return (price.daily ? 'Daily estimate' : 'Exchange rate') + ' from ' + new Date(price.at).toLocaleString();
}

export function rateCaption(prices: Estimate[]) {
  const oldest = prices.filter(quote => quote.at).sort((a, b) => a.at! - b.at!)[0];
  if (!oldest?.at) return '';
  if (oldest.daily) return 'Daily estimate';
  const hours = Math.floor((Date.now() - oldest.at) / 3_600_000);
  return hours < 1 ? 'This hour' : hours + 'h ago';
}

export function values(currency: string, amount: number, rates: LocalRates) {
  return quoteUnits.map(unit => estimate({ price: { currency, amount } }, unit, rates));
}

// Both quotes must be from the current game's league. An unknown currency
// stays in the result with its actual asking price, after comparable offers.
export function estimate(row: Pick<PriceRow, 'price'>, unit: ComparisonUnit, rates: LocalRates): Estimate {
  const id = currencyId(row.price.currency);
  if (!id || !Number.isFinite(row.price.amount) || row.price.amount <= 0) return { unit };
  if (id === unit) return { unit, amount: row.price.amount };
  const from = rates[id];
  const to = rates[unit];
  if (!from || !to || !(from.value > 0 && to.value > 0)) return { unit };
  const amount = row.price.amount * from.value / to.value;
  if (!Number.isFinite(amount) || amount <= 0) return { unit };
  return { unit, amount, at: Math.min(from.time, to.time), daily: !!(from.daily || to.daily) };
}

export function orderedPage(rows: PriceRow[], unit?: ComparisonUnit, rates: LocalRates = {}) {
  const page = rows.map(row => ({ row, price: unit && estimate(row, unit, rates) }));
  // A price in the comparison unit alone says nothing about whether it
  // is cheaper than the other currencies. Preserve Trade order until known.
  if (unit && comparable(page)) page.sort((a, b) => (a.price?.amount ?? Infinity) - (b.price?.amount ?? Infinity));
  return page;
}

export function comparable(page: ReturnType<typeof orderedPage>): boolean {
  return page.every(o => o.price?.amount != null) || page.some(o => o.price?.at != null);
}
