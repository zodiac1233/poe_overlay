import type { ModSource, PriceListing, PriceResponse, TradeLimit, TradeLimits } from '../../shared/price.js';
import { gameText, modText } from '../../shared/gameText.js';
import { tradeUrls, type SearchRequest } from './query.js';
import { weaponDamage } from './weapon.js';
import { listingRuneArt } from './equipment.js';

type Transport = (url: string, init: RequestInit, signedIn: boolean) => Promise<Response>;
type Endpoint = 'search' | 'fetch';
type RecordValue = Record<string, any>;
/** What one Travel click sends. The token must never reach a renderer. */
export type TravelOffer = { game: SearchRequest['game']; token: string; url: string; referer: string };
type Cached = { result: PriceResponse; id?: string };
const clean = (text: unknown) => typeof text === 'string' ? gameText(text.slice(0, 350)).trim() : '';
const groupHashes = new WeakMap<object, readonly string[]>();

export function detailHashes(line: object): readonly string[] | undefined {
  return groupHashes.get(line);
}

export function copyDetailHashes(to: object, from: object) {
  const hashes = groupHashes.get(from);
  if (hashes) groupHashes.set(to, hashes);
}

function readGroupHashes(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.map((entry: unknown) => clean(Array.isArray(entry) ? entry[0] : entry)) : [];
}

function metrics(item: RecordValue, properties: Map<string, string>, needDamage = true) {
  const hasAps = needDamage && Array.from(properties.keys()).some(k => /^attacks per second$/i.test(k));
  const damage = hasAps ? weaponDamage(Array.from(properties, ([k, v]) => k + ': ' + v).join('\n')) : undefined;
  const value = (name: string, fallback = 0) => {
    const v = item.extended?.[name];
    return Number.isFinite(v) && v > 0 ? Math.round(v) : fallback;
  };
  const values: Record<string, number> = {};
  const summary: string[] = [];
  const number = (...names: string[]) => {
    for (const name of names) {
      const prop = properties.get(name);
      if (prop) return parseFloat(prop.replace(/,/g, ''));
    }
    return 0;
  };
  const push = (key: string, n: number, unit?: string) => {
    if (!(Number.isFinite(n) && n > 0)) return;
    values['p-' + key] = n;
    if (unit) summary.push(n + ' ' + unit);
  };
  const phys = value('pdps', damage?.pdps);
  const ele = value('edps', damage?.edps);
  const total = value('dps', damage?.dps || phys + ele);
  push('dps', total, !phys && !ele || total > Math.max(phys, ele) ? 'DPS' : undefined);
  push('pdps', phys, 'pDPS');
  push('edps', ele, 'eDPS');
  if (damage) push('aps', damage.aps, 'APS');
  push('crit', number('Critical Hit Chance', 'Critical Strike Chance'));
  push('reload_time', number('Reload Time'));
  for (const [id, name, label] of [['es', 'Energy Shield', 'ES'], ['ar', 'Armour', 'Armour'],
    ['ev', 'Evasion Rating', 'Evasion'], ['ward', 'Runic Ward', 'Ward']]) {
    push(id, value(id, number(name, label)), label);
  }
  push('block', number('Chance to Block', 'Block Chance', 'Block chance'));
  push('spirit', number('Spirit'), 'Spirit');
  push('quality', number('Quality', ...[...properties.keys()].filter(key => /^Quality \(.+\)$/.test(key))));
  if (item.identified === false && Number.isInteger(item.unidentifiedTier)) push('unidentified_tier', item.unidentifiedTier);
  push('gem_level', number('Level'));
  push('area_level', number('Area Level'));
  const tierFromName = Number((clean(item.baseType).match(/\(Tier (\d+)\)/i) ?? clean(item.typeLine).match(/\(Tier (\d+)\)/i))?.[1]);
  push('map_tier', number('Waystone Tier', 'Map Tier') || tierFromName);
  push('map_packsize', number('Monster Pack Size', 'Pack Size'));
  push('map_iir', number('Item Rarity'));
  push('map_iiq', number('Item Quantity'));
  push('map_bonus', number('Waystone Drop Chance'));
  push('map_gold', number('Gold Found'));
  push('map_magic_monsters', number('Monster Effectiveness', 'Magic Monsters'));
  push('map_rare_monsters', number('Monster Rarity', 'Rare Monsters'));
  if (properties.has('Revives Available')) values['p-map_revives'] = number('Revives Available');
  return { summary: summary.slice(0, 3), values };
}

