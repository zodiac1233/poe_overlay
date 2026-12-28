import { transfiguredGem } from './transfiguredGems.js';
import { gzipSync } from 'node:zlib';
import type { OverlayVersion } from '../../types/overlayVersion.js';
import { groupedCurrencies, priceCurrencies, unidentifiedOnly, type PriceSelection, type Range, type ListingStatus } from '../../shared/price.js';
import { POE1_TRADE_LEAGUES } from '../../shared/poe1Leagues.js';
import { POE2_TRADE_LEAGUES } from '../../shared/poe2Leagues.js';
import { priceCatalog } from './catalog.js';
import type { PricePlan } from './item.js';

export const leagueChoices = (game: OverlayVersion) => game === 'poe1' ? POE1_TRADE_LEAGUES : POE2_TRADE_LEAGUES;
export const statuses: ListingStatus[] = ['securable', 'available', 'online', 'any'];
type Field = Range & { weight?: number; option?: string | number };
type TradeQuery = {
  status: { option: ListingStatus };
  name?: string | { discriminator: string; option: string };
  type?: string | { discriminator: string; option: string };
  stats: Array<({ type: 'and' } | { type: 'weight'; value: Range } | { type: 'count'; value: { min: 1 } }) & { filters: Array<{ id: string; value?: Field }> }>;
  filters: Record<string, { filters: Record<string, Field> }>;
};
export interface SearchRequest {
  game: OverlayVersion;
  league: string;
  signedInMode: boolean;
  body: { query: TradeQuery; sort: { price: 'asc' } };
}

export class SelectionError extends Error {}

export function readRange(min?: number, max?: number): Range {
  for (const v of [min, max]) {
    if (v !== undefined && (!Number.isFinite(v) || Math.abs(v) > 1e7)) throw new SelectionError('Enter a valid numeric range.');
  }
  if (min !== undefined && max !== undefined && min > max) throw new SelectionError('Minimum cannot exceed maximum.');
  return { ...(min !== undefined && { min }), ...(max !== undefined && { max }) };
}

