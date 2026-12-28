// Runs saved live searches: at most MAX_RUNNING at once, one shared lookup at a
// time, with a short per-search buffer so a burst of listings is not lost while
// expired tokens never pile up. Nothing here
// acts in the game; Travel is a separate call that only a user click reaches.
import { MAX_RUNNING, type SavedLiveSearch } from '../../shared/liveSearch.js';
import { listingKey, type LiveRow } from './liveMessages.js';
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
  /** Results held per search while another lookup runs. */
  maxPending?: number;
  /** Maximum age for a buffered result before it is dropped as stale. */
  pendingTtlMs?: number;
  maxPerMinute?: number;
  historySize?: number;
  onChange?: (event: LiveEvent) => void;
}

export type LiveEvent =
  | { type: 'state'; searchId: string; state: LiveState; reason?: PauseReason }
  | { type: 'match'; searchId: string; totalResults: number; at: number }
  | { type: 'rows'; searchId: string; rows: LiveRow[]; totalResults: number }
  | { type: 'skipped'; searchId: string; reason: 'replaced' | 'stale' | 'budget' }
  | { type: 'fetch-failed'; searchId: string; error: string }
  | { type: 'signin' };

interface Entry {
  search: SavedLiveSearch;
  session: LiveSession;
  lastMatchAt?: number;
  history: LiveRow[];
  /** Listing id -> its price and list time, so a repriced listing counts as new. */
  seen: Map<string, string>;
  pending: Array<{ part: string; at: number }>;
  /** Results the site announced this run that were never looked up. */
  skipped: number;
}

export interface LiveSnapshot {
  id: string;
  state: LiveState;
  reason?: PauseReason;
  results: number;
  lastMatchAt?: number;
  skipped: number;
  /** False when no connection opened since the start. */
  opened: boolean;
  /** True when Trade never answered the last connection attempt. */
  noAnswer: boolean;
  retryAt?: number;
  startedAt?: number;
  history: LiveRow[];
}

export class LiveService {
  private entries = new Map<string, Entry>();
  /** listingId -> (searchId -> hideout token), so deleting one search keeps another's token. */
  private tokens = new Map<string, Map<string, string>>();
  private fetching = false;
  private nextFetchAt = 0;
  private blockedUntil = 0;
  private drainTimer?: unknown;
  private readonly clock: Clock;
  private readonly interval: number;
  private readonly pendingTtlMs: number;
  private readonly maxPending: number;
  private readonly historySize: number;

  constructor(private readonly options: LiveServiceOptions) {
    this.clock = options.clock ?? realClock;
    this.interval = options.fetchInterval ?? 1_500;
    this.pendingTtlMs = options.pendingTtlMs ?? 8_000;
    this.maxPending = options.maxPending ?? 4;
    this.historySize = options.historySize ?? 100;
  }

  get runningCount() {
    let count = 0;
    for (const entry of this.entries.values()) if (entry.session.running) count++;
    return count;
  }

  get startBlockedUntil() { return this.blockedUntil > this.clock.now() ? this.blockedUntil : 0; }

  /** A server cooldown on opening sockets does not close healthy searches. */
  blockStartsUntil(until: number) {
    if (!Number.isFinite(until) || until <= Math.max(this.clock.now(), this.blockedUntil)) return;
    this.blockedUntil = until;
    for (const { session } of this.entries.values()) {
      if (session.retryAt !== undefined) session.stop('disconnected');
    }
  }

  start(search: SavedLiveSearch): { ok: true } | { ok: false; reason: 'limit' | 'cooldown' } {
    const existing = this.entries.get(search.id);
    if (existing?.session.running) return { ok: true };
    if (this.startBlockedUntil) return { ok: false, reason: 'cooldown' };
    if (this.runningCount >= MAX_RUNNING) return { ok: false, reason: 'limit' };
    const entry = existing ?? this.create(search);
    entry.search = search;
    entry.pending = [];
    entry.skipped = 0;
    entry.lastMatchAt = undefined;
    entry.session.start();
    return { ok: true };
  }

  stop(id: string) {
    const entry = this.entries.get(id);
    if (!entry) return;
    entry.pending = [];
    entry.session.stop();
  }

  stopAll() {
    this.clearDrain();
    for (const entry of this.entries.values()) {
      entry.pending = [];
      entry.session.stop();
    }
  }

  /** Signing in may come from another window. Leave new starts to Retry. */
  clearSignin() {
    for (const { session } of this.entries.values()) {
      if (session.state === 'signin') session.stop('disconnected');
    }
  }

