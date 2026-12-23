import { setupStayOpen } from './stayOpen';
import { searchLimits } from './limits';
import { configurePick } from './pickers';
import { baseItemPick, groupedCurrencies, pairedWithDivine, selectedByRule, comparisonUnits, priceCurrencies, type GearEdit, type ListingStatus, type LocalRates, type PriceBridge,
  type PriceContext, type PriceCurrency, type PricePreferences, type PriceResponse, type PriceSelection, type PriceViewport } from '../../shared/price';
import { equivalentPage, mergePage } from './currencySearch';
import { units } from './comparison';
import { HOUR_MS } from '../../shared/historyPrices';
import { drawFilters, type FilterRow } from './filters';
import { exchangePanel, unitQuote } from './exchange';
import { applyDefaults, gearPanel, setupSettings, showMode } from './options';
import { clearSales, showSales, conditions, hideTooltip, preview, showMessage, showResponse } from './results';

const api = (window as Window & typeof globalThis & { priceCheck: PriceBridge }).priceCheck;
const get = (id: string) => document.getElementById(id)!;
const select = (id: string) => get(id) as HTMLSelectElement;
const button = (id: string) => get(id) as HTMLButtonElement;
const input = (id: string) => get(id) as HTMLInputElement;
const base = button('base');
let exactBase = false;
const rarity = button('rarity');
let exactRarity = false;
const baseItem = button('baseItem');
let beforeBase: { exactBase: boolean; exactRarity: boolean; rows: FilterRow[]; manual: boolean; tolerance: string } | undefined;
const status = select('status');
let currency = '';
let wake: (() => void) | undefined;
const compare = select('compare');
const league = select('league');
const range = select('range');
const signed = input('signed');
const includeCorrupted = input('state');
const help = get('help');
const cancelPending = document.createElement('button');
cancelPending.id = 'cancelPending';
cancelPending.title = 'Cancel this search and keep automatic search enabled';
cancelPending.setAttribute('aria-label', 'Cancel pending search');
cancelPending.onclick = () => {
  if (!due || !current || !context.item) return;
  unschedule();
  paused = undefined;
  updateButtons();
  preview(context.item, current, conditions(context.item, current, changeFilter));
  search.focus();
};
const search = button('search');
const open = button('open');
const addLive = button('addLive');
const ADD_LIVE_TITLE = 'Save this search to the Live tab. It starts stopped; start it there when you want new listings.';
let addingLive = false;
let addLiveReset: number | undefined;
function resetAddLive() {
  window.clearTimeout(addLiveReset);
  addLiveReset = undefined;
  addLive.classList.remove('done');
  get('addLiveText').textContent = 'Add to Live';
  addLive.title = ADD_LIVE_TITLE;
}
const modalOpen = () => !!document.querySelector('dialog[open]');
const quick = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-currency]'));
let context: PriceContext;
let rows: FilterRow[] = [];
let current: PriceSelection | undefined;
let result: PriceResponse | undefined;
let generation = 0;
let busy = false;
let retryAt = 0;
let nextAuto = 0;
let countdown: number | undefined;
let scheduled: number | undefined;
let due = 0;
let deferredUntil = 0;
const limits = searchLimits(search, () => ({ busy, due, retryAt }));
type Intent = 'item' | 'edit' | 'currency';
let intent: Intent = 'edit';
let paused: Intent | undefined;
let snapshot: { key: string; rates: Promise<LocalRates> } | undefined;
let pricingPage: PriceResponse | undefined;
let loading = false;
let manualFilters = false;

function save() {
  const prefs: PricePreferences = {
    signedInMode: signed.checked, tolerance: Number(beforeBase?.tolerance ?? range.value), searchOnOpen: context.searchOnOpen,
    editDelay: context.editDelay, defaults: context.defaults,
    stayOpen: context.stayOpen, salesExpanded: context.salesExpanded,
    detailedMods: context.detailedMods, pickRules: context.pickRules,
    currencies: context.currencies, tradeOrder: !compare.value,
    compare: comparisonUnits.find(unit => unit === compare.value), compareChosen: context.compareChosen,
    league: context.league, status: status.value as ListingStatus, side: context.side
  };
  Object.assign(context, prefs);
  api.preferences(prefs);
}

function showLoginState(loggedIn: boolean) {
  context.loggedIn = loggedIn;
  get('signInRow').hidden = loggedIn;
  get('loginPreference').hidden = !loggedIn;
}

