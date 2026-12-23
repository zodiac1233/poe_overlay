// Runs saved live searches: at most MAX_RUNNING at once, one shared lookup at a
// time, with a 1-slot per-search buffer so close listings across searches are
// not silently lost while keeping expired tokens from piling up. Nothing here
// acts in the game; Travel is a separate call that only a user click reaches.
import { MAX_RUNNING, type SavedLiveSearch } from '../../shared/liveSearch.js';
import type { LiveRow } from './liveMessages.js';
import { LiveSession, realClock, type Clock, type Connect, type LiveState, type PauseReason } from './liveSession.js';

export interface LiveFetchResult { rows: LiveRow[]; tokens: Map<string, string>; }

export interface LiveServiceOptions {
  /** Opens the live connection for a search. */
  connect: (search: SavedLiveSearch) => Connect;
  /** Looks up listings for a result token or a comma list of ids. */
  fetch: (search: SavedLiveSearch, part: string) => Promise<LiveFetchResult>;
  /** False when the shared trade budget should be left for Price Check. */
  canFetch?: () => boolean;
  clock?: Clock;
  /** Minimum gap between lookups across all searches. */
  fetchInterval?: number;
  /** Maximum age for a buffered result before it is dropped as stale. */
  pendingTtlMs?: number;
  maxPerMinute?: number;
  reconnectDelays?: readonly number[];
  stableMs?: number;
  historySize?: number;
  onChange?: (event: LiveEvent) => void;
}

export type LiveEvent =
  | { type: 'state'; searchId: string; state: LiveState; reason?: PauseReason; attempt?: number }
  | { type: 'rows'; searchId: string; rows: LiveRow[]; totalResults: number }
  | { type: 'skipped'; searchId: string; reason: 'replaced' | 'stale' | 'budget' }
  | { type: 'fetch-failed'; searchId: string; error: string }
  | { type: 'signin' };

interface Entry {
  search: SavedLiveSearch;
  session: LiveSession;
  history: LiveRow[];
  seen: Set<string>;
  pending?: { part: string; at: number };
}

export interface LiveSnapshot {
  id: string;
  state: LiveState;
  reason?: PauseReason;
  results: number;
  startedAt?: number;
  history: LiveRow[];
}

export class LiveService {
  private entries = new Map<string, Entry>();
  /** listingId -> (searchId -> hideout token), so deleting one search keeps another's token. */
  private tokens = new Map<string, Map<string, string>>();
  private fetching = false;
  private nextFetchAt = 0;
  private drainTimer?: unknown;
  private readonly clock: Clock;
  private readonly interval: number;
  private readonly pendingTtlMs: number;
  private readonly historySize: number;

  constructor(private readonly options: LiveServiceOptions) {
    this.clock = options.clock ?? realClock;
    this.interval = options.fetchInterval ?? 1_500;
    this.pendingTtlMs = options.pendingTtlMs ?? 8_000;
    this.historySize = options.historySize ?? 100;
  }

  get runningCount() {
    let count = 0;
    for (const entry of this.entries.values()) if (entry.session.running) count++;
    return count;
  }

  start(search: SavedLiveSearch): { ok: true } | { ok: false; reason: 'limit' } {
    const existing = this.entries.get(search.id);
    if (existing?.session.running) return { ok: true };
    if (this.runningCount >= MAX_RUNNING) return { ok: false, reason: 'limit' };
    const entry = existing ?? this.create(search);
    entry.search = search;
    entry.pending = undefined;
    entry.session.start();
    return { ok: true };
  }

  stop(id: string) {
    const entry = this.entries.get(id);
    if (!entry) return;
    entry.pending = undefined;
    entry.session.stop();
  }

  stopAll() {
    this.clearDrain();
    for (const entry of this.entries.values()) {
      entry.pending = undefined;
      entry.session.stop();
    }
  }

  pauseAll(paused: boolean) {
    for (const entry of this.entries.values()) {
      if (paused) {
        entry.pending = undefined;
        entry.session.pause('user');
      } else {
        entry.session.resume();
      }
    }
  }

  resume(id: string) {
    this.entries.get(id)?.session.resume();
  }

  /** Stops all running searches after a lookup/session sign-in rejection. */
  failSignin(searchId?: string) {
    this.clearDrain();
    for (const entry of this.entries.values()) entry.pending = undefined;
    const target = searchId ? this.entries.get(searchId) : undefined;
    if (target) {
      target.session.failSignin();
    } else {
      this.stopAll();
      this.emit({ type: 'signin' });
    }
  }

  /** Forget a deleted search entirely. */
  remove(id: string) {
    const entry = this.entries.get(id);
    if (!entry) return;
    entry.pending = undefined;
    entry.session.stop();
    this.entries.delete(id);
    for (const [listing, bySearch] of this.tokens) {
      bySearch.delete(id);
      if (!bySearch.size) this.tokens.delete(listing);
    }
  }

  snapshot(): LiveSnapshot[] {
    return [...this.entries.values()].map(({ search, session, history }) => ({
      id: search.id, state: session.state, ...(session.pauseReason && { reason: session.pauseReason }),
      results: session.results, ...(session.startedAt && { startedAt: session.startedAt }), history: [...history]
    }));
  }