// The renderer sends local row keys. Only the main process determines the game,
// item identity, possible trade IDs and endpoints for a specific clipboard copy.
export function buildRequest(plan: PricePlan, selection: PriceSelection): SearchRequest {
  const { card, targets, game, category } = plan;
  if (selection?.revision !== card.revision) throw new SelectionError('This item has changed. Check the new filters.');
  const { league, status, filters } = selection;
  if (!leagueChoices(game).includes(league) || !statuses.includes(status) || !Array.isArray(filters)
      || filters.length > card.filters.length) throw new SelectionError('Please check the selected league and filters.');
  const query: TradeQuery = { status: { option: status }, stats: [{ type: 'and', filters: [] }], filters: {} };
  function field(group: string, key: string, value: Field) {
    const section = query.filters[group] ??= { filters: {} };
    section.filters[key] = value;
  }
  if (selection.uniqueName !== undefined && !card.uniqueChoices?.some(c => c.name === selection.uniqueName)) {
    throw new SelectionError('Choose a unique for this base.');
  }
  const uniqueName = selection.uniqueName || card.name;
  if (uniqueName && /^(Unique|Relic)$/.test(card.rarity)) {
    // Trade lists Foulborn uniques under their normal name with a flag.
    const name = game === 'poe1' ? uniqueName.replace(/^Foulborn /i, '') : uniqueName;
    query.name = name;
    if (game === 'poe1') field('misc_filters', 'foulborn_item', { option: String(name !== uniqueName) });
  }
  if (card.base && (selection.exactBase || !card.canRelaxBase)) query.type = card.base;
  else if (category) field('type_filters', 'category', { option: category });
  else throw new SelectionError('No searchable item base.');
  if (game === 'poe1' && card.rarity === 'Gem') query.type = transfiguredGem(card.base) ?? query.type;
  if (game === 'poe1' && card.itemClass === 'Maps' && query.type === 'Map') {
    query.type = { discriminator: 'map', option: 'Map' };
    if (query.name) query.name = { discriminator: 'map', option: uniqueName };
    if (card.blight) field('map_filters', card.blight === 'ravaged' ? 'map_uberblighted' : 'map_blighted', { option: 'true' });
    else {
      field('map_filters', 'map_blighted', { option: 'false' });
      field('map_filters', 'map_uberblighted', { option: 'false' });
    }
  }
  if (/^(Rare|Magic|Normal)$/.test(card.rarity)) field('type_filters', 'rarity', {
    option: (selection.exactRarity ?? selection.baseItem) === true ? card.rarity.toLowerCase() : 'nonunique'
  });
  if (card.unidentified && /^(Unique|Relic)$/.test(card.rarity)) field('type_filters', 'rarity', { option: 'unique' });
  if (selection.includeCorrupted === false && /^(Normal|Rare|Magic|Unique|Gem|Relic)$/.test(card.rarity)) {
    field('misc_filters', 'corrupted', { option: 'false' });
  }
  const unidOnly = unidentifiedOnly(card, selection);
  if (unidOnly) field('misc_filters', 'identified', { option: 'false' });
  field('trade_filters', 'collapse', { option: 'true' });
  if (selection.currency !== undefined) {
    if (!priceCurrencies.includes(selection.currency)) throw new SelectionError('Choose a supported price currency.');
    field('trade_filters', 'price', { option: selection.currency });
  } else if (selection.currencies?.length === 2 && Array.isArray(selection.currencies) &&
             groupedCurrencies(game, selection.currencies).length === 1) {
    field('trade_filters', 'price', { option: game === 'poe2' ? 'exalted_divine' : 'chaos_divine' });
  }

  const used = new Set<string>();
  for (const row of filters) {
    const target = targets.get(row?.key);
    if (!target || used.has(row.key)) throw new SelectionError('One of these filters is unavailable.');
    used.add(row.key);
    const { min, max } = readRange(row.min, row.max);
    if ('property' in target) {
      // A tier implicitly excludes identified listings too.
      if (target.property === 'unidentified_tier' && !unidOnly) continue;
      if (target.property === 'lvl' &&
          (min !== undefined || max === undefined || !Number.isInteger(max) || max < 1 || max > 100)) {
        throw new SelectionError('Choose a maximum required level from 1 to 100.');
      }
      if (min === undefined && max === undefined) throw new SelectionError('Set at least one bound on each selected property.');
      if ((min ?? 0) < 0 || (max ?? 0) < 0) throw new SelectionError('Item properties cannot be negative.');
      field(target.group, target.property, readRange(min, max));
    } else {
      if (target.id.startsWith('pseudo.pseudo_number_of_empty_') &&
          ((min === undefined && max === undefined) || [min, max].some(n => n !== undefined && (!Number.isInteger(n) || n < 0)))) {
        throw new SelectionError('Enter a whole number of open affixes.');
      }
      let id = target.id;
      const value: Field = target.inverted
        ? readRange(max === undefined ? undefined : -max, min === undefined ? undefined : -min)
        : readRange(min, max);
      if (target.option !== undefined) {
        if (game === 'poe2') id += '|' + target.option;
        else value.option = target.option;
      }
      const filter = (id: string) => Object.keys(value).length ? { id, value } : { id };
      if (row.key === 'total-attributes' && game === 'poe1') {
        // PoE 1 has no combined pseudo. "Total to all Attributes" is a
        // different filter, so give each individual attribute equal weight.
        if (min === undefined && max === undefined) throw new SelectionError('Set an attribute minimum or maximum.');
        query.stats.push({ type: 'weight', value, filters: ['strength', 'dexterity', 'intelligence']
          .map(name => ({ id: 'pseudo.pseudo_total_' + name, value: { weight: 1 } })) });
      } else if (row.key === 'total-ele-attack' && game === 'poe2') {
        if (min === undefined && max === undefined) throw new SelectionError('Set an attack damage minimum or maximum.');
        query.stats.push({ type: 'weight', value, filters: priceCatalog(game).elementalAttackFilters });
      } else if (row.key === 'native-res') {
        if (min === undefined && max === undefined) throw new SelectionError('Set a resistance minimum or maximum.');
        query.stats.push({ type: 'weight', value, filters: priceCatalog(game).resistanceFilters });
      } else if (target.origins?.length || target.alternatives) {
        const ids = [id, ...target.alternatives ?? [], ...target.origins ?? []];
        if (target.origins && target.mixed && !target.alternatives && (min !== undefined || max !== undefined)) {
          query.stats.push({ type: 'weight', value, filters: ids.map(id => ({ id, value: { weight: 1 } })) });
        } else query.stats.push({ type: 'count', value: { min: 1 }, filters: ids.map(filter) });
      } else query.stats[0].filters.push(filter(id));
    }
  }
  return { game, league, signedInMode: selection.signedInMode === true, body: { query, sort: { price: 'asc' } } };
}

export const poe2QueryId = (query: TradeQuery) => gzipSync(JSON.stringify(query)).toString('base64url');

export const tradeOrigin = 'https://www.pathofexile.com';
export function tradeUrls(request: SearchRequest) {
  const { game, league, body } = request;
  const root = game === 'poe2' ? '/trade2' : '/trade';
  const encoded = encodeURIComponent(league);
  // The PoE2 browser moved to a separate site. It accepts the compressed
  // query itself (without the POST wrapper) as a shareable path segment.
  const browser = game === 'poe2' ? 'https://pathofexile2.com/trade/search/poe2/' + encoded
    : tradeOrigin + '/trade/search/' + encoded;
  return {
    search: tradeOrigin + '/api' + root + '/search/' + encoded,
    fetch: tradeOrigin + '/api' + root + '/fetch/',
    // Travel goes back to the site and login that returned the listing.
    whisper: tradeOrigin + '/api' + root + '/whisper',
    page: tradeOrigin + root + '/search/' + (game === 'poe2' ? 'poe2/' : '') + encoded + '/',
    get open() {
      return game === 'poe2'
        ? browser + '/' + poe2QueryId(body.query)
        : browser + '?q=' + encodeURIComponent(JSON.stringify(body));
    },
    results: browser + '/'
  };
}