function updateButtons() {
  const now = Date.now();
  const wait = Math.max(0, Math.ceil((retryAt - now) / 1000));
  open.disabled = !current || loading;
  addLive.disabled = !current || loading || busy || addingLive || !!context?.item?.stackSize;
  search.disabled = !current || busy || addingLive || wait > 0 || loading;
  button('continueSearch').disabled = search.disabled;
  get('searchText').textContent = wait ? 'Wait ' + wait + 's' : busy ? 'Searching' : 'Search';
  help.classList.toggle('pending', !!due);
  if (current && !loading) {
    const later = Math.max(0, (due - now) / 1000);
    if (due) {
      if (cancelPending.parentElement !== help) help.replaceChildren(cancelPending);
      cancelPending.textContent = (wait ? 'Trade cooldown · ' : nextAuto > now ? 'Auto delay · ' : '') +
        (intent === 'currency' ? 'Search in ' : 'Auto-search in ') + later.toFixed(later > 5 ? 0 : 1) + 's ×';
    } else help.textContent = deferredUntil > now ?
      'Trade cooldown · Next currency in ' + Math.ceil((deferredUntil - now) / 1000) + 's' :
      busy ? 'Checking Trade…' :
      context.loggedIn ? (signed.checked ? '' : 'Guest search · Change in Settings') :
      signed.checked ? 'Sign in to use your XileHUD login.' : 'Guest search · Sign in for more complex filters.';
  }
  limits.update();
  window.clearTimeout(countdown);
  if (wait || due > now || deferredUntil > now) countdown = window.setTimeout(updateButtons, due && due - now < 2500 ? 100 : 500);
}

function unschedule() {
  window.clearTimeout(scheduled);
  scheduled = undefined;
  due = 0;
}

function cancel() {
  generation++;
  get('skippedSearch').hidden = true;
  button('continueSearch').onclick = null;
  wake?.();
  deferredUntil = 0;
  paused = undefined;
  unschedule();
  resetAddLive();
  if (busy) api.cancel();
  busy = false;
}

// One foreground search for the latest valid item and edits. No polling,
// automatic retries on server errors, or clipboard activity from a timer.
function schedule(delay: number, reason: Intent) {
  unschedule();
  if (!current || loading || busy || addingLive) return;
  if (modalOpen()) {
    // A deferred response can arrive while the user is editing settings.
    paused = reason;
    return;
  }
  paused = undefined;
  intent = reason;
  const order = generation;
  due = Math.max(Date.now() + delay, retryAt, reason === 'currency' ? 0 : nextAuto);
  scheduled = window.setTimeout(() => {
    if (order !== generation || modalOpen() || !due) return;
    // An initial search may be due before the first visible frame. Start
    // it on visibility, and recheck the deadline independently of the UI.
    if (document.hidden) return;
    if (Date.now() < due) return schedule(due - Date.now(), reason);
    unschedule();
    void run(false, reason);
  }, Math.min(2147483647, Math.max(0, due - Date.now())));
  updateButtons();
}

function changeFilter(key: string, action: 'edit' | 'remove') {
  const row = rows.find(r => r.filter.key === key);
  if (!row) return;
  if (action === 'edit') return row.focus();
  row.checkbox.checked = false;
  manualFilters = true;
  refresh();
}

function exchange() {
  const item = context.item!;
  const selectedLeague = context.league;
  const key = JSON.stringify([item.revision, selectedLeague, context.currencies, Math.floor(Date.now() / HOUR_MS)]);
  if (key === snapshot?.key) return;
  snapshot = undefined;
  const rate = get('unitQuote');
  rate.hidden = !currency;
  if (!item.stackSize && !currency) return;
  const selected = priceCurrencies.find(c => c === currency);
  const request = snapshot = { key, rates: api.rates(item.revision, selectedLeague, selected).catch(() => ({})) };
  if (selected) unitQuote(rate, selected);
  if (item.stackSize) exchangePanel(get('rows'), item, selectedLeague);
  request.rates.then(rates => {
    if (snapshot !== request) return;
    if (selected) unitQuote(rate, selected, rates);
    if (item.stackSize) exchangePanel(get('rows'), item, selectedLeague, rates);
  });
}

