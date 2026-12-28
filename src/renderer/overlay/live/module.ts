// Live tab: add and manage saved trade live searches, and see what they found.
// Left: running searches on top, then the saved list with a name filter.
// Right: results from all running searches, newest first, each with Travel.
// Every Travel is one click; nothing here acts when a result arrives.
import { CARD_CORNERS, CARD_SECONDS, cornerLabel, filterSaved, secondsLabel, sortSaved, type LiveBounds, type LiveEdit, type LiveFilters, type LiveCardSettings, type SavedLiveSearch } from '../../../shared/liveSearch';

type LiveState = 'stopped' | 'connecting' | 'live' | 'paused' | 'signin' | 'disconnected';
interface Row { id: string; name: string; baseType: string; rarity?: string; price?: { amount: number; currency: string }; seller?: string; indexed?: string; mods: string[]; travel: boolean; }
interface Running { id: string; state: LiveState; reason?: 'user' | 'too-many'; results: number; lastMatchAt?: number; skipped?: number; opened?: boolean; noAnswer?: boolean; startedAt?: number; retryAt?: number; history: Row[]; }
interface State { game: string; saved: SavedLiveSearch[]; running: Running[]; maxRunning: number; startBlockedUntil?: number; signedIn: boolean; cards?: LiveCardSettings; travel?: Record<string, TravelState>; }
type TravelState = 'idle' | 'sending' | 'sent' | { error: string } | { confirm: string };
interface Result { searchId: string; row: Row; at: number; travel?: TravelState; }

interface LiveApi {
  state(): Promise<State>;
  addLink(link: string, name: string): Promise<{ ok: boolean; message?: string; duplicate?: boolean }>;
  start(id: string): Promise<{ ok: boolean; message?: string }>;
  stop(id: string): Promise<void>;
  stopAll(): Promise<void>;
  resume(id: string): Promise<void>;
  editor(id: string): Promise<{ original: string; link: string; filters?: LiveFilters } | undefined>;
  edit(id: string, changes: LiveEdit): Promise<{ ok: boolean; message?: string }>;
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
let notice: { text: string; tone: 'bad' | 'ok'; lookup?: boolean } | undefined;
let results: Result[] = [];
// New results wait here while the pointer is in use on the list, so a row never
// slides under the cursor and takes a Travel click meant for another item.
let waiting: Result[] = [];
const HOLD_MS = 8_000;
let pointerAt = 0;
let holdTimer: number | undefined;
/** When rows last moved down. A click this soon after was aimed at another row. */
let shiftedAt = -1_000;
let hydrated = false;
/** Search ids in the order their first result came, so filter buttons stay put. */
let chipOrder: string[] = [];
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
  const amount = Number(row.price.amount.toFixed(row.price.amount < 1 ? 4 : 2));
  return `${amount} ${row.price.currency}`;
}

const searchById = (id: string) => state?.saved.find(s => s.id === id);
const runningById = (id: string) => state?.running.find(r => r.id === id);
const isRunning = (r?: Running) => !!r && (r.state === 'connecting' || r.state === 'live' || r.state === 'paused');
const startsBlocked = () => (state?.startBlockedUntil ?? 0) > Date.now();

function startButton(label: string, click: () => void, cls = 'small', title = 'Opens a new Live connection. Trade may count this as another start.') {
  const b = button(label, click, cls, title);
  b.disabled = startsBlocked();
  return b;
}

function remaining(until: number): string {
  const seconds = Math.max(0, Math.ceil((until - Date.now()) / 1000));
  return seconds > 60 ? `${Math.ceil(seconds / 60)}m` : `${seconds}s`;
}

function statusText(r: Running): { text: string; tone: string } {
  switch (r.state) {
    case 'connecting': return { text: r.retryAt ? `One retry in ${remaining(r.retryAt)}` : 'Connecting...', tone: 'warn' };
    case 'live': return r.lastMatchAt !== undefined
      ? { text: `Last match ${ago(Date.now() - r.lastMatchAt)} ago`, tone: 'ok' }
      : { text: `Connected ${ago(Date.now() - (r.startedAt ?? Date.now()))} · No matches yet`, tone: '' };
    case 'paused': return r.reason === 'too-many'
      ? { text: 'Paused: over 60 results a minute. Narrow the search or resume.', tone: 'warn' }
      : { text: 'Paused', tone: 'warn' };
    case 'signin': return { text: 'Sign in below, then click Retry.', tone: 'bad' };
    case 'disconnected': return { text: r.noAnswer
      ? 'Trade did not answer. Retry when ready.' : r.opened === false
      ? 'Could not connect. Retry when ready.'
      : 'Disconnected. Retry when ready.', tone: 'bad' };
    default: return { text: 'Stopped', tone: '' };
  }
}

