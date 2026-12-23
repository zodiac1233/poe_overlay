// Main-process side of the Live tab: saved searches in settings, the running
// service, lookups and Travel. Travel is only ever sent from a click in the
// overlay or an in-game card; nothing here sends it on its own.
import { randomUUID } from 'node:crypto';
import { BrowserWindow, ipcMain, session, shell } from 'electron';
import { addSaved, cardSettings, cleanName, MAX_RUNNING, savedLiveSearches, type LiveCardSettings, type LiveGame, type SavedLiveSearch } from '../../shared/liveSearch.js';
import { POE1_LEAGUE_ENDED, POE2_LEAGUE_ENDED } from '../../shared/leagueStatus.js';
import { isEndedPoe1League } from '../../shared/poe1Leagues.js';
import { isEndedPoe2League } from '../../shared/poe2Leagues.js';
import { CardDeck, type CardTravel } from './liveCards.js';
import { LiveCardsWindow } from './liveCardsWindow.js';
import { liveRows, lookupWaitSeconds, parseRetryAfterSeconds, travelProtocol } from './liveMessages.js';
import { LiveService, type LiveEvent } from './liveService.js';
import { realClock, type Clock, type Connect } from './liveSession.js';
import { liveUserAgent, readSessionCookie, socketConnect } from './liveTransport.js';
import { parseTradeTarget, tradeOriginFor, tradeWsOriginFor } from './liveTarget.js';

export interface LiveSettingsStore {
  get(): unknown;
  set(value: SavedLiveSearch[]): void;
}

export interface SharedRateGate {
  blockedUntil(): number;
  blockUntil(ms: number): void;
}

export interface LiveCardsHost {
  update(view: import('./liveCards.js').DeckView): void;
  refresh(): void;
  place(): void;
  destroy(): void;
}

export interface LiveFeatureOptions {
  store: LiveSettingsStore;
  /** In-game card settings. */
  cardStore: { get(): unknown; set(value: LiveCardSettings): void };
  /** Show the overlay on the Live tab. */
  openLive: () => void;
  /** Opens the pathofexile.com sign-in window. */
  login?: () => Promise<unknown>;
  /** Shared rate-limit gate with Price Check's PriceMarket. */
  sharedGate?: SharedRateGate;
  game: () => LiveGame;
  overlay: () => BrowserWindow | null | undefined;
  /** Optional scrubbed diagnostic hook for test builds (no cookies or token signatures). */
  onTravelResponse?: (info: { game: LiveGame; url: string; status: number; headers: Record<string, string>; body: string }) => void;
  /** Optional seams for unit tests (never needed in production). */
  connect?: (search: SavedLiveSearch) => Connect;
  fetch?: (url: string, init: RequestInit & { headers: Record<string, string> }, referer: string) => Promise<Response>;
  hasSession?: () => Promise<boolean>;
  cardsWindow?: LiveCardsHost;
  clock?: Clock;
  fetchInterval?: number;
}

export type TravelResult =
  | { kind: 'sent' }
  /** The site warned (item in demand). A second click may confirm. */
  | { kind: 'confirm'; message: string }
  | { kind: 'error'; status?: number; message: string };

const FETCH_TIMEOUT_MS = 12_000;
const MAX_TRAVEL_STATES = 500;
const encLeague = (league: string) => encodeURIComponent(league);

export function searchPage(search: Pick<SavedLiveSearch, 'game' | 'league' | 'searchId'>): string {
  const origin = tradeOriginFor(search.game);
  return search.game === 'poe2'
    ? `${origin}/trade/search/poe2/${encLeague(search.league)}/${search.searchId}`
    : `${origin}/trade/search/${encLeague(search.league)}/${search.searchId}`;
}

export function liveSocketUrl(search: Pick<SavedLiveSearch, 'game' | 'league' | 'searchId'>): string {
  const wsOrigin = tradeWsOriginFor(search.game);
  // pathofexile2.com (PoE 2) and www.pathofexile.com (PoE 1) both expose /api/trade/.
  return search.game === 'poe2'
    ? `${wsOrigin}/api/trade/live/poe2/${encLeague(search.league)}/${search.searchId}`
    : `${wsOrigin}/api/trade/live/${encLeague(search.league)}/${search.searchId}`;
}

function isLeagueEnded(game: LiveGame, league: string): boolean {
  if (/^(standard|hardcore)$/i.test(league.trim())) return false;
  if (game === 'poe1') return POE1_LEAGUE_ENDED || isEndedPoe1League(league);
  return POE2_LEAGUE_ENDED || isEndedPoe2League(league);
}