function refresh(trigger: Intent | 'manual' = 'edit') {
  const item = context.item;
  if (!item || loading) return;
  // Stacks have an exchange quote only. Leave current unset so Enter and
  // scheduled edits cannot start a Trade search behind the compact panel.
  if (item.stackSize) {
    currency = '';
    exchange();
    return;
  }
  const filters: PriceSelection['filters'] = [];
  let invalid = '';
  for (const row of rows) {
    const { selected, error } = row.read();
    if (selected) filters.push(selected);
    if (error && !invalid) invalid = error;
  }
  get('pickSettings').classList.toggle('custom', !!pickRules());
  get('count').textContent = String(filters.length);
  const currencies = context.currencies ?? [];
  currency = currencies.length === 1 ? currencies[0] : '';
  for (const option of quick) {
    const id = option.dataset.currency;
    option.setAttribute('aria-pressed', String(id ? currencies.some(c => c === id) : !currencies.length));
  }
  open.title = groupedCurrencies(context.game, currencies).length > 1 ? 'Open one unrestricted search on Trade' : 'Open this search on Trade';
  exchange();
  help.classList.toggle('error', !!invalid);
  if (invalid) help.textContent = invalid;
  const next = invalid ? undefined : {
    revision: item.revision, league: context.league, status: status.value as ListingStatus,
    baseItem: !!beforeBase, exactBase, exactRarity, includeCorrupted: get('stateBox').hidden || includeCorrupted.checked,
    currencies, currency: priceCurrencies.find(c => c === currency), signedInMode: signed.checked, filters
  };
  if (current && next && JSON.stringify(current) === JSON.stringify(next)) {
    if (busy || (due && (trigger !== 'currency' || intent === 'currency'))) return;
    if (result && (trigger !== 'currency' || (!result.message && Date.now() - result.checkedAt < 60000))) {
      if (trigger === 'currency') results();
      return;
    }
  }
  // A previous page's deferred wait belongs to that selection only. Let
  // Market check the new key against the cache before enforcing its budgets.
  cancel();
  retryAt = 0;
  nextAuto = 0;
  clearSales();
  current = next;
  result = undefined;
  updateButtons();
  if (!current) {
    showMessage('Check the highlighted filter', invalid);
    return;
  }
  const auto = trigger === 'item' ? !!context.searchOnOpen : trigger === 'edit' && !!context.editDelay;
  preview(item, current, conditions(item, current, changeFilter), trigger === 'currency' || auto);
  if (auto && trigger === 'item') schedule(0, trigger);
  if (auto && trigger === 'edit') schedule(context.editDelay ?? 0, trigger);
  // Clicking a price currency is an explicit search action. Coalesce rapid
  // switches even when automatic searching on ordinary form edits is off.
  if (trigger === 'currency') schedule(120, trigger);
}

function hasPickOptions(item: PriceContext['item']) {
  return !!(item?.pickOptions?.length || item?.pickProperties?.length);
}

function pickRules() {
  const item = context.item;
  return item?.pickCategory && hasPickOptions(item) ? context.pickRules?.[item.pickCategory] : undefined;
}

function picked(row: FilterRow) {
  return beforeBase ? baseItemPick(row.filter, context.item!.rarity) : selectedByRule(row.filter, pickRules());
}

function suggest(reset: boolean) {
  if (reset) manualFilters = false;
  for (const row of rows) row.suggest(Number(range.value), reset, picked(row));
  refresh();
}

function loadingItem(state: boolean) {
  loading = state;
  get('workbench').inert = get('itemLine').inert = state;
  button('preferences').disabled = state;
  button('pin').disabled = state;
  if (state) {
    cancel();
    snapshot = undefined;
    hideTooltip();
    current = undefined;
    result = undefined;
  }
  updateButtons();
}

function draw(newItem: boolean, previousRows = rows) {
  const old = new Map(previousRows.map(row => [row.identity, row]));
  const root = get('rows');
  if (newItem) root.classList.remove('more-properties', 'more-modifiers');
  const position = root.scrollTop;
  gearPanel(context.item, context.game, edit => void project(edit), newItem);
  rows = drawFilters(root, context.item!, () => { manualFilters = true; refresh(); });
  const item = context.item!;
  button('pickSettings').disabled = !!beforeBase || !hasPickOptions(item);
  baseItem.setAttribute('aria-pressed', String(!!beforeBase));
  for (const row of rows) {
    row.suggest(Number(range.value), true, picked(row));
    if (!newItem) {
      const previous = old.get(row.identity);
      if (previous) row.restore(previous, manualFilters);
      else if (manualFilters) row.checkbox.checked = false;
    }
  }
  if (!newItem) root.scrollTop = position;
  refresh(newItem ? 'item' : 'edit');
}

