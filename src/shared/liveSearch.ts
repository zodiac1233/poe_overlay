// Saved live searches. Stored per game in settings; any number can be saved,
// at most MAX_RUNNING run at once.
export type LiveGame = 'poe1' | 'poe2';
// Accept both short Trade search ids (alphanumeric/-/_) and PoE 2 base64url query ids,
// while rejecting path separators, query strings, whitespace, or traversal segments.
const SEARCH_ID = /^[A-Za-z0-9_-]{1,8192}={0,2}$/;

export interface SavedLiveSearch {
  /** Ours, stable across renames. */
  id: string;
  game: LiveGame;
  league: string;
  /** The trade site's search id. */
  searchId: string;
  name: string;
  /** Kept so an expired search id can be recreated with one search request. */
  query?: unknown;
  cards: boolean;
  sound: boolean;
  source: 'price-check' | 'link';
  /** UTC ISO times. */
  createdAt: string;
  lastRunAt?: string;
}

export const MAX_RUNNING = 4;
/** The trade site's search ids are short and alphanumeric. */
export const isLiveSearchId = (id: unknown): id is string => typeof id === 'string' && SEARCH_ID.test(id);
/** Reject empty, path-traversal or control-char league names. */
export function isLiveLeague(league: unknown): league is string {
  if (typeof league !== 'string') return false;
  const trimmed = league.trim();
  return trimmed.length > 0 && trimmed.length <= 120 && trimmed !== '.' && trimmed !== '..' && !/[\r\n\0\/\\]/.test(trimmed);
}
export const MAX_SAVED = 500;
const MAX_NAME = 80;

const isTime = (value: unknown): value is string => typeof value === 'string' && !Number.isNaN(Date.parse(value));

export function liveSearchKey(search: Pick<SavedLiveSearch, 'game' | 'league' | 'searchId'>): string {
  return `${search.game}|${search.league}|${search.searchId}`;
}

export function cleanName(name: unknown, fallback: string): string {
  const text = typeof name === 'string' ? name.replace(/\s+/g, ' ').trim() : '';
  return (text || fallback).slice(0, MAX_NAME);
}

/** Reads stored searches, dropping anything malformed or duplicated. */
export function savedLiveSearches(raw: unknown, game?: LiveGame): SavedLiveSearch[] {
  const out: SavedLiveSearch[] = [];
  const keys = new Set<string>();
  const ids = new Set<string>();
  for (const entry of Array.isArray(raw) ? raw : []) {
    if (!entry || typeof entry !== 'object') continue;
    const e = entry as Record<string, unknown>;
    if (e.game !== 'poe1' && e.game !== 'poe2') continue;
    if (game && e.game !== game) continue;
    if (typeof e.id !== 'string' || !e.id || ids.has(e.id)) continue;
    if (!isLiveLeague(e.league)) continue;
    if (!isLiveSearchId(e.searchId)) continue;
    const search: SavedLiveSearch = {
      id: e.id, game: e.game, league: e.league.trim(), searchId: e.searchId,
      name: cleanName(e.name, `Search ${e.searchId}`),
      ...(e.query !== undefined && { query: e.query }),
      cards: e.cards !== false,
      sound: e.sound === true,
      source: e.source === 'price-check' ? 'price-check' : 'link',
      createdAt: isTime(e.createdAt) ? e.createdAt : new Date(0).toISOString(),
      ...(isTime(e.lastRunAt) && { lastRunAt: e.lastRunAt })
    };
    const key = liveSearchKey(search);
    if (keys.has(key)) continue;
    keys.add(key); ids.add(search.id);
    out.push(search);
    if (out.length >= MAX_SAVED) break;
  }
  return out;
}

/** Most recently run first, then newest saved. */
export function sortSaved(list: readonly SavedLiveSearch[]): SavedLiveSearch[] {
  const time = (s: SavedLiveSearch) => Math.max(Date.parse(s.lastRunAt ?? '') || 0, Date.parse(s.createdAt) || 0);
  return [...list].sort((a, b) => time(b) - time(a));
}

/** Plain name filter, ignoring case and extra spaces. */
export function filterSaved(list: readonly SavedLiveSearch[], text: string): SavedLiveSearch[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...list];
  return list.filter(search => { const name = search.name.toLowerCase(); return words.every(word => name.includes(word)); });
}

/**
 * Adds a search unless the same game, league and search id is already saved.
 * A duplicate returns the existing entry. Its name and settings stay the same,
 * but an entry saved from a bare link gains the filters it was missing.
 */