function hydrateResults(next: State) {
  // Once per load. Later rows arrive as events, and cleared ones stay cleared.
  if (hydrated) return;
  hydrated = true;
  const known = new Set(results.map(r => r.searchId + '|' + r.row.id));
  const restored: Result[] = [];
  for (const run of next.running) {
    for (const row of run.history ?? []) {
      const at = Date.parse(row.indexed ?? '') || Date.now();
      if (known.has(run.id + '|' + row.id)) continue;
      restored.push({ searchId: run.id, row, at, travel: next.travel?.[row.id] });
    }
  }
  if (!restored.length) return;
  results = [...results, ...restored].sort((a, b) => b.at - a.at).slice(0, MAX_RESULTS);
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
    if (r!.state === 'paused') actions.append(startButton('Resume', () => void act(async () => api()?.resume(s.id))));
    if (r!.state === 'disconnected') actions.append(startButton('Retry', () => void act(async () => api()?.start(s.id))));
    actions.append(cardsToggle(s));
    actions.append(button(isRunning(r) ? 'Stop' : 'Clear', () => void act(async () => api()?.stop(s.id)), 'small'));
    list.append(el('div', { class: `live-run live-${r!.state}`, 'data-id': s.id },
      el('div', { class: 'live-run-text' },
        el('div', { class: 'live-run-name', title: `${s.name}\n${s.league}` }, el('span', { class: 'live-dot' }),
          el('span', { class: 'live-run-title' }, s.name),
          el('b', { title: 'Match notifications this run' + (r!.skipped ? `. ${r!.skipped} came too fast to look up` : '') }, String(r!.results))),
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
    const row = el('div', { class: 'live-saved-row', 'data-id': s.id },
      name,
      el('span', { class: 'live-muted live-when' }, since(s.lastRunAt)),
      startButton('Start', () => void act(async () => api()?.start(s.id)), 'small start', full ? `At most ${state.maxRunning} at once. Stop one first.` : undefined),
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
    document.removeEventListener('keydown', onKey, true);
    scroller.removeEventListener('scroll', close);
    window.removeEventListener('resize', close);
    if (closeOpenMenu === close) closeOpenMenu = undefined;
    renderSoon();
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    close();
    toggle.focus();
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
    item('Edit search', () => void startEdit(s)),
    item('Rename', () => startRename(s, nameEl)),
    item(s.cards ? 'In-game cards: on' : 'In-game cards: off', () => void act(async () => api()?.setSearchCards(s.id, !s.cards))),
    item('Open on trade site', () => void api()?.openSite(s.id)),
    deleteBtn);
  const toggle = button('⋯', () => {
    if (menu.isConnected) { close(); return; }
    closeOpenMenu?.();
    // Outside the scrolling list, which would cut it off.
    root!.append(menu);
    const button = toggle.getBoundingClientRect();
    const size = menu.getBoundingClientRect();
    const below = button.bottom + 3;
    menu.style.top = `${Math.max(4, below + size.height > window.innerHeight - 4 ? button.top - 3 - size.height : below)}px`;
    menu.style.left = `${Math.max(4, button.right - size.width)}px`;
    closeOpenMenu = close;
    document.addEventListener('keydown', onKey, true);
    scroller.addEventListener('scroll', close);
    window.addEventListener('resize', close);
    setTimeout(() => { if (closeOpenMenu === close) document.addEventListener('click', close); }, 0);
  }, 'small icon', 'More');
  wrap.append(toggle);
  return wrap;
}

async function startEdit(s: SavedLiveSearch) {
  const live = api();
  if (!live || !root || root.querySelector('.live-editor')) return;
  const initial = await live.editor(s.id).catch(() => undefined);
  if (root.querySelector('.live-editor')) return;
  if (!initial || !visible || !searchById(s.id)) {
    notice = { tone: 'bad', text: 'Could not open this search. Try again.' };
    renderSoon();
    return;
  }
  const dialog = el('dialog', { class: 'live-editor', 'aria-label': 'Edit search' });
  const name = el('input', { class: 'live-input', 'aria-label': 'Search name', maxlength: '80', value: s.name });
  const link = el('input', { class: 'live-input', 'aria-label': 'Updated Trade link', value: initial.link });
  link.onfocus = () => link.select();
  const error = el('div', { class: 'live-edit-error', role: 'alert' });
  const content = el('div', { class: 'live-edit-content' }, el('label', {}, 'Name', name));
  const filters = initial.filters;
  const local = el('div', { class: 'live-edit-local' });
  const byLink = el('div', { class: 'live-edit-link' },
    button('Open on trade site', () => void live.openSite(s.id), 'small start'),
    el('span', {}, (filters ? '' : "This link doesn't include filters XileHUD can edit. ") + 'Change them on Trade, run the search and paste the new link here.'),
    link);
  if (filters) {
    const tabs = el('div', { class: 'live-actions' });
    const mode = (useLink: boolean) => {
      byLink.hidden = !useLink;
      local.hidden = useLink;
      localButton.setAttribute('aria-pressed', String(!useLink));
      linkButton.setAttribute('aria-pressed', String(useLink));
      error.textContent = '';
    };
    const localButton = button('Filters', () => mode(false), 'small toggle');
    const linkButton = button('Replace link', () => mode(true), 'small toggle');
    tabs.append(localButton, linkButton);
    content.append(tabs);
    mode(false);
    const select = (label: string, key: 'status' | 'currency' | 'rarity', options: string[][]) => {
      const sel = el('select', { class: 'live-select', 'aria-label': label });
      for (const [id, text] of options) sel.add(new Option(text, id, false, filters[key] === id));
      sel.onchange = () => { filters[key] = sel.value; };
      return sel;
    };
    const status = select('Listing type', 'status', [['securable', 'Instant buyout'], ['available', 'Buyout + online'], ['online', 'Online only'], ['any', 'Any status']]);
    const currency = select('Price currency', 'currency', [['', 'Any currency'], ['divine', 'Divine'], ['exalted', 'Exalted'], ['chaos', 'Chaos'],
      s.game === 'poe2' ? ['exalted_divine', 'Exalted + Divine'] : ['chaos_divine', 'Chaos + Divine']]);
    if (filters.currency && currency.value !== filters.currency) currency.add(new Option(filters.currency, filters.currency, true, true));
    const limit = (value: LiveBounds, key: 'min' | 'max', label: string) => {
      const input = el('input', { class: 'live-input', 'aria-label': label + ' ' + key, inputmode: 'decimal',
        placeholder: key === 'min' ? 'Min' : 'Max', value: String(value[key] ?? '') });
      input.oninput = () => {
        const n = input.value.trim().replace(',', '.');
        value[key] = !n ? undefined : /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(n) ? Number(n) : NaN;
      };
      return input;
    };
    local.append(el('label', { class: 'live-edit-status' }, 'Listing type', status));
    if (filters.rarity) local.append(el('label', { class: 'live-edit-status' }, 'Rarity',
      select('Rarity', 'rarity', [['normal', 'Normal'], ['magic', 'Magic'], ['rare', 'Rare'], ['nonunique', 'Non-unique']])));
    const headings = (label: string) => el('div', { class: 'live-edit-range live-info' },
      el('span', {}, label), el('span', {}, 'Min'), el('span', {}, 'Max'));
    local.append(headings('Price'),
      el('div', { class: 'live-edit-range' }, currency, limit(filters.price, 'min', 'Price'), limit(filters.price, 'max', 'Price')));
    if (filters.ranges.length) local.append(headings('Item filters'));
    for (const row of filters.ranges) {
      const check = el('input', { type: 'checkbox' });
      check.checked = row.enabled;
      const line = el('div', { class: 'live-edit-range' }, el('label', {}, check, row.label));
      if (!row.presence) line.append(limit(row, 'min', row.label), limit(row, 'max', row.label));
      check.onchange = () => {
        row.enabled = check.checked;
        line.querySelectorAll<HTMLInputElement>('.live-input').forEach(input => input.disabled = !row.enabled);
      };
      local.append(line);
    }
    if (filters.ranges.length) local.append(el('span', { class: 'live-edit-note' }, 'Unchecked filters are removed when you save.'));
    content.append(local);
  }
  content.append(byLink);
  const cancel = button('Cancel', () => dialog.close());
  const save = button('Save changes', async () => {
    if (save.disabled) return;
    const useLink = !byLink.hidden;
    if (useLink && !link.value.trim()) { error.textContent = 'Paste a Trade search link.'; return; }
    save.disabled = cancel.disabled = true;
    save.textContent = 'Saving…';
    content.inert = true;
    try {
      const answer = await live.edit(s.id, { original: initial.original, name: name.value,
        ...(useLink ? { link: link.value.trim() } : { filters }) });
      if (!answer.ok) { error.textContent = answer.message || 'Could not save changes.'; return; }
      notice = undefined;
      dialog.close();
      await refresh();
    } catch { error.textContent = 'Could not save changes. Try again.'; }
    finally { content.inert = false; save.disabled = cancel.disabled = false; save.textContent = 'Save changes'; }
  }, 'primary');
  dialog.addEventListener('cancel', event => { if (save.disabled) event.preventDefault(); });
  dialog.addEventListener('close', () => dialog.remove());
  dialog.addEventListener('keydown', event => {
    if (event.key === 'Enter' && event.target instanceof HTMLInputElement && !event.isComposing) {
      event.preventDefault();
      save.click();
    }
  });
  dialog.append(el('div', { class: 'live-bar' }, el('h2', {}, 'Edit search'), el('span', { class: 'live-info' }, s.league)),
    content, error, el('div', { class: 'live-edit-footer' }, cancel, save));
  root.append(dialog);
  dialog.showModal();
  (filters ? name : link).select();
}

function startRename(s: SavedLiveSearch, nameEl: HTMLElement) {
  const input = el('input', { class: 'live-input live-rename', value: s.name, 'aria-label': 'New name' }) as HTMLInputElement;
  let done = false;
  renaming = true;
  const finish = (save: boolean) => {
    if (done) return; done = true; renaming = false;
    if (save && input.value.trim() && input.value.trim() !== s.name) { forget('saved'); void act(async () => api()?.rename(s.id, input.value)); }
    else { forget('saved'); renderSoon(); }
  };
  input.addEventListener('keydown', e => { if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); });
  input.addEventListener('blur', () => finish(true));
  nameEl.replaceWith(input);
  input.focus(); input.select();
}

// ---------- Right: results ----------

const shownResults = () => results.filter(r => resultFilter === 'all' || r.searchId === resultFilter);

function chipNames() {
  const present = new Set(results.map(r => r.searchId));
  chipOrder = [...chipOrder.filter(id => present.has(id)), ...[...present].filter(id => !chipOrder.includes(id)).reverse()];
  if (resultFilter !== 'all' && !present.has(resultFilter)) resultFilter = 'all';
  return new Map(chipOrder.map(id => [id, searchById(id)?.name ?? 'Removed search']));
}

function renderResultsHead(): HTMLElement {
  const travelable = results.filter(r => r.row.travel).length;
  const all = resultFilter === 'all';
  return el('div', { class: 'live-offer-head' },
    el('div', {}, el('h2', {}, 'Results'),
      el('span', { class: 'live-info' }, results.length ? `Newest first · ${results.length} this session · ${travelable} with Travel` : 'Newest first')),
    el('div', { class: 'live-actions' },
      waiting.length ? button(`Show ${waiting.length} new`, () => { showWaiting(); render(); }, 'small start', 'New results wait while you use the mouse on the list, so rows do not move under it.') : null,
      results.length ? button(all ? 'Clear' : 'Clear these', () => {
        results = all ? [] : results.filter(r => r.searchId !== resultFilter);
        waiting = all ? [] : waiting.filter(r => r.searchId !== resultFilter);
        render();
      }, 'small') : null));
}

function renderChips(names: Map<string, string>): HTMLElement | null {
  if (!names.size) return null;
  const chips = el('div', { class: 'live-chips' });
  for (const [id, label] of [['all', 'All'], ...names]) {
    const b = button(label, () => { resultFilter = id; render(); }, 'chip', label);
    b.setAttribute('aria-pressed', String(resultFilter === id));
    chips.append(b);
  }
  return chips;
}

function add(rows: Result[]) {
  // A relisted item replaces its older row from the same search.
  const fresh = new Set(rows.map(r => r.searchId + '|' + r.row.id));
  results = [...rows, ...results.filter(r => !fresh.has(r.searchId + '|' + r.row.id))].slice(0, MAX_RESULTS);
}

function holding() {
  const left = pointerAt + HOLD_MS - Date.now();
  if (!visible || !results.length || left <= 0 || !list?.matches(':hover')) return false;
  window.clearTimeout(holdTimer);
  holdTimer = window.setTimeout(render, left + 10);
  return true;
}

function showWaiting() {
  if (!waiting.length) return;
  add(waiting);
  waiting = [];
}

// Rows keep their element until their own content changes.
const resultNodes = new WeakMap<Result, { key: string; node: HTMLElement }>();

function syncResults(list: HTMLElement, names: Map<string, string>) {
  const shown = shownResults();
  const nodes: HTMLElement[] = [];
  for (const r of shown) {
    const name = names.get(r.searchId) ?? '';
    const key = JSON.stringify([r.travel ?? 'idle', name, !!searchById(r.searchId)]);
    let entry = resultNodes.get(r);
    if (entry?.key !== key) { entry = { key, node: renderResult(r, name) }; resultNodes.set(r, entry); }
    entry.node.querySelector('time')!.textContent = `${ago(Date.now() - r.at)} ago`;
    nodes.push(entry.node);
  }
  if (!nodes.length) {
    const text = state?.running.some(isRunning)
      ? 'Waiting for new listings. They show here as they arrive.'
      : 'Start a saved search to see new listings here.';
    if (list.children.length !== 1 || list.textContent !== text) list.replaceChildren(el('div', { class: 'live-empty' }, text));
    return;
  }
  const keep = new Set(nodes);
  const focus = focusKey(list);
  const first = list.querySelector<HTMLElement>('.live-result');
  if (first && first.dataset.id !== nodes[0].dataset.id) shiftedAt = performance.now();
  for (const child of [...list.children]) if (!keep.has(child as HTMLElement)) child.remove();
  nodes.forEach((node, i) => { if (list.children[i] !== node) list.insertBefore(node, list.children[i] ?? null); });
  restoreFocus(list, focus);
}

function renderResult(r: Result, searchName: string): HTMLElement {
  const row = r.row;
  const title = [row.name, row.baseType].filter(Boolean).join(' · ') || 'Item';
  const travel = el('div', { class: 'live-travel' });
  if (r.travel === 'sent') {
    travel.append(el('span', { class: 'live-sent' }, 'Travel sent'));
  } else if (!row.travel || !searchById(r.searchId)) {
    if (searchById(r.searchId)) {
      travel.append(button('Open on Trade', () => void api()?.openSite(r.searchId), 'small', 'This seller does not offer Travel to Hideout'));
    } else {
      travel.append(el('span', { class: 'live-muted' }, row.travel ? 'Search removed' : 'No Travel'));
    }
  } else {
    const confirm = isConfirm(r.travel);
    const b = button(r.travel === 'sending' ? 'Sending...' : confirm ? 'Travel anyway?' : 'Travel', () => void doTravel(r, confirm), confirm ? 'primary travel warn' : 'primary travel');
    if (r.travel === 'sending') (b as HTMLButtonElement).disabled = true;
    travel.append(b);
  }
  const error = isConfirm(r.travel) ? el('div', { class: 'live-travel-msg' }, r.travel.confirm)
    : r.travel && typeof r.travel === 'object' && 'error' in r.travel ? el('div', { class: 'live-travel-msg' }, `Site answered: ${r.travel.error}`) : null;
  return el('div', { class: `live-result${r.travel === 'sent' ? ' done' : ''}`, 'data-id': `${r.searchId}|${row.id}` },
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

// The tab is a few fixed sections. Each is rebuilt only when what it shows
// changes, so typing, open lists and a press on a button survive new results.
interface Section { key?: string; node: Element; }
let sections = new Map<string, Section>();
let list: HTMLElement | undefined;
let pressed = false;
let queued = false;

const FOCUSABLE = 'button, input, select';

/** The focused control inside a section, by its row and label. */
function focusKey(within: Element): { control: HTMLElement; id?: string; name: string } | undefined {
  const control = document.activeElement;
  if (!(control instanceof HTMLElement) || !within.contains(control)) return undefined;
  return { control, id: control.closest<HTMLElement>('[data-id]')?.dataset.id, name: control.getAttribute('aria-label') ?? control.textContent ?? '' };
}

function restoreFocus(within: Element, focus: ReturnType<typeof focusKey>) {
  if (!focus || document.activeElement === focus.control) return;
  const same = focus.control.isConnected ? focus.control : [...within.querySelectorAll<HTMLElement>(FOCUSABLE)].find(control =>
    control.closest<HTMLElement>('[data-id]')?.dataset.id === focus.id && (control.getAttribute('aria-label') ?? control.textContent ?? '') === focus.name);
  if (!same) return;
  const caret = same === focus.control && same instanceof HTMLInputElement && same.type === 'text' ? [same.selectionStart, same.selectionEnd] as const : undefined;
  same.focus({ preventScroll: true });
  if (caret) (same as HTMLInputElement).setSelectionRange(caret[0], caret[1]);
}

/** Makes the next render rebuild a section. */
function forget(name: string) { const section = sections.get(name); if (section) section.key = undefined; }

function section(name: string, key: unknown, build: () => Element | null) {
  const current = sections.get(name)!;
  const text = JSON.stringify(key);
  if (current.key === text) return;
  const focus = focusKey(current.node);
  const next = build() ?? el('span', { hidden: '' });
  current.node.replaceWith(next);
  sections.set(name, { key: text, node: next });
  restoreFocus(next, focus);
}

function shell() {
  sections = new Map();
  const place = (name: string) => { const node = el('span', { hidden: '' }); sections.set(name, { node }); return node; };
  list = el('div', { class: 'live-result-list' });
  list.addEventListener('mousemove', () => { pointerAt = Date.now(); });
  list.addEventListener('click', event => {
    if (event.target instanceof Element && event.target.closest('.travel') && performance.now() - shiftedAt < 350) event.stopPropagation();
  }, true);
  list.addEventListener('mouseleave', () => { if (waiting.length) { showWaiting(); renderSoon(); } });
  root!.replaceChildren(el('div', { class: 'live-body' },
    el('section', { class: 'live-left' }, place('bar'), renderAdd(), place('notice'), place('running'), place('saved'), place('account')),
    el('section', { class: 'live-results' }, place('head'), place('cards'), place('chips'), list)));
}

/** After the current click has been delivered. */
function renderSoon() {
  if (queued) return;
  queued = true;
  setTimeout(() => { queued = false; render(); }, 0);
}

function render() {
  if (!root || !visible) return;
  // Rebuilding under a held mouse button would swallow the click.
  if (pressed) return;
  if (!list?.isConnected) shell();
  const runs = state?.running ?? [];
  const running = runs.filter(isRunning).length;
  const blocked = startsBlocked();
  section('bar', [state?.saved.length, running, allPaused(), blocked], () => el('div', { class: 'live-bar' },
    el('h2', {}, 'Searches', el('span', { class: 'live-count' }, String(state?.saved.length ?? 0))),
    running ? el('div', { class: 'live-actions' },
      allPaused() ? startButton('Resume all', () => void act(async () => api()?.pauseAll(false)), '', 'Opens a new connection for each paused search.') : button('Pause all', () => void act(async () => api()?.pauseAll(true))),
      button('Stop all', () => void act(async () => api()?.stopAll()))) : null));
  const message = blocked ? { tone: 'bad', text: `Trade has limited new Live starts for ${remaining(state!.startBlockedUntil!)}.` } : notice;
  section('notice', message, () => message ? el('div', { class: `live-notice ${message.tone}` }, message.text) : null);
  const saved = state?.saved.map(s => [s.id, s.name, s.league, s.searchId, s.cards]);
  const runningScroll = sections.get('running')!.node.scrollTop;
  section('running', [saved, blocked, state?.maxRunning, state?.cards?.enabled, runs.map(r => [r.id, r.state, r.results, r.skipped, statusText(r).text])], renderRunning);
  sections.get('running')!.node.scrollTop = runningScroll;
  // An open menu or a name being typed belongs to a row in this list.
  if (!closeOpenMenu && !renaming) {
    const scroll = root.querySelector('.live-saved-list')?.scrollTop ?? 0;
    section('saved', [saved, blocked, state?.saved.map(s => since(s.lastRunAt)), runs.map(r => [r.id, r.state === 'stopped', isRunning(r)]), state?.maxRunning], renderSaved);
    const rows = root.querySelector('.live-saved-list'); if (rows && rows.scrollTop !== scroll) rows.scrollTop = scroll;
  }
  const siteHost = state?.game === 'poe2' ? 'pathofexile2.com' : 'pathofexile.com';
  const needsSignin = !state?.signedIn || runs.some(r => r.state === 'signin');
  section('account', [siteHost, state?.signedIn, needsSignin], () => el('div', { class: 'live-account' },
    el('span', { class: needsSignin ? 'live-signed bad' : 'live-signed ok' },
      !state?.signedIn ? `Not signed in to ${siteHost}` : needsSignin ? `Session expired on ${siteHost}` : `Signed in to ${siteHost}`),
    needsSignin && api()?.login
      ? button('Sign in', () => void act(async () => api()?.login?.()), 'small start')
      : null));

  if (waiting.length && !holding()) showWaiting();
  const names = chipNames();
  section('head', [results.length, results.filter(r => r.row.travel).length, waiting.length, resultFilter], renderResultsHead);
  section('cards', state?.cards, cardsControls);
  section('chips', [[...names], resultFilter], () => renderChips(names));
  syncResults(list!, names);
}

function onEvent(event: any) {
  if (!event || typeof event !== 'object') return;
  if (event.type === 'match') {
    const run = runningById(event.searchId);
    if (run) {
      run.lastMatchAt = event.at;
      run.results = event.totalResults;
      renderSoon();
    }
  } else if (event.type === 'edited') {
    results = results.filter(row => row.searchId !== event.searchId);
    waiting = waiting.filter(row => row.searchId !== event.searchId);
    render();
  } else if (event.type === 'rows' && Array.isArray(event.rows)) {
    const at = Date.now();
    const rows: Result[] = event.rows.map((row: Row) => ({ searchId: event.searchId, row, at, travel: event.travel?.[row.id] }));
    if (holding()) waiting = [...rows, ...waiting].slice(0, MAX_RESULTS);
    else add(rows);
    const run = runningById(event.searchId);
    if (run) {
      run.lastMatchAt ??= at;
      run.results = typeof event.totalResults === 'number' ? event.totalResults : run.results + event.rows.length;
    }
    if (notice?.lookup) notice = undefined;
    updateBadge();
    render();
  } else if (event.type === 'state' || event.type === 'signin') {
    void refresh();
  } else if (event.type === 'skipped') {
    const run = runningById(event.searchId);
    if (run) run.skipped = (run.skipped ?? 0) + 1;
    render();
  } else if (event.type === 'travel' && typeof event.listingId === 'string') {
    for (const r of [...results, ...waiting]) if (r.row.id === event.listingId) r.travel = event.state;
    render();
  } else if (event.type === 'fetch-failed') {
    const msg = String(event.error ?? 'Could not fetch listing.');
    notice = { text: /^lookup/i.test(msg) ? msg : `Lookup failed: ${msg}`, tone: 'bad', lookup: true };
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
  root?.addEventListener('pointerdown', () => { pressed = true; }, true);
  for (const type of ['pointerup', 'pointercancel', 'blur']) {
    window.addEventListener(type, () => { if (pressed) { pressed = false; renderSoon(); } }, true);
  }
  live.onEvent(onEvent);
  live.onState(next => { state = next; hydrateResults(next); updateBadge(); render(); });
  void refresh();
}

export function onEnterView() {
  init();
  visible = true;
  void refresh();
  // Keep "Live for", "ago" and the last-run times current without clobbering open menus.
  if (tick === undefined) {
    let ticks = 0;
    tick = window.setInterval(() => {
      if (++ticks % 15 === 0 || state?.running.some(r => r.retryAt) || (state?.startBlockedUntil ?? 0) > Date.now() - 1_000) render();
    }, 1_000);
  }
}

export function onLeaveView() {
  closeOpenMenu?.();
  visible = false;
  showWaiting();
  if (tick !== undefined) { clearInterval(tick); tick = undefined; }
}