async function project(edit: GearEdit, refreshIfUnchanged = false) {
  if (loading || (!context.item?.gear && !context.item?.catalyst)) return;
  const gear = context.item.gear;
  if (edit.catalyst === context.item.catalyst?.selected && edit.runes.every((r, i) => gear?.runes[i] === r)) {
    if (refreshIfUnchanged) refresh();
    return;
  }
  loadingItem(true);
  const order = generation;
  const response = await api.project(context.item.revision, edit).catch(() => ({} as Pick<PriceContext, 'item' | 'message'>));
  if (order !== generation) return;
  loadingItem(false);
  if (response.item) {
    context.item = response.item;
    draw(false);
  } else {
    gearPanel(context.item, context.game, edit => void project(edit));
    refresh('manual');
    showMessage('Preview unchanged', response.message || 'Try another preview option.');
  }
}

// The inline base toggle changes only scope. The separate Base item preset
// also changes rarity and selected affixes, and restores this scope on exit.
function setBaseScope(exact: boolean) {
  const item = context.item!;
  exactBase = !!item.base && (exact || !item.canRelaxBase);
  base.textContent = item.base || item.itemClass;
  base.disabled = !item.canRelaxBase || !!item.stackSize;
  if (base.disabled) {
    base.removeAttribute('aria-pressed');
    base.removeAttribute('aria-label');
    base.title = base.textContent;
    return;
  }
  base.setAttribute('aria-pressed', String(exactBase));
  base.setAttribute('aria-label', 'Match only ' + item.base);
  base.title = exactBase ? 'Only ' + item.base + ' · Click to search all ' + item.itemClass
    : 'All ' + item.itemClass + ' · Click to match only ' + item.base;
}

function setRarityScope(exact: boolean) {
  const label = context.item!.rarity;
  rarity.textContent = label;
  rarity.disabled = !/^(Normal|Magic|Rare)$/.test(label);
  exactRarity = !rarity.disabled && exact;
  if (rarity.disabled) {
    rarity.removeAttribute('aria-pressed');
    rarity.removeAttribute('aria-label');
    rarity.title = label;
    return;
  }
  rarity.setAttribute('aria-pressed', String(exactRarity));
  rarity.setAttribute('aria-label', 'Match only ' + label + ' items');
  rarity.title = exactRarity ? label + ' only · Click to include Normal, Magic and Rare items'
    : 'Click to match only ' + label + ' items';
}

function display({ item, message }: Pick<PriceContext, 'item' | 'message'>) {
  if (beforeBase) range.value = beforeBase.tolerance;
  beforeBase = undefined;
  clearSales();
  context.item = item;
  showMode(context);
  current = undefined;
  result = undefined;
  manualFilters = false;
  rows = [];
  get('panel').classList.toggle('currency-item', !!item?.stackSize);
  get('workbench').hidden = !item;
  get('welcome').hidden = !!item;
  get('name').textContent = item ? item.name || item.base || item.itemClass : 'Price check';
  get('name').dataset.rarity = item?.rarity || '';
  get('itemLine').hidden = !item;
  if (item?.stackSize) {
    get('marketResults').replaceChildren();
    get('resultInfo').textContent = '';
    retryAt = nextAuto = 0;
    updateButtons();
  }
  if (!item) {
    get('pasteHint').textContent = message || 'Hover an item in the game and press Ctrl+C to copy its advanced description.';
    get('rows').replaceChildren();
    get('marketResults').replaceChildren();
    return;
  }
  setRarityScope(false);
  const description = [
    item.unidentified && 'Unidentified', item.corrupted && 'Corrupted', item.mirrored && 'Mirrored', item.sanctified && 'Sanctified'
  ].filter(Boolean).join(' · ');
  get('subtitle').textContent = get('subtitle').title = description;
  get('name').title = get('name').textContent || '';
  baseItem.hidden = !item.base || rarity.disabled;
  baseItem.title = 'Match the base and ' + item.rarity.toLowerCase() + ' rarity' +
    (item.rarity === 'Magic' ? ' with tier 1 and 2 modifiers' : item.rarity === 'Rare'
      ? '. Select stats from fractured' + (context.game === 'poe2' ? ' and Bloodforged' : '') +
        ' modifiers without requiring a fracture' : '') +
    (item.filters.some(f => f.key === 'p-ilvl' && f.basePick) ? '. Uses the suggested crafting item level' : '') +
    '. You can still switch to the whole class. Toggle off to restore your previous filters.';
  setBaseScope(!!item.unidentified || item.rarity !== 'Rare');
  get('stateBox').hidden = !/^(Normal|Rare|Magic|Unique|Gem|Relic)$/.test(item.rarity);
  includeCorrupted.checked = true;
  draw(true);
}

