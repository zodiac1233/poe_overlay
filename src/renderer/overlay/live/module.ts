// Live tab: add and manage saved trade live searches, and see what they found.
// Left: running searches on top, then the saved list with a name filter.
// Right: results from all running searches, newest first, each with Travel.
// Every Travel is one click; nothing here acts when a result arrives.
import { CARD_CORNERS, CARD_SECONDS, cornerLabel, filterSaved, secondsLabel, sortSaved, type LiveCardSettings, type SavedLiveSearch } from '../../../shared/liveSearch';

type LiveState = 'stopped' | 'connecting' | 'live' | 'paused' | 'signin' | 'disconnected';
interface Row { id: string; name: string; baseType: string; rarity?: string; price?: { amount: number; currency: string }; seller?: string; indexed?: string; mods: string[]; travel: boolean; }
interface Running { id: string; state: LiveState; reason?: 'user' | 'too-many'; results: number; startedAt?: number; history: Row[]; }
interface State { game: string; saved: SavedLiveSearch[]; running: Running[]; maxRunning: number; signedIn: boolean; cards?: LiveCardSettings; }
type TravelState = 'idle' | 'sending' | 'sent' | { error: string } | { confirm: string };
interface Result { searchId: string; row: Row; at: number; travel?: TravelState; }

interface LiveApi {
  state(): Promise<State>;
  addLink(link: string, name: string): Promise<{ ok: boolean; message?: string; duplicate?: boolean }>;
  start(id: string): Promise<{ ok: boolean; message?: string }>;
  stop(id: string): Promise<void>;
  stopAll(): Promise<void>;
  resume(id: string): Promise<void>;
  rename(id: string, name: string): Promise<void>;
  remove(id: string): Promise<void>;
  openSite(id: string): Promise<void>;
  travel(listingId: string, confirm?: boolean): Promise<{ kind: 'sent' } | { kind: 'confirm'; message: string } | { kind: 'error'; status?: number; message: string }>;
  pauseAll(paused: boolean): Promise<void>;
  setCardSettings(patch: Partial<LiveCardSettings>): Promise<void>;
  setSearchCards(id: string, on: boolean): Promise<void>;
  login?(): Promise<{ ok: boolean; message?: string }>;
  onState(cb: (state: State) => void): void;
  onEvent(cb: (event: any) => void): void;
}

const MAX_RESULTS = 300;
const api = (): LiveApi | undefined => (window as any).electronAPI?.live;

let state: State | undefined;
let filter = '';
let resultFilter = 'all';
let notice: { text: string; tone: 'bad' | 'ok' } | undefined;
let results: Result[] = [];
let root: HTMLElement | null = null;
let wired = false;
let visible = false;
let tick: number | undefined;
// Inputs survive re-renders so typing is never lost.
let addNode: HTMLElement | undefined;
let filterInput: HTMLInputElement | undefined;
let renaming = false;
let closeOpenMenu: (() => void) | undefined;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...children: (Node | string | null | undefined | false)[]) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (key === 'class') node.className = value; else node.setAttribute(key, value);
  }
  for (const child of children) if (child) node.append(child);
  return node;
}

function button(label: string, onClick: () => void, cls = '', title = '') {
  const b = el('button', { class: `live-btn ${cls}`.trim(), type: 'button', ...(title && { title }) }, label);
  b.addEventListener('click', event => { event.stopPropagation(); onClick(); });
  return b;
}

