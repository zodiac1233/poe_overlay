// Only edit fields on a saved query. The overlay never supplies
// Trade IDs, weights, group structure or a replacement query to submit.
import { gunzipSync } from 'node:zlib';
import { priceCatalog, listingStatId } from '../price/catalog.js';
import { readRange, statuses, type SearchRequest } from '../price/query.js';
import type { LiveBounds, LiveFilters, SavedLiveSearch } from '../../shared/liveSearch.js';

type Query = SearchRequest['body']['query'];
type Group = Query['stats'][number];
type Row = LiveFilters['ranges'][number];
const properties: Record<string, string> = {
  lvl: 'Required level', ilvl: 'Item level', aps: 'Attacks per second', crit: 'Critical chance %',
  dps: 'Total DPS', pdps: 'Physical DPS', edps: 'Elemental DPS', ar: 'Armour', es: 'Energy shield',
  ev: 'Evasion', block: 'Block chance %', quality: 'Quality %', map_iir: 'Item rarity %',
  map_iiq: 'Item quantity %', map_packsize: 'Pack size %', rune_sockets: 'Augment sockets'
};
const words = (s: string) => s.replace(/^pseudo\.pseudo_/, '').replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());
const bounds = (v?: LiveBounds) => ({ min: v?.min, max: v?.max });
const hasRange = (v?: LiveBounds) => v?.min !== undefined || v?.max !== undefined;

function checked(v: LiveBounds, nonnegative = false) {
  const range = readRange(v.min, v.max);
  if (nonnegative && ((v.min ?? 0) < 0 || (v.max ?? 0) < 0)) throw Error('Limits cannot be negative here.');
  return range;
}

function statLabel(group: Group, labels: Map<string, string>) {
  const id = group.filters[0].id.split('|')[0];
  if (group.type === 'weight') {
    if (id === 'pseudo.pseudo_total_strength') return 'Total attributes';
    const names = group.filters.map(f => labels.get(f.id) ?? '');
    if (names.some(n => /fire damage to attacks/i.test(n)) && names.some(n => /cold damage to attacks/i.test(n))) return 'Elemental damage to attacks';
    if (names.some(n => /fire resistance/i.test(n)) && names.some(n => /cold resistance/i.test(n))) return 'Total elemental resistance';
  }
  return labels.get(group.filters[0].id) ?? labels.get(id) ?? labels.get(listingStatId(id)) ?? words(id);
}

function applyRange(target: LiveBounds, v: LiveBounds) {
  if (v.min === undefined) delete target.min; else target.min = v.min;
  if (v.max === undefined) delete target.max; else target.max = v.max;
}

// Long IDs in either game contain the query itself, without the POST wrapper.
// Short IDs and unsupported links are still editable via Replace link.
function savedBody(search: SavedLiveSearch): SearchRequest['body'] | undefined {
  if (search.query && (search.source === 'price-check' || search.game === 'poe1')) return structuredClone(search.query) as SearchRequest['body'];
  if (!search.searchId.startsWith('H4sI')) return;
  const bytes = gunzipSync(Buffer.from(search.searchId, 'base64url'), { maxOutputLength: 64 * 1024 });
  return { query: JSON.parse(bytes.toString('utf8')), sort: { price: 'asc' } };
}

const inactive = (filter: object) => 'disabled' in filter && filter.disabled === true;