function updateViewport(view: PriceViewport) {
  context.viewport = view;
  const { display, scaleFactor, gameArea, overlay, target } = view;
  const size = (s: PriceViewport['display']) => s.width + ' × ' + s.height;
  const expected = gameArea ?? display;
  get('displaySize').textContent = 'Display ' + size(display) + ' px · ' + Math.round(scaleFactor * 100) + '% scale';
  get('overlaySize').textContent = (gameArea ? 'Game ' + size(gameArea) + ' · ' : '') + 'Overlay ' + size(overlay) + ' px';
  get('overlaySize').classList.toggle('mismatch', !context.stayOpen && (Math.abs(overlay.width - expected.width) > 1 ||
    Math.abs(overlay.height - expected.height) > 1));
  get('viewportInfo').hidden = false;
  document.body.style.setProperty('--game-height', Math.round(expected.height / scaleFactor) + 'px');
  if (!context.stayOpen || document.body.dataset.source !== target?.edge || !document.body.classList.contains('stay-open')) {
    placePanel(target, expected.width / scaleFactor);
  }
}

function placePanel(target?: PriceViewport['target'], width = window.innerWidth) {
  const panel = get('panel');
  if (!target) {
    delete document.body.dataset.source;
    panel.dataset.side = context.side;
    return;
  }
  const { edge, x, panelWidth } = target;
  // Reserve the entire game panel, plus room around the point if the
  // player uses a centred UI or checked an item outside the normal grid.
  const distance = edge === 'left' ? x : width - x;
  document.body.style.setProperty('--reserved', Math.ceil(Math.max(panelWidth, distance + 20)) + 'px');
  document.body.dataset.source = edge;
  panel.dataset.side = edge;
}

async function paste(text?: string, fromHotkey = false) {
  if (modalOpen()) return;
  loadingItem(true);
  const order = generation;
  const response = await api.paste(text, fromHotkey).catch(() => ({ message: 'Could not paste this item. Copy it in the game and try again.' }));
  if (order !== generation) return;
  loadingItem(false);
  // A repeated lookup in Stay open mode keeps the panel where the user put it.
  if (!fromHotkey) placePanel();
  display(response);
}

function results() {
  if (!result || !context.item || !current) return;
  showResponse(result, context.item, context.game, context.compare, () => conditions(context.item!, current!, changeFilter));
  if (result.rows.length && !result.rates && pricingPage !== result) {
    const page = result;
    pricingPage = page;
    const { revision, league, currency } = current;
    // An unrestricted listing can use units absent from the selected currencies.
    const rates = batchRates ?? (current.currencies?.length ? snapshot?.rates : undefined) ?? api.rates(revision, league, currency);
    rates.catch(() => ({})).then(rates => {
      if (page !== result) return;
      page.rates = rates;
      results();
    });
  }
}

let batchRates: Promise<LocalRates> | undefined;
function waitForBudget(until: number) {
  return new Promise<void>(resolve => {
    const timer = window.setTimeout(() => wake?.(), Math.min(2147483647, Math.max(1, until - Date.now())));
    wake = () => { window.clearTimeout(timer); wake = undefined; resolve(); };
  });
}

function lookupSales(selection: PriceSelection, order: number) {
  clearSales();
  const item = context.item!;
  void api.sales(selection).then(rows => {
    if (generation !== order || current !== selection || context.item !== item) return;
    showSales(rows, item, context.game, !!context.salesExpanded, expanded => {
      context.salesExpanded = expanded;
      save();
    });
  }).catch(() => { /* A missing history file never blocks Trade. */ });
}

