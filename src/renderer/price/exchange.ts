import type { LocalRates, PriceCurrency, PriceItem } from '../../shared/price';
import { money, quoteUnits, rateHint, units, values, type Estimate } from './comparison';
import { element } from './filters';

const names = { exalted: 'Exalted', chaos: 'Chaos', divine: 'Divine', regal: 'Regal' };

function valueText(quote: Estimate) {
  return quote.amount === undefined ? 'N/A' : money(quote.amount);
}

export function unitQuote(root: HTMLElement, selected: PriceCurrency, rates?: LocalRates) {
  const unit = selected === 'regal' ? 'Reg' : units[selected];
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
export function exchangePanel(root: HTMLElement, item: PriceItem, league: string, rates?: LocalRates) {
  const box = element('div', '', 'exchange');
  const copy = item.stackSize ?? 1;
  const title = element('div', '', 'exchange-head');
  title.append(element('h2', 'Currency value'), element('span', league));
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
  const single = rates ? values(item.base, 1, rates) : [];
  const status = element('p');
  const quotes = single.filter(price => price.at);
  const note = quotes.length ? rateHint(quotes.reduce((a, b) => a.at! <= b.at! ? a : b)) : '';
  const missing = single.some(price => !price.amount);
  function paint() {
    const valid = field.validity.valid && Number.isSafeInteger(field.valueAsNumber);
    const amount = valid ? field.valueAsNumber : 0;
    reset.disabled = amount === copy;
    if (!rates) {
      status.textContent = 'Checking exchange rates…';
      return;
    }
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
  box.append(controls);
  if (rates) box.append(table);
  box.append(status);
  root.replaceChildren(box);
}
