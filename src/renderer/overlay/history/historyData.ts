/**
 * History Data Management
 * Core state, types, and data utilities
 */

import { saleKey, type HistorySale as HistoryEntryRaw } from '../../../shared/historySales';
export type { HistoryEntryRaw };
import { normalizeCurrency } from '../utils';
import type { GroupedHistoryEntry } from './historyGrouping';

export type Price = { amount?: number; currency?: string } | undefined;

export interface HistoryStore {
  unreadable?: boolean;
  entries: HistoryEntryRaw[];
  totals: Record<string, number>;
  lastSync: number;
  lastFetchAt?: number;
  /** Keys of sales the player deleted, so a sync does not bring them back. */
  deleted?: string[];
  endedLeague?: string; // Name of the league that ended (from 410 response)
}

export interface HistoryState {
  items: HistoryEntryRaw[];
  groupedItems: GroupedHistoryEntry[]; // Grouped version (collapsed)
  displayItems: any[]; // Expanded version for rendering (includes expanded groups)
  selectedIndex: number; // Index in displayItems array
  selectedOriginalIndex: number; // Corresponding index in original items array
  league: string;
  leagueSource: 'auto' | 'manual';
  leagueExplicitlySet: boolean; // true if user has explicitly selected a league (prevents auto-fetch on first load)
  store: HistoryStore;
  filters: { 
    min: number; 
    max: number; 
    cur: string; 
    category: string; 
    search: string; 
    rarity: string; 
    timeframe: string 
  };
  sort: string;
  lastRefreshAt: number;
  rateLimitUntil: number;
  globalMinInterval?: number;
  remoteLastFetchAt?: number;
  lastResponseStatus?: number; // HTTP status code from last fetch attempt (200, 429, 401, etc.)
}

/**
 * Global history state
 * NOTE: league field is initialized to empty string and will be set by initializeHistoryLeagueState()
 * This prevents using the wrong default if overlay version mode hasn't been set yet.
 */
export const historyState: HistoryState = {
  items: [],
  groupedItems: [], // Will be populated when items are filtered/sorted
  displayItems: [], // Expanded version for display
  selectedIndex: 0,
  selectedOriginalIndex: 0, // Will track the actual index in items array
  league: '', // Will be set by initializeHistoryLeagueState() based on stored preference or overlay version
  leagueSource: 'auto',
  leagueExplicitlySet: false, // Will be set to true when user selects league in Settings or after first successful fetch
  store: { entries: [], totals: {}, lastSync: 0, lastFetchAt: 0 },
  filters: { min: 0, max: 0, cur: "", category: "", search: "", rarity: "", timeframe: "all" },
  sort: "newest",
  lastRefreshAt: 0,
  rateLimitUntil: 0,
  // Minimum interval between remote fetches (default 15 minutes unless server enforces higher/lower)
  globalMinInterval: 900_000,
  remoteLastFetchAt: 0,
  lastResponseStatus: undefined, // Will be set after first fetch attempt
};

export { canonicalTs } from '../../../shared/historyTimestamp';

/**
 * Generate unique key for a history entry
 */
export function keyForRow(r: HistoryEntryRaw): string {
  const t = (r as any).time || (r as any).listedAt || (r as any).date || "";
  const item = (r as any).item || ((r as any).data && (r as any).data.item) || r;
  const name = item?.name || item?.typeLine || item?.baseType || "";
  return `${name}##${t}`;
}

const pendingDeletes = new WeakMap<HistoryStore, Promise<boolean>>();

export function pendingHistoryDelete(store: HistoryStore) {
  return pendingDeletes.get(store);
}

export async function saveHistory(store: HistoryStore, league: string): Promise<boolean> {
  try {
    const result = await (window as any).electronAPI?.historySave?.(store, league);
    return result?.ok === true && (!result.league || result.league === league);
  } catch {
    return false;
  }
}

// Commit a deletion to the visible store only after the replacement succeeded.
export function deleteHistoryEntry(idx: number): Promise<boolean> {
  const { store, league, items } = historyState;
  const entry = items[idx];
  const index = store.entries.indexOf(entry);
  if (!entry || index < 0 || pendingDeletes.has(store)) return Promise.resolve(false);

  const next = { ...store, entries: store.entries.slice(), totals: { ...store.totals }, lastSync: Date.now() };
  next.entries.splice(index, 1);
  const key = saleKey(entry);
  if (key) next.deleted = [...(store.deleted ?? []), key].slice(-2_000);
  const price = entry.price ?? entry;
  if (price.currency && price.amount) {
    const id = normalizeCurrency(price.currency);
    next.totals[id] = Math.max(0, (next.totals[id] || 0) - price.amount);
  }
  const saved = saveHistory(next, league).then(ok => {
    if (ok) Object.assign(store, next);
    return ok;
  }).finally(() => pendingDeletes.delete(store));
  pendingDeletes.set(store, saved);
  return saved;
}

/**
 * Initialize history from local storage
 */
export async function initHistoryFromLocal(
  onLoaded: () => void
): Promise<HistoryStore | undefined> {
  console.log('[HistoryData] initHistoryFromLocal - loading history for league:', historyState.league);
  const league = historyState.league;
  const loadingStore = historyState.store;
  let saved;
  try {
    saved = await (window as any).electronAPI?.historyLoad?.(league);
  } catch {
    saved = null;
  }
  if (league !== historyState.league || historyState.store !== loadingStore || (saved?.league && saved.league !== league)) return;
  if (!saved || saved.error || !Array.isArray(saved.entries)) {
    loadingStore.unreadable = true;
    const list = document.getElementById('historyList');
    if (list) list.textContent = 'Could not read saved history. Restore the league file and reload XileHUD. Your file is unchanged.';
    return;
  }
  const lastSync = Number(saved.lastSync) || 0;
  const lastFetchAt = Number(saved.lastFetchAt || lastSync) || 0;
  const endedLeague = typeof saved.endedLeague === 'string' ? saved.endedLeague : undefined;
  const deleted = Array.isArray(saved.deleted) ? saved.deleted : undefined;
  const loaded = { entries: saved.entries, totals: {}, lastSync, lastFetchAt, endedLeague, deleted };
  historyState.store = loaded;
  historyState.lastRefreshAt = lastFetchAt;
  historyState.remoteLastFetchAt = lastFetchAt;
  try {
    onLoaded();
    return loaded;
  } catch (error) {
    console.warn('[HistoryData] Failed to render saved history', error);
  }
}