  pauseAll(paused: boolean) {
    for (const entry of this.entries.values()) {
      if (paused) {
        entry.pending = [];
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
  failSignin(searchId: string) {
    // The search may have been stopped while its lookup was on the way.
    const target = this.entries.get(searchId)?.session.running ? this.entries.get(searchId)!
      : [...this.entries.values()].find(entry => entry.session.running);
    if (!target) return;
    this.clearDrain();
    target.session.failSignin();
  }

  /** Forget a deleted search entirely. */
  remove(id: string) {
    const entry = this.entries.get(id);
    if (!entry) return;
    entry.pending = [];
    entry.session.stop();
    this.entries.delete(id);
    for (const [listing, bySearch] of this.tokens) {
      bySearch.delete(id);
      if (!bySearch.size) this.tokens.delete(listing);
    }
  }

  snapshot(): LiveSnapshot[] {
    return [...this.entries.values()].map(({ search, session, history, skipped, lastMatchAt }) => ({
      lastMatchAt,
      id: search.id, state: session.state, ...(session.pauseReason && { reason: session.pauseReason }),
      ...(session.retryAt !== undefined && { retryAt: session.retryAt }),
      results: session.results, skipped, opened: session.opened, noAnswer: session.noAnswer, ...(session.startedAt && { startedAt: session.startedAt }), history: [...history]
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
      search, history: [], seen: new Map(), pending: [], skipped: 0,
      session: new LiveSession({
        connect: handlers => this.options.connect(entry.search)(handlers),
        clock: this.clock,
        maxPerMinute: this.options.maxPerMinute,
        startsBlocked: () => !!this.startBlockedUntil,
        onState: (state, detail) => {
          if (state !== 'live') entry.pending = [];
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
        entry.pending = [];
        entry.session.stop(entry.session.state === 'paused' ? 'stopped' : 'disconnected');
      }
    }
  }

  private result(entry: Entry, part: string) {
    // Count notifications before lookup. A quiet feed, a skipped lookup and
    // a failed lookup can all leave the result list empty for different reasons.
    entry.lastMatchAt = this.clock.now();
    this.emit({ type: 'match', searchId: entry.search.id, totalResults: entry.session.results, at: entry.lastMatchAt });
    if (this.options.canFetch && !this.options.canFetch()) { this.skip(entry, 'budget'); return; }
    if (entry.pending.length >= this.maxPending) { entry.pending.shift(); this.skip(entry, 'replaced'); }
    entry.pending.push({ part, at: this.clock.now() });
    this.drain();
  }

  private skip(entry: Entry, reason: 'replaced' | 'stale' | 'budget') {
    entry.skipped++;
    this.emit({ type: 'skipped', searchId: entry.search.id, reason });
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
    // Drop expired tokens first, then take the oldest one waiting.
    let entry: Entry | undefined;
    for (const candidate of this.entries.values()) {
      while (candidate.pending.length && now - candidate.pending[0].at > this.pendingTtlMs) {
        candidate.pending.shift();
        this.skip(candidate, 'stale');
      }
      if (candidate.pending.length && (!entry || candidate.pending[0].at < entry.pending[0].at)) entry = candidate;
    }
    if (!entry) return;
    if (now < this.nextFetchAt) {
      this.scheduleDrain(this.nextFetchAt - now);
      return;
    }
    if (this.options.canFetch && !this.options.canFetch()) {
      for (const waiting of this.entries.values()) {
        for (let left = waiting.pending.splice(0).length; left > 0; left--) this.skip(waiting, 'budget');
      }
      return;
    }
    const from = entry;
    const { part } = from.pending.shift()!;
    this.fetching = true;
    this.nextFetchAt = now + this.interval;
    void this.options.fetch(from.search, part).then(({ rows, tokens }) => {
      // Deleted, stopped or paused while this lookup was on the way.
      if (this.entries.get(from.search.id) !== from || !from.session.running || from.session.state === 'paused') return;
      for (const row of rows) {
        const token = tokens.get(row.id);
        if (!token) continue;
        let bySearch = this.tokens.get(row.id);
        if (!bySearch) { bySearch = new Map(); this.tokens.set(row.id, bySearch); }
        // Tokens expire, so Travel uses the last one received: keep it last.
        bySearch.delete(from.search.id);
        bySearch.set(from.search.id, token);
      }
      const fresh = rows.filter(row => from.seen.get(row.id) !== listingKey(row));
      for (const row of fresh) { from.seen.delete(row.id); from.seen.set(row.id, listingKey(row)); }
      if (from.seen.size > 2_000) from.seen = new Map([...from.seen].slice(-1_000));
      if (!fresh.length) return;
      const ids = new Set(fresh.map(row => row.id));
      from.history = [...fresh, ...from.history.filter(row => !ids.has(row.id))].slice(0, this.historySize);
      this.pruneTokens();
      this.emit({ type: 'rows', searchId: from.search.id, rows: fresh, totalResults: from.session.results });
    }).catch(error => {
      if (!from.session.running) return;
      this.emit({ type: 'fetch-failed', searchId: from.search.id, error: error instanceof Error ? error.message : String(error) });
    }).finally(() => {
      this.fetching = false;
      this.drain();
    });
  }
}
