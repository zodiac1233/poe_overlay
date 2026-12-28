import type { OverlayVersion } from '../../types/overlayVersion';
import { unidentifiedOnly, type ComparisonUnit, type PriceItem, type PriceResponse, type PriceRow, type PriceSale, type PriceSelection } from '../../shared/price';
import { formatCurrencyLabel } from '../overlay/history/historyFormat';
import { groupAffixes, listingSide } from './affixes';
import { element, sourceBadge } from './filters';
import { listingsMoved, showTravel, travelControl } from './travel';
import { runeIcons } from './runeArt';
import { comparable, money, orderedPage, rateHint, units, values, type Estimate } from './comparison';
import { currencyId } from '../../shared/historyPrices';

const info = document.getElementById('resultInfo')!;
const scroll = document.getElementById('results')!;
const root = document.getElementById('marketResults')!;
const cards = new WeakMap<PriceRow, ReturnType<typeof comparisonCard>>();

export function showMessage(title: string, message: string) {
  hideTooltip();
  info.textContent = '';
  info.removeAttribute('title');
  const block = element('div', '', 'no-results');
  block.append(element('strong', title), element('p', message));
  root.replaceChildren(block);
  scroll.scrollTop = 0;
  return block;
}

// The same controls are available before searching and when a search is too narrow.
export function conditions(item: PriceItem, search: PriceSelection, change: (key: string, action: 'edit' | 'remove') => void) {
  const list = element('ul', '', 'conditions');
  for (const { key, min, max } of search.filters) {
    const row = item.filters.find(f => f.key === key);
    if (!row) continue;
    const bounds = min !== undefined && max !== undefined ? (min === max ? '= ' + min : min + ' to ' + max)
      : min !== undefined ? '≥ ' + min : max !== undefined ? '≤ ' + max : 'Required';
    const li = element('li');
    const pct = row.label.endsWith(' %');
    const edit = element('button');
    edit.title = 'Edit this filter';
    const name = element('strong', row.label.replace(/ %$/, ''));
    const badge = sourceBadge(row.source, row.corruptedEnchant);
    if (badge) name.prepend(badge, ' ');
    edit.append(name, element('span', bounds + (pct ? '%' : '')));
    edit.onclick = () => change(key, 'edit');
    const remove = element('button', '×', 'remove-filter');
    remove.title = 'Remove ' + row.label;
    remove.setAttribute('aria-label', remove.title);
    remove.onclick = () => change(key, 'remove');
    li.append(edit, remove);
    list.append(li);
  }
  return list;
}

export function preview(item: PriceItem, search: PriceSelection, list: HTMLElement, automatic = false) {
  const scope = search.exactBase ? item.base : item.itemClass;
  const state = item.unidentified && (unidentifiedOnly(item, search) ? 'Unidentified only' : 'Identified + unidentified');
  const details = [search.uniqueName, scope, state,
    search.exactRarity && item.rarity, search.league, search.currency];
  const block = showMessage('Ready to search', details.filter(Boolean).join(' · '));
  block.classList.add('search-preview');
  const count = search.filters.length;
  if (count) block.append(list);
  const intro = count ? 'Click a filter to edit it.' : 'No property or modifier requirements.';
  block.append(element('p', automatic ? intro : intro + ' Press Enter to compare asking prices.'));
  if (!search.signedInMode && count > 5) {
    block.append(element('p', 'Guest searches may need fewer filters. You can also use your XileHUD login.', 'warning'));
  }
}

function timeAgo(ts: number) {
  const secs = Math.max(0, (Date.now() - ts) / 1000);
  if (secs < 60) return 'Just now';
  if (secs < 3600) return Math.floor(secs / 60) + 'm ago';
  if (secs < 86400) return Math.floor(secs / 3600) + 'h ago';
  return Math.floor(secs / 86400) + 'd ago';
}

const tooltip = document.getElementById('tooltip')!;
let anchor: HTMLElement | undefined;
export function hideTooltip() {
  tooltip.hidden = true;
  anchor?.removeAttribute('aria-describedby');
  anchor = undefined;
}
scroll.addEventListener('scroll', hideTooltip);
// Keep the hover anchored to its listing. Once the card reaches either end,
// the wheel naturally continues to the next listing.
scroll.addEventListener('wheel', e => {
  if (!anchor || e.ctrlKey || !e.deltaY || !anchor.contains(e.target as Node)) return;
  const max = tooltip.scrollHeight - tooltip.clientHeight;
  if (e.deltaY > 0 ? tooltip.scrollTop >= max - 1 : tooltip.scrollTop <= 0) return;
  e.preventDefault();
  tooltip.scrollTop += e.deltaY * (e.deltaMode === 1 ? 18 : e.deltaMode === 2 ? tooltip.clientHeight : 1);
}, { passive: false });
window.addEventListener('resize', hideTooltip);