/** Same request shape as the site's own script, sent from the search page, with timeout and no redirects. */
async function defaultTradeFetch(url: string, init: RequestInit & { headers: Record<string, string> }, referer: string) {
  const origin = new URL(url).origin;
  const send = async (withReferer: boolean) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      return await session.defaultSession.fetch(url, {
        ...init,
        signal: controller.signal,
        redirect: 'error',
        credentials: 'include',
        referrer: referer,
        headers: {
          ...init.headers,
          'User-Agent': liveUserAgent(),
          'X-Requested-With': 'XMLHttpRequest',
          ...(init.method === 'POST' && { Origin: origin }),
          ...(withReferer && { Referer: referer })
        }
      } as any);
    } finally {
      clearTimeout(timeout);
    }
  };
  try {
    return await send(true);
  } catch (error) {
    // Only a rejected header is safe to retry: nothing was sent.
    if (!/header|referer/i.test(String(error))) throw error;
    return send(false);
  }
}

export class LiveFeature {
  private readonly service: LiveService;
  private readonly clock: Clock;
  private readonly tradeFetch: NonNullable<LiveFeatureOptions['fetch']>;
  private readonly checkSession: () => Promise<boolean>;
  /** No lookups before this time (after rate limits or a 429). */
  private gateUntil = 0;
  /** Travel state per listing id, kept in main so double-click guards work even without cards. */
  private travelStates = new Map<string, CardTravel>();
  /** Listings showing "Travel anyway?": the site's warning and the revert timer. */
  private confirming = new Map<string, { warning: unknown; timer: unknown }>();
  private readonly deck: CardDeck;
  private readonly cards: LiveCardsHost;

  constructor(private readonly options: LiveFeatureOptions) {
    this.clock = options.clock ?? realClock;
    this.tradeFetch = options.fetch ?? defaultTradeFetch;
    this.checkSession = options.hasSession ?? (async () => !!(await readSessionCookie(tradeOriginFor(this.options.game()))));
    this.cards = options.cardsWindow ?? new LiveCardsWindow({
      travel: (id, confirm) => void this.travelClick(id, confirm),
      dismiss: id => this.dismissCard(id),
      pointer: over => this.deck.hold(over),
      pauseAll: paused => this.pauseAll(paused),
      openLive: () => this.options.openLive(),
      status: () => this.cardStatus(),
      corner: () => this.cardSettings().corner
    });
    this.deck = new CardDeck(view => this.cards.update(view), this.clock);
    this.service = new LiveService({
      connect: options.connect ?? (search => socketConnect(liveSocketUrl(search))),
      fetch: (search, part) => this.lookup(search, part),
      canFetch: () => this.clock.now() >= Math.max(this.gateUntil, this.options.sharedGate?.blockedUntil() ?? 0),
      clock: this.clock,
      ...(options.fetchInterval !== undefined && { fetchInterval: options.fetchInterval }),
      onChange: event => this.forward(event)
    });
  }

  private all(): SavedLiveSearch[] { return savedLiveSearches(this.options.store.get()); }
  private mine(): SavedLiveSearch[] { const game = this.options.game(); return this.all().filter(s => s.game === game); }
  private find(id: unknown) { return typeof id === 'string' ? this.all().find(s => s.id === id) : undefined; }
  private save(list: SavedLiveSearch[]) { this.options.store.set(list); this.push(); }
  private replace(search: SavedLiveSearch) { this.save(this.all().map(s => s.id === search.id ? search : s)); }

  private send(channel: string, payload: unknown) {
    const overlay = this.options.overlay();
    if (overlay && !overlay.isDestroyed()) overlay.webContents.send(channel, payload);
  }

  private forward(event: LiveEvent) {
    this.send('live:event', event);
    if (event.type === 'rows') {
      const settings = this.cardSettings();
      const search = this.find(event.searchId);
      if (settings.enabled && search?.cards) this.deck.add(search.id, search.name, event.rows, settings.seconds);
    } else if (event.type === 'state' || event.type === 'signin') {
      this.cards.refresh();
    }
  }

  private blockLookupsFor(seconds: number, shareWithPriceCheck = false) {
    if (!(seconds > 0)) return;
    const until = this.clock.now() + seconds * 1000;
    this.gateUntil = Math.max(this.gateUntil, until);
    if (shareWithPriceCheck) this.options.sharedGate?.blockUntil(until);
  }

  /** Called after the user signs in or out via XileHUD's login window. */
  onSessionChanged(loggedIn: boolean) {
    if (!loggedIn) this.service.stopAll();
    this.cards.refresh();
    this.push();
  }