function flagged(value: RecordValue | undefined, name: string) {
  return value?.[name] === true || (Array.isArray(value?.flags)
    ? value.flags.includes(name) : value?.flags?.[name] === true);
}

function isBloodmark(mod: RecordValue | undefined, affix = false) {
  return flagged(mod, 'bloodforged') || flagged(mod, 'bloodmark') || mod?.domain === 'bloodmark'
    || (affix && clean(mod?.name).toLowerCase() === 'of blood');
}

// Recent Trade responses attach affix metadata to each line. Older ones
// keep it in extended.mods, even when the displayed line is just a string.
function listingFlags(item: RecordValue, game: SearchRequest['game']) {
  const nonempty = (lines: unknown) => Array.isArray(lines) && lines.some(Boolean);
  const extended = item.extended?.mods;
  let fractured = flagged(item, 'fractured') || nonempty(item.fracturedMods) || nonempty(extended?.fractured);
  let desecrated = flagged(item, 'desecrated') || nonempty(item.desecratedMods) || nonempty(extended?.desecrated);
  let bloodforged = false;
  function inspect(mod: RecordValue, affix = false) {
    fractured ||= flagged(mod, 'fractured');
    desecrated ||= flagged(mod, 'desecrated');
    // Never classify by the item's name or flavour text.
    if (game === 'poe2') bloodforged ||= isBloodmark(mod, affix);
  }
  inspect(item);
  for (const group of ['explicit', 'fractured', 'desecrated']) {
    const lines = item[group + 'Mods'];
    if (Array.isArray(lines)) for (const line of lines.slice(0, 30)) {
      if (!line || typeof line !== 'object') continue;
      inspect(line);
      if (Array.isArray(line.mods)) for (const mod of line.mods.slice(0, 4)) if (mod) inspect(mod, true);
    }
    const mods = extended?.[group];
    if (Array.isArray(mods)) for (const mod of mods.slice(0, 30)) if (mod) inspect(mod, true);
  }
  return [item.corrupted && 'Corrupted', item.mirrored && 'Mirrored', item.sanctified && 'Sanctified',
    item.identified === false && 'Unidentified', item.split && 'Split', fractured && 'Fractured',
    bloodforged && 'Bloodforged', game === 'poe2' && desecrated && 'Desecrated',
    item.synthesised && 'Synthesised'].filter(Boolean) as string[];
}

// Trade uses both per-line objects and parallel metadata for older items.
// Keep the original source even when the listing lacks a stat identifier.
function modifierDetail(item: RecordValue, key: string, index: number, prefix: string, selected: Set<string>, game: SearchRequest['game']) {
  const line = item[key][index];
  const raw = clean(modText(line));
  const text = key === 'bondedMods' ? raw.replace(/^Bonded(?:\s*:\s*|$)/i, '') : raw;
  if (!text) return;
  const group = key.replace(/Mods$/, '');
  const hashes = item.extended?.hashes?.[group]?.[index];
  const lineHash = clean(line?.hash) || undefined;
  const id = line?.hash ?? hashes?.[0];
  const mods: RecordValue[] = Array.isArray(line?.mods) ? line.mods.slice(0, 4) : Array.isArray(hashes?.[1])
    ? hashes[1].slice(0, 4).map((i: number) => item.extended?.mods?.[group]?.[i]) : [];
  const tiers = mods.map(m => clean(m?.tier)).filter(Boolean);
  const has = (name: string) => flagged(line, name) || mods.some(m => flagged(m, name));
  const origin = prefix || ['fractured', 'crafted', 'desecrated', 'mutated'].find(has);
  // Display state is independent of the Trade source. Bloodmarks still
  // search as explicit stats, and a corruption implicit stays implicit.
  const states: string[] = [];
  if (has('corrupted')) states.push('Corrupted');
  if (prefix === 'Fractured' || has('fractured')) states.push('Fractured');
  if (game === 'poe2') {
    if (isBloodmark(line) || mods.some(m => isBloodmark(m, true))) states.push('Bloodforged');
    if (prefix === 'Desecrated' || has('desecrated')) states.push('Desecrated');
  }
  const label = origin ? origin[0].toUpperCase() + origin.slice(1) + ' · ' + text : text;
  const source = origin?.toLowerCase() ?? group;
  return { text: label, tiers, ...(states.length && { states }), matched: selected.has(id), statId: lineHash,
    source: /^(explicit|implicit|enchant|crafted|fractured|rune|desecrated|veiled|mutated|imbued)$/.test(source)
      ? source as ModSource : undefined };
}