const asking = (row: PriceRow) => row.price.amount.toLocaleString(undefined, { maximumFractionDigits: 5 }) + ' ' + formatCurrencyLabel(row.price.currency);

function equivalents(prices: Estimate[]) {
  const line = element('div', '', 'equivalents');
  for (const price of prices) {
    const text = (price.amount === undefined ? 'N/A' : '≈ ' + money(price.amount)) + ' ' + units[price.unit];
    const value = element('span', text, 'equivalent' + (price.amount === undefined ? ' missing' : ''));
    value.title = rateHint(price);
    line.append(value);
  }
  return line;
}

function addDetails(container: HTMLElement, row: PriceRow, item: PriceItem, game: OverlayVersion, compact = false) {
  const { lines, firstSuffix } = groupAffixes(row.details, listingSide);
  let previousBadge: string | undefined;
  for (const line of lines) {
    if (typeof line === 'string') {
      if (compact || (row.flags?.includes(line) && stateCurrency(line, item.itemClass))) continue;
      container.append(element('div', line));
      continue;
    }
    const badge = line.source && sourceBadge(line.source, line.states?.includes('Corrupted'));
    if ((previousBadge && (!badge || previousBadge !== badge.className)) || line === firstSuffix) {
      container.append(element('hr', '', 'affix-divider'));
    }
    previousBadge = badge?.className;
    const part = element('div', '', line.matched ? 'matched' : '');
    if (line.source) part.dataset.source = line.source;
    if (badge) part.append(badge, ' ');
    for (const t of line.tiers) {
      const tier = element('span', t, 'tier');
      tier.dataset.tier = t.match(/^[A-Za-z]*(\d+)$/)?.[1] ?? '';
      part.append(tier, ' ');
    }
    if (line.runeArt) part.append(runeIcons(line.runeArt));
    const text = badge ? line.text.replace(/^(?:Implicit|Enchant) · /, '') : line.text;
    part.append(line.states?.length ? text.replace(/^(Fractured|Desecrated) · /, '') : text);
    for (const flag of line.states ?? []) {
      const mark = stateIcon(flag, item.itemClass, game);
      if (!mark) continue;
      part.classList.add(flag.toLowerCase());
      part.append(mark);
    }
    container.append(part);
  }
}

const metrics = [
  ['dps', 'Total DPS'], ['pdps', 'Physical DPS'], ['edps', 'Elemental DPS'], ['aps', 'Attacks/sec'],
  ['crit', 'Critical chance', '%'], ['reload_time', 'Reload', 's'], ['ar', 'Armour'], ['ev', 'Evasion'],
  ['es', 'Energy Shield'], ['ward', 'Ward'], ['block', 'Block chance', '%'], ['spirit', 'Spirit'], ['quality', 'Quality', '%']
];

function stats(row: PriceRow, item: PriceItem) {
  const grid = element('div', '', 'stat-table');
  const preview = item.filters.some(f => f.original !== undefined);
  function add(label: string, ours: string, theirs?: string, diff?: number, selected = false) {
    if (!grid.childElementCount) grid.append(element('span', 'Item stats'), element('span', preview ? 'Preview' : 'Yours'), element('span', row.kind === 'sale' ? 'Sold' : 'Listed'));
    const name = element('span', label, selected ? 'checked-stat' : '');
    if (selected) name.title = 'Selected search filter';
    const result = element('b', theirs ?? '—', diff && diff > 0 ? 'higher' : diff ? 'lower' : '');
    if (!theirs) result.title = 'No comparable value in the listing';
    grid.append(name, element('span', ours), result);
  }
  for (const stat of row.comparisons ?? []) add(stat.label, stat.yours, stat.listed, stat.difference, true);
  for (const [id, label, suffix = ''] of metrics) {
    const key = 'p-' + id;
    if (row.comparisons?.some(s => s.key === key)) continue;
    const ours = item.filters.find(f => f.key === key)?.value;
    const theirs = row.values?.[key];
    if (theirs === undefined) continue;
    const diff = ours === undefined ? undefined : (theirs - ours) * (id === 'reload_time' ? -1 : 1);
    add(label, ours === undefined ? '—' : ours + suffix, theirs + suffix, diff);
  }
  return grid;
}