async function run(inBrowser = false, reason?: Intent, resume?: PriceCurrency[]) {
  if (!current || loading || modalOpen() || (!inBrowser && Date.now() < retryAt)) return;
  if (!inBrowser && (busy || addingLive)) return;
  cancel();
  const order = generation;
  busy = true;
  updateButtons();
  if (!inBrowser && !resume) {
    showMessage('Checking Trade…', 'Looking for priced listings in ' + current.league + '.');
    // On a stacked panel, make the results visible on an explicit search.
    // A delayed automatic search should never scroll filters out from under the user.
    if (!reason) get('results').scrollIntoView({ block: 'nearest' });
  }
  try {
    if (inBrowser) {
      const message = await api.openTrade(current);
      if (order === generation && message) showMessage('Could not open Trade', message);
    } else {
      const selection = current;
      if (!resume) lookupSales(selection, order);
      const groups = groupedCurrencies(context.game, resume ?? selection.currencies);
      // Never infer coverage of another currency from a restricted Ex/Div
      // or Chaos/Div search. Start multi-searches with equivalent prices.
      const equivalent = !resume && groups.length > 1;
      const queue: PriceCurrency[][] = equivalent ? [[]] : groups;
      const automatic = reason === 'item' || reason === 'edit';
      let combined: PriceResponse | undefined = resume ? result : undefined;
      let skipped: PriceCurrency[] = [];
      let rates: LocalRates = {};
      if (!resume) batchRates = undefined;
      if (equivalent) {
        // Use the same quote as the listings. Never wait for a slow provider.
        batchRates = snapshot?.rates ?? api.rates(selection.revision, selection.league).catch(() => ({}));
        batchRates.then(value => { rates = value; });
      }
      for (const [i, currencies] of queue.entries()) {
        const request = { ...selection, currencies, currency: currencies.length === 1 ? currencies[0] : undefined };
        let response: PriceResponse;
        // Market checks the cache first. Only a deferred response means that
        // no HTTP request ran. Never retry a server failure or a 429 here.
        do {
          if (order !== generation) return;
          if (modalOpen() || document.hidden) {
            await waitForBudget(Date.now() + 250);
            continue;
          }
          // Pace independent automatic searches only. Once a batch starts,
          // each remaining currency can use any confirmed capacity.
          response = await api.search(request, automatic && i === 0);
          if (order !== generation) return;
          const deadline = response.retryAt ?? 0;
          retryAt = response.manualAt ?? deadline;
          limits.update();
          nextAuto = response.readyAt ?? deadline;
          if (!response.deferred || !deadline) break;
          if (!i && reason) {
            busy = false;
            preview(context.item!, selection, conditions(context.item!, selection, changeFilter), true);
            schedule(0, reason);
            return;
          }
          if (!i) break;
          // The next currency is blocked by a hard limit or missing headers.
          deferredUntil = deadline;
          updateButtons();
          await waitForBudget(deadline);
          if (order !== generation) return;
          deferredUntil = 0;
          updateButtons();
        } while (true);
        if (response.loginRequired) showLoginState(false);
        if (response.message) {
          result = combined?.rows.length ? { ...combined, inexact: true, progress: 'Partial results · ' + response.message } : response;
          results();
          break;
        }
        if (!i && equivalent) {
          const first = equivalentPage(response, selection.currencies!, rates, Date.now());
          skipped = first.skipped;
          if (first.remaining.length) queue.push(...groupedCurrencies(context.game, first.remaining));
          combined = first.page;
          // A short/incomplete fetch will be replaced by all restricted pages.
          if (!first.full && first.remaining.length) combined.inexact = false;
        } else if (combined) {
          combined = mergePage(combined, response, currencies);
        } else combined = response;
        combined.progress = i + 1 < queue.length ? (i + 1) + ' of ' + queue.length + ' searches complete' : undefined;
        result = combined;
        if (combined.progress) {
          // Dispatch the next search before pricing and painting this page.
          // Still show it if the next request has to wait or fails.
          const page = combined;
          queueMicrotask(() => {
            if (order !== generation || result !== page) return;
            batchRates ??= snapshot?.rates ?? api.rates(selection.revision, selection.league).catch(() => ({}));
            results();
          });
        } else results();
      }
      if (skipped.length && result?.rows.length && !result.progress) {
        const thresholds = skipped.map(unit => '0.1 ' + units[unit]).join(' and ');
        get('skippedReason').textContent = 'First 10 under ' + thresholds;
        get('skippedSearch').hidden = false;
        button('continueSearch').onclick = () => {
          if (order === generation && current === selection) void run(false, undefined, skipped);
        };
      }
    }
  } catch {
    if (order === generation) showMessage('Search unavailable', 'Try again or open the same search on Trade.');
  } finally {
    if (order === generation) {
      busy = false;
      updateButtons();
    }
  }
}

