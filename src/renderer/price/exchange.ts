import { currencyId } from '../../shared/historyPrices';
import type { ExchangeFamily, ExchangePeer, LocalRates, PriceCurrency, PriceItem } from '../../shared/price';
import { estimate, money, quoteUnits, rateHint, units, values, type Estimate } from './comparison';
import { element } from './filters';

const names = { exalted: 'Exalted', chaos: 'Chaos', divine: 'Divine' };

function valueText(quote: Estimate) {
  return quote.amount === undefined ? 'N/A' : money(quote.amount);
}

export function unitQuote(root: HTMLElement, selected: PriceCurrency, rates?: LocalRates) {
  const unit = units[selected];
  root.replaceChildren(element('b', '1 ' + unit));
  root.title = 'Exchange value of one ' + names[selected] + ' Orb';
  if (!rates) {
    root.append('Checking rates…');
    return;
  }
  for (const price of values(selected, 1, rates)) {
    if (price.unit === selected) continue;
    const label = element('span', (price.amount ? '≈ ' : '') + valueText(price) + ' ' + units[price.unit]);
    label.title = rateHint(price);
    root.append(label);
  }
}

// This table is separate from listed asking prices. Quantity changes never
// change a trade query or start another exchange request.
const panels = new WeakMap<HTMLElement, { item: PriceItem; league: string; box: HTMLElement; setRates: (rates?: LocalRates) => void; family: HTMLElement }>();

export function exchangePanel(root: HTMLElement, item: PriceItem, league: string, rates?: LocalRates) {
  // Rates can arrive while a quantity is being typed: keep the same box.
  const existing = panels.get(root);
  if (existing?.item === item && existing.league === league && existing.box.parentElement === root) return existing.setRates(rates);
  const box = element('div', '', 'exchange');
  const copy = item.stackSize ?? 1;
  const title = element('div', '', 'exchange-head');
  title.append(element('h2', 'Currency exchange'), element('span', league));
  box.append(title);
  const field = element('input');
  field.type = 'number';
  field.min = '1';
  field.max = String(Math.max(1_000_000, copy));
  field.step = '1';
  field.id = 'quantity';
  field.value = root.querySelector<HTMLInputElement>('#quantity')?.value ?? String(copy);
  const label = element('label', 'Quantity');
  label.append(field);
  const reset = element('button', 'As copied × ' + copy.toLocaleString());
  const controls = element('div', '', 'quantity');
  controls.append(label, reset);
  const table = element('table');
  const top = table.createTHead().insertRow();
  const total = element('th', 'Total');
  top.append(element('th', 'Currency'), element('th', 'Each'), total);
  const body = table.createTBody();
  const status = element('p');
  const family = element('section', '', 'related');
  family.hidden = true;
  function paint() {
    const valid = field.validity.valid && Number.isSafeInteger(field.valueAsNumber);
    const amount = valid ? field.valueAsNumber : 0;
    reset.disabled = amount === copy;
    table.hidden = !rates;
    if (!rates) {
      family.hidden = true;
      status.textContent = 'Checking exchange rates…';
      return;
    }
    const single = values(item.base, 1, rates);
    const quotes = single.filter(price => price.at);
    const note = quotes.length ? rateHint(quotes.reduce((a, b) => a.at! <= b.at! ? a : b)) : '';
    const missing = single.some(price => !price.amount);
    total.textContent = valid ? 'Total × ' + amount.toLocaleString() : 'Total';
    const totals = values(item.base, amount, rates);
    body.replaceChildren();
    for (const [i, unit] of quoteUnits.entries()) {
      const row = body.insertRow();
      const name = element('th', names[unit]);
      name.append(element('span', units[unit]));
      row.append(name);
      for (const price of [single[i], totals[i]]) {
        const cell = row.insertCell();
        cell.textContent = valueText(price);
        cell.title = rateHint(price);
        if (!price.amount) cell.className = 'missing';
      }
    }
    status.textContent = !valid ? 'Enter a positive whole number up to ' + Number(field.max).toLocaleString() + '.'
      : [note, missing ? 'N/A means there is no recent rate for this pair.' : ''].filter(Boolean).join(' · ');
  }
  field.addEventListener('input', paint);
  field.addEventListener('wheel', e => {
    if (!e.deltaY) return;
    e.preventDefault();
    const value = (field.valueAsNumber || copy) - Math.sign(e.deltaY) * (e.shiftKey ? 10 : 1);
    field.value = String(Math.max(1, Math.min(Number(field.max), Math.trunc(value))));
    paint();
  }, {passive: false});
  reset.onclick = () => { field.value = String(copy); paint(); };
  paint();
  box.append(controls, table, status, family);
  root.replaceChildren(box);
  panels.set(root, { item, league, box, family, setRates: next => { rates = next; paint(); } });
}

function short(amount: number) {
  return amount.toLocaleString(undefined, amount < 1 ? { maximumSignificantDigits: 2 }
    : { maximumFractionDigits: amount < 10 ? 2 : amount < 100 ? 1 : 0 });
}