function showTooltip(target: HTMLElement, row: PriceRow, item: PriceItem, prices: Estimate[], game: OverlayVersion) {
  if (target.parentElement?.hasAttribute('open') || !target.isConnected) return;
  const previousScroll = anchor === target ? tooltip.scrollTop : 0;
  hideTooltip();
  anchor = target;
  anchor.setAttribute('aria-describedby', 'tooltip');
  const head = element('div', '', 'tip-heading');
  head.dataset.rarity = row.rarity?.toLowerCase() ?? '';
  const meta = [row.base !== row.title ? row.base : '', row.rarity, row.details.find(d => typeof d === 'string' && d.startsWith('Item level '))];
  head.append(element('strong', row.title), element('div', meta.filter(Boolean).join(' · ')));
  const ask = element('div', (row.kind === 'sale' ? 'Sold for ' : '') + asking(row), 'tip-ask');
  if (prices.length) ask.append(equivalents(prices));
  tooltip.replaceChildren(head, ask);
  const summary = element('div', row.sockets, 'tip-info');
  for (const flag of row.flags ?? []) {
    const icon = stateIcon(flag, item.itemClass, game);
    if (icon) summary.append(icon);
    else summary.append((summary.childNodes.length ? ' · ' : '') + flag);
  }
  if (summary.childNodes.length) tooltip.append(summary);
  if (row.requirements?.length) tooltip.append(element('div', 'Requires ' + row.requirements.join(' · '), 'tip-info'));
  tooltip.append(stats(row, item));
  const raw = row.details.filter(d => typeof d === 'string' && !/^(Item level |Sockets |Requires |Quality |Attacks per Second |Critical (?:Hit|Strike) Chance |Armour |Evasion Rating |Energy Shield |(?:Runic )?Ward |Chance to Block |Block Chance |Spirit |Reload Time )/.test(d) && !row.flags?.includes(d));
  if (raw.length) tooltip.append(element('div', raw.join(' · '), 'tip-info'));
  const mods = element('div', '', 'details');
  addDetails(mods, row, item, game, true);
  if (mods.childElementCount) tooltip.append(mods);
  const label = row.kind === 'sale' ? 'sale' : 'listing';
  const hint = element('div', 'Click ' + label + ' to keep details open', 'tip-foot');
  tooltip.append(hint);
  tooltip.hidden = false;
  const rect = target.getBoundingClientRect();
  const edge = root.getBoundingClientRect().left;
  const frame = document.getElementById('panel')!.getBoundingClientRect();
  const width = edge - frame.left - 16;
  // Keep the offer under the pointer readable and the source item clear.
  // In the stacked layout, use the space above the listing for the preview.
  const stacked = width < 220;
  tooltip.classList.remove('compact');
  tooltip.style.width = Math.min(405, stacked ? frame.width - 16 : width) + 'px';
  const available = stacked ? rect.top - 16 : innerHeight - 16;
  if (tooltip.scrollHeight + 2 > available) {
    tooltip.classList.add('compact');
    if (stacked) tooltip.style.width = frame.width - 16 + 'px';
  }
  // Use the full viewport if needed. Never clip the list of modifiers to
  // the space above the hovered offer.
  if (tooltip.scrollHeight > tooltip.clientHeight + 1) {
    hint.textContent = 'Scroll for more · Click ' + label + ' to keep details open';
  }
  tooltip.scrollTop = previousScroll;
  tooltip.style.left = (stacked ? frame.left + (frame.width - tooltip.offsetWidth) / 2 : edge - tooltip.offsetWidth - 8) + 'px';
  const top = stacked ? rect.top - tooltip.offsetHeight - 8 : rect.top + (rect.height - tooltip.offsetHeight) / 2;
  tooltip.style.top = Math.max(8, Math.min(innerHeight - tooltip.offsetHeight - 8, top)) + 'px';
}

