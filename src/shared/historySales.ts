import { currencyId } from './historyPrices';
import { canonicalTs } from './historyTimestamp';

export interface HistorySale {
  item_id?: string;
  itemId?: string;
  time?: number | string;
  listedAt?: number | string;
  date?: number | string;
  ts?: number;
  price?: { amount?: number; currency?: string; raw?: string };
  amount?: number;
  currency?: string;
  item?: any;
  data?: { item?: any };
  note?: string;
}

function itemId(row: HistorySale) {
  return row.item_id || row.itemId || row.item?.id || row.data?.item?.id;
}

export function saleKey(row: HistorySale): string | undefined {
  const id = itemId(row);
  const time = canonicalTs(row);
  return id && time ? JSON.stringify([id, time]) : undefined;
}

export function hasSaleItem(row: HistorySale): boolean {
  const item = row.item ?? row.data?.item;
  return !!(item?.name || item?.typeLine || item?.baseType);
}

// A known sale may arrive in parts. Keep a complete price together and
// never overwrite saved details just because another copy arrived later.
function completePrice(row: HistorySale): HistorySale['price'] {
  const price = row.price ?? row;
  if (currencyId(price.currency) && Number.isFinite(Number(price.amount)) && Number(price.amount) > 0) {
    return row.price ?? { amount: row.amount, currency: row.currency };
  }
}

export function fillSaleDetails(saved: HistorySale, incoming: HistorySale): HistorySale {
  const item = !hasSaleItem(saved) && hasSaleItem(incoming) ? incoming.item ?? incoming.data?.item : undefined;
  const price = !completePrice(saved) ? completePrice(incoming) : undefined;
  const note = saved.note ?? saved.price?.raw ?? incoming.note ?? incoming.price?.raw;
  if (!item && !price && note === saved.note) return saved;
  const result = { ...saved };
  if (item) result.item = item;
  if (price) result.price = price;
  if (note !== undefined) result.note = note;
  return result;
}

// Without a stable ID and time, match one prior occurrence per incoming row.
// Two identical-looking trades in the same response can be separate sales.
function fallbackKey(row: HistorySale): string {
  const item = row.item ?? row.data?.item;
  const price = row.price ?? row;
  return JSON.stringify([itemId(row), canonicalTs(row), item?.name, item?.typeLine, item?.baseType,
    currencyId(price.currency), price.amount]);
}

export function mergeSales(entries: HistorySale[], rows: HistorySale[], deleted: readonly string[] = []) {
  const removed = new Set(deleted);
  const positions = new Map<string, number>();
  const occurrences = new Map<string, number>();
  let newCount = 0;
  let replacedCount = 0;
  let incompleteCount = 0;
  let backfilledCount = 0;
  entries.forEach((entry, index) => {
    const id = itemId(entry);
    if (!entry.item_id && id) {
      entry.item_id = id;
      backfilledCount++;
    }
    const key = saleKey(entry);
    if (key) positions.set(key, index);
    else {
      const fallback = fallbackKey(entry);
      occurrences.set(fallback, (occurrences.get(fallback) ?? 0) + 1);
    }
  });

  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const entry: HistorySale = {
      time: row.time ?? row.listedAt ?? row.date,
      ts: canonicalTs(row),
      item_id: itemId(row),
      price: row.price ?? (row.amount != null ? { amount: row.amount, currency: row.currency } : undefined),
      item: row.item ?? row.data?.item ?? (hasSaleItem({item:row}) ? row : null),
      note: row.note ?? row.price?.raw
    };
    const complete = hasSaleItem(entry);
    if (!complete) incompleteCount++;
    const key = saleKey(entry);
    // The player deleted this sale; Trade keeps returning it for a while.
    if (key && removed.has(key)) continue;
    if (key) {
      const index = positions.get(key);
      if (index !== undefined) {
        const prior = entries[index];
        const combined = fillSaleDetails(prior, entry);
        if (combined !== prior) {
          entries[index] = combined;
          if (complete && !hasSaleItem(prior)) replacedCount++;
          else backfilledCount++;
        }
        continue;
      }
      positions.set(key, entries.length);
    } else {
      const fallback = fallbackKey(entry);
      const remaining = occurrences.get(fallback) ?? 0;
      if (remaining > 0) {
        occurrences.set(fallback, remaining - 1);
        continue;
      }
    }
    entries.push(entry);
    newCount++;
  }
  return { newCount, replacedCount, incompleteCount, backfilledCount };
}