// Older property templates use %0. Newer versions use {0}. Keep the raw
// name and values separate for calculating weapon and defence properties.
function propertyParts(prop: RecordValue, separator = '  ') {
  const key = clean(prop?.name);
  const parts: string[] = Array.isArray(prop?.values) ? prop.values.slice(0, 10)
    .map((v: unknown) => {
      const part = Array.isArray(v) ? v[0] : v;
      return Number.isFinite(part) ? String(part) : clean(part);
    }) : [];
  const value = parts.filter(Boolean).join(', ');
  let text = [key, value].filter(Boolean).join(separator);
  if (prop?.displayMode === 1) text = [value, key].filter(Boolean).join(' ');
  if (prop?.displayMode === 3) {
    const formatted = key.replace(/\{(\d+)\}|%(\d+)/g, (_, a, b) => parts[Number(a ?? b)] || '');
    if (formatted !== key) text = formatted.trim();
  }
  return { key, value, text };
}

function itemRuneArt(item: RecordValue, base: string, title: string) {
  const lines = Array.isArray(item.runeMods) ? item.runeMods.slice(0, 30) : [];
  if (!lines.length) return [];
  return listingRuneArt(base, title,
    Array.isArray(item.sockets) ? item.sockets.length : 0,
    Array.isArray(item.socketedItems) ? item.socketedItems.slice(0, 8).map((s: RecordValue) =>
      [s?.name, s?.baseType, s?.typeLine].map(clean).filter(Boolean)) : [],
    lines.map((m: unknown) => clean(modText(m))),
    ['implicitMods', 'explicitMods', 'enchantMods'].flatMap(group => Array.isArray(item[group])
      ? item[group].slice(0, 30).map((m: unknown) => clean(modText(m))) : []));
}

export function attachRuneArt(row: PriceListing, item: RecordValue, game: SearchRequest['game']) {
  if (game !== 'poe2' || !Array.isArray(item.runeMods) || !item.runeMods.length) return;
  const art = itemRuneArt(item, row.base, row.title);
  const lines = item.runeMods.slice(0, 30);
  let lineIndex = 0;
  for (const detail of row.details) {
    if (typeof detail === 'string' || detail.source !== 'rune') continue;
    while (lineIndex < lines.length && !clean(modText(lines[lineIndex]))) lineIndex++;
    detail.runeArt = art[lineIndex] ?? [];
    lineIndex++;
  }
}

export function itemRequiredLevel(item: RecordValue): number | undefined {
  if (!Array.isArray(item.requirements)) return undefined;
  let level: number | undefined;
  for (const req of item.requirements.slice(0, 10)) {
    const { key, value } = propertyParts(req, ' ');
    if (/^Level$/i.test(key) && /^\d+$/.test(value)) level = Number(value);
  }
  return level;
}

export function itemPropertyValues(item: RecordValue, needDamage = true): Record<string, number> {
  const properties = new Map<string, string>();
  if (Array.isArray(item.properties)) {
    for (const prop of item.properties.slice(0, 15)) {
      const { key, value } = propertyParts(prop);
      if (key && value) properties.set(key, value);
    }
  }
  return metrics(item, properties, needDamage).values;
}