  /** The hideout token for a listing, for the Travel click only. */
  travelToken(listingId: string): { token: string; search: SavedLiveSearch } | undefined {
    const bySearch = this.tokens.get(listingId);
    if (!bySearch) return undefined;
    let latest: { token: string; search: SavedLiveSearch } | undefined;
    for (const [searchId, token] of bySearch) {
      const search = this.entries.get(searchId)?.search;
      if (search) latest = { token, search };
    }
    return latest;
  }

  private emit(event: LiveEvent) { this.options.onChange?.(event); }

  private clearDrain() {
    if (this.drainTimer !== undefined) this.clock.clearTimeout(this.drainTimer);
    this.drainTimer = undefined;
  }

  private create(search: SavedLiveSearch): Entry {
    const entry: Entry = {
      search, history: [], seen: new Set(),
      session: new LiveSession({
        connect: handlers => this.options.connect(entry.search)(handlers),
        clock: this.clock,
        maxPerMinute: this.options.maxPerMinute,
        reconnectDelays: this.options.reconnectDelays,
        stableMs: this.options.stableMs,
        onState: (state, detail) => {
          if (state !== 'live') entry.pending = undefined;
          this.emit({ type: 'state', searchId: search.id, state, ...detail });
          // A refused session means the sign-in is gone: stop everything at once
          // so nothing keeps retrying with it.
          if (state === 'signin') { this.stopOthers(search.id); this.emit({ type: 'signin' }); }
        },
        onResult: message => this.result(entry, message.kind === 'result' ? message.token : message.ids.slice(0, 10).join(','))
      })
    };
    this.entries.set(search.id, entry);
    return entry;
  }

  /** Keep Travel tokens only for rows still shown somewhere. */
  private pruneTokens() {
    if (this.tokens.size <= this.historySize * Math.max(1, this.entries.size)) return;
    const shown = new Set<string>();
    for (const entry of this.entries.values()) for (const row of entry.history) shown.add(row.id);
    for (const id of this.tokens.keys()) if (!shown.has(id)) this.tokens.delete(id);
  }

  private stopOthers(id: string) {
    for (const entry of this.entries.values()) {
      if (entry.search.id !== id && entry.session.running) {
        entry.pending = undefined;
        entry.session.stop();
      }
    }
  }

  private result(entry: Entry, part: string) {
    const now = this.clock.now();
    if (this.options.canFetch && !this.options.canFetch()) {
      this.emit({ type: 'skipped', searchId: entry.search.id, reason: 'budget' });
      return;
    }
    if (entry.pending) this.emit({ type: 'skipped', searchId: entry.search.id, reason: 'replaced' });
    entry.pending = { part, at: now };
    this.drain();
  }

  private scheduleDrain(delayMs: number) {
    if (this.drainTimer !== undefined) return;
    this.drainTimer = this.clock.setTimeout(() => {
      this.drainTimer = undefined;
      this.drain();
    }, Math.max(1, delayMs));
  }

  private drain() {
    if (this.fetching) return;
    const now = this.clock.now();
    // Drop expired pending tokens first.
    let nextEntry: Entry | undefined;
    for (const entry of this.entries.values()) {
      if (!entry.pending) continue;
      if (now - entry.pending.at > this.pendingTtlMs) {
        entry.pending = undefined;
        this.emit({ type: 'skipped', searchId: entry.search.id, reason: 'stale' });
        continue;
      }
      if (!nextEntry || entry.pending.at < nextEntry.pending!.at) nextEntry = entry;
    }
    if (!nextEntry?.pending) return;
    if (now < this.nextFetchAt) {
      this.scheduleDrain(this.nextFetchAt - now);
      return;
    }
    if (this.options.canFetch && !this.options.canFetch()) {
      nextEntry.pending = undefined;
      this.emit({ type: 'skipped', searchId: nextEntry.search.id, reason: 'budget' });
      this.drain();
      return;
    }
    const entry = nextEntry;
    const pending = entry.pending;
    if (!pending) return;
    const { part } = pending;
    entry.pending = undefined;
    this.fetching = true;
    this.nextFetchAt = now + this.interval;
    void this.options.fetch(entry.search, part).then(({ rows, tokens }) => {
      if (this.entries.get(entry.search.id) !== entry) return;
      const fresh = rows.filter(row => !entry.seen.has(row.id));
      for (const row of fresh) {
        entry.seen.add(row.id);
        const token = tokens.get(row.id);
        if (token) {
          let bySearch = this.tokens.get(row.id);
          if (!bySearch) { bySearch = new Map(); this.tokens.set(row.id, bySearch); }
          bySearch.set(entry.search.id, token);
        }
      }
      if (entry.seen.size > 2_000) entry.seen = new Set([...entry.seen].slice(-1_000));
      if (!fresh.length) return;
      entry.history = [...fresh, ...entry.history].slice(0, this.historySize);
      this.pruneTokens();
      this.emit({ type: 'rows', searchId: entry.search.id, rows: fresh, totalResults: entry.session.results });
    }).catch(error => {
      this.emit({ type: 'fetch-failed', searchId: entry.search.id, error: error instanceof Error ? error.message : String(error) });
    }).finally(() => {
      this.fetching = false;
      this.drain();
    });
  }
}