// Saves the same search Open on Trade opens into the Live tab, stopped.
// Nothing runs until the player starts it there.
async function saveToLive() {
  if (!current || addingLive || busy) return;
  unschedule();
  const selection = current;
  const order = generation;
  addingLive = true;
  resetAddLive();
  get('addLiveText').textContent = 'Adding…';
  updateButtons();
  try {
    const answer = await api.addLive(selection);
    if (order !== generation) return;
    if (answer.ok) {
      addLive.classList.add('done');
      get('addLiveText').textContent = answer.duplicate ? 'Already in Live' : 'Added to Live';
      addLive.title = (answer.duplicate ? 'Already saved as "' : 'Saved as "') + answer.name + '". Start it from the Live tab.';
      addLiveReset = window.setTimeout(resetAddLive, 4000);
    } else {
      get('addLiveText').textContent = 'Add to Live';
      if (answer.loginRequired) showLoginState(false);
      if (answer.retryAt) { retryAt = Math.max(retryAt, answer.retryAt); limits.update(); }
      showMessage('Could not add to Live', answer.message);
    }
  } catch {
    if (order === generation) {
      get('addLiveText').textContent = 'Add to Live';
      showMessage('Could not add to Live', 'Try again in a moment.');
    }
  } finally {
    addingLive = false;
    updateButtons();
  }
}