export function listingRow(hit: RecordValue | null, selected = new Set<string>(), game: SearchRequest['game'] = 'poe1',
    options?: { runeArt?: boolean }): PriceListing | undefined {
  const item = hit?.item;
  const listing = hit?.listing;
  const price = listing?.price;
  if (!item || hit?.gone || !price || typeof price.amount !== 'number' || !(price.amount > 0) ||
      !Number.isFinite(price.amount) || !clean(price.currency)) return;
  const base = clean(item.baseType) || clean(item.typeLine);
  const title = clean(item.name) || clean(item.typeLine) || base;
  if (!title) return;
  const details: PriceListing['details'] = [];
  const properties = new Map<string, string>();
  const extra: Record<string, number> = {};
  if (Number.isInteger(item.ilvl) && item.ilvl > 0) {
    extra['p-ilvl'] = item.ilvl;
    details.push('Item level ' + item.ilvl);
  }
  const flags = listingFlags(item, game);
  details.push(...flags);
  const rarity = clean(item.rarity) || clean(item.frameTypeId) ||
    ['Normal', 'Magic', 'Rare', 'Unique', 'Gem', 'Currency', 'Divination Card', 'Quest', 'Prophecy', 'Foil', 'Foil'][item.frameType];
  let sockets: string | undefined;
  if (Array.isArray(item.sockets)) {
    const groups = new Map<number, number>();
    for (const socket of item.sockets) {
      if (Number.isInteger(socket?.group)) groups.set(socket.group, (groups.get(socket.group) ?? 0) + 1);
    }
    const links = Math.max(0, ...groups.values());
    if (game === 'poe2') extra[rarity === 'Gem' ? 'p-gem_sockets' : 'p-rune_sockets'] = item.sockets.length;
    else {
      extra['p-sockets'] = item.sockets.length;
      if (groups.size || !item.sockets.length) extra['p-links'] = links;
    }
    if (item.sockets.length) {
      sockets = 'Sockets ' + item.sockets.length + (game === 'poe1' && links >= 2 ? ' · ' + links + ' linked' : '');
      details.push(sockets);
    }
  }
  const requirements: string[] = [];
  if (Array.isArray(item.requirements)) {
    for (const req of item.requirements.slice(0, 10)) {
      const { key, value, text } = propertyParts(req, ' ');
      if (/^Level$/i.test(key) && /^\d+$/.test(value)) extra['p-lvl'] = Number(value);
      if (text) requirements.push(text);
    }
    if (requirements.length) details.push('Requires ' + requirements.join(' · '));
  }
  for (const group of ['properties', 'notableProperties', 'grantedSkills']) {
    if (!Array.isArray(item[group])) continue;
    for (const prop of item[group].slice(0, 15)) {
      const { key, value, text } = propertyParts(prop);
      if (key && value && group === 'properties') properties.set(key, value);
      if (text && text !== title && text !== base && !details.includes(text)) details.push(text);
    }
  }
  const wantRuneArt = options?.runeArt !== false;
  for (const [key, prefix] of [
    ['enchantMods', 'Enchant'], ['implicitMods', 'Implicit'], ['runeMods', 'Rune'],
    ['fracturedMods', 'Fractured'], ['explicitMods', ''], ['craftedMods', 'Crafted'],
    ['desecratedMods', 'Desecrated'], ['bondedMods', 'Bonded'], ['veiledMods', 'Veiled'],
    ['mutatedMods', 'Mutated'], ['imbuedMods', 'Imbued'], ['utilityMods', 'Utility'], ['scourgeMods', 'Scourge'], ['crucibleMods', 'Crucible']
  ]) {
    if (!Array.isArray(item[key])) continue;
    const isRune = key === 'runeMods' && game === 'poe2';
    const art = isRune && wantRuneArt && item[key].length ? itemRuneArt(item, base, title) : [];
    const group = key.replace(/Mods$/, '');
    const baseHashes = readGroupHashes(item.extended?.hashes?.[group]);
    for (let i = 0; i < Math.min(30, item[key].length); i++) {
      const detail = modifierDetail(item, key, i, isRune ? '' : prefix, selected, game);
      if (!detail) continue;
      const entry = isRune && wantRuneArt ? { ...detail, runeArt: art[i] ?? [] } : detail;
      if (!entry.statId) {
        const extraHashes = entry.source && entry.source !== group ? readGroupHashes(item.extended?.hashes?.[entry.source]) : [];
        const hashes = extraHashes.length ? [...baseHashes, ...extraHashes] : baseHashes;
        if (hashes.length) groupHashes.set(entry, hashes);
      }
      details.push(entry);
    }
  }
  const listedAt = Date.parse(listing.indexed);
  const stats = metrics(item, properties);
  Object.assign(stats.values, extra);
  return {
    kind: 'listing', listingId: clean(hit?.id) || undefined, title, base, details, ...stats, rarity, flags, sockets, requirements,
    price: { amount: price.amount, currency: clean(price.currency) },
    listedAt: Number.isFinite(listedAt) ? listedAt : undefined,
    seller: clean(listing.account?.name) || undefined,
    stock: Number.isInteger(item.stackSize) && item.stackSize > 1 ? item.stackSize : undefined
  };
}