export function addSaved(list: readonly SavedLiveSearch[], entry: Omit<SavedLiveSearch, 'id' | 'createdAt'>, makeId: () => string, now = new Date()):
  { list: SavedLiveSearch[]; search: SavedLiveSearch; duplicate: boolean } {
  if (!isLiveLeague(entry.league)) throw new Error('Invalid league name.');
  if (!isLiveSearchId(entry.searchId)) throw new Error('Trade search id cannot be watched live.');
  const cleanEntry = { ...entry, league: entry.league.trim() };
  const existing = list.find(search => liveSearchKey(search) === liveSearchKey(cleanEntry));
  if (existing) {
    if (existing.query !== undefined || entry.query === undefined) return { list: [...list], search: existing, duplicate: true };
    const search: SavedLiveSearch = { ...existing, query: entry.query, source: entry.source };
    return { list: list.map(s => s === existing ? search : s), search, duplicate: true };
  }
  if (list.length >= MAX_SAVED) throw new Error(`At most ${MAX_SAVED} saved searches.`);
  const search: SavedLiveSearch = { ...cleanEntry, name: cleanName(cleanEntry.name, `Search ${cleanEntry.searchId}`), id: makeId(), createdAt: now.toISOString() };
  return { list: [search, ...list], search, duplicate: false };
}

/**
 * A short name for a search saved from Price Check: uniques by name, other
 * items by base plus their first two chosen filters, with the chosen bound
 * in place of "#" (for example "Expert Dualstring Bow · +4 Projectile Skills").
 */
export function liveSearchName(item: { name: string; base: string; rarity: string; itemClass?: string },
  filters: Array<{ label: string; min?: number; max?: number }>): string {
  const unique = /^(unique|relic)$/i.test(item.rarity);
  const head = (unique ? item.name : item.base) || item.base || item.name || item.itemClass || 'Item';
  if (unique) return cleanName(head, 'Item');
  const short = filters.slice(0, 2).map(({ label, min, max }) => {
    const bound = min ?? max;
    // Copied items carry their own roll where the template has "#".
    const amount = /#|\d+(?:\.\d+)?(?: to \d+(?:\.\d+)?)?/;
    let text = label.replace(/\s+/g, ' ').trim();
    if (bound === undefined) text = text.replace(/[+-]?#%?/g, '').trim();
    else if (amount.test(text)) text = text.replace(amount, String(bound)).replace(/#/g, '');
    else text = `${text.replace(/ %$/, '')} ${bound}${/ %$/.test(text) ? '%' : ''}${min === undefined ? '' : '+'}`;
    text = text.replace(/\b(to Level of|to|of|all|the|increased)\b ?/gi, '').replace(/\s+/g, ' ').trim();
    return text.length > 30 ? text.slice(0, 29).trimEnd() + '…' : text;
  }).filter(Boolean);
  return cleanName([head, ...short].join(' · '), 'Item');
}

// ---------- In-game cards ----------

export type CardCorner = 'top-right' | 'top-left' | 'bottom-right' | 'bottom-left';
export const CARD_CORNERS: readonly CardCorner[] = ['top-right', 'top-left', 'bottom-right', 'bottom-left'];
/** How long a card stays. 0 keeps it until dismissed or used. */
export const CARD_SECONDS: readonly number[] = [15, 30, 60, 0];

export interface LiveCardSettings {
  /** The global In-game cards switch in the Live tab. */
  enabled: boolean;
  corner: CardCorner;
  seconds: number;
}

export const DEFAULT_CARD_SETTINGS: LiveCardSettings = { enabled: false, corner: 'top-right', seconds: 30 };

export function cardSettings(raw: unknown): LiveCardSettings {
  const value = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  return {
    enabled: typeof value.enabled === 'boolean' ? value.enabled : DEFAULT_CARD_SETTINGS.enabled,
    corner: CARD_CORNERS.includes(value.corner as CardCorner) ? value.corner as CardCorner : DEFAULT_CARD_SETTINGS.corner,
    seconds: CARD_SECONDS.includes(value.seconds as number) ? value.seconds as number : DEFAULT_CARD_SETTINGS.seconds
  };
}

export const cornerLabel = (corner: CardCorner) => ({ 'top-right': 'Top right', 'top-left': 'Top left', 'bottom-right': 'Bottom right', 'bottom-left': 'Bottom left' })[corner];
export const secondsLabel = (seconds: number) => seconds ? `${seconds}s` : 'Until used';

export interface LiveBounds { min?: number; max?: number }
export interface LiveFilters {
  rarity?: string;
  status: string;
  currency: string;
  price: LiveBounds;
  ranges: (LiveBounds & { label: string; enabled: boolean; presence: boolean })[];
}
export interface LiveEdit {
  original: string;
  name: string;
  link?: string;
  filters?: LiveFilters;
}
