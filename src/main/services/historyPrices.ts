import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { currencyId, HOUR_MS, type HourlyRates, type PriceQuery, type PriceResult } from '../../shared/historyPrices.js';
import { watchSnapshot } from './poeWatch.js';
import type { OverlayVersion } from '../../types/overlayVersion.js';

// A separate book for each price source and league. All quotes are in Divines.
interface PriceBook {
  catalogHour: number;
  directory?: { hour: number; categories: Record<string, string> };
  categoryHours?: Record<string, number>;
  unavailableUntil?: number;
  ids: Record<string, number>;
  rates: Record<number, HourlyRates>;
  daily?: Record<number, HourlyRates>;
  missingIds: Record<string, number>;
  gaps: Record<number, HourlyRates>;
  floors: Record<number, { hour: number; until: number }>;
}

interface Cache {
  books: Record<string, PriceBook>;
  blockedUntil: number; // Older caches stored an unattributed global deadline.
  providerUntil: Partial<Record<OverlayVersion, number>>;
}

interface PriceLog { Time: string; Price: number }
interface Currency { ItemId: number; ApiId: string; Text: string; PriceLogs?: PriceLog[] }
interface HistoryPage { PriceHistory: PriceLog[]; HasMore: boolean }

const CATALOG_HOURS = 7; // the eighth slot is normally the current, unpublished hour
const PAGE_HOURS = 30 * 24;
const WEEK = 7 * 24 * HOUR_MS;
const FETCH_INTERVAL = 1500;
// A price check can refresh a league's bulk exchange rates. It must never
// page through history or send clipboard text to a price provider.
type Access = boolean | 'snapshot';

function newBook(): PriceBook {
  return { catalogHour: 0, ids: {}, rates: {}, missingIds: {}, gaps: {}, floors: {} };
}

function addRates(book: PriceBook, id: number, logs: PriceLog[], nowHour: number): void {
  const rates = book.rates[id] ??= {};
  for (const log of logs) {
    if (!log || !Number.isFinite(log.Price) || log.Price <= 0) continue;
    const hour = Math.floor(Date.parse(log.Time) / HOUR_MS);
    if (!(hour > 0 && hour < nowHour)) continue;
    // Never overwrite a settled price with a later quote or round it for display.
    rates[hour] ??= log.Price;
    if (book.gaps[id]) delete book.gaps[id][hour];
  }
}

function indexCurrency(book: PriceBook, item: Currency): void {
  if (!Number.isSafeInteger(item?.ItemId) || item.ItemId <= 0 || !currencyId(item.ApiId)) return;
  for (const key of [currencyId(item.ApiId), currencyId(item.Text)]) {
    if (key) book.ids[key] = item.ItemId;
  }
}

// Cache gaps too, so filtering back to a quiet hour doesn't repeatedly query it.
function markGaps(book: PriceBook, id: number, hours: number[], now: number): void {
  const gaps = book.gaps[id] ??= {};
  const current = Math.floor(now / HOUR_MS);
  for (const hour of hours) {
    if (book.rates[id]?.[hour]) continue;
    gaps[hour] = now + (hour >= current - 2 ? HOUR_MS / 2 : WEEK);
  }
}

type Request =
  | { kind: 'watch' }
  | { kind: 'catalog'; category?: string }
  | { kind: 'directory' }
  | { kind: 'currency'; key: string }
  | { kind: 'history'; id: number; end: number; count: number };

function lookup(book: PriceBook, query: PriceQuery, now: number, watch: boolean) {
  const current = Math.floor(now / HOUR_MS);
  const prices: PriceResult['prices'] = {};
  const daily: PriceResult['daily'] = {};
  let request: Request | undefined;
  let retryAt: number | undefined;
  for (const [key, hours] of query) {
    const id = book.ids[key];
    const result = prices[key] ??= {};
    const missing: number[] = [];
    for (const hour of hours) {
      const rate = book.rates[id]?.[hour];
      if (Number.isFinite(rate) && rate > 0) result[hour] = rate;
      else if (watch) {
        // Only a rolling week is available. A missing older day cannot be
        // backfilled by fetching the latest snapshot again.
        const day = Math.floor(hour / 24);
        const estimate = book.daily?.[id]?.[day];
        if (estimate && Number.isFinite(estimate) && estimate > 0) {
          (daily[key] ??= {})[day] = estimate;
        } else if (book.catalogHour < current && day >= Math.floor(current / 24) - 7) {
          request = { kind: 'watch' };
        }
      } else {
        const floor = book.floors[id];
        const retry = floor && hour < floor.hour ? floor.until : id ? book.gaps[id]?.[hour] : book.missingIds[key];
        if (retry > now) retryAt = Math.min(retryAt ?? Infinity, retry);
        else missing.push(hour);
      }
    }
    if (!missing.length || request?.kind === 'catalog') continue;

    const end = missing.reduce((a, b) => Math.max(a, b)) + 1;
    // One bulk call gives IDs and the latest hours for every ordinary currency.
    if (!book.catalogHour || (end > current - CATALOG_HOURS && book.catalogHour < current)) {
      request = { kind: 'catalog' };
    } else if (!request) {
      if (!id) request = { kind: 'currency', key };
      else {
        const start = Math.max(end - PAGE_HOURS, missing.reduce((a, b) => Math.min(a, b)));
        request = { kind: 'history', id, end, count: end - start };
      }
    }
  }
  return { prices, daily: watch ? daily : undefined, request, retryAt };
}

