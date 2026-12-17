import { propertyRange, propertyKeys, type PropertyGroup, type PropertyTier } from '../../shared/priceStats';
import type { PriceFilter, PickRules, PriceItem, Range, TierChoice, TierGroup } from '../../shared/price';
import { element } from './filters';

export function showPriceDialog(dialog: HTMLDialogElement) {
  dialog.showModal();
}

function modal(title: string, css: string) {
  const dialog = element('dialog', '', css);
  dialog.setAttribute('aria-label', title);
  const head = element('div', '', 'dialog-head');
  head.append(element('h2', title));
  const content = element('div', '', 'picker-body scroll');
  const footer = element('div', '', 'dialog-footer');
  dialog.append(head, content, footer);
  document.getElementById('panel')!.append(dialog);
  dialog.onclose = () => dialog.remove();
  // Give the dialog an explicit focus target before any tier button can
  // disappear on selection.
  head.tabIndex = -1;
  if (css === 'tier-picker') head.autofocus = true;
  // Electron 28 can crash restoring focus when a focused dialog closes
  // and the filter selection changes in the same event.
  const dismiss = () => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && dialog.contains(active)) active.blur();
    dialog.close();
  };
  dialog.oncancel = e => { e.preventDefault(); dismiss(); };
  dialog.onmousedown = e => {
    const r = dialog.getBoundingClientRect();
    if (e.target === dialog && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) dismiss();
  };
  const cancel = element('button', 'Cancel');
  cancel.onclick = dismiss;
  footer.append(cancel);
  return { dialog, head, content, footer, dismiss };
}

type Bounds = Required<Range>;
type Mode = keyof Range | 'both';
type RollSelection = Map<PropertyGroup, PropertyTier | null>;

function valueText(range: Bounds, mode: Mode) {
  return mode === 'both' ? range.min + ' – ' + range.max : String(range[mode]);
}

export function chooseBound(input: HTMLInputElement, field: keyof Range, filter: PriceFilter, item: PriceItem,
    ctrl: boolean, clear: (both: boolean) => void, fill: (range: Range, rolls?: RollSelection) => void,
    saved?: RollSelection) {
  const { dialog, head, content, footer, dismiss } = modal('Tier', 'tier-picker');
  const title = head.querySelector('h2')!;
  const hint = element('span', '', 'range-mode');
  head.append(hint);
  const reset = element('button');
  footer.prepend(reset);
  let mode: Mode = ctrl ? 'both' : field;
  const commit = (range: Bounds, rolls?: RollSelection) => {
    dismiss();
    fill(mode === 'both' ? range : { [field]: range[field] }, rolls);
  };
  reset.onclick = () => { dismiss(); clear(mode === 'both'); };
  const groups = item.propertyRolls?.groups.filter(g => g.keys.includes(filter.key));
  const render = groups?.length
    ? propertyPicker(content, footer, item, filter, groups, commit, saved)
    : tierColumns(content, footer, dialog, filter.tierGroups!, commit);
  const update = (both: boolean) => {
    mode = both ? 'both' : field;
    const name = groups?.length ? filter.label : 'Tier';
    title.textContent = name + (both ? ' range' : field === 'min' ? ' minimum' : ' maximum');
    dialog.setAttribute('aria-label', title.textContent);
    hint.textContent = both ? 'Ctrl · Min + Max' : 'Hold Ctrl for both';
    hint.classList.toggle('active', both);
    reset.textContent = both ? 'Clear both' : 'Clear bound';
    render(mode);
  };
  update(ctrl);
  const key = (event: KeyboardEvent) => {
    if (event.key === 'Control') update(event.type === 'keydown');
  };
  const blur = () => update(false);
  const events = new AbortController();
  for (const type of ['keydown', 'keyup'] as const) window.addEventListener(type, key, { signal: events.signal });
  window.addEventListener('blur', blur, { signal: events.signal });
  dialog.addEventListener('close', () => events.abort(), { once: true });
  showPriceDialog(dialog);
  dialog.dispatchEvent(new Event('tier-open', { bubbles: true }));
  const box = input.getBoundingClientRect();
  const panel = document.getElementById('panel')!.getBoundingClientRect();
  dialog.style.left = Math.max(panel.left, Math.min(panel.right, box.right) - dialog.offsetWidth) + 'px';
  dialog.style.top = Math.max(0, Math.min(innerHeight - dialog.offsetHeight, box.top - dialog.offsetHeight)) + 'px';
}