function ago(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h}h`;
  const d = Math.round(h / 24);
  return d < 14 ? `${d}d` : `${Math.round(d / 7)}w`;
}

function since(iso?: string): string {
  const t = Date.parse(iso ?? '');
  return t ? ago(Date.now() - t) : 'never';
}

function price(row: Row): string {
  if (!row.price) return 'no price';
  const amount = Number.isInteger(row.price.amount) ? String(row.price.amount) : row.price.amount.toFixed(2).replace(/0+$/, '');
  return `${amount} ${row.price.currency}`;
}

const searchById = (id: string) => state?.saved.find(s => s.id === id);
const runningById = (id: string) => state?.running.find(r => r.id === id);
const isRunning = (r?: Running) => !!r && (r.state === 'connecting' || r.state === 'live' || r.state === 'paused');

function statusText(r: Running): { text: string; tone: string } {
  switch (r.state) {
    case 'connecting': return { text: 'Connecting...', tone: 'warn' };
    case 'live': return { text: `Live for ${ago(Date.now() - (r.startedAt ?? Date.now()))}`, tone: 'ok' };
    case 'paused': return r.reason === 'too-many'
      ? { text: 'Paused: over 60 results a minute. Narrow the search or resume.', tone: 'warn' }
      : { text: 'Paused', tone: 'warn' };
    case 'signin': return { text: 'Needs sign-in. Click Sign in below to reconnect.', tone: 'bad' };
    case 'disconnected': return { text: 'Lost the connection after 3 retries.', tone: 'bad' };
    default: return { text: 'Stopped', tone: '' };
  }
}

function hydrateResults(next: State) {
  if (results.length) return;
  const restored: Result[] = [];
  for (const run of next.running) {
    for (const row of run.history ?? []) {
      const at = Date.parse(row.indexed ?? '') || Date.now();
      restored.push({ searchId: run.id, row, at });
    }
  }
  if (!restored.length) return;
  restored.sort((a, b) => b.at - a.at);
  results = restored.slice(0, MAX_RESULTS);
}

async function act(fn: () => Promise<{ ok: boolean; message?: string } | void>) {
  try {
    const result = await fn();
    notice = result && !result.ok ? { text: result.message || 'That did not work.', tone: 'bad' } : undefined;
  } catch (error) {
    notice = { text: String(error), tone: 'bad' };
  }
  await refresh();
}

async function refresh() {
  const live = api();
  if (!live) return;
  try {
    state = await live.state();
    if (state) hydrateResults(state);
  } catch { /* overlay closing */ }
  updateBadge();
  render();
}

// ---------- Left: searches ----------

function renderAdd(): HTMLElement {
  if (addNode) return addNode;
  const link = el('input', { class: 'live-input', placeholder: 'Paste a trade search link', 'aria-label': 'Trade search link' }) as HTMLInputElement;
  const name = el('input', { class: 'live-input live-name-input', placeholder: 'Name (optional)', 'aria-label': 'Name' }) as HTMLInputElement;
  const add = async () => {
    if (!link.value.trim()) return;
    const live = api(); if (!live) return;
    const result = await live.addLink(link.value, name.value);
    if (result.ok) {
      notice = result.duplicate ? { text: 'That search is already saved.', tone: 'ok' } : undefined;
      link.value = ''; name.value = '';
    } else {
      notice = { text: result.message || 'Could not add that link.', tone: 'bad' };
    }
    await refresh();
  };
  for (const input of [link, name]) input.addEventListener('keydown', e => { if (e.key === 'Enter') void add(); });
  addNode = el('div', { class: 'live-add' }, link, name, button('Add', () => void add(), 'primary'));
  return addNode;
}

function renderRunning(): HTMLElement | null {
  if (!state) return null;
  const rows = state.saved.map(s => ({ s, r: runningById(s.id) }))
    .filter(({ r }) => r && r.state !== 'stopped');
  if (!rows.length) return null;
  const count = rows.filter(({ r }) => isRunning(r)).length;
  const list = el('div', { class: 'live-running' },
    el('div', { class: 'live-label' }, el('span', {}, 'Running'), el('em', {}, `${count} of ${state.maxRunning}`)));
  for (const { s, r } of rows) {
    const status = statusText(r!);
    const actions = el('div', { class: 'live-actions' });
    if (r!.state === 'paused') actions.append(button('Resume', () => void act(async () => api()?.resume(s.id)), 'small'));
    if (r!.state === 'disconnected' || r!.state === 'signin') actions.append(button('Retry', () => void act(async () => api()?.start(s.id)), 'small'));
    actions.append(cardsToggle(s));
    actions.append(button(isRunning(r) ? 'Stop' : 'Clear', () => void act(async () => api()?.stop(s.id)), 'small'));
    list.append(el('div', { class: `live-run live-${r!.state}` },
      el('div', { class: 'live-run-text' },
        el('div', { class: 'live-run-name', title: `${s.name}\n${s.league}` }, el('span', { class: 'live-dot' }),
          el('span', { class: 'live-run-title' }, s.name),
          el('b', { title: 'Results this run' }, String(r!.results))),
        el('div', { class: `live-run-status ${status.tone}` }, status.text)),
      actions));
  }
  return list;
}

function renderSaved(): HTMLElement {
  const wrap = el('div', { class: 'live-saved' });
  const head = el('div', { class: 'live-label' }, el('span', {}, 'Saved'), el('em', {}, 'last run'));
  const list = el('div', { class: 'live-saved-list' });
  if (!filterInput) {
    filterInput = el('input', { class: 'live-input live-filter', placeholder: 'Filter by name', 'aria-label': 'Filter saved searches' }) as HTMLInputElement;
    filterInput.addEventListener('input', () => {
      filter = filterInput!.value;
      const current = root?.querySelector('.live-saved-list') as HTMLElement | null;
      if (current) renderSavedList(current);
    });
  }
  wrap.append(head, el('div', { class: 'live-filter-line' }, filterInput), list);
  renderSavedList(list);
  return wrap;
}

function renderSavedList(list: HTMLElement) {
  closeOpenMenu?.();
  list.replaceChildren();
  if (!state) return;
  const idle = sortSaved(state.saved).filter(s => !runningById(s.id) || runningById(s.id)!.state === 'stopped');
  const shown = filterSaved(idle, filter);
  if (!state.saved.length) {
    list.append(el('div', { class: 'live-empty' }, 'No saved searches yet. Paste a trade search link above, or click "Add to Live" in Price Check.'));
    return;
  }
  if (!shown.length) {
    list.append(el('div', { class: 'live-empty' }, idle.length ? 'Nothing matches that filter.'
      : state.running.some(isRunning) ? 'Every saved search is running.' : 'All saved searches are listed above.'));
    return;
  }
  const full = state.running.filter(isRunning).length >= state.maxRunning;
  for (const s of shown) {
    const name = el('span', { class: 'live-saved-name', title: `${s.name}\n${s.league}` }, s.name);
    const row = el('div', { class: 'live-saved-row' },
      name,
      el('span', { class: 'live-muted live-when' }, since(s.lastRunAt)),
      button('Start', () => void act(async () => api()?.start(s.id)), 'small start', full ? `At most ${state.maxRunning} at once. Stop one first.` : ''),
      menuButton(s, name, list));
    if (full) (row.querySelector('.start') as HTMLButtonElement).disabled = true;
    list.append(row);
  }
}

/** Per-search switch: does this search put cards over the game. */
function cardsToggle(s: SavedLiveSearch): HTMLElement {
  const globalOff = state?.cards && !state.cards.enabled;
  const b = button('Cards', () => void act(async () => api()?.setSearchCards(s.id, !s.cards)), 'small toggle',
    globalOff ? 'In-game cards are off for all searches (switch in Results).' : s.cards ? 'Cards for this search are on. Click to turn off.' : 'Cards for this search are off. Click to turn on.');
  b.setAttribute('aria-pressed', String(!!s.cards));
  if (globalOff) b.classList.add('muted');
  return b;
}

function cardsControls(): HTMLElement | null {
  const cards = state?.cards;
  if (!cards) return null;
  const toggle = el('label', { class: 'live-switch', title: 'Show new results with Travel as cards over the game. Only the cards take clicks.' });
  const box = el('input', { type: 'checkbox' }) as HTMLInputElement;
  box.checked = cards.enabled;
  box.addEventListener('change', () => void act(async () => api()?.setCardSettings({ enabled: box.checked })));
  toggle.append(box, 'In-game cards');
  const select = <T extends string | number>(label: string, values: readonly T[], current: T, text: (v: T) => string, patch: (v: T) => Partial<LiveCardSettings>) => {
    const sel = el('select', { class: 'live-select', 'aria-label': label, title: label }) as HTMLSelectElement;
    for (const v of values) { const o = new Option(text(v), String(v)); o.selected = v === current; sel.append(o); }
    sel.disabled = !cards.enabled;
    sel.addEventListener('change', () => {
      const picked = values.find(v => String(v) === sel.value);
      if (picked !== undefined) void act(async () => api()?.setCardSettings(patch(picked)));
    });
    return sel;
  };
  return el('div', { class: 'live-cards-bar' }, toggle,
    select('Card corner', CARD_CORNERS, cards.corner, cornerLabel, corner => ({ corner })),
    select('How long cards stay', CARD_SECONDS, cards.seconds, secondsLabel, seconds => ({ seconds })));
}

function menuButton(s: SavedLiveSearch, nameEl: HTMLElement, scroller: HTMLElement): HTMLElement {
  const wrap = el('span', { class: 'live-menu-wrap' });
  const menu = el('div', { class: 'live-menu', role: 'menu' });
  let armedDelete = false;
  let deleteBtn: HTMLButtonElement | undefined;
  const close = () => {
    armedDelete = false;
    if (deleteBtn) deleteBtn.textContent = 'Delete';
    menu.remove();
    document.removeEventListener('click', close);
    if (closeOpenMenu === close) closeOpenMenu = undefined;
  };
  const item = (label: string, fn: () => void, cls = '', keepOpen = false) => {
    const b = el('button', { class: `live-menu-item ${cls}`.trim(), type: 'button', role: 'menuitem' }, label) as HTMLButtonElement;
    b.addEventListener('click', e => { e.stopPropagation(); if (!keepOpen) close(); fn(); });
    return b;
  };
  // Inline two-click delete avoids native window.confirm(), which blurs and
  // hides an unpinned overlay window.
  deleteBtn = item('Delete', () => {
    if (!armedDelete) {
      armedDelete = true;
      deleteBtn!.textContent = 'Confirm delete?';
      return;
    }
    close();
    void act(async () => api()?.remove(s.id));
  }, 'danger', true);
  menu.append(
    item('Rename', () => startRename(s, nameEl)),
    item(s.cards ? 'In-game cards: on' : 'In-game cards: off', () => void act(async () => api()?.setSearchCards(s.id, !s.cards))),
    item('Open on trade site', () => void api()?.openSite(s.id)),
    deleteBtn);
  const toggle = button('⋯', () => {
    if (menu.isConnected) { close(); return; }
    closeOpenMenu?.();
    const listRect = scroller.getBoundingClientRect();
    const btnRect = toggle.getBoundingClientRect();
    menu.classList.toggle('up', listRect.height > 0 && btnRect.bottom + 145 > listRect.bottom);
    wrap.append(menu);
    closeOpenMenu = close;
    setTimeout(() => document.addEventListener('click', close), 0);
  }, 'small icon', 'More');
  wrap.append(toggle);
  return wrap;
}

function startRename(s: SavedLiveSearch, nameEl: HTMLElement) {
  const input = el('input', { class: 'live-input live-rename', value: s.name, 'aria-label': 'New name' }) as HTMLInputElement;
  let done = false;
  renaming = true;
  const finish = (save: boolean) => {
    if (done) return; done = true; renaming = false;
    if (save && input.value.trim() && input.value.trim() !== s.name) void act(async () => api()?.rename(s.id, input.value));
    else render();
  };
  input.addEventListener('keydown', e => { if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); });
  input.addEventListener('blur', () => finish(true));
  nameEl.replaceWith(input);
  input.focus(); input.select();
}

// ---------- Right: results ----------

function renderResults(): HTMLElement {
  const wrap = el('section', { class: 'live-results' });
  const names = new Map<string, string>();
  for (const r of results) names.set(r.searchId, searchById(r.searchId)?.name ?? 'Removed search');
  const chips = el('div', { class: 'live-chips' });
  const chip = (id: string, label: string) => {
    const b = button(label, () => { resultFilter = id; render(); }, 'chip', label);
    b.setAttribute('aria-pressed', String(resultFilter === id));
    chips.append(b);
  };
  chip('all', 'All');
  for (const [id, name] of names) chip(id, name);
  if (resultFilter !== 'all' && !names.has(resultFilter)) resultFilter = 'all';
  const travelable = results.filter(r => r.row.travel).length;
  wrap.append(el('div', { class: 'live-offer-head' },
    el('div', {}, el('h2', {}, 'Results'),
      el('span', { class: 'live-info' }, results.length ? `Newest first · ${results.length} this session · ${travelable} with Travel` : 'Newest first')),
    results.length ? button('Clear', () => { results = []; render(); }, 'small') : null));
  const controls = cardsControls();
  if (controls) wrap.append(controls);
  if (names.size) wrap.append(chips);
  const list = el('div', { class: 'live-result-list' });
  const shown = results.filter(r => resultFilter === 'all' || r.searchId === resultFilter);
  if (!shown.length) {
    list.append(el('div', { class: 'live-empty' }, state?.running.some(isRunning)
      ? 'Waiting for new listings. They show here as they arrive.'
      : 'Start a saved search to see new listings here. Nothing travels unless you click Travel.'));
  }
  for (const r of shown) list.append(renderResult(r, names.get(r.searchId) ?? ''));
  wrap.append(list);
  return wrap;
}

function renderResult(r: Result, searchName: string): HTMLElement {
  const row = r.row;
  const title = [row.name, row.baseType].filter(Boolean).join(' · ') || 'Item';
  const travel = el('div', { class: 'live-travel' });
  if (r.travel === 'sent') {
    travel.append(el('span', { class: 'live-sent' }, 'Travel sent'));
  } else if (!row.travel) {
    if (searchById(r.searchId)) {
      travel.append(button('Open on Trade', () => void api()?.openSite(r.searchId), 'small', 'This seller does not offer Travel to Hideout'));
    } else {
      travel.append(el('span', { class: 'live-muted' }, 'No Travel'));
    }
  } else {
    const confirm = isConfirm(r.travel);
    const b = button(r.travel === 'sending' ? 'Sending...' : confirm ? 'Travel anyway?' : 'Travel', () => void doTravel(r, confirm), confirm ? 'primary travel warn' : 'primary travel');
    if (r.travel === 'sending') (b as HTMLButtonElement).disabled = true;
    travel.append(b);
  }
  const error = isConfirm(r.travel) ? el('div', { class: 'live-travel-msg' }, r.travel.confirm)
    : r.travel && typeof r.travel === 'object' && 'error' in r.travel ? el('div', { class: 'live-travel-msg' }, `Site answered: ${r.travel.error}`) : null;
  return el('div', { class: `live-result${r.travel === 'sent' ? ' done' : ''}` },
    el('div', { class: 'live-result-main' },
      el('div', { class: 'live-price-line' },
        el('b', row.price ? {} : { class: 'none' }, price(row)),
        row.seller ? el('span', { class: 'live-seller' }, row.seller) : null,
        el('time', {}, `${ago(Date.now() - r.at)} ago`)),
      el('div', { class: 'live-result-title', 'data-rarity': row.rarity || 'Normal', title }, title),
      row.mods.length ? el('div', { class: 'live-result-mods' }, row.mods.join(' · ')) : null,
      el('small', {}, searchName)),
    travel,
    error);
}

function allPaused() {
  const running = state?.running.filter(isRunning) ?? [];
  return running.length > 0 && running.every(r => r.state === 'paused');
}

function isConfirm(state: TravelState | undefined): state is { confirm: string } {
  return !!state && typeof state === 'object' && 'confirm' in state;
}

/** One click, one request. The second click on "Travel anyway?" is the confirm. */
async function doTravel(r: Result, confirm = false) {
  if (r.travel === 'sending' || r.travel === 'sent') return;
  const live = api(); if (!live) return;
  r.travel = 'sending'; render();
  try {
    const answer = await live.travel(r.row.id, confirm);
    if (!answer || typeof answer !== 'object' || !('kind' in answer)) {
      r.travel = { error: 'Could not reach XileHUD.' };
    } else {
      r.travel = answer.kind === 'sent' ? 'sent' : answer.kind === 'confirm' ? { confirm: answer.message } : { error: answer.message };
    }
  } catch (error) {
    r.travel = { error: String(error) };
  }
  render();
}

// ---------- Shell ----------

function render() {
  if (!root || !visible || renaming) return;
  closeOpenMenu?.();
  const scroll = root.querySelector('.live-result-list')?.scrollTop ?? 0;
  const savedScroll = root.querySelector('.live-saved-list')?.scrollTop ?? 0;
  // Moving a focused input in the DOM drops focus; put it back afterwards.
  const focused = document.activeElement instanceof HTMLInputElement && root.contains(document.activeElement) ? document.activeElement : null;
  const caret = focused ? [focused.selectionStart, focused.selectionEnd] as const : undefined;
  const running = state?.running.filter(isRunning).length ?? 0;
  const head = el('div', { class: 'live-bar' },
    el('h2', {}, 'Searches', el('span', { class: 'live-count' }, String(state?.saved.length ?? 0))),
    running ? el('div', { class: 'live-actions' },
      allPaused() ? button('Resume all', () => void act(async () => api()?.pauseAll(false))) : button('Pause all', () => void act(async () => api()?.pauseAll(true))),
      button('Stop all', () => void act(async () => api()?.stopAll()))) : null);
  const siteHost = state?.game === 'poe2' ? 'pathofexile2.com' : 'pathofexile.com';
  const needsSignin = !state?.signedIn || !!state?.running.some(r => r.state === 'signin');
  const signInBtn = needsSignin && api()?.login
    ? button('Sign in', () => void act(async () => api()?.login?.()), 'small start')
    : null;
  const account = el('div', { class: 'live-account' },
    el('span', { class: needsSignin ? 'live-signed bad' : 'live-signed ok' },
      !state?.signedIn ? `Not signed in to ${siteHost}` : needsSignin ? `Session expired on ${siteHost}` : `Signed in to ${siteHost}`),
    signInBtn ?? el('span', {}, 'One click, one Travel'));
  const left = el('section', { class: 'live-left' }, head, renderAdd(),
    notice ? el('div', { class: `live-notice ${notice.tone}` }, notice.text) : null,
    renderRunning(), renderSaved(), account);
  root.replaceChildren(el('div', { class: 'live-body' }, left, renderResults()));
  const list = root.querySelector('.live-result-list'); if (list) list.scrollTop = scroll;
  const saved = root.querySelector('.live-saved-list'); if (saved) saved.scrollTop = savedScroll;
  if (focused?.isConnected) { focused.focus(); if (caret) focused.setSelectionRange(caret[0], caret[1]); }
}

function onEvent(event: any) {
  if (!event || typeof event !== 'object') return;
  if (event.type === 'rows' && Array.isArray(event.rows)) {
    const at = Date.now();
    results = [...event.rows.map((row: Row) => ({ searchId: event.searchId, row, at })), ...results].slice(0, MAX_RESULTS);
    const run = runningById(event.searchId);
    if (run) run.results = typeof event.totalResults === 'number' ? event.totalResults : run.results + event.rows.length;
    updateBadge();
    render();
  } else if (event.type === 'state' || event.type === 'signin') {
    void refresh();
  } else if (event.type === 'travel' && typeof event.listingId === 'string') {
    for (const r of results) if (r.row.id === event.listingId) r.travel = event.state;
    render();
  } else if (event.type === 'fetch-failed') {
    const msg = String(event.error ?? 'Could not fetch listing.');
    notice = { text: /^lookup/i.test(msg) ? msg : `Lookup failed: ${msg}`, tone: 'bad' };
    render();
  }
}

function updateBadge() {
  const badge = document.getElementById('liveTabCount');
  if (!badge) return;
  const running = state?.running.filter(isRunning).length ?? 0;
  badge.textContent = running ? String(running) : '';
  badge.style.display = running ? '' : 'none';
}

export function init() {
  if (wired) return;
  const live = api();
  if (!live) return;
  wired = true;
  root = document.getElementById('liveContainer');
  live.onEvent(onEvent);
  live.onState(next => { state = next; hydrateResults(next); updateBadge(); render(); });
  void refresh();
}

export function onEnterView() {
  init();
  visible = true;
  void refresh();
  // Keep "Live for", "ago" and the last-run times current without clobbering open menus.
  if (tick === undefined) tick = window.setInterval(() => { if (!closeOpenMenu) render(); }, 15_000);
}

export function onLeaveView() {
  visible = false;
  closeOpenMenu?.();
  if (tick !== undefined) { clearInterval(tick); tick = undefined; }
}