// The basic currency catalog excludes other exchange categories (Abyss,
// Essences, Ritual, etc.). Discover their names in bulk, never via clipboard
// text. The directory's CurrentPrice is in the league's base currency, so
// only use the category's time-stamped, Divine-denominated logs for pricing.
function snapshotRequest(book: PriceBook, query: PriceQuery, prices: PriceResult['prices'], current: number, watch: boolean): Request | undefined {
  const missing = query.filter(([key]) => !prices[key]?.[current - 1]);
  if (!missing.length) return;
  if (book.catalogHour < current) return { kind: watch ? 'watch' : 'catalog' };
  if (watch) return;
  for (const [key] of missing) {
    if (key === 'chaos' || key === 'exalted') continue;
    if (!book.directory || book.directory.hour <= current - 24) return { kind: 'directory' };
    const category = book.directory.categories[key];
    if (category && category !== 'currency' && (book.categoryHours?.[category] ?? 0) < current) {
      return { kind: 'catalog', category };
    }
  }
}

/**
 * Disk first. Each history turn can fetch at most one page, so cached totals appear
 * immediately and leaving the view stops a long backfill. Serialize across all
 * leagues and check coverage again when each caller reaches the front.
 */
export class HistoryPrices {
  private readonly file: string;
  private data?: Cache;
  private tail = Promise.resolve();
  private readonly nextRequestAt = { poe1: 0, poe2: 0 };
  private retrySaveAt = 0;

  constructor(dir: string, private readonly get: (url: string) => Promise<Response>) {
    this.file = join(dir, 'merchant-prices-v1.json');
  }

  private loading?: Promise<Cache>;

  async read(game: OverlayVersion, league: string, query: PriceQuery, online: Access): Promise<PriceResult> {
    // A slow backfill must not block a usable Price Check quote. Keep all
    // writes and provider refreshes serialized, including background refresh.
    if (online === 'snapshot' && league && Array.isArray(query)) {
      const cache = await (this.loading ??= this.load());
      const watch = game === 'poe1';
      const book = cache.books[(watch ? 'watch/' : 'scout/') + league];
      if (book && query.length) {
        const view = lookup(book, query, Date.now(), watch);
        if (query.every(([key]) => Object.values(view.prices[key] ?? {}).some(value => value > 0))) {
          if (snapshotRequest(book, query, view.prices, Math.floor(Date.now() / HOUR_MS), watch)) {
            void this.enqueue(game, league, query, online).catch(() => {});
          }
          return { prices: view.prices, daily: view.daily, more: false };
        }
      }
    }
    return this.enqueue(game, league, query, online);
  }

  private enqueue(game: OverlayVersion, league: string, query: PriceQuery, online: Access) {
    const work = this.tail.then(() => this.run(game, league, query, online));
    this.tail = work.then(() => {}, () => {});
    return work;
  }

  private async load(): Promise<Cache> {
    if (this.data) return this.data;
    try {
      const data = JSON.parse(await fs.readFile(this.file, 'utf8'));
      if (data?.books && typeof data.books === 'object' && !Array.isArray(data.books) && Number.isFinite(data.blockedUntil)) {
        // Honour old deadlines across upgrades. New limits belong to either
        // poe.watch or Scout, across all leagues that share that provider.
        for (const game of ['poe1','poe2'] as const) {
          if (!Number.isFinite(data.providerUntil?.[game])) {
            data.providerUntil = { ...data.providerUntil, [game]: 0 };
          }
        }
        for (const [key, entry] of Object.entries(data.books)) {
          const book = entry as PriceBook;
          if (!Number.isInteger(book?.catalogHour) || ![book.ids, book.rates, book.gaps, book.missingIds, book.floors]
            .every(v => v && typeof v === 'object' && !Array.isArray(v))) delete data.books[key];
        }
        return this.data = data;
      }
    } catch { /* First run or interrupted write. No quotes are better than stale totals. */ }
    return this.data = { books: {}, blockedUntil: 0, providerUntil: {} };
  }