function tierColumns(content: HTMLElement, footer: HTMLElement, dialog: HTMLDialogElement, groups: TierGroup[],
    commit: (range: Bounds) => void) {
  const multi = groups.length > 1;
  dialog.classList.toggle('single', !multi);
  const apply = element('button', 'Apply', 'primary');
  const chosen = new Map<TierGroup, TierChoice>();
  const total = () => {
    const sum = (edge: keyof Range) => Number([...chosen.values()].reduce((n,c) => n + c[edge], 0).toFixed(3));
    return { min: sum('min'), max: sum('max') };
  };
  if (multi) {
    apply.onclick = () => commit(total());
    footer.append(apply);
    content.append(element('p', 'Pick one tier per effect. Checked values add together.'));
  }
  const columns = element('div', '', 'tier-columns');
  content.append(columns);
  const amounts = new Map<HTMLElement, TierChoice>();
  let mode: Mode;
  const update = () => {
    apply.disabled = !chosen.size;
    apply.textContent = chosen.size ? 'Apply ' + valueText(total(), mode) : 'Apply';
  };
  for (const group of groups) {
    const column = element('div');
    column.append(element('h3', group.label));
    columns.append(column);
    for (const choice of group.choices) {
      const code = choice.tier ? (/^[PS] · /.test(group.label) ? group.label[0] : 'T') + choice.tier : 'Roll';
      const button = element('button');
      const badge = element('span', code, 'tier');
      if (choice.tier) badge.dataset.tier = String(choice.tier);
      button.title = [choice.name, choice.min + ' to ' + choice.max].filter(Boolean).join(' · ');
      const amount = element('strong');
      amounts.set(amount, choice);
      button.append(badge, element('span', choice.name || 'Copied'), amount);
      if (multi) button.setAttribute('aria-pressed', 'false');
      button.onclick = () => {
        if (!multi) return commit(choice);
        const checked = chosen.get(group) !== choice;
        column.querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed', 'false');
        if (checked) chosen.set(group, choice);
        else chosen.delete(group);
        button.setAttribute('aria-pressed', String(checked));
        update();
      };
      column.append(button);
    }
  }
  return (next: Mode) => {
    mode = next;
    for (const [amount,choice] of amounts) amount.textContent = valueText(choice, mode);
    update();
  };
}

function propertyPicker(content: HTMLElement, footer: HTMLElement, item: PriceItem, filter: PriceFilter,
    groups: PropertyGroup[], commit: (range: Bounds, rolls: RollSelection) => void, saved?: RollSelection) {
  const chosen: RollSelection = new Map(saved);
  const apply = element('button', '', 'primary');
  const note = element('p');
  const quality = item.gear?.quality20 ? 20 : item.gear?.quality ?? item.filters.find(f => f.key === 'p-quality')?.value;
  const details = [item.base, quality && quality + '% quality', item.gear?.runes.some(Boolean) && 'Preview runes'].filter(Boolean);
  content.append(element('p', details.join(' · ')));
  footer.append(apply);
  let mode: Mode;
  const update = () => {
    const range = propertyRange(item, filter.key, chosen);
    const count = (side: string) => groups.filter(g => g.side === side &&
      (chosen.has(g) ? chosen.get(g) : g.current.length)).length;
    const tooMany = count('P') > 3 || count('S') > 3;
    apply.disabled = tooMany;
    apply.textContent = 'Apply ' + valueText(range, mode);
    note.textContent = tooMany ? 'Choose up to three prefixes and three suffixes.' :
      'Estimated from the copied item. Only the total applies to Trade.';
    note.classList.toggle('invalid', tooMany);
    apply.onclick = () => commit(range, chosen);
  };
  for (const g of groups) {
    const row = element('label', '', 'roll-choice');
    const select = element('select');
    select.setAttribute('aria-label', g.label);
    const label = element('span', g.label);
    const effect = (lines: string[]) => lines.filter(l => propertyKeys(l).includes(filter.key))
      .map(l => l.match(/[+-]?\d+(?:\.\d+)?%?/g)?.join(' to ')).join(' + ');
    if (g.current.length) select.add(new Option('Current · ' + effect(g.current), 'keep'));
    select.add(new Option('None', 'none'));
    for (const [i,c] of g.choices.entries()) {
      const code = c.tier ? g.side + c.tier : 'Roll';
      const low = effect(c.min), high = effect(c.max);
      const option = new Option(code + ' · ' + (low === high ? low : low + ' – ' + high), String(i));
      option.title = [c.name, ...c.min, ...c.max].filter(Boolean).join('\n');
      select.add(option);
    }
    if (saved?.has(g)) select.value = saved.get(g) === null ? 'none' : String(g.choices.indexOf(saved.get(g)!));
    else if (!saved && g.selected !== undefined) select.value = String(g.selected);
    const sync = () => {
      if (select.value === 'keep') chosen.delete(g);
      else chosen.set(g, select.value === 'none' ? null : g.choices[Number(select.value)]);
      row.classList.toggle('selected', select.value !== 'none');
      select.title = select.selectedOptions[0].title || select.value;
    };
    sync();
    select.onchange = () => { sync(); update(); };
    row.append(label, select);
    content.append(row);
  }
  content.append(note);
  return (next: Mode) => { mode = next; update(); };
}