  async openLogin() {
    if (!this.options.login) return { ok: false, message: 'Sign-in is unavailable.' };
    try {
      await this.options.login();
      this.push();
      return { ok: true };
    } catch {
      return { ok: false, message: 'Could not open the sign-in window.' };
    }
  }

  cardSettings(): LiveCardSettings { return cardSettings(this.options.cardStore.get()); }

  setCardSettings(patch: unknown) {
    const next = cardSettings({ ...this.cardSettings(), ...(patch && typeof patch === 'object' ? patch : {}) });
    this.options.cardStore.set(next);
    if (!next.enabled) this.deck.clear();
    this.cards.place();
    this.cards.refresh();
    this.push();
  }

  setSearchCards(id: unknown, on: unknown) {
    const search = this.find(id);
    if (!search) return;
    this.replace({ ...search, cards: on === true });
    if (on !== true) this.deck.removeSearch(search.id);
  }

  private dismissCard(id: string) {
    this.clearConfirming(id, true);
    this.deck.dismiss(id);
  }

  private clearConfirming(listingId: string, resetState = false) {
    const pending = this.confirming.get(listingId);
    if (!pending) return;
    this.clock.clearTimeout(pending.timer);
    this.confirming.delete(listingId);
    if (resetState) this.setTravelState(listingId, 'idle');
  }

  private clearAllConfirming(exceptId?: string, resetState = false) {
    for (const id of [...this.confirming.keys()]) {
      if (id !== exceptId) this.clearConfirming(id, resetState);
    }
  }

  private cardStatus() {
    const running = this.service.snapshot().filter(r => r.state === 'connecting' || r.state === 'live' || r.state === 'paused');
    return { running: running.length, paused: running.length > 0 && running.every(r => r.state === 'paused') };
  }

  pauseAll(paused: boolean) {
    this.service.pauseAll(paused);
    this.cards.refresh();
    this.push();
  }

  /**
   * One Travel click, from the Live tab or a card. Both views show the same
   * state for the listing. Never repeated or confirmed on its own.
   */
  async travelClick(listingId: unknown, confirm?: unknown): Promise<TravelResult> {
    if (typeof listingId !== 'string') return { kind: 'error', message: 'Unknown listing.' };
    const currentState = this.travelStates.get(listingId) ?? this.deck.card(listingId)?.travel;
    if (currentState === 'sent') return { kind: 'sent' };
    if (currentState === 'sending') return { kind: 'error', message: 'Already sending.' };
    // Any other Travel click reverts another listing's pending warning.
    this.clearAllConfirming(listingId, true);
    // A confirm is only the second click on a warning still showing.
    const pending = this.confirming.get(listingId);
    if (confirm === true && !pending) return { kind: 'error', message: 'The warning expired. Click Travel again.' };
    if (pending) this.clearConfirming(listingId);
    this.setTravelState(listingId, 'sending');
    const { result, warning } = await this.request(listingId, confirm === true ? pending!.warning : undefined);
    if (result.kind === 'confirm') {
      // Back to plain Travel after 10 seconds, as on the site. Never confirmed for the player.
      const timer = this.clock.setTimeout(() => {
        if (this.confirming.get(listingId)?.timer !== timer) return;
        this.confirming.delete(listingId);
        this.setTravelState(listingId, 'idle');
      }, 10_000);
      this.confirming.set(listingId, { warning, timer });
      this.setTravelState(listingId, { confirm: result.message });
    } else {
      this.setTravelState(listingId, result.kind === 'sent' ? 'sent' : { error: result.message });
    }
    return result;
  }

  private setTravelState(listingId: string, state: CardTravel) {
    if (this.travelStates.size >= MAX_TRAVEL_STATES && !this.travelStates.has(listingId)) {
      this.travelStates.delete(this.travelStates.keys().next().value!);
    }
    this.travelStates.set(listingId, state);
    this.deck.setTravel(listingId, state);
    this.send('live:event', { type: 'travel', listingId, state });
  }
  private push() { void this.state().then(state => this.send('live:state', state)); }

  async state() {
    return {
      game: this.options.game(),
      saved: this.mine(),
      running: this.service.snapshot(),
      maxRunning: MAX_RUNNING,
      cards: this.cardSettings(),
      signedIn: await this.checkSession()
    };
  }