class MarketError extends Error {}
class SignInRequired extends MarketError {}
const manual = 'Open on Trade to run this search in your browser.';
// Search IDs may encode the entire query. Listing IDs remain short.
const searchIdPattern = /^[a-zA-Z0-9_-][a-zA-Z0-9_+/-]{0,8191}={0,2}$/;
const listingIdPattern = /^[a-zA-Z0-9_-]{1,128}$/;
const maxAge = 60_000;

// Trade reports totals, not individual request times. Keep the newest known
// requests that still fit the reported total, reserving one for a success.
// First-seen usage (including other clients) gets a full window from receipt.
function estimateExpiries(rule: TradeLimit, previous: TradeLimits['windows'][number], now: number, success: boolean) {
  const old = previous.rules.find(r => r.rule === rule.rule && r.seconds === rule.seconds && r.limit === rule.limit);
  if (!old?.used || !rule.used || previous.observedAt > now) return;
  const duration = rule.seconds * 1000;
  const prior = old.expiries ?? [[previous.observedAt + duration, old.used]];
  const expiries: NonNullable<TradeLimit['expiries']> = [];
  let remaining = rule.used;
  const reserve = success ? 1 : 0;
  for (let i = prior.length - 1; i >= 0 && remaining > reserve; i--) {
    const [at, count] = prior[i];
    if (at <= now) break;
    const kept = Math.min(count, remaining - reserve);
    expiries.push([at, kept]);
    remaining -= kept;
  }
  if (!expiries.length) return;
  expiries.reverse();
  if (remaining) expiries.push([now + duration, remaining]);
  rule.expiries = expiries;
}

// One request from the visible panel fetches at most one page of offers.
// Budgets survive window changes and are shared by manual and auto-search.
export class PriceMarket {
  private cache = new Map<string, Cached>();
  /** Search ids created only for Live, so a repeated Add to Live sends nothing. */
  private liveIds = new Map<string, { id: string; at: number }>();
  /** Travel by listing id. Only signed-in searches receive tokens. */
  private offers = new Map<string, TravelOffer>();
  private readyAt = { search: 0, fetch: 0 };
  // Keep the short guard for in-flight requests and missing headers separate
  // from actual restrictions. A successful response can release only the guard.
  private unconfirmedAt = { search: 0, fetch: 0 };
  private paceAt = { search: 0, fetch: 0 };
  private active?: AbortController;
  private pending?: NonNullable<TradeLimits['pending']> & Pick<SearchRequest, 'game' | 'signedInMode'>;
  // Keep the last server observations separate from cached listing pages.
  private observations = new Map<Endpoint, TradeLimits['windows'][number] & Pick<SearchRequest, 'game' | 'signedInMode'>>();
  onLimitsChanged?: () => void;

  tradeLimits(game: SearchRequest['game'], signedInMode: boolean): TradeLimits {
    const windows: TradeLimits['windows'] = [];
    for (const endpoint of ['search', 'fetch'] as const) {
      const entry = this.observations.get(endpoint);
      if (entry && entry.game === game && entry.signedInMode === signedInMode) {
        windows.push({ endpoint, observedAt: entry.observedAt, rules: entry.rules });
      }
    }
    const snapshot: TradeLimits = { windows, readyAt: this.nextSearchAt(), autoAt: this.nextSearchAt(true) };
    if (this.pending?.game === game && this.pending.signedInMode === signedInMode) {
      const { endpoint, startedAt } = this.pending;
      snapshot.pending = { endpoint, startedAt };
    }
    return snapshot;
  }

