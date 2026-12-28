import { app, BrowserWindow, clipboard, screen, session, shell } from 'electron';
import { join } from 'node:path';
import { comparisonUnits, defaultComparison, editDelays, priceCurrencies, type GearEdit, type PricePanel, type PriceContext, type PricePreferences, type PriceSelection, type AddLiveResult, type TravelAnswer, type TravelState } from '../../shared/price.js';
import { isLiveSearchId, liveSearchName } from '../../shared/liveSearch.js';
import type { HistoryPrices } from '../services/historyPrices.js';
import { defaultRuneChoices, validDefaults } from './equipment.js';
import { readLocalRates } from './localRates.js';
import type { OverlayVersion } from '../../types/overlayVersion.js';
import type { SettingsService } from '../services/settingsService.js';
import type { ModifierData } from '../modifier-database.js';
import { disableWindowTransitions, foregroundGame, gameClientRect, trackGameReturn, type GameWindow } from '../ui/windowsOverlay.js';
import { PriceMarket, type TravelOffer } from './market.js';
import { matchingSales, saleReader } from './sales.js';
import { compareListings } from './compare.js';
import { planPriceCheck, type PricePlan } from './item.js';
import { buildRequest, leagueChoices, SelectionError, statuses } from './query.js';
import { fitPriceWindow, priceArea, priceTarget, relocatePick } from './viewport.js';
export { priceTarget } from './viewport.js';

interface OpenOptions {
  game: OverlayVersion;
  source?: GameWindow;
  capture?: { released: Promise<boolean>; signal: AbortSignal };
  dismissMarker?: () => void;
  cursor?: Electron.Point;
  text?: string;
  league: string;
  settings: SettingsService;
  hasSession: () => Promise<boolean>;
  login: () => Promise<unknown>;
  onFocusChange?: () => void;
  historyFile?: (league: string) => string;
  dataDir?: string;
  readTiers: (category: string) => Promise<ModifierData[]>;
  prices?: Pick<HistoryPrices, 'read'>;
  /** Saves a search to the Live tab. Absent when the Live tab is unavailable. */
  addLive?: (entry: { game: OverlayVersion; league: string; searchId: string; name: string; query: unknown }) =>
    { ok: true; name: string; duplicate: boolean } | { ok: false; message: string };
  /** Sends one Travel click. Absent when the Live tab, which owns Travel, is unavailable. */
  travel?: (listingId: string, confirm: boolean, offer: TravelOffer) => Promise<TravelAnswer>;
  onDebug?: (event: string, data: Record<string, unknown>) => void;
}