  private async lookup(search: SavedLiveSearch, part: string) {
    const url = `${tradeOriginFor(search.game)}/api/trade/fetch/${part}?query=${search.searchId}`;
    let res: Response;
    try {
      res = await this.tradeFetch(url, { cache: 'no-store', headers: { Accept: 'application/json' } }, searchPage(search));
    } catch (error) {
      const msg = error instanceof Error && error.name === 'AbortError'
        ? 'The trade site took too long to answer.'
        : error instanceof Error ? error.message : String(error);
      throw new Error(msg);
    }
    const retrySeconds = parseRetryAfterSeconds(res.headers.get('retry-after'), this.clock.now());
    let seconds = lookupWaitSeconds(name => res.headers.get(name));
    if (res.status === 429 || retrySeconds !== undefined) {
      seconds = Math.max(seconds, retrySeconds ?? 60);
    }
    this.blockLookupsFor(seconds, res.status === 429 || retrySeconds !== undefined);
    if (res.status === 401 || res.status === 403) {
      this.service.failSignin(search.id);
      throw new Error('Sign in to pathofexile.com again.');
    }
    if (res.status === 429) throw new Error('The trade site asked to slow down.');
    if (res.status === 404) throw new Error('This search expired or returned no listing (404).');
    if (!res.ok) throw new Error(`The trade site answered ${res.status}.`);
    const contentType = res.headers.get('content-type') ?? '';
    if (contentType && !contentType.toLowerCase().includes('application/json')) {
      const shortType = contentType.split(';', 1)[0].trim();
      throw new Error(`The trade site returned ${shortType} (${res.status}) instead of JSON.`);
    }
    let json: unknown;
    try {
      json = await res.json();
    } catch {
      throw new Error('The trade site returned unreadable data.');
    }
    return liveRows(json);
  }

  addLink(link: unknown, name: unknown): { ok: true; search: SavedLiveSearch; duplicate: boolean } | { ok: false; message: string } {
    const target = typeof link === 'string' ? parseTradeTarget(link) : undefined;
    if (!target) return { ok: false, message: 'That is not a trade search link.' };
    if (target.game !== this.options.game()) return { ok: false, message: `That link is for ${target.game === 'poe2' ? 'PoE 2' : 'PoE 1'}. Switch XileHUD to that game first.` };
    return this.add({ game: target.game, league: target.league, searchId: target.searchId, name: cleanName(name, `Search ${target.searchId}`), cards: true, sound: false, source: 'link' });
  }

  add(entry: Omit<SavedLiveSearch, 'id' | 'createdAt'>) {
    try {
      const result = addSaved(this.all(), entry, randomUUID);
      if (!result.duplicate) this.save(result.list);
      return { ok: true as const, search: result.search, duplicate: result.duplicate };
    } catch (error) {
      return { ok: false as const, message: error instanceof Error ? error.message : String(error) };
    }
  }

  async start(id: unknown) {
    const search = this.find(id);
    if (!search || search.game !== this.options.game()) return { ok: false, message: 'Search not found.' };
    if (isLeagueEnded(search.game, search.league)) {
      return { ok: false, message: `The league "${search.league}" has ended.` };
    }
    if (!(await this.checkSession())) {
      const host = search.game === 'poe2' ? 'pathofexile2.com' : 'pathofexile.com';
      return { ok: false, message: `Sign in to ${host} in XileHUD first.` };
    }
    // Re-read after await so concurrent renames or deletions are respected.
    const latest = this.find(id);
    if (!latest || latest.game !== this.options.game()) return { ok: false, message: 'Search not found.' };
    const result = this.service.start(latest);
    if (!result.ok) return { ok: false, message: `At most ${MAX_RUNNING} searches can run at once.` };
    this.replace({ ...latest, lastRunAt: new Date(this.clock.now()).toISOString() });
    return { ok: true };
  }

  stop(id: unknown) { if (typeof id === 'string') this.service.stop(id); this.push(); }
  stopAll() { this.service.stopAll(); this.push(); }
  resume(id: unknown) { if (typeof id === 'string') this.service.resume(id); }

  rename(id: unknown, name: unknown) {
    const search = this.find(id);
    if (search) this.replace({ ...search, name: cleanName(name, search.name) });
  }

  remove(id: unknown) {
    const search = this.find(id);
    if (!search) return;
    // Cancel pending confirm timers for listings that no other search holds.
    const snap = this.service.snapshot().find(r => r.id === search.id);
    this.service.remove(search.id);
    if (snap) {
      for (const row of snap.history) {
        if (!this.service.travelToken(row.id)) this.clearConfirming(row.id, true);
      }
    }
    this.deck.removeSearch(search.id);
    this.save(this.all().filter(s => s.id !== search.id));
  }