  private async save(data: Cache): Promise<void> {
    const tmp = this.file + '.tmp';
    try {
      await fs.writeFile(tmp, JSON.stringify(data), 'utf8');
      await fs.rename(tmp, this.file);
      this.retrySaveAt = 0;
    } catch {
      this.retrySaveAt = Date.now() + 60_000;
      console.warn('[History] Could not save historical prices locally');
    }
  }

  private async run(game: OverlayVersion, league: string, query: PriceQuery, online: Access): Promise<PriceResult> {
    const watch = game === 'poe1';
    const current = Math.floor(Date.now() / HOUR_MS);
    if (!league || !Array.isArray(query)) return { prices: {}, more: false };
    const wanted: PriceQuery = [];
    for (const [key, hours] of query) {
      if (!key || currencyId(key) !== key || key === 'divine' || !Array.isArray(hours)) continue;
      const closed = hours.filter(h => Number.isSafeInteger(h) && h > 0 && h < current);
      if (closed.length) wanted.push([key, closed]);
    }
    if (!wanted.length) return { prices: {}, more: false };

    const cache = await (this.loading ??= this.load());
    const name = (watch ? 'watch/' : 'scout/') + league;
    const book = cache.books[name] ??= newBook();
    const blockedUntil = () => Math.max(cache.blockedUntil, cache.providerUntil[game] ?? 0, book.unavailableUntil ?? 0);
    const viewRates = () => {
      const view = lookup(book, wanted, Date.now(), watch);
      if (online === 'snapshot') {
        view.request = snapshotRequest(book, wanted, view.prices, current, watch);
      }
      return view;
    };
    let view = viewRates();
    // A cold currency lookup may need the base rates, category directory and
    // one additional exchange category. All requests share the provider gate.
    const budget = online === 'snapshot' && !watch ? 3 : 1;
    let changed = false;
    for (let i = 0; online && view.request && i < budget; i++) {
      if (Date.now() < blockedUntil()) break;
      const wait = this.nextRequestAt[game] - Date.now();
      if (online === 'snapshot' && wait > 0 && wait <= FETCH_INTERVAL) {
        await new Promise(resolve => setTimeout(resolve, wait));
      }
      if (Date.now() < this.nextRequestAt[game]) break;
      this.nextRequestAt[game] = Date.now() + FETCH_INTERVAL;
      changed = true;
      try {
        await this.fetchPage(game, league, view.request, book);
      } catch {
        // No immediate retry on a timeout, offline launch or malformed response.
        cache.providerUntil[game] = Math.max(cache.providerUntil[game] ?? 0, Date.now() + HOUR_MS / 4);
      }
      view = viewRates();
    }
    if (changed || (this.retrySaveAt && Date.now() >= this.retrySaveAt)) await this.save(cache);
    const offline = !!view.request && blockedUntil() > Date.now();
    const retryAt = view.request ? Math.max(this.nextRequestAt[game], blockedUntil()) : view.retryAt;
    return { prices: view.prices, daily: view.daily, more: !!view.request && !offline, retryAt, offline, unsaved: !!this.retrySaveAt };
  }

