import { readFile, stat } from 'node:fs/promises';
import { cleanItemText, resolveItemRarity } from '../../shared/historyItem.js';
import { currencyId } from '../../shared/historyPrices.js';
import { canonicalTs } from '../../shared/historyTimestamp.js';
import type { HistorySale } from '../../shared/historySales.js';
import type { PriceListing, PriceSale, PriceSelection } from '../../shared/price.js';
import { priceCatalog } from './catalog.js';
import { compareListings } from './compare.js';
import { categories, type PricePlan } from './item.js';
import { listingRow } from './market.js';

// Keep at most one league while the panel is open. History saves replace
// the file atomically. This reader never changes the store or initiates a sync.
export function saleReader(pathFor: (league: string) => string) {
  let cache: { key: string; rows: HistorySale[] } | undefined;
  return async (league: string) => {
    const file = pathFor(league);
    const info = await stat(file);
    const key = JSON.stringify([file, league, info.ino, info.size, info.mtimeMs]);
    if (key === cache?.key) return cache.rows;
    const saved = JSON.parse(await readFile(file, 'utf8'));
    if (!Array.isArray(saved?.entries) || (saved.league && saved.league !== league)) return [];
    cache = { key, rows: saved.entries };
    return cache.rows;
  };
}

function openSlots(item: any, row: PriceListing, category: string, side: 'prefix' | 'suffix') {
  if (item.identified === false) return;
  if (row.rarity === 'Normal') return;
  const mods = item.extended?.mods;
  if (!mods || !['Rare', 'Magic'].includes(row.rarity ?? '')) return;
  let free = row.rarity === 'Magic' ? 1 : /^(jewel|map\.tablet|sanctum\.relic)/.test(category) ? 2 : 3;
  let known = false;
  for (const key of ['explicit','fractured','crafted','desecrated','veiled','mutated','imbued']) {
    if (item[key + 'Mods']?.length && !mods[key]?.length) return;
    for (const mod of mods[key] ?? []) {
      const kind = /^([PS])\d+$/i.exec(mod?.tier)?.[1]?.toLowerCase();
      if (!kind) return;
      known = true;
      if (kind === side[0]) free--;
    }
  }
  for (const line of row.details) {
    if (typeof line === 'string') continue;
    const change = line.text.match(/([+-]\d+) (Prefix|Suffix) Modifiers? allowed$/i);
    if (change?.[2].toLowerCase() === side) free += Number(change[1]);
  }
  return known && free >= 0 ? free : undefined;
}

// Evaluate one full selection, before splitting it into currency requests.
// Neither seller availability nor current account login applies to a sale.
export function matchingSales(plan: PricePlan, selection: PriceSelection, entries: HistorySale[]): PriceSale[] {
  const { card, game, category } = plan;
  if (card.stackSize || selection.revision !== card.revision) return [];
  const exact = selection.exactBase || !card.canRelaxBase;
  const accepted = new Set([card.base]);
  if (!exact && category) {
    const names = priceCatalog(game).names;
    for (const [cls, type] of Object.entries(categories)) {
      if (type !== category) continue;
      for (const name of names[cls.replace(/ /g, '_')] ?? []) accepted.add(name);
    }
  }
  const units = selection.currency ? [selection.currency] : selection.currencies;
  const hits: PriceSale[] = [];
  for (const entry of entries) {
    const item = entry?.item ?? entry?.data?.item;
    if (!item || (item.league && item.league !== selection.league) ||
        (!selection.includeCorrupted && item.corrupted) || (card.unidentified && item.identified !== false)) continue;
    const base = cleanItemText(item.baseType) || cleanItemText(item.typeLine);
    if (!base || !accepted.has(base)) continue;
    if (card.itemClass === 'Maps' && card.blight !== (item.uberBlighted ? 'ravaged' : item.blighted ? 'blighted' : undefined)) continue;
    const price = entry.price ?? entry;
    const currency = currencyId(price.currency);
    if (!currency || (units?.length && !units.some(id => id === currency))) continue;
    try {
      const row = listingRow({item, listing: {price: {amount: Number(price.amount), currency}}}, undefined, game);
      if (!row) continue;
      if (row.rarity) row.rarity = resolveItemRarity(item).label;
      if (/^(Unique|Relic)$/.test(card.rarity)) {
        if (!card.unidentified && card.name && row.title !== card.name) continue;
        if (card.unidentified && !/^(Unique|Relic|Foil)$/.test(row.rarity ?? '')) continue;
      } else if (/^(Normal|Magic|Rare)$/.test(card.rarity)) {
        if (!/^(Normal|Magic|Rare)$/.test(row.rarity ?? '') || ((selection.exactRarity ?? selection.baseItem) === true && row.rarity !== card.rarity)) continue;
      } else if (row.rarity && row.rarity !== card.rarity) continue;
      const [compared] = compareListings(plan, selection.filters, [row]);
      const matches = selection.filters.every(({key, min, max}) => {
        const stat = compared.comparisons?.find(s => s.key === key);
        const side = key === 'p-open-prefix' ? 'prefix' : key === 'p-open-suffix' ? 'suffix' : undefined;
        const value = side ? openSlots(item, row, category ?? '', side) : stat?.amount;
        if (min === undefined && max === undefined) return stat?.listed !== undefined;
        return value !== undefined && (min === undefined || value >= min) && (max === undefined || value <= max);
      });
      if (matches) {
        const { kind, listingId, listedAt, seller, stock, ...details } = compared;
        hits.push({...details, kind:'sale', soldAt: canonicalTs(entry)});
      }
    } catch { /* An incomplete legacy sale must not suppress other matches. */ }
  }
  return hits.sort((a, b) => b.soldAt - a.soldAt);
}