  constructor(private transport: Transport, private now: () => number = Date.now) {}

  cancel() {
    this.active?.abort();
    this.active = undefined;
    this.clearPending();
  }

  private clearPending() {
    if (!this.pending) return;
    this.pending = undefined;
    this.onLimitsChanged?.();
  }

  clearSession() {
    this.cancel();
    this.cache.clear();
    this.liveIds.clear();
    this.offers.clear();
    this.observations.clear();
    this.onLimitsChanged?.();
  }

  nextSearchAt(automatic = false) {
    return Math.max(this.readyAt.search, this.readyAt.fetch,
      this.unconfirmedAt.search, this.unconfirmedAt.fetch,
      automatic ? this.paceAt.search : 0, automatic ? this.paceAt.fetch : 0);
  }

  /**
   * Shared with Live searches so a 429 in either tool backs off both. A 429
   * sets both waits; using up only the search allowance leaves lookups free.
   */
  fetchBlockedUntil() {
    return this.readyAt.fetch;
  }

  blockFetchUntil(untilMs: number) {
    if (untilMs > this.readyAt.fetch) {
      this.readyAt.fetch = untilMs;
      this.onLimitsChanged?.();
    }
  }

  travelOffer(listingId: string) { return this.offers.get(listingId); }

  private noteTravel(row: PriceListing, token: unknown, request: SearchRequest, searchId: string) {
    if (!row.listingId) return;
    this.offers.delete(row.listingId);
    if (!request.signedInMode || typeof token !== 'string' || !token) return;
    const { whisper, page } = tradeUrls(request);
    this.offers.set(row.listingId, { game: request.game, token, url: whisper, referer: page + encodeURIComponent(searchId) });
    if (this.offers.size > 200) this.offers.delete(this.offers.keys().next().value!);
    row.travel = true;
  }

  private cached(request: SearchRequest) {
    const record = this.cache.get(JSON.stringify(request));
    return record && this.now() - record.result.checkedAt < maxAge ? record : undefined;
  }

  browserUrl(request: SearchRequest) {
    const urls = tradeUrls(request);
    const id = this.cached(request)?.id;
    return id ? urls.results + encodeURIComponent(id) : urls.open;
  }

  private updateLimits(endpoint: Endpoint, headers: Headers, status: number, request: SearchRequest, signal: AbortSignal) {
    const rules: TradeLimit[] = [];
    let autoDelay = 0;
    const now = this.now();
    const retry = headers.get('retry-after');
    if (retry || status === 429) {
      const until = retry && /^\d+$/.test(retry) ? now + Number(retry) * 1000 : Date.parse(retry ?? '');
      const gate = until > now ? until : now + 60_000;
      this.readyAt.search = Math.max(gate, this.readyAt.search);
      this.readyAt.fetch = Math.max(gate, this.readyAt.fetch);
    }
    for (const rule of (headers.get('x-rate-limit-rules') || 'ip,account').split(',')) {
      const key = 'x-rate-limit-' + rule.trim().toLowerCase();
      if (!/^x-rate-limit-[a-z0-9-]+$/.test(key)) continue;
      const limits = headers.get(key)?.split(',') ?? [];
      const states = headers.get(key + '-state')?.split(',').map(s => s.split(':').map(Number)) ?? [];
      for (const limit of limits) {
        const [count, window] = limit.split(':').map(Number);
        const state = states.find(s => s[1] === window);
        if (!state || !Number.isFinite(count) || !Number.isFinite(window) || count <= 0 || window <= 0) continue;
        const [used, , penalty] = state;
        if (!Number.isFinite(used) || used < 0) continue;
        rules.push({ rule: rule.trim().toLowerCase(), seconds: window, used, limit: count });
        if (used >= count || penalty > 0) {
          const delay = penalty > 0 ? penalty : window;
          this.readyAt[endpoint] = Math.max(this.readyAt[endpoint], now + delay * 1000);
        } else if (used >= count * 0.75 && count - used <= 2) {
          // Leave room for manual searches and the rest of an active batch.
          // A long window with hundreds of requests left is not a per-call delay.
          // This is a local estimate, never a server cooldown. Bound long
          // windows by two average request intervals without issuing probes.
          const cap = Math.max(30_000, Math.ceil(window * 2000 / count));
          autoDelay = Math.max(autoDelay, Math.min(cap, Math.ceil(window * 1000 / (count - used + 1))));
        }
      }
    }
    // Late penalties still apply. Only the current response can release a
    // pending guard or replace the previous estimate of available capacity.
    if (rules.length && !signal.aborted) {
      if (!retry && ((status >= 200 && status < 300) || status === 400 || status === 422)) {
        this.unconfirmedAt[endpoint] = 0;
        this.paceAt[endpoint] = autoDelay ? now + autoDelay : 0;
      }
      const { game, signedInMode } = request;
      const previous = this.observations.get(endpoint);
      if (previous?.game === game && previous.signedInMode === signedInMode) {
        for (const rule of rules) estimateExpiries(rule, previous, now, status >= 200 && status < 300);
      }
      this.observations.set(endpoint, { endpoint, game, signedInMode, observedAt: now, rules });
    }
    this.onLimitsChanged?.();
  }