/** Whole Divines read better than hundreds of Exalted or Chaos. */
function peerPrice(name: string, amount: number, family: ExchangeFamily, rates: LocalRates): Estimate {
  const inDivine = estimate({ price: { currency: name, amount } }, 'divine', rates);
  return inDivine.amount !== undefined && inDivine.amount >= 1 ? inDivine
    : estimate({ price: { currency: name, amount } }, family.unit, rates);
}
const shown = (price: Estimate) => price.amount === undefined ? 'N/A' : short(price.amount) + ' ' + units[price.unit];

/** What combining is worth, before the exchange's own gold cost. */
function upgrade(peer: ExchangePeer, family: ExchangeFamily, rates: LocalRates) {
  if (!peer.converts) return;
  const { count, into } = peer.converts;
  const from = estimate({ price: { currency: peer.name, amount: count } }, family.unit, rates);
  const to = estimate({ price: { currency: into, amount: 1 } }, family.unit, rates);
  if (!from.amount || !to.amount) return;
  return {
    count, into, percent: Math.round((to.amount / from.amount - 1) * 100),
    from: shown(peerPrice(peer.name, count, family, rates)), to: shown(peerPrice(into, 1, family, rates))
  };
}
const signed = (percent: number) => (percent > 0 ? '+' : percent < 0 ? '−' : '') + Math.abs(percent).toLocaleString() + '%';

export function relatedPrices(root: HTMLElement, item: PriceItem, rates: LocalRates) {
  const panel = panels.get(root);
  const family = item.family;
  if (!family || panel?.item !== item) return;
  const copied = currencyId(item.base);
  const priced = (peer: ExchangePeer) => !!rates[currencyId(peer.name)];
  const row = (peer: ExchangePeer) => {
    const own = currencyId(peer.name) === copied;
    const line = element('div', '', 'peer' + (own ? ' copied' : ''));
    if (own) line.setAttribute('aria-current', 'true');
    const art = element('span', '', 'peer-art');
    if (peer.image) {
      const img = element('img');
      img.alt = '';
      img.onerror = () => img.remove();
      img.src = 'local-image:///' + peer.image;
      art.append(img);
    }
    const name = element('span', peer.label ?? peer.name, 'peer-name');
    name.title = peer.name;
    const price = peerPrice(peer.name, 1, family, rates);
    const value = element('b', shown(price));
    value.title = rateHint(price);
    line.append(art, name);
    const gain = upgrade(peer, family, rates);
    // The copied item's line above already says when combining loses value.
    if (gain && gain.percent > 0) {
      const badge = element('span', gain.count + '→1 ' + signed(gain.percent), 'peer-gain');
      badge.title = `${gain.count} × ${peer.name} = ${gain.from}\n1 × ${gain.into} = ${gain.to}\nGold costs are not included.`;
      line.append(badge);
    }
    line.append(value);
    return line;
  };
  const columns = element('div', '', 'peer-groups');
  let hidden = 0;
  let count = 0;
  for (const group of family.groups) {
    const items = group.items.filter(peer => priced(peer) || currencyId(peer.name) === copied);
    hidden += group.items.length - items.length;
    if (!items.some(priced)) continue;
    if (family.byPrice) items.sort((a, b) => (rates[currencyId(b.name)]?.value ?? 0) - (rates[currencyId(a.name)]?.value ?? 0));
    count += items.length;
    const list = element('div', '', 'peer-list');
    // Read tiers down each column, not across.
    if (family.groups.length === 1 && items.length > 6) {
      list.classList.add('split');
      list.style.setProperty('--half', String(Math.ceil(items.length / 2)));
    }
    list.append(...items.map(row));
    const box = element('div');
    if (family.groups.length > 1) box.append(element('h3', group.label));
    box.append(list);
    columns.append(box);
  }
  const { family: section } = panel;
  // The copied item alone adds nothing to the table above it.
  section.hidden = count < 2;
  if (section.hidden) return;
  const head = element('div', '', 'exchange-head');
  head.append(element('h2', family.title), element('span', 'Price each'));
  section.replaceChildren(head);
  const own = family.groups.flatMap(g => g.items).find(peer => currencyId(peer.name) === copied);
  const gain = own && upgrade(own, family, rates);
  if (gain) {
    const callout = element('div', '', 'peer-upgrade' + (gain.percent > 0 ? ' up' : ''));
    callout.append(element('span', `${gain.count} × ${own.name} `), element('b', gain.from), element('span', ` → 1 × ${gain.into} `),
      element('b', gain.to), element('em', signed(gain.percent)));
    callout.title = 'Selling them as they are, compared with combining them first. Gold costs are not included.';
    section.append(callout);
  }
  section.append(columns);
  if (family.extra && priced(family.extra)) {
    const list = element('div', '', 'peer-list peer-extra');
    list.append(row(family.extra));
    section.append(list);
  }
  if (hidden) section.append(element('div', hidden + ' without a recent price', 'peer-hidden'));
}