  private async fetchPage(game: OverlayVersion, league: string, request: Request, book: PriceBook): Promise<void> {
    const name = encodeURIComponent(league);
    const scout = 'https://api.poe2scout.com/poe2/Leagues/' + name + '/';
    let endpoint: string;
    if (request.kind === 'watch') {
      endpoint = 'https://api.poe.watch/exchange/ratios?game=poe1&league=' + name;
    } else if (request.kind === 'catalog') {
      endpoint = scout + 'Currencies/ByCategory?category=' + encodeURIComponent(request.category ?? 'currency')
        + '&perPage=' + (request.category ? 250 : 100) + '&dataPoints=8'
        + '&frequencyHours=1&referenceCurrency=divine';
    } else if (request.kind === 'directory') {
      endpoint = scout + 'Items';
    } else if (request.kind === 'currency') {
      endpoint = scout + 'Currencies/' + encodeURIComponent(request.key);
    } else {
      // Scout's endTime is exclusive. Specify it even for old leagues and sparse histories.
      const end = new Date(request.end * HOUR_MS).toISOString();
      endpoint = scout + 'Items/' + request.id + '/History?logCount=' + request.count
        + '&referenceCurrency=divine&endTime=' + encodeURIComponent(end);
    }
    const res = await this.get(endpoint);
    const now = Date.now();
    const current = Math.floor(now / HOUR_MS);
    if (res.status === 404 || res.status === 400) {
      if (request.kind === 'currency') book.missingIds[request.key] = now + WEEK;
      else if (request.kind === 'history') markGaps(book, request.id,
        Array.from({ length: request.count }, (_, i) => request.end - i - 1), now);
      else if (request.kind === 'catalog' && request.category) (book.categoryHours ??= {})[request.category] = current;
      else if (request.kind === 'directory') book.directory = { hour: current, categories: {} };
      else book.unavailableUntil = now + 6 * HOUR_MS;
      return;
    }
    if (!res.ok) {
      const delay = res.headers.get('retry-after');
      const until = delay && /^\d+$/.test(delay) ? now + Number(delay) * 1000 : Date.parse(delay ?? '');
      if (res.status === 429 || until > now) this.data!.providerUntil[game] = Math.max(now + HOUR_MS, until || 0);
      throw Error('Price source unavailable');
    }

    const json = await res.json();
    if (request.kind === 'watch') {
      const daily = book.daily ??= {};
      for (const row of watchSnapshot(json?.items, current)) {
        for (const key of row.keys) book.ids[key] = row.id;
        Object.assign(book.rates[row.id] ??= {}, row.hourly);
        Object.assign(daily[row.id] ??= {}, row.daily);
      }
      book.catalogHour = current;
    } else if (request.kind === 'catalog') {
      if (!Array.isArray(json?.Items) || (!request.category && !json.Items.length)) throw Error('Missing currency list');
      for (const item of json.Items as Currency[]) {
        indexCurrency(book, item);
        if (!book.ids[currencyId(item?.ApiId)] || !Array.isArray(item.PriceLogs)) continue;
        addRates(book, item.ItemId, item.PriceLogs, current);
        const recent = Array.from({ length: CATALOG_HOURS }, (_, i) => current - i - 1);
        markGaps(book, item.ItemId, recent, now);
      }
      if (request.category) (book.categoryHours ??= {})[request.category] = current;
      else book.catalogHour = current;
    } else if (request.kind === 'directory') {
      if (!Array.isArray(json) || !json.length) throw Error('Missing exchange directory');
      const categories: Record<string, string> = {};
      for (const item of json) {
        const category = currencyId(item?.CategoryApiId);
        if (!category || !currencyId(item?.ApiId)) continue;
        for (const key of [currencyId(item.ApiId), currencyId(item.Text)]) {
          if (key) categories[key] = category;
        }
      }
      book.directory = { hour: current, categories };
    } else if (request.kind === 'currency') {
      // Discovery only. This endpoint's PriceLogs are denominated in the game's base currency.
      if (currencyId(json?.ApiId) === request.key || currencyId(json?.Text) === request.key) indexCurrency(book, json);
      if (!book.ids[request.key]) book.missingIds[request.key] = now + WEEK;
    } else {
      const page = json as HistoryPage;
      if (!Array.isArray(page?.PriceHistory)) throw Error('Missing price history');
      addRates(book, request.id, page.PriceHistory, current);
      // HasMore=false also covers older pages, including leagues with no
      // exchange data. Remember the boundary instead of paging into empty years.
      let first = request.end;
      for (const log of page.PriceHistory) {
        const hour = Math.floor(Date.parse(log?.Time) / HOUR_MS);
        if (hour > 0 && hour < first) first = hour;
      }
      if (page.HasMore === false) {
        book.floors[request.id] = { hour: Math.min(first, current - 2), until: now + WEEK };
      }
      // A capped page can be shorter than requested. Leave the older hours
      // available for another page, and let a late publication fill recent gaps.
      let start = request.end - request.count;
      if (page.HasMore === false) start = Math.max(start, book.floors[request.id].hour);
      else if (first < request.end && page.PriceHistory.length < request.count) start = Math.max(start, first);
      const covered = Array.from({ length: request.end - start }, (_, i) => start + i);
      markGaps(book, request.id, covered, now);
    }
  }
}