// Rebuild the same list from the stored original on save. Changes are made on
// a copy. In particular a count group is one affix with several possible IDs.
export function liveFilters(search: SavedLiveSearch, edit?: LiveFilters) {
  const body = savedBody(search);
  if (!body) return;
  const q = body.query;
  if (!q?.filters || !Array.isArray(q.stats) || !statuses.includes(q.status?.option)) return;
  const before = JSON.stringify(q);
  const trade = q.filters.trade_filters?.filters ?? {};
  if (q.filters.trade_filters && inactive(q.filters.trade_filters)) return;
  const rarity = q.filters.type_filters?.filters?.rarity;
  const choices = ['normal', 'magic', 'rare', 'nonunique'];
  const canChangeRarity = rarity && !q.name && choices.includes(String(rarity.option)) && !inactive(q.filters.type_filters);
  const original: LiveFilters = { status: q.status.option, currency: String(trade.price?.option ?? ''),
    price: bounds(trade.price), ranges: [], ...(canChangeRarity && { rarity: String(rarity.option) }) };
  if (edit) {
    const status = statuses.find(s => s === edit.status);
    if (!status || ![original.currency, '', 'divine', 'chaos', 'exalted', search.game === 'poe2' ? 'exalted_divine' : 'chaos_divine'].includes(edit.currency))
      throw Error('Check the listing type and currency.');
    q.status.option = status;
    const price = checked(edit.price, true);
    if (canChangeRarity) {
      if (!edit.rarity || !choices.includes(edit.rarity)) throw Error('Choose a rarity.');
      rarity.option = edit.rarity;
    }
    if (edit.currency !== original.currency || price.min !== original.price.min || price.max !== original.price.max) {
      if (edit.currency || hasRange(price)) {
        q.filters.trade_filters ??= { filters: trade };
        trade.price ??= {};
        if (edit.currency) trade.price.option = edit.currency;
        else delete trade.price.option;
        applyRange(trade.price, price);
      } else delete trade.price;
    }
  }
  function row(label: string, value?: LiveBounds, property?: string) {
    const index = original.ranges.length;
    original.ranges.push({ label, ...bounds(value), enabled: true, presence: !hasRange(value) });
    if (!edit) return;
    const input: Row = edit.ranges[index];
    if (typeof input?.enabled !== 'boolean') throw Error('These filters have changed. Reopen the editor.');
    if (!input.enabled) return false;
    if (input.min === value?.min && input.max === value?.max) return;
    if (!hasRange(value)) return;
    const v = checked(input, !!property);
    if (!hasRange(v)) throw Error('Set a limit or uncheck the filter to remove it.');
    if (search.source === 'price-check' && property === 'lvl' && (v.min !== undefined || !Number.isInteger(v.max) || v.max! < 1 || v.max! > 100))
      throw Error('Required level needs a maximum from 1 to 100 only.');
    return v;
  }
  for (const section of Object.values(q.filters)) {
    if (inactive(section)) continue;
    for (const [key, value] of Object.entries(section.filters)) {
      if (key === 'price' || !hasRange(value)) continue;
      const next = row(Object.hasOwn(properties, key) ? properties[key] : words(key), value, key);
      if (next === false) delete section.filters[key];
      else if (next) applyRange(value, next);
    }
  }
  const labels = new Map<string, string>();
  const positive = new Set<string>();
  if (!edit && q.stats.some(g => g.filters.length)) {
    for (const pool of priceCatalog(search.game).byText.values()) {
      for (const { entry, matcher } of pool) for (const id of Object.values(entry[0])) {
        if (!id) continue;
        // One stat can be worded both ways ("Recover" and "Lose"). Trade
        // counts the positive wording, whichever the catalog lists first.
        if (!labels.has(id) || (matcher[1] === 1 && !positive.has(id))) labels.set(id, matcher[0]);
        if (matcher[1] === 1) positive.add(id);
        // Choices such as Allocates share one stat ID, so name each option.
        if (matcher[2] != null) labels.set(id + '|' + matcher[2], matcher[0]);
      }
    }
  }
  q.stats = q.stats.filter(group => {
    if (inactive(group)) return true;
    if (group.type === 'and') {
      group.filters = group.filters.filter(filter => {
        if (inactive(filter)) return true;
        const next = row(statLabel({ type: 'and', filters: [filter] }, labels), filter.value);
        if (next && filter.value) applyRange(filter.value, next);
        return next !== false;
      });
      return true;
    }
    // Browser count/weight groups may contain independent values or arbitrary
    // weights. Preserve them untouched, including their disabled conditions.
    if (search.source !== 'price-check' || !group.filters.length) return true;
    const next = row(statLabel(group, labels), group.type === 'weight' ? group.value : group.filters[0].value);
    if (next && group.type === 'weight') applyRange(group.value, next);
    if (next && group.type === 'count') for (const filter of group.filters) {
      if (filter.value) applyRange(filter.value, next);
    }
    return next !== false;
  });
  if (edit && edit.ranges.length !== original.ranges.length) throw Error('Reopen the editor and try again.');
  return { original, body, changed: edit && JSON.stringify(q) !== before };
}