  private async send(endpoint: Endpoint, url: string, request: SearchRequest, signal: AbortSignal) {
    signal.throwIfAborted();
    if (this.readyAt[endpoint] > this.now()) throw new MarketError('Trade is cooling down.');
    // Keep rapid changes from becoming a burst even before headers arrive.
    const startedAt = this.now();
    this.pending = { endpoint, startedAt, game: request.game, signedInMode: request.signedInMode };
    this.unconfirmedAt[endpoint] = startedAt + 1500;
    this.onLimitsChanged?.();
    const post = endpoint === 'search';
    const response = await this.transport(url, {
      signal, method: post ? 'POST' : 'GET', redirect: 'error', cache: 'no-store',
      headers: { Accept: 'application/json', ...(post && { 'Content-Type': 'application/json' }) },
      credentials: request.signedInMode ? 'include' : 'omit',
      ...(post && { body: JSON.stringify(request.body) })
    }, request.signedInMode);
    this.updateLimits(endpoint, response.headers, response.status, request, signal);
    signal.throwIfAborted();
    if (!response.ok || !response.headers.get('content-type')?.toLowerCase().includes('application/json')) {
      await response.body?.cancel().catch(() => {});
      if (response.status === 429) throw new MarketError('Trade has limited searches. Wait for the cooldown.');
      if (response.status === 400 || response.status === 422) throw new MarketError('Trade rejected these filters. Try fewer filters. ' + manual);
      if (response.status === 401 || response.status === 403) throw new SignInRequired('Trade requires sign-in or browser verification. ' + manual);
      throw new MarketError('Trade is unavailable in the panel. ' + manual);
    }
    const data = await response.json() as RecordValue;
    signal.throwIfAborted();
    if (data?.error || !Array.isArray(data?.result)) throw new MarketError('Unexpected trade response. ' + manual);
    return data;
  }

