import { readFile, stat } from 'node:fs/promises';
import { gameText, modText } from '../../shared/gameText.js';
import { cleanItemText, resolveItemRarity } from '../../shared/historyItem.js';
import { currencyId } from '../../shared/historyPrices.js';
import { canonicalTs } from '../../shared/historyTimestamp.js';
import type { HistorySale } from '../../shared/historySales.js';
import { unidentifiedOnly, type PriceSale, type PriceSelection } from '../../shared/price.js';
import { attributeRoll, elementalAttackDamage, elementalResistance } from '../../shared/priceStats.js';
import { parseRoll, priceCatalog, signature } from './catalog.js';
import { compareListings } from './compare.js';
import { categories, type PricePlan } from './item.js';
import { attachRuneArt, itemPropertyValues, itemRequiredLevel, listingRow } from './market.js';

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

const FRAME_RARITIES = ['Normal', 'Magic', 'Rare', 'Unique', 'Gem', 'Currency', 'Divination Card', 'Quest', 'Prophecy', 'Foil', 'Foil'];
const AFFIX_MOD_KEYS = ['explicitMods', 'fracturedMods', 'craftedMods', 'desecratedMods', 'veiledMods', 'mutatedMods', 'imbuedMods'] as const;
const SOURCE_MOD_KEYS = ['enchantMods', 'implicitMods', 'runeMods', ...AFFIX_MOD_KEYS] as const;
const ALL_MOD_KEYS = [...SOURCE_MOD_KEYS, 'bondedMods', 'utilityMods', 'scourgeMods', 'crucibleMods'] as const;
const SPECIAL_MOD_RE = /[(\[<\u200b\u200e\u200f\ufeff]|ShamanOnlyMod|Unscalable| · /i;

const cleanShort = (text: unknown) => typeof text === 'string' ? gameText(text.slice(0, 350)).trim() : '';

function normalizeMapBase(text: string) {
  return text
    .replace(/\s+\(Tier \d+\)/i, '')
    .replace(/^(?:(?:Superior|Synthesised|Vestigial|Foulborn|Blight-ravaged|Blighted)\s+)+/i, '')
    .trim();
}

function blightIn(text: string): 'ravaged' | 'blighted' | undefined {
  if (/(?:^|\b)Blight-ravaged\s+/i.test(text)) return 'ravaged';
  if (/(?:^|\b)Blighted\s+/i.test(text)) return 'blighted';
  return undefined;
}

function saleBlight(item: any, rawBase: string, rawType: string): 'ravaged' | 'blighted' | undefined {
  const textBlight = blightIn(rawBase) ?? blightIn(rawType);
  if (item.uberBlighted || textBlight === 'ravaged') return 'ravaged';
  if (item.blighted || textBlight === 'blighted') return 'blighted';
  return undefined;
}

function inRange(value: number | undefined, min: number | undefined, max: number | undefined) {
  return value !== undefined && (min === undefined || value >= min) && (max === undefined || value <= max);
}

function fastModLabel(rawLine: unknown): string {
  if (typeof rawLine === 'string') {
    if (rawLine.length <= 350 && !SPECIAL_MOD_RE.test(rawLine)) return rawLine.trim();
    const cleaned = cleanShort(modText(rawLine)).replace(/^[A-Za-z]+ · /, '').replace(/[\u200b\u200e\u200f\ufeff]/g, '');
    return cleaned ? parseRoll(cleaned).label : '';
  }
  const text = cleanShort(modText(rawLine));
  if (!text) return '';
  if (!SPECIAL_MOD_RE.test(text)) return text;
  return parseRoll(text.replace(/^[A-Za-z]+ · /, '').replace(/[\u200b\u200e\u200f\ufeff]/g, '')).label;
}

const sigCache = new WeakMap<object, Map<string, Set<string>>>();
function signaturesByStat(catalog: ReturnType<typeof priceCatalog>, game: PricePlan['game']) {
  let map = sigCache.get(catalog.byText);
  if (!map) {
    map = new Map();
    const add = (id: string, sig: string) => {
      let set = map!.get(id);
      if (!set) { set = new Set(); map!.set(id, set); }
      set.add(sig);
    };
    for (const [sig, translations] of catalog.byText) {
      for (const { entry } of translations) {
        for (const id of Object.values(entry[0])) {
          if (!id) continue;
          add(id, sig);
          if (game === 'poe1' && sig === '#% to item rarity') add(id, '#% increased rarity of items found');
        }
      }
    }
    sigCache.set(catalog.byText, map);
  }
  return map;
}

function modKeysForSource(source: string): readonly string[] {
  if (source === 'implicit') return ['implicitMods'];
  if (source === 'enchant') return ['enchantMods'];
  if (source === 'rune') return ['runeMods'];
  return AFFIX_MOD_KEYS;
}

function openSlots(item: any, rarity: string | undefined, category: string, side: 'prefix' | 'suffix') {
  if (item.identified === false) return;
  if (rarity === 'Normal') return;
  const mods = item.extended?.mods;
  if (!mods || !['Rare', 'Magic'].includes(rarity ?? '')) return;
  let free = rarity === 'Magic' ? 1 : /^(jewel|map\.tablet|sanctum\.relic)/.test(category) ? 2 : 3;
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
  for (const key of ALL_MOD_KEYS) {
    const lines = item[key];
    if (!Array.isArray(lines)) continue;
    for (let i = 0; i < Math.min(30, lines.length); i++) {
      const raw = cleanShort(modText(lines[i]));
      const text = key === 'bondedMods' ? raw.replace(/^Bonded(?:\s*:\s*|$)/i, '') : raw;
      const change = text.match(/([+-]\d+) (Prefix|Suffix) Modifiers? allowed$/i);
      if (change?.[2].toLowerCase() === side) free += Number(change[1]);
    }
  }
  return known && free >= 0 ? free : undefined;
}

function precheckSockets(item: any, game: PricePlan['game'], rawRarity: string | undefined, filters: PriceSelection['filters']) {
  if (!Array.isArray(item.sockets)) return false;
  let links: number | undefined;
  let hasLinks = false;
  for (const f of filters) {
    let value: number | undefined;
    if (game === 'poe2') {
      if (f.key === (rawRarity === 'Gem' ? 'p-gem_sockets' : 'p-rune_sockets')) value = item.sockets.length;
    } else if (f.key === 'p-sockets') {
      value = item.sockets.length;
    } else if (f.key === 'p-links') {
      if (!hasLinks) {
        hasLinks = true;
        const groups = new Map<number, number>();
        for (const s of item.sockets) {
          if (Number.isInteger(s?.group)) groups.set(s.group, (groups.get(s.group) ?? 0) + 1);
        }
        if (groups.size || !item.sockets.length) links = Math.max(0, ...groups.values());
      }
      value = links;
    }
    if (!inRange(value, f.min, f.max)) return false;
  }
  return true;
}

function precheckMods(
  item: any,
  totalFilters: PriceSelection['filters'],
  statPrechecks: Array<{ keys: readonly string[]; sigs: Set<string> }>
) {
  if (!totalFilters.length && !statPrechecks.length) return true;
  for (const check of statPrechecks) {
    if (!check.keys.some(k => Array.isArray(item[k]) && item[k].length > 0)) return false;
  }
  if (totalFilters.length) {
    // Display lines can carry their own origin flags. Confirm exact sources
    // in compareListings after this lightweight check of the raw groups.
    const needAttributes = totalFilters.some(f => f.key === 'total-attributes');
    const needAttack = totalFilters.some(f => f.key === 'total-ele-attack');
    const needRes = totalFilters.some(f => f.key === 'total-res' || f.key === 'native-res');
    let attack: number | undefined;
    let total: number | undefined, attributes: number | undefined;
    let baseRes = false;
    for (const k of SOURCE_MOD_KEYS) {
      const lines = item[k];
      if (!Array.isArray(lines)) continue;
      for (let i = 0; i < Math.min(30, lines.length); i++) {
        const label = fastModLabel(lines[i]);
        const added = needAttack ? elementalAttackDamage(label) : undefined;
        if (added !== undefined) attack = (attack ?? 0) + added;
        const attr = needAttributes ? attributeRoll(label) : undefined;
        if (attr) attributes = (attributes ?? 0) + attr.total;
        const res = needRes ? elementalResistance(label) : undefined;
        if (res === undefined) continue;
        total = (total ?? 0) + res;
        if (k !== 'runeMods' && k !== 'enchantMods') baseRes = true;
      }
    }
    if (!totalFilters.every(f => f.key === 'native-res' ? baseRes :
      inRange(f.key === 'total-attributes' ? attributes : f.key === 'total-ele-attack' ? attack : total, f.min, f.max))) return false;
  }
  if (statPrechecks.length) {
    const sigsByKey = new Map<string, string[]>();
    const getSigs = (k: string) => {
      let cached = sigsByKey.get(k);
      if (cached) return cached;
      cached = [];
      const lines = item[k];
      if (Array.isArray(lines)) {
        for (let i = 0; i < Math.min(30, lines.length); i++) {
          const label = fastModLabel(lines[i]);
          if (label) cached.push(signature(label));
        }
      }
      sigsByKey.set(k, cached);
      return cached;
    };
    for (const { keys, sigs } of statPrechecks) {
      if (!sigs.size) continue;
      let matched = false;
      for (const k of keys) {
        for (const sig of getSigs(k)) {
          if (sigs.has(sig)) { matched = true; break; }
        }
        if (matched) break;
      }
      if (!matched) return false;
    }
  }
  return true;
}

// Evaluate one full selection, before splitting it into currency requests.
// Neither seller availability nor current account login applies to a sale.
export function matchingSales(plan: PricePlan, selection: PriceSelection, entries: HistorySale[]): PriceSale[] {
  const { card, game, category } = plan;
  if (!entries.length || card.stackSize || selection.revision !== card.revision) return [];
  const tieredMap = card.itemClass === 'Maps' || card.itemClass === 'Waystones';
  const exact = selection.exactBase || !card.canRelaxBase;
  const accepted = new Set([tieredMap ? normalizeMapBase(card.base) : card.base]);
  if (!exact && category) {
    const names = priceCatalog(game).names;
    for (const [cls, type] of Object.entries(categories)) {
      if (type !== category) continue;
      for (const name of names[cls.replace(/ /g, '_')] ?? []) accepted.add(name);
    }
  }
  const expectedBlight = card.itemClass === 'Maps' ? (card.blight ?? blightIn(card.base)) : undefined;
  const units = selection.currency ? [selection.currency] : selection.currencies;
  const unitSet = units?.length ? new Set<string>(units) : undefined;
  const unidOnly = unidentifiedOnly(card, selection);
  const filters = unidOnly ? selection.filters : selection.filters.filter(f => f.key !== 'p-unidentified_tier');
  const isUniqueCard = /^(Unique|Relic)$/.test(card.rarity);
  const isGearRarity = /^(Normal|Magic|Rare)$/.test(card.rarity);
  const requireExactRarity = (selection.exactRarity ?? selection.baseItem) === true;

  const cardFilters = new Map(card.filters.map(f => [f.key, f]));
  const ilvlFilters: PriceSelection['filters'] = [];
  const lvlFilters: PriceSelection['filters'] = [];
  const socketFilters: PriceSelection['filters'] = [];
  const openFilters: Array<PriceSelection['filters'][number] & { side: 'prefix' | 'suffix' }> = [];
  const otherPropFilters: PriceSelection['filters'] = [];
  const totalFilters: PriceSelection['filters'] = [];
  const statPrechecks: Array<{ keys: readonly string[]; sigs: Set<string> }> = [];
  let needDamage = false;

  for (const filter of filters) {
    if (filter.key === 'p-open-prefix' || filter.key === 'p-open-suffix') {
      if (filter.min === undefined && filter.max === undefined) return [];
      openFilters.push({ ...filter, side: filter.key === 'p-open-prefix' ? 'prefix' : 'suffix' });
      continue;
    }
    const cardFilter = cardFilters.get(filter.key);
    const target = plan.targets.get(filter.key);
    if (!cardFilter || !target) return [];
    if ('property' in target) {
      if (filter.key === 'p-ilvl') ilvlFilters.push(filter);
      else if (filter.key === 'p-lvl') lvlFilters.push(filter);
      else if (filter.key === 'p-sockets' || filter.key === 'p-links' ||
               filter.key === 'p-rune_sockets' || filter.key === 'p-gem_sockets') socketFilters.push(filter);
      else {
        otherPropFilters.push(filter);
        if (/^p-(?:dps|pdps|edps|aps)$/.test(filter.key)) needDamage = true;
      }
    } else if (cardFilter.source === 'total') {
      totalFilters.push(filter);
    } else {
      const sigMap = signaturesByStat(priceCatalog(game), game);
      const sigs = new Set<string>();
      for (const id of [target.id, ...(target.alternatives ?? [])]) {
        for (const sig of sigMap.get(id.split('|')[0]) ?? []) sigs.add(sig);
      }
      statPrechecks.push({ keys: modKeysForSource(cardFilter.source), sigs });
    }
  }

  const hits: PriceSale[] = [];
  for (const entry of entries) {
    const item = entry?.item ?? entry?.data?.item;
    if (!item || (item.league && item.league !== selection.league) ||
        (!selection.includeCorrupted && item.corrupted) || (unidOnly && item.identified !== false)) continue;
    try {
      const rawBase = cleanItemText(item.baseType);
      const rawType = cleanItemText(item.typeLine);
      let base = rawBase || rawType;
      if (!base) continue;
      const rawRarity = cleanShort(item.rarity) || cleanShort(item.frameTypeId) || FRAME_RARITIES[item.frameType];
      const rarity = rawRarity ? resolveItemRarity(item).label : undefined;
      if (tieredMap) {
        if (!rawBase && !item.name && rarity === 'Magic') {
          base = priceCatalog(game).baseFor(card.itemClass, base) || base;
        }
        base = normalizeMapBase(base);
      }
      if (!base || !accepted.has(base)) continue;
      if (card.itemClass === 'Maps' && expectedBlight !== saleBlight(item, rawBase, rawType)) continue;
      const price = entry.price ?? entry;
      const amount = Number(price.amount);
      if (!(amount > 0) || !Number.isFinite(amount)) continue;
      const currency = currencyId(price.currency);
      if (!currency || (unitSet && !unitSet.has(currency))) continue;
      const title = cleanShort(item.name) || cleanShort(item.typeLine) || cleanShort(item.baseType);
      if (!title) continue;
      if (isUniqueCard) {
        const name = selection.uniqueName || card.name;
        if (name && title !== name) continue;
        if (card.unidentified && !/^(Unique|Relic|Foil)$/.test(rarity ?? '')) continue;
      } else if (isGearRarity) {
        if (!/^(Normal|Magic|Rare)$/.test(rarity ?? '') || (requireExactRarity && rarity !== card.rarity)) continue;
      } else if (rarity && rarity !== card.rarity) continue;

      if (ilvlFilters.length) {
        const ilvl = Number.isInteger(item.ilvl) && item.ilvl > 0 ? item.ilvl : undefined;
        if (!ilvlFilters.every(f => inRange(ilvl, f.min, f.max))) continue;
      }
      if (socketFilters.length && !precheckSockets(item, game, rawRarity, socketFilters)) continue;
      if (lvlFilters.length) {
        const lvl = itemRequiredLevel(item);
        if (!lvlFilters.every(f => inRange(lvl, f.min, f.max))) continue;
      }
      if (openFilters.length && !openFilters.every(f => inRange(openSlots(item, rarity, category ?? '', f.side), f.min, f.max))) continue;
      if (otherPropFilters.length) {
        const values = itemPropertyValues(item, needDamage);
        if (!otherPropFilters.every(f => inRange(values[f.key], f.min, f.max))) continue;
      }
      if (!precheckMods(item, totalFilters, statPrechecks)) continue;

      const row = listingRow({item, listing: {price: {amount, currency}}}, undefined, game, { runeArt: false });
      if (!row) continue;
      if (row.rarity && rarity) row.rarity = rarity;
      const [compared] = compareListings(plan, filters, [row]);
      const matches = filters.every(({key, min, max}) => {
        const stat = compared.comparisons?.find(s => s.key === key);
        const side = key === 'p-open-prefix' ? 'prefix' : key === 'p-open-suffix' ? 'suffix' : undefined;
        const value = side ? openSlots(item, row.rarity, category ?? '', side) : stat?.amount;
        if (min === undefined && max === undefined) return stat?.listed !== undefined;
        return value !== undefined && (min === undefined || value >= min) && (max === undefined || value <= max);
      });
      if (matches) {
        attachRuneArt(compared, item, game);
        const { kind, listingId, listedAt, seller, stock, ...details } = compared;
        hits.push({...details, kind:'sale', soldAt: canonicalTs(entry)});
      }
    } catch { /* An incomplete legacy sale must not suppress other matches. */ }
  }
  return hits.sort((a, b) => b.soldAt - a.soldAt);
}