  openSite(id: unknown) {
    const search = this.find(id);
    if (search) void shell.openExternal(searchPage(search));
  }

  /**
   * One request. With a warning, it is the confirm the site itself sends.
   * The raw warning stays in main (it may hold tokens); only text leaves.
   */
  private async request(listingId: unknown, warning?: unknown): Promise<{ result: TravelResult; warning?: unknown }> {
    const wrap = (result: TravelResult, raw?: unknown) => ({ result, ...(raw !== undefined && { warning: raw }) });
    const entry = typeof listingId === 'string' ? this.service.travelToken(listingId) : undefined;
    if (!entry) return wrap({ kind: 'error', message: 'This listing can no longer be traveled to from here.' });
    let body = JSON.stringify({ token: entry.token });
    if (warning !== undefined) {
      const confirmBody = travelProtocol.confirmBody(entry.token, warning);
      if (!confirmBody) return wrap({ kind: 'error', message: 'Confirming is not available in this build. Use Travel on the trade site for this listing.' });
      body = confirmBody;
    }
    try {
      const origin = tradeOriginFor(entry.search.game);
      const whisperUrl = `${origin}/api/trade/whisper`;
      const res = await this.tradeFetch(whisperUrl, {
        method: 'POST', cache: 'no-store', body,
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' }
      }, searchPage(entry.search));
      const retrySeconds = parseRetryAfterSeconds(res.headers.get('retry-after'), this.clock.now());
      if (res.status === 429 || retrySeconds !== undefined) {
        this.blockLookupsFor(retrySeconds ?? 60, true);
      }
      const text = await res.text();
      if (this.options.onTravelResponse) {
        const headers: Record<string, string> = {};
        res.headers.forEach((value, key) => { headers[key] = value; });
        this.options.onTravelResponse({ game: entry.search.game, url: whisperUrl, status: res.status, headers, body: text });
      }
      let json: any;
      try { json = JSON.parse(text); } catch { /* not JSON */ }
      const message = warning === undefined ? travelProtocol.warning(res.status, json) : undefined;
      if (message) return wrap({ kind: 'confirm', message }, json);
      // Require an actual JSON response before reporting success, so redirects
      // to an HTML login or Cloudflare page never falsely show "Travel sent".
      if (res.ok && json && typeof json === 'object' && json.success !== false && !json.error) {
        return wrap({ kind: 'sent' });
      }
      if (res.status === 401 || res.status === 403) {
        return wrap({ kind: 'error', status: res.status, message: String(json?.error?.message || 'Sign in to pathofexile.com again.').slice(0, 300) });
      }
      const cleanError = typeof json?.error?.message === 'string' && json.error.message.trim()
        ? json.error.message.trim().slice(0, 300)
        : !json
          ? `The trade site returned an unexpected response (${res.status}). Sign in again if needed.`
          : `The site answered ${res.status}.`;
      return wrap({ kind: 'error', status: res.status, message: cleanError });
    } catch (error) {
      const message = error instanceof Error && error.name === 'AbortError'
        ? 'Travel timed out waiting for the trade site.'
        : error instanceof Error ? error.message : String(error);
      return wrap({ kind: 'error', message });
    }
  }

  shutdown() {
    this.clearAllConfirming();
    this.travelStates.clear();
    this.service.stopAll();
    this.deck.clear();
    this.cards.destroy();
  }

  register() {
    const fromOverlay = (event: Electron.IpcMainInvokeEvent) => {
      const overlay = this.options.overlay();
      return !!overlay && !overlay.isDestroyed() && event.sender === overlay.webContents;
    };
    const handle = (channel: string, fn: (...args: any[]) => unknown) =>
      ipcMain.handle(channel, (event, ...args) => fromOverlay(event) ? fn(...args) : undefined);
    handle('live:state', () => this.state());
    handle('live:add-link', (link, name) => this.addLink(link, name));
    handle('live:start', id => this.start(id));
    handle('live:stop', id => this.stop(id));
    handle('live:stop-all', () => this.stopAll());
    handle('live:resume', id => this.resume(id));
    handle('live:rename', (id, name) => this.rename(id, name));
    handle('live:remove', id => this.remove(id));
    handle('live:open-site', id => this.openSite(id));
    handle('live:travel', (listingId, confirm) => this.travelClick(listingId, confirm));
    handle('live:pause-all', paused => this.pauseAll(paused === true));
    handle('live:set-card-settings', patch => this.setCardSettings(patch));
    handle('live:set-search-cards', (id, on) => this.setSearchCards(id, on));
    handle('live:login', () => this.openLogin());
  }
}