// Use only local currency art. Bloodvials and bones vary by equipment class.
function stateCurrency(flag: string, itemClass: string) {
  const armour = /Armours|Helmets|Boots|Gloves|Shields|Bucklers|Targes|Foci/.test(itemClass);
  const jewellery = /Rings|Amulets|Belts/.test(itemClass);
  const jewel = /Jewels/.test(itemClass);
  switch (flag) {
    case 'Corrupted': return 'vaal_orb';
    case 'Fractured': return 'fracturing_orb';
    case 'Bloodforged':
      if (jewel) return 'raw_bloodstone';
      if (armour) return 'bloodvial_of_eldra';
      if (jewellery) return itemClass === 'Belts' ? 'bloodvial_of_sevira' : 'bloodvial_of_rithva';
      return 'bloodvial_of_komaki';
    case 'Desecrated':
      if (jewel) return 'preserved_cranium';
      if (jewellery) return 'preserved_collarbone';
      if (itemClass === 'Waystones') return 'preserved_vertebrae';
      return armour ? 'preserved_rib' : 'preserved_jawbone';
  }
}

function stateIcon(flag: string, itemClass: string, game: OverlayVersion) {
  const currency = stateCurrency(flag, itemClass);
  if (!currency) return;
  const mark = element('span', '', 'listing-state ' + flag.toLowerCase());
  mark.title = flag === 'Bloodforged' ? 'Bloodforged (CoW)' : flag;
  const icon = document.createElement('img');
  icon.alt = mark.title;
  icon.draggable = false;
  icon.onerror = () => icon.replaceWith(flag === 'Bloodforged' ? 'CoW' : flag[0]);
  icon.src = 'local-image:///' + (game === 'poe1' ? 'poe1/' : '') + 'currency/' + currency + '.webp';
  mark.append(icon);
  return mark;
}

function listingTitle(card: HTMLElement, row: PriceRow, itemClass: string, game: OverlayVersion) {
  const title = element('div', '', 'listing-title');
  title.append(element('span', row.title));
  const icons = element('span', '', 'listing-states');
  const stripe = element('span', '', 'state-stripe');
  stripe.setAttribute('aria-hidden', 'true');
  for (const flag of row.flags ?? []) {
    const mark = stateIcon(flag, itemClass, game);
    if (!mark) continue;
    const state = flag.toLowerCase();
    card.classList.add(state);
    icons.append(mark);
    stripe.append(element('span', '', state));
  }
  if (icons.childElementCount) {
    title.append(icons, stripe);
  }
  return title;
}

// Only actual listings count towards the search total.
function comparisonCard(row: PriceRow, item: PriceItem, game: OverlayVersion) {
  const card = element('details', '', 'offer ' + row.kind);
  const summary = element('summary');
  const priceLine = element('div', '', 'price-line');
  priceLine.append(element('b', asking(row)));
  let prices: Estimate[] = [];
  const ts = row.kind === 'listing' ? row.listedAt : row.soldAt;
  if (ts) {
    const age = element('time', row.kind === 'sale' ? new Date(ts).toLocaleDateString() : timeAgo(ts));
    age.title = new Date(ts).toLocaleString();
    age.dateTime = new Date(ts).toISOString();
    priceLine.append(age);
  }
  const subtitle = [
    row.base !== row.title ? row.base : '',
    row.kind === 'listing' && row.stock ? 'Stack of ' + row.stock : '',
    row.kind === 'listing' ? row.seller : 'You sold this item'
  ].filter(Boolean).join(' · ');
  summary.append(priceLine);
  summary.append(listingTitle(card, row, item.itemClass, game));
  const seller = element('div', '', 'offer-seller');
  if (subtitle) seller.append(element('small', subtitle));
  const travel = row.kind === 'listing' && row.travel && row.listingId ? travelControl(row.listingId) : undefined;
  if (travel) seller.append(travel.button);
  if (seller.childElementCount) summary.append(seller);
  const first = row.comparisons?.find(stat => stat.key.startsWith('m-') && stat.listed && stat.difference !== undefined);
  const metricsLine = element('div', '', 'metrics');
  if (first) metricsLine.append(element('span', first.listed + ' ' + first.label, 'checked-stat'));
  if (row.summary?.length) metricsLine.append((first ? ' · ' : '') + row.summary.join(' · '));
  if (metricsLine.textContent) summary.append(metricsLine);
  if (travel) summary.append(travel.message);
  const details = element('div', '', 'details');
  details.append(stats(row, item));
  addDetails(details, row, item, game);
  if (!row.details.length) details.append(element('div', 'No additional item details available.'));
  card.append(summary, details);
  summary.onmouseenter = () => showTooltip(summary, row, item, prices, game);
  summary.onfocus = () => { if (summary.matches(':focus-visible')) showTooltip(summary, row, item, prices, game); };
  summary.onmouseleave = summary.onblur = summary.onclick = hideTooltip;
  function updateRates(rates: PriceResponse['rates']) {
    if (!rates) return;
    prices = values(row.price.currency, row.price.amount, rates)
      .filter(p => p.unit !== currencyId(row.price.currency));
    summary.querySelector('.equivalents')?.remove();
    priceLine.after(equivalents(prices));
    if (anchor === summary) showTooltip(summary, row, item, prices, game);
  }
  return { card, updateRates, travel };
}