async function start() {
  context = await api.start();
  limits.render(context.tradeLimits);
  api.onTradeLimits(limits.render);
  for (const name of context.leagues) league.add(new Option(name, name));
  get('game').textContent = context.game === 'poe2' ? 'PoE 2' : 'PoE 1';
  const pair = get('currencyPair');
  const partner = pairedWithDivine(context.game);
  pair.prepend(quick.find(option => option.dataset.currency === partner)!);
  const hint = (partner === 'exalted' ? 'Exalted' : 'Chaos') + ' and Divine share one Trade search when both are selected.';
  pair.setAttribute('aria-label', hint);
  for (const option of pair.querySelectorAll('button')) option.title += '. ' + hint;
  league.value = context.league;
  signed.checked = context.signedInMode;
  showLoginState(context.loggedIn);
  status.value = context.status;
  compare.value = context.compare ?? '';
  range.value = String(context.tolerance);
  if (context.viewport) updateViewport(context.viewport);
  api.onViewport(updateViewport);
  api.onCapture(text => { if (context.stayOpen) void paste(text, true); });
  const syncStayOpen = setupStayOpen(api, context);
  button('pin').onclick = () => {
    context.stayOpen = !context.stayOpen;
    save();
    syncStayOpen();
  };
  setupSettings(context, prefs => {
    const leagueChanged = context.league !== league.value;
    context.league = league.value;
    const loginChanged = context.loggedIn && signed.checked !== input('useLogin').checked;
    if (loginChanged) signed.checked = input('useLogin').checked;
    const gear = context.item?.gear;
    const kind = gear?.kind;
    const change = gear && kind && prefs.defaults?.[kind] !== context.defaults?.[kind];
    Object.assign(context, prefs);
    save();
    showMode(context);
    syncStayOpen();
    if (gear && change) void project(applyDefaults(gear, context), loginChanged || leagueChanged);
    else if (loginChanged || leagueChanged) refresh();
  });
  for (const id of ['mode', 'preferences']) get(id).addEventListener('click', () => {
    league.value = context.league;
    input('useLogin').checked = signed.checked;
    if (due) paused = intent;
    unschedule();
    hideTooltip();
    limits.hide();
    updateButtons();
  });
  // Native close events are queued. A previous dismissal may arrive after
  // reopening the same dialog. Only resume once, when it is actually closed.
  document.addEventListener('tier-open', () => {
    if (due) paused = intent;
    unschedule();
    hideTooltip();
    limits.hide();
    updateButtons();
  });
  document.addEventListener('close', () => {
    if (modalOpen() || !paused) return;
    const reason = paused;
    paused = undefined;
    if (reason === 'currency' || (reason === 'item' && context.searchOnOpen)) schedule(0, reason);
    else if (reason === 'edit' && context.editDelay) schedule(context.editDelay, reason);
    else refresh('manual');
  }, true);
  button('pickSettings').onclick = () => {
    const item = context.item;
    const category = item?.pickCategory;
    if (!category || !hasPickOptions(item)) return;
    if (due) paused = intent;
    unschedule();
    hideTooltip();
    configurePick(item, pickRules(), rules => {
      const saved = context.pickRules ??= {};
      if (rules) saved[category] = rules;
      else delete saved[category];
      save();
      suggest(true);
    });
  };
  baseItem.onclick = () => {
    if (beforeBase) {
      const saved = beforeBase;
      beforeBase = undefined;
      range.value = saved.tolerance;
      setBaseScope(saved.exactBase);
      setRarityScope(saved.exactRarity);
      manualFilters = saved.manual;
      draw(false, saved.rows);
    } else {
      beforeBase = { exactBase, exactRarity, rows, manual: manualFilters, tolerance: range.value };
      range.value = String(Math.min(2, Number(range.value)));
      manualFilters = false;
      setBaseScope(true);
      setRarityScope(true);
      draw(false, []);
    }
  };
  button('pick').onclick = () => suggest(true);
  button('clear').onclick = () => {
    manualFilters = true;
    for (const row of rows) row.checkbox.checked = false;
    refresh();
  };
  range.onchange = () => { save(); suggest(false); };
  signed.onchange = status.onchange = () => { save(); refresh(); };
  rarity.onclick = () => {
    setRarityScope(!exactRarity);
    refresh();
  };
  base.onclick = () => {
    setBaseScope(!exactBase);
    refresh();
  };
  includeCorrupted.onchange = () => refresh();
  for (const option of quick) option.onclick = () => {
    const id = priceCurrencies.find(c => c === option.dataset.currency);
    const active = new Set(context.currencies);
    if (!id) active.clear();
    else if (active.has(id)) active.delete(id);
    else active.add(id);
    context.currencies = priceCurrencies.filter(c => active.has(c));
    save();
    refresh('currency');
  };
  compare.onchange = () => {
    context.compareChosen = true;
    save();
    if (compare.value && !result && !busy) refresh('currency');
    else {
      refresh('manual');
      results();
    }
  };
  button('login').onclick = () => api.login();
  button('switch').onclick = () => {
    hideTooltip();
    const panel = get('panel');
    const side = panel.dataset.side === 'right' ? 'left' : 'right';
    panel.dataset.side = side;
    // A one-off move must not override automatic docking on the next check.
    if (!document.body.dataset.source) {
      context.side = side;
      save();
    }
  };
  button('paste').onclick = button('pasteAction').onclick = () => void paste();
  button('close').onclick = () => api.close();
  search.onclick = () => void run();
  open.onclick = () => void run(true);
  addLive.onclick = () => void saveToLive();
  document.addEventListener('keydown', e => {
    if (modalOpen()) return;
    if (e.key === 'Escape' && !context.stayOpen) api.close();
    if (e.key === 'Enter' && !(e.target instanceof Element && e.target.closest('select, button, summary'))) {
      e.preventDefault();
      if (!e.repeat) void run();
    }
  });
  document.addEventListener('paste', e => {
    const text = e.clipboardData?.getData('text/plain');
    if (!text || (e.target instanceof HTMLInputElement && e.target.type === 'number' && !text.includes('Item Class:'))) return;
    e.preventDefault();
    void paste(text);
  });
  document.addEventListener('mousedown', e => {
    if (!context.stayOpen && !modalOpen() && e.button === 0 && e.target instanceof Element && !get('panel').contains(e.target)) api.close();
  });
  window.addEventListener('pagehide', cancel);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && due) schedule(Math.max(0, due - Date.now()), intent);
  });
  display(context);
  syncStayOpen();
  api.ready();
}

void start().catch(() => {
  get('workbench').hidden = true;
  get('welcome').hidden = false;
  get('pasteHint').textContent = 'Price Check could not start. Close the panel and try again.';
  button('pasteAction').hidden = true;
  button('close').onclick = () => api?.close();
  api?.ready();
});