function savedRules(input: PricePreferences['pickRules']) {
  if (!input || typeof input !== 'object') return;
  const result: NonNullable<PricePreferences['pickRules']> = {};
  for (const [category, entry] of Object.entries(input).slice(0, 256)) {
    if (!/^[a-zA-Z0-9_ %'-]{1,96}$/.test(category) || Object.hasOwn(Object.prototype, category) ||
        !entry?.thresholds || typeof entry.thresholds !== 'object') continue;
    const thresholds = Object.entries(entry.thresholds).filter(([id, n]) =>
      id.includes(':') && id.length <= 500 && Number.isInteger(n) && n >= 0 && n <= 50).slice(0, 512);
    result[category] = { properties: entry.properties === true, thresholds: Object.fromEntries(thresholds) };
  }
  return result;
}

function preferences(game: OverlayVersion, league: string, prefs?: Partial<PricePreferences>): PricePreferences {
  const leagues = leagueChoices(game);
  return {
    league: leagues.find(l => l === prefs?.league) ?? leagues.find(l => l === league) ?? leagues[0],
    status: statuses.find(s => s === prefs?.status) ?? 'securable',
    tolerance: [0, 2, 5, 10, 15, 20, 25].find(t => t === prefs?.tolerance) ?? 10,
    signedInMode: prefs?.signedInMode === true,
    stayOpen: prefs?.stayOpen === true,
    salesExpanded: prefs?.salesExpanded === true,
    searchOnOpen: prefs?.searchOnOpen === true,
    editDelay: editDelays.find(t => t === prefs?.editDelay) ?? 0,
    detailedMods: prefs?.detailedMods === true,
    defaults: game === 'poe2' ? validDefaults(prefs?.defaults) : undefined,
    pickRules: savedRules(prefs?.pickRules),
    uniqueUnidOnly: prefs?.uniqueUnidOnly && Object.fromEntries(Object.entries(prefs.uniqueUnidOnly)
      .filter(([name, value]) => name.length <= 150 && typeof value === 'boolean').slice(0, 2048)),
    currencies: Array.isArray(prefs?.currencies) ? priceCurrencies.filter(id => prefs.currencies!.includes(id)) : [],
    tradeOrder: prefs?.tradeOrder === true,
    // Saves before 0.7.34 always stored Chaos, so only keep a sort the player chose.
    compare: prefs?.tradeOrder ? undefined :
      (prefs?.compareChosen ? comparisonUnits.find(unit => unit === prefs.compare) : undefined) ?? defaultComparison(game),
    compareChosen: prefs?.tradeOrder === true || prefs?.compareChosen === true,
    side: prefs?.side === 'left' ? 'left' : 'right'
  };
}

const market = new PriceMarket((url, init, signedIn) => {
  // Chromium handles the existing XileHUD sign-in. Guest traffic gets its
  // own in-memory partition. Never export cookies into the price renderer.
  const client = signedIn ? session.defaultSession : session.fromPartition('xilehud-price-guest');
  return client.fetch(url, { ...init, headers: {
    ...init.headers, 'User-Agent': 'XileHUD/' + app.getVersion() + ' (+https://github.com/zodiac1233/poe_overlay)'
  } });
});

export const editedSearchId = (request: import('./query.js').SearchRequest) => market.searchId(request, true);

export const priceMarketGate = {
  blockedUntil: () => market.fetchBlockedUntil(),
  blockUntil: (ms: number) => market.blockFetchUntil(ms)
};

function selectionMessage(error: unknown) {
  return error instanceof SelectionError ? error.message : 'Could not open this search. Try fewer filters.';
}

const SALES_CACHE_TTL_MS = 60_000;

function sameGame(active: GameWindow | null | undefined, expected: GameWindow): active is GameWindow {
  return !!active && active.hwnd === expected.hwnd && active.pid === expected.pid;
}

export class PriceWindow {
  private win?: BrowserWindow;
  private dispose?: (restore: boolean) => void;
  private restoreGame?: () => Promise<GameWindow | undefined>;
  private rebindSource?: (source: GameWindow) => void;
  private discardTimer?: NodeJS.Timeout;
  private salesCache?: {
    reader: ReturnType<typeof saleReader>;
    pathFor?: (league: string) => string;
    timer?: NodeJS.Timeout;
    expiresAt?: number;
  };

  constructor(private readonly salesCacheTtlMs = SALES_CACHE_TTL_MS) {}

  private pinned = false;
  get stayOpen() { return this.open && this.pinned; }
  get open() { return !!this.win && !this.win.isDestroyed(); }
  get visible() { return this.open && !!this.win?.isVisible(); }
  get focused() { return this.open && !!this.win?.isFocused(); }
  close(restore = false) { this.dispose?.(restore); }
  returnToGame() { return this.restoreGame?.() ?? Promise.resolve(undefined); }

  /** A listing's Travel changed, here or in the Live tab. */
  travelState(listingId: string, state: TravelState) {
    if (this.open) this.win!.webContents.send('price-travel-state', listingId, state);
  }

  private prepared?: ReturnType<PriceWindow['createPage']>;
  private dismissMarker?: () => void;

  private acquireSaleReader(pathFor: (league: string) => string) {
    if (this.salesCache?.expiresAt !== undefined && Date.now() >= this.salesCache.expiresAt) {
      this.clearSalesCache();
    }
    if (this.salesCache) {
      clearTimeout(this.salesCache.timer);
      this.salesCache.timer = undefined;
      this.salesCache.expiresAt = undefined;
      this.salesCache.pathFor = pathFor;
    } else {
      const cache: NonNullable<PriceWindow['salesCache']> = {
        pathFor,
        reader: saleReader(league => cache.pathFor!(league))
      };
      this.salesCache = cache;
    }
    const cache = this.salesCache;
    return (league: string) => {
      if (this.salesCache !== cache) return Promise.resolve([]);
      cache.pathFor = pathFor;
      return cache.reader(league);
    };
  }

  private scheduleSalesExpiry() {
    const cache = this.salesCache;
    if (!cache || this.open) return;
    cache.pathFor = undefined;
    clearTimeout(cache.timer);
    if (this.salesCacheTtlMs <= 0) {
      this.clearSalesCache();
      return;
    }
    cache.expiresAt = Date.now() + this.salesCacheTtlMs;
    cache.timer = setTimeout(() => {
      if (this.salesCache === cache) this.clearSalesCache();
    }, this.salesCacheTtlMs);
    cache.timer.unref?.();
  }

  private clearSalesCache() {
    const cache = this.salesCache;
    this.salesCache = undefined;
    if (!cache) return;
    clearTimeout(cache.timer);
    cache.timer = undefined;
    cache.pathFor = undefined;
  }

  // Only the static page is prepared. Its first IPC waits for a real
  // lookup, and each page handles one opening before being destroyed.
  private createPage(bounds: Electron.Rectangle) {
    const resources = app.isPackaged ? process.resourcesPath : join(__dirname, '../../../resources');
    const win = new BrowserWindow({
      ...bounds, useContentSize: true, show: false, transparent: true, backgroundColor: '#00000000', frame: false,
      resizable: false, minimizable: false, maximizable: false, fullscreenable: false,
      skipTaskbar: true, hasShadow: false, alwaysOnTop: true, focusable: true, enableLargerThanScreen: true,
      title: 'XileHUD Price Check',
      webPreferences: {
        nodeIntegration: false, contextIsolation: true, sandbox: true, webviewTag: false,
        preload: join(resources, 'price', 'preload.cjs')
      }
    });
    const destroy = () => { if (!win.isDestroyed()) win.destroy(); };
    win.webContents.once('render-process-gone', destroy);
    win.webContents.once('did-fail-load', destroy);
    win.webContents.once('preload-error', destroy);
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', event => event.preventDefault());
    disableWindowTransitions(win);
    win.setAlwaysOnTop(true, 'screen-saver');
    win.setMenu(null);

    let start!: (context?: Promise<PriceContext | void>) => void;
    const context = new Promise<PriceContext | void>(resolve => { start = resolve; });
    win.webContents.ipc.handleOnce('price-start', () => context);
    win.once('closed', () => start());
    const page = process.env.NODE_ENV === 'development' && !app.isPackaged
      ? win.loadURL('http://localhost:5173/src/renderer/price.html')
      : win.loadFile(join(__dirname, '../../renderer/src/renderer/price.html'));
    void page.catch(destroy);
    return { win, start };
  }

  prepare() {
    clearTimeout(this.discardTimer);
    this.discardTimer = undefined;
    if (this.open || this.prepared) return;
    const page = this.prepared = this.createPage(screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).bounds);
    page.win.once('closed', () => {
      if (this.prepared === page) {
        this.prepared = undefined;
        clearTimeout(this.discardTimer);
        this.discardTimer = undefined;
      }
    });
  }

  discardPrepared(graceMs = 0) {
    if (!this.prepared) {
      clearTimeout(this.discardTimer);
      this.discardTimer = undefined;
      return;
    }
    if (graceMs > 0) {
      if (this.discardTimer) return;
      this.discardTimer = setTimeout(() => {
        this.discardTimer = undefined;
        this.discardPrepared();
      }, graceMs);
      this.discardTimer.unref?.();
      return;
    }
    clearTimeout(this.discardTimer);
    this.discardTimer = undefined;
    const page = this.prepared;
    this.prepared = undefined;
    if (!page.win.isDestroyed()) page.win.destroy();
  }

  shutdown() {
    this.discardPrepared();
    this.close(false);
    this.clearSalesCache();
  }

  revisit(text?: string, dismissMarker?: () => void, source?: GameWindow) {
    if (!this.visible || !this.pinned || !this.win || this.win.isDestroyed()) return false;
    if (source) this.rebindSource?.(source);
    if (text) {
      this.dismissMarker?.();
      this.dismissMarker = dismissMarker;
      this.win.webContents.send('price-capture', text);
    } else this.win.focus();
    return true;
  }

  show(options: OpenOptions) {
    if (options.source && !options.text?.trim()) return;
    this.close();
    clearTimeout(this.discardTimer);
    this.discardTimer = undefined;
    const { game, settings, league } = options;
    let source = options.source;
    // Check local sign-in while the window loads. The saved search preference
    // can stay checked after sign-out or a cancelled login.
    const sessionReady = options.hasSession().catch(() => false);
    const anchor = options.cursor ?? screen.getCursorScreenPoint();
    const measure = () => priceArea(screen, anchor, source && gameClientRect(source));
    const area = measure();
    const showAt = performance.now();
    const round = (n: number) => Math.round(n * 10) / 10;
    const preparedHit = !!this.prepared;
    const page = this.prepared ?? this.createPage(area.bounds);
    this.prepared = undefined;
    const win = this.win = page.win;
    this.dismissMarker = options.dismissMarker;
    const ipc = win.webContents.ipc;
    let release = source && trackGameReturn(win, source);
    let plan: PricePlan | undefined;
    let copy = '';
    let rateSource: { league: string; currencies: string[] } | undefined;
    let revision = 0;
    let disposed = false;
    let marker: Electron.Point | undefined;
    let settle: NodeJS.Timeout | undefined;
    let lastLayout: string | undefined;
    let panel: PricePanel | undefined;
    const syncViewport = () => {
      if (disposed || win.isDestroyed() || !win.isVisible()) return;
      const next = measure();
      const point = marker && relocatePick(marker, area.bounds, next.bounds);
      const view = fitPriceWindow(win, next, point, panel);
      const layout = JSON.stringify(view);
      if (layout !== lastLayout) win.webContents.send('price-viewport', view);
      lastLayout = layout;
    };
    const refreshViewport = () => {
      // A window manager can finish placing the window after show() returns.
      // One bounded follow-up catches this without polling or a resize loop.
      clearTimeout(settle);
      syncViewport();
      settle = setTimeout(syncViewport, 100);
    };
    const fail = () => {
      if (disposed) return;
      console.warn('[Price] Could not start the price panel');
      close(false);
    };
    const deadline = setTimeout(fail, 10_000);
    this.rebindSource = (next: GameWindow) => {
      if (disposed || win.isDestroyed()) return;
      source = next;
      release?.(false);
      release = trackGameReturn(win, next);
    };
    this.restoreGame = async () => {
      if (disposed || !this.stayOpen || !this.focused || !this.visible || !source || !release || win.isDestroyed()) return;
      const modal = await win.webContents.executeJavaScript("Boolean(document.querySelector('dialog[open]'))").catch(() => true);
      if (modal || disposed || !this.stayOpen || !this.focused || !this.visible || !source || !release || win.isDestroyed()) return;
      const expected = source;
      const restore = release;
      release = undefined;
      restore(true);
      const match = () => {
        const active = foregroundGame();
        return sameGame(active, expected) ? active : undefined;
      };
      let active = match();
      for (let i = 0; !active && i < 5; i++) {
        await new Promise(resolve => setTimeout(resolve, 10));
        if (disposed || win.isDestroyed()) return;
        active = match();
      }
      if (!active) return;
      if (!disposed && !win.isDestroyed()) release = trackGameReturn(win, active);
      return active;
    };
    const close = this.dispose = (restore: boolean) => {
      if (disposed) return;
      disposed = true;
      this.dismissMarker?.();
      this.dismissMarker = undefined;
      this.win = undefined;
      this.dispose = undefined;
      this.restoreGame = undefined;
      this.rebindSource = undefined;
      clearTimeout(deadline);
      clearTimeout(settle);
      screen.removeListener('display-metrics-changed', refreshViewport);
      screen.removeListener('display-removed', refreshViewport);
      market.onLimitsChanged = undefined;
      market.cancel();
      plan = undefined;
      copy = '';
      rateSource = undefined;
      release?.(restore);
      release = undefined;
      if (!win.isDestroyed()) win.destroy();
      this.scheduleSalesExpiry();
      options.onFocusChange?.();
    };
    win.on('focus', () => options.onFocusChange?.());
    win.once('closed', () => close(false));
    win.on('blur', () => {
      if (!this.pinned) close(false);
      else {
        this.dismissMarker?.();
        this.dismissMarker = undefined;
        options.onFocusChange?.();
      }
    });
    win.on('close', () => close(true));
    let prefs = preferences(game, league, settings.get('priceCheck')?.[game]);
    this.pinned = !!prefs.stayOpen;
    const readSales = options.historyFile && this.acquireSaleReader(options.historyFile);
    ipc.on('price-panel-layout', (_, layout: PricePanel) => {
      if (disposed || !this.pinned || !layout || !['left', 'right'].includes(layout.side) ||
          typeof layout.welcome !== 'boolean') return;
      const { side, welcome, currencyHeight } = layout;
      if (currencyHeight !== undefined && (!Number.isInteger(currencyHeight) || currencyHeight <= 0 || currencyHeight > 65536)) return;
      panel = { side, welcome, currencyHeight };
      syncViewport();
    });
    const tradeLimits = () => market.tradeLimits(game, prefs.signedInMode);
    market.onLimitsChanged = () => {
      if (!disposed && !win.isDestroyed()) win.webContents.send('price-limits', tradeLimits());
    };
    const save = (input: PricePreferences) => {
      if (disposed) return;
      const next = preferences(game, league, input);
      if (prefs.signedInMode !== next.signedInMode) market.clearSession();
      if (JSON.stringify(next) !== JSON.stringify(prefs)) {
        prefs = next;
        const wasPinned = this.pinned;
        this.pinned = !!prefs.stayOpen;
        if (wasPinned && !this.pinned) {
          panel = undefined;
          refreshViewport();
        }
        settings.set('priceCheck', { ...settings.get('priceCheck'), [game]: prefs });
      }
    };
    let tiers: Promise<ModifierData[]> | undefined;
    async function parse(text: string, edit?: GearEdit): Promise<Pick<PriceContext, 'item' | 'message'>> {
      const current = ++revision;
      market.cancel();
      if (!edit) {
        tiers = undefined;
        plan = undefined;
        rateSource = undefined;
        copy = '';
      }
      try {
        const next = await planPriceCheck(text, game, current,
          category => revision === current ? (tiers ??= options.readTiers(category)) : Promise.resolve([]), prefs, edit, options.dataDir);
        if (disposed || revision !== current) return {};
        plan = next;
        copy = text;
        return { item: next.card };
      } catch {
        if (edit) return { message: 'That rune combination is unavailable. Check the socket limits.' };
        return { message: 'Could not read that item. Copy one English item with Ctrl+C, then paste it here.' };
      }
    }
    const initialContext = async (): Promise<PriceContext> => {
      const parseAt = performance.now();
      const result = options.text ? await parse(options.text) : { item: undefined };
      const parseMs = round(performance.now() - parseAt);
      options.text = undefined;
      const sessAt = performance.now();
      const loggedIn = await sessionReady;
      const sessionMs = round(performance.now() - sessAt);
      marker = result.item ? options.cursor : undefined;
      if (this.pinned) panel = { side: marker ? priceTarget(marker, area.bounds, area.bounds)?.edge ?? prefs.side : prefs.side, welcome: !result.item };
      const viewport = disposed ? undefined : fitPriceWindow(win, area, marker, panel);
      lastLayout = JSON.stringify(viewport);
      options.onDebug?.('price-context', { preparedHit, parseMs, sessionMs, contextMs: round(performance.now() - showAt), hasItem: !!result.item });
      return { ...prefs, ...result, loggedIn, viewport, game, tradeLimits: tradeLimits(), leagues: leagueChoices(game),
        defaultChoices: game === 'poe2' ? defaultRuneChoices() : undefined };
    };
    ipc.once('price-ready', async () => {
      if (disposed) return;
      const readyMs = round(performance.now() - showAt);
      clearTimeout(deadline);
      // A fresh clipboard write may still be incomplete or unreadable.
      // Never reveal the paste screen or take game focus on a missed hotkey.
      const lostSource = () => options.capture?.signal.aborted || (source && !sameGame(foregroundGame(), source));
      if ((source && !plan) || lostSource()) return close(false);
      // Paint passively just like Craft. Only keyboard focus must wait for
      // the synthetic key-up so no part of Ctrl+C lands in the panel.
      if (panel) fitPriceWindow(win, area, marker, panel);
      let showInactiveMs = 0;
      let releasedWaitMs = 0;
      if (options.capture) {
        const s = performance.now();
        win.showInactive();
        showInactiveMs = round(performance.now() - s);
        const r = performance.now();
        await options.capture.released;
        releasedWaitMs = round(performance.now() - r);
        if (disposed) return;
        if (lostSource() && !win.isFocused()) return close(false);
      } else win.show();
      if (disposed) return;
      refreshViewport();
      screen.on('display-metrics-changed', refreshViewport);
      screen.on('display-removed', refreshViewport);
      if (!this.pinned || !options.capture) win.focus();
      options.onDebug?.('price-shown', { preparedHit, readyMs, showInactiveMs, releasedWaitMs, totalShowMs: round(performance.now() - showAt) });
    });
    ipc.handle('price-paste', (_, text?: string, fromHotkey?: boolean) => {
      if (!fromHotkey) {
        this.dismissMarker?.();
        marker = undefined;
        if (panel) syncViewport();
      }
      return parse(text ?? clipboard.readText());
    });
    ipc.handle('price-project', (_, sourceRevision: number, edit: GearEdit) => {
      const current = plan?.card;
      if ((!current?.gear && !current?.catalyst) || current.revision !== sourceRevision || !copy || disposed ||
          !Array.isArray(edit?.runes) || edit.runes.length !== (current.gear?.capacity ?? 0)) {
        return { message: 'The item changed. Check the current preview.' };
      }
      return parse(copy, edit);
    });
    ipc.on('price-preferences', (_, next: PricePreferences) => save(next));
    ipc.handle('price-rates', (_, sourceRevision: number, selectedLeague: string, currency?: string) => {
      const item = plan?.card;
      if (!options.prices || !item || disposed || item.revision !== sourceRevision || !leagueChoices(game).includes(selectedLeague)) return {};
      const currencies = rateSource?.league === selectedLeague ? [...rateSource.currencies] : [];
      // Related items load after the copied item, so a thinly traded peer
      // never delays its price. One read covers one extra market category.
      if (currency === 'family' || currency === 'extra') {
        const { groups = [], extra } = item.family ?? {};
        const peers = currency === 'family' ? groups.flatMap(g => g.items) : extra ? [extra] : [];
        return peers.length ? readLocalRates(options.prices, game, selectedLeague, peers.map(p => p.name), Date.now(), true) : {};
      }
      if (item.stackSize) currencies.push(item.base);
      currencies.push(...(prefs.currencies ?? []));
      const selected = priceCurrencies.find(id => id === currency);
      if (selected) currencies.push(selected);
      if (!currencies.length) return {};
      return readLocalRates(options.prices, game, selectedLeague, currencies, Date.now(), true);
    });
    ipc.handle('price-sales', async (_, selection: PriceSelection) => {
      if (!readSales || !plan || disposed || plan.card.stackSize) return [];
      const item = plan;
      try {
        // Validate the same revision, league, filter keys and bounds as Trade.
        const request = buildRequest(item, selection);
        const entries = await readSales(request.league);
        return !disposed && item === plan ? matchingSales(item, selection, entries) : [];
      } catch { return []; }
    });
    ipc.handle('price-search', async (_, selection: PriceSelection, automatic?: boolean) => {
      try {
        if (!plan || disposed) throw new SelectionError('Please copy an item first.');
        if (plan.card.stackSize) throw new SelectionError('This item uses currency exchange prices.');
        if (automatic === true && !prefs.searchOnOpen && !prefs.editDelay) throw new SelectionError('Auto-search is off.');
        const item = plan;
        const request = buildRequest(plan, { ...selection, signedInMode: prefs.signedInMode });
        const result = await market.search(request, automatic === true);
        if (!disposed && plan === item && !result.message) {
          rateSource = { league: request.league, currencies: result.rows.map(r => r.price.currency) };
          const rows = compareListings(item, selection.filters, result.rows);
          if (!options.travel) for (const row of rows) delete row.travel;
          return { ...result, rows };
        }
        return result;
      } catch (error) {
        return { rows: [], checkedAt: Date.now(), inexact: false, total: 0, message: selectionMessage(error) };
      }
    });
    ipc.handle('price-travel', async (_, listingId: unknown, confirm: unknown): Promise<TravelAnswer> => {
      const offer = typeof listingId === 'string' ? market.travelOffer(listingId) : undefined;
      if (!offer || !options.travel || disposed) return { kind: 'error', message: 'This listing is out of date. Search again.' };
      return options.travel(listingId as string, confirm === true, offer);
    });
    ipc.handle('price-open', async (_, selection: PriceSelection) => {
      if (!plan || disposed) return 'Please copy an item first.';
      try {
        if (plan.card.stackSize) throw new SelectionError('This item uses currency exchange prices.');
        const url = market.browserUrl(buildRequest(plan, { ...selection, signedInMode: prefs.signedInMode }));
        await shell.openExternal(url);
        if (!this.pinned) close(false);
        return;
      } catch (error) { return selectionMessage(error); }
    });
    ipc.handle('price-add-live', async (_, selection: PriceSelection): Promise<AddLiveResult> => {
      if (!plan || disposed) return { ok: false, message: 'Please copy an item first.' };
      if (!options.addLive) return { ok: false, message: 'Live searches are unavailable.' };
      if (plan.card.stackSize) return { ok: false, message: 'Currency exchange items have no live search on Trade.' };
      try {
        const item = plan;
        // The same search Open on Trade opens.
        const request = buildRequest(item, { ...selection, signedInMode: prefs.signedInMode });
        const answer = await market.searchId(request);
        if ('message' in answer) {
          return {
            ok: false,
            message: answer.message,
            ...(answer.retryAt && { retryAt: answer.retryAt }),
            ...(answer.loginRequired && { loginRequired: true })
          };
        }
        if (!isLiveSearchId(answer.id)) return { ok: false, message: 'Trade returned a search that cannot be watched live.' };
        const labels = new Map(item.card.filters.map(filter => [filter.key, filter.label]));
        const chosen = selection.filters.flatMap(f => labels.has(f.key) ? [{ label: labels.get(f.key)!, min: f.min, max: f.max }] : []);
        const namedItem = {
          ...item.card,
          name: selection.uniqueName || item.card.name,
          base: (selection.exactBase || !item.card.canRelaxBase) ? item.card.base : (item.card.itemClass || item.card.base)
        };
        return options.addLive({
          game, league: request.league, searchId: answer.id,
          name: liveSearchName(namedItem, chosen), query: request.body
        });
      } catch (error) {
        return { ok: false, message: selectionMessage(error) };
      }
    });
    ipc.on('price-login', () => {
      save({ ...prefs, signedInMode: true });
      market.clearSession();
      if (!this.pinned) close(false);
      void options.login().then(async () => {
        const loggedIn = await options.hasSession();
        if (disposed || win.isDestroyed()) return;
        market.clearSession();
        win.webContents.send('price-session', loggedIn);
      }).catch(() => console.warn('[Price] Sign-in window unavailable'));
    });
    ipc.on('price-cancel', () => market.cancel());
    ipc.once('price-close', () => close(true));
    page.start(initialContext().catch(fail));
  }
}