const sales = document.getElementById('sales') as HTMLDetailsElement;
const soldCards = sales.querySelector('div')!;
export function clearSales() {
  sales.hidden = true;
  sales.ontoggle = null;
  sales.querySelector('summary')!.replaceChildren();
  soldCards.replaceChildren();
}

export function showSales(rows: PriceSale[], item: PriceItem, game: OverlayVersion,
    expanded: boolean, remember: (open: boolean) => void) {
  clearSales();
  if (!rows.length) return;
  sales.querySelector('summary')!.append('Your sales (' + rows.length.toLocaleString() + ')',
    element('small', 'Merchant History'));
  let count = 0;
  const more = element('button', 'Show more sales');
  function append() {
    more.remove();
    for (const row of rows.slice(count, count + 20)) {
      soldCards.append(comparisonCard(row, item, game).card);
      count++;
    }
    if (count < rows.length) soldCards.append(more);
  }
  more.onclick = append;
  sales.open = expanded;
  if (expanded) append();
  sales.ontoggle = () => {
    if (sales.open && !count) append();
    if (expanded !== sales.open) {
      expanded = sales.open;
      remember(expanded);
    }
  };
  sales.hidden = false;
}

export function showResponse(result: PriceResponse, item: PriceItem, game: OverlayVersion, unit: ComparisonUnit | undefined, filters: () => HTMLElement, travelHint = '') {
  if (result.message) {
    showMessage('Search unavailable', result.message);
    return;
  }
  if (result.progress && !result.rows.length) {
    showMessage('Checking currencies', result.progress);
  } else if (!result.rows.length) {
    const block = showMessage(result.total ? 'No priced offers on this page' : 'No matching listings',
      result.total ? 'Offers can disappear between search and inspection. Open on Trade to see the full list.'
        : 'Try clearing a secondary modifier, lowering a minimum or including online sellers.');
    const activeFilters = filters();
    if (!result.total && activeFilters.childElementCount) block.append(activeFilters);
  } else {
    const page = orderedPage(result.rows, unit, result.rates);
    const available = page.filter(offer => offer.price?.amount).length;
    const note = (result.progress ? result.progress + ' · ' : '') + (!result.rates ? 'Checking exchange rates…' :
      !unit ? 'Asking prices · Hover to compare, click for details.' :
      !available || !comparable(page) ? 'No recent rates for this league. Showing asking prices.' :
      'Sorted by ' + formatCurrencyLabel(unit) + ' value · ' + (available < page.length ?
        available + ' of ' + page.length + ' priced locally' : 'Local rates')) + (travelHint && '\n' + travelHint);
    const offers = page.map(({ row }) => {
      const offer = cards.get(row) ?? comparisonCard(row, item, game);
      cards.set(row, offer);
      return offer;
    });
    // Local rates arrive after the listings. Keep the hovered or focused
    // summary attached unless sorting actually moved the offers.
    const sameOrder = root.childElementCount === offers.length + 1 &&
      offers.every(({ card }, index) => card === root.children[index + 1]);
    if (sameOrder) {
      root.firstElementChild!.textContent = note;
    } else {
      hideTooltip();
      const previous = scroll.scrollTop;
      root.replaceChildren(element('p', note, 'trade-note'), ...offers.map(({ card }) => card));
      scroll.scrollTop = previous;
      listingsMoved();
    }
    showTravel(offers.flatMap(({ travel }) => travel ?? []));
    for (const offer of offers) offer.updateRates(result.rates);
  }
  const count = result.inexact && result.rows.length === result.total
    ? result.rows.length + ' shown'
    : result.rows.length + ' of ' + result.total.toLocaleString() + (result.inexact ? '+' : '');
  info.textContent = (result.cached ? 'Cached · ' : '') + count;
  info.title = 'Checked ' + new Date(result.checkedAt).toLocaleTimeString() + '. Identical searches are cached for 60 seconds.';
}