export function configurePick(item: PriceItem, saved: PickRules | undefined, commit: (rules?: PickRules) => void) {
  const { dialog, content, footer, head } = modal('Auto-pick · ' + item.pickCategory!.replaceAll('_', ' '), 'pick-config');
  const rules = { ...saved?.thresholds };
  const properties = element('input');
  properties.type = 'checkbox';
  properties.checked = saved?.properties ?? true;
  const keep = element('label');
  keep.append(properties, 'Keep suggested item properties and totals');
  const query = element('input');
  query.placeholder = 'Find a modifier or source';
  query.type = 'search';
  query.setAttribute('aria-label', query.placeholder);
  const active = element('button', 'Selected');
  active.setAttribute('aria-pressed', 'false');
  const tools = element('div', '', 'tools');
  tools.append(query, active);
  head.append(element('p', 'Choose modifiers to replace automatic modifier picks. P3+ accepts P1 through P3. Any allows unknown tiers.'), keep, tools);
  // A programmatic click can leave the search field focused. Electron 28
  // can crash if the dialog closes and the filter rows rebuild in that state.
  const applyRules = (next?: PickRules) => {
    query.blur();
    dialog.close();
    commit(next);
  };
  const defaults = element('button', 'Restore defaults');
  defaults.onclick = () => applyRules();
  const save = element('button', 'Save and apply', 'primary');
  save.onclick = () => applyRules({ properties: properties.checked, thresholds: rules });
  footer.prepend(defaults);
  footer.append(save);
  const here = new Set(item.filters.flatMap(f => f.rules?.map(r => r.id) ?? []));
  const options = [...item.pickOptions!].sort((a, b) =>
    Number(here.has(b.id)) - Number(here.has(a.id)) ||
    Number(b.domain === 'normal') - Number(a.domain === 'normal') ||
    a.side.localeCompare(b.side) || a.label.localeCompare(b.label));
  const entries = options.map(o => {
    const row = element('div', '', 'rule');
    const box = element('input');
    box.type = 'checkbox';
    box.checked = rules[o.id] !== undefined;
    const label = element('label');
    const description = element('span', o.label);
    const note = [o.side === 'P' ? 'Prefix' : 'Suffix', o.domain.replaceAll('_', ' '), here.has(o.id) && 'On item'].filter(Boolean);
    description.append(element('small', note.join(' · ')));
    label.append(box, description);
    const limit = element('select');
    limit.setAttribute('aria-label', 'Minimum tier for ' + o.label);
    limit.add(new Option('Any', '0'));
    for (let t = 1; t <= o.count; t++) limit.add(new Option(o.side + t + (t > 1 ? '+' : ''), String(t)));
    limit.value = String(rules[o.id] ?? 0);
    box.onchange = () => {
      if (box.checked) rules[o.id] = Number(limit.value);
      else delete rules[o.id];
      update();
    };
    limit.onchange = () => {
      box.checked = true;
      rules[o.id] = Number(limit.value);
      update();
    };
    row.append(label, limit);
    content.append(row);
    return { row, box, terms: (o.label + ' ' + note.join(' ')).toLowerCase() };
  });
  const empty = element('p', 'No matching modifiers.');
  content.append(empty);
  function update() {
    const words = query.value.toLowerCase().trim().split(/\s+/);
    let visible = 0;
    for (const e of entries) {
      e.row.hidden = (active.getAttribute('aria-pressed') === 'true' && !e.box.checked) || !words.every(word => e.terms.includes(word));
      if (!e.row.hidden) visible++;
    }
    empty.hidden = visible !== 0;
    active.textContent = 'Selected ' + Object.keys(rules).length;
  }
  query.oninput = update;
  active.onclick = () => {
    active.setAttribute('aria-pressed', String(active.getAttribute('aria-pressed') !== 'true'));
    update();
  };
  update();
  showPriceDialog(dialog);
  query.focus();
}