  /**
   * A trade search id for this request, for saving it as a live search: the
   * id of a search already run, or one search request (no listing fetch).
   */
  async searchId(request: SearchRequest, requireIdle = false): Promise<{ id: string } | { message: string; retryAt?: number; loginRequired?: boolean }> {
    const key = JSON.stringify(request);
    const liveEntry = this.liveIds.get(key);
    if (liveEntry && this.now() - liveEntry.at >= maxAge) this.liveIds.delete(key);
    const cached = this.cached(request)?.id ?? this.liveIds.get(key)?.id;
    if (cached) return { id: cached };
    if (requireIdle && this.active) return { message: 'Price Check is busy. Save again in a moment.' };
    const available = this.nextSearchAt(false);
    if (available > this.now()) return { message: 'Trade is cooling down.', retryAt: available };
    this.cancel();
    const controller = this.active = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12_000);
    try {
      const search = await this.send('search', tradeUrls(request).search, request, controller.signal);
      const id = typeof search.id === 'string' && searchIdPattern.test(search.id) ? search.id : undefined;
      if (!id) throw new MarketError('Trade did not return a search. ' + manual);
      if (this.liveIds.size >= 50) this.liveIds.delete(this.liveIds.keys().next().value!);
      this.liveIds.set(key, { id, at: this.now() });
      return { id };
    } catch (error) {
      const ready = this.nextSearchAt();
      return {
        message: error instanceof MarketError ? error.message : controller.signal.aborted ? 'Stopped.' : 'Could not connect to Trade.',
        ...(error instanceof SignInRequired && request.signedInMode && { loginRequired: true }),
        ...(ready > this.now() && { retryAt: ready })
      };
    } finally {
      clearTimeout(timeout);
      if (this.active === controller) {
        this.active = undefined;
        this.clearPending();
      }
    }
  }

  async search(request: SearchRequest, automatic = false): Promise<PriceResponse> {
    const previous = this.cached(request);
    if (previous) return { ...previous.result, cached: true, readyAt: this.nextSearchAt(true), manualAt: this.nextSearchAt(false) };
    const available = this.nextSearchAt(automatic);
    if (available > this.now()) return {
      rows: [], total: 0, checkedAt: this.now(), inexact: false, message: 'Trade is cooling down.',
      retryAt: available, manualAt: this.nextSearchAt(false), deferred: true
    };
    this.cancel();
    const controller = this.active = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12_000);
    const urls = tradeUrls(request);
    try {
      if (this.readyAt.fetch > this.now()) throw new MarketError('Trade is cooling down.');
      const search = await this.send('search', urls.search, request, controller.signal);
      const id = typeof search.id === 'string' && searchIdPattern.test(search.id) ? search.id : undefined;
      const ids: string[] = search.result.slice(0, 10);
      if (!id && (ids.length || search.total !== 0)) throw new MarketError('Unexpected search response. ' + manual);
      if (ids.some(v => typeof v !== 'string' || !listingIdPattern.test(v))) throw new MarketError('Unexpected listing IDs. ' + manual);
      const rows: PriceListing[] = [];
      if (id && ids.length) {
        const page = await this.send('fetch', urls.fetch + ids.join(',') + '?query=' + encodeURIComponent(id), request, controller.signal);
        const selected = new Set(request.body.query.stats.flatMap(g => g.filters.map(f => f.id)));
        for (const entry of page.result.slice(0, 10)) {
          const row = listingRow(entry, selected, request.game);
          if (!row) continue;
          this.noteTravel(row, entry.listing.hideout_token, request, id);
          rows.push(row);
        }
      }
      controller.signal.throwIfAborted();
      const total = Number.isSafeInteger(search.total) && search.total >= 0 ? search.total : ids.length;
      // Only an exact search whose entire ID set survived the fetch can
      // establish that no other currency has listings beyond this page.
      const received = new Set(rows.map(row => row.listingId));
      const complete = !search.inexact && search.total === ids.length && search.result.length === ids.length &&
        received.size === ids.length && rows.length === ids.length && ids.every(id => received.has(id));
      const result = { rows, total, complete, inexact: !!search.inexact, checkedAt: this.now() };
      for (const [key, cached] of this.cache) {
        if (this.now() - cached.result.checkedAt >= maxAge || this.cache.size >= 12) this.cache.delete(key);
      }
      this.cache.set(JSON.stringify(request), { id, result });
      return { ...result, readyAt: this.nextSearchAt(true), manualAt: this.nextSearchAt(false) };
    } catch (error) {
      const ready = this.nextSearchAt();
      const message = error instanceof MarketError ? error.message : controller.signal.aborted
        ? 'Search stopped. ' + manual : 'Could not connect to Trade. ' + manual;
      return { rows: [], total: 0, checkedAt: this.now(), inexact: false, message,
        loginRequired: error instanceof SignInRequired && request.signedInMode,
        retryAt: ready > this.now() ? ready : undefined };
    } finally {
      clearTimeout(timeout);
      if (this.active === controller) {
        this.active = undefined;
        this.clearPending();
      }
    }
  }
}
