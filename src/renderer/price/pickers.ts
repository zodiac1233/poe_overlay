import { propertyRange, propertyKeys, type PropertyGroup, type PropertyTier } from '../../shared/priceStats';
import type { PriceFilter, PickRules, PriceItem, Range, TierChoice, TierGroup } from '../../shared/price';
import { canPickProperty, propertyRuleId } from '../../shared/price';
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

const defences = new Map([['p-ar', 'Armour'], ['p-ev', 'Evasion'], ['p-es', 'ES'], ['p-ward', 'Ward'], ['p-block', 'Block']]);

function effectHeading(label: string) {
  return label.replace(/\bArmour\b/gi, 'AR').replace(/\bEvasion(?: Rating)?\b/gi, 'EV')
    .replace(/\bEnergy Shield\b/gi, 'ES')
    .replace(/\b(AR|EV|ES)(?:,? and |, | \+ Flat )(?=AR\b|EV\b|ES\b)/g, '$1/')
    .replace(' + Flat Stun Threshold', ' + Stun Threshold');
}

// Only couple defences that actually share a roll. Attack speed affecting
// several weapon totals shouldn't enable a handful of extra filters.
export function linkedProperties(item: PriceItem, key: string) {
  if (!defences.has(key)) return [key];
  const keys = new Set([key]);
  for (const k of keys) {
    for (const group of item.propertyRolls?.groups ?? []) {
      if (group.keys.includes(k)) for (const linked of group.keys) if (defences.has(linked)) keys.add(linked);
    }
  }
  return [...defences.keys()].filter(k => keys.has(k));
}

function propertyTierTitle({ name, min, max }: PropertyTier) {
  // Both endpoints come from the same modifier template. Pair each number
  // separately so even "Adds X to Y" keeps both ranges on one line.
  const number = /[+-]?\d+(?:\.\d+)?/g;
  const lines = min.map((line, i) => {
    const highs = max[i].match(number) ?? [];
    let index = 0;
    return line.replace(number, low => {
      const high = highs[index++];
      if (!high || low === high) return low;
      const range = low + ' - ' + high.replace(/^\+/, '');
      return highs.length > 1 ? '(' + range + ')' : range;
    });
  });
  return [name, ...lines].filter(Boolean).join('\n');
}

function warnLevel(el: HTMLButtonElement | HTMLOptionElement, required?: number, level?: number) {
  if (!level || !required || required <= level) return;
  const warning = 'Requires iLvl ' + required + '. This item is iLvl ' + level + '. You can still select this tier.';
  el.classList.add('over-level');
  el.title = warning + '\n' + el.title;
  el.setAttribute('aria-description', warning);
  if (el instanceof HTMLOptionElement) el.text += ' · iLvl ' + required;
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
  const keys = linkedProperties(item, filter.key);
  const groups = item.propertyRolls?.groups.filter(g => keys.some(key => g.keys.includes(key)));
  const render = groups?.length
    ? propertyPicker(content, footer, dialog, item, filter, groups, commit, saved)
    : tierColumns(content, footer, dialog, filter.tierGroups!, commit, item.itemLevel);
  const update = (both: boolean) => {
    mode = both ? 'both' : field;
    const name = keys.length > 1 ? keys.map(k => defences.get(k)).join(' + ') : groups?.length ? filter.label : 'Tier';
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
  const panel = document.getElementById('panel')!;
  const { left, right } = panel.getBoundingClientRect();
  // Wider combinations can extend past the panel, away from the copied item.
  dialog.style.left = (dialog.offsetWidth > right - left && panel.dataset.side === 'right'
    ? right - dialog.offsetWidth : Math.max(left, Math.min(right, box.right) - dialog.offsetWidth)) + 'px';
  dialog.style.top = Math.max(0, Math.min(innerHeight - dialog.offsetHeight, box.top - dialog.offsetHeight)) + 'px';
}

function tierButton(code: string, tier: number | undefined, name: string, title: string) {
  const button = element('button');
  const badge = element('span', code, 'tier');
  if (tier) badge.dataset.tier = String(tier);
  button.title = title;
  const amount = element('strong');
  button.append(badge, element('span', name), amount);
  return { button, amount };
}

function tierColumns(content: HTMLElement, footer: HTMLElement, dialog: HTMLDialogElement, groups: TierGroup[],
    commit: (range: Bounds) => void, level?: number) {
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
      const { button, amount } = tierButton(code, choice.tier, choice.name || 'Copied',
        [choice.name, choice.min + ' to ' + choice.max].filter(Boolean).join(' · '));
      warnLevel(button, choice.requiredLevel, level);
      amounts.set(amount, choice);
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

function propertyPicker(content: HTMLElement, footer: HTMLElement, dialog: HTMLDialogElement,
    item: PriceItem, filter: PriceFilter, groups: PropertyGroup[],
    commit: (range: Bounds, rolls: RollSelection) => void, saved?: RollSelection) {
  const keys = linkedProperties(item, filter.key);
  const hybrid = keys.length > 1;
  const multi = hybrid || groups.length > 1;
  const chosen: RollSelection = new Map(saved);
  const quality = item.gear?.canImprove ? 20 : item.gear?.quality ?? item.filters.find(f => f.key === 'p-quality')?.value;
  const qualityText = item.catalyst?.selected ? item.catalyst.maximum + '% ' + item.catalyst.selected + ' quality' : quality && quality + '% quality';
  const details = [item.base, qualityText, item.gear?.runes.some(Boolean) && 'Preview runes'].filter(Boolean);
  const compact = groups.length > 4 || groups.some(g => g.choices.some(c => c.variant));
  const totals = element('div', '', 'linked-totals');
  if (hybrid) {
    dialog.classList.add('linked-picker');
    for (const key of keys) {
      const total = element('div', defences.get(key));
      total.dataset.key = key;
      total.append(element('strong'));
      totals.append(total);
    }
    footer.prepend(totals);
  }
  if (!compact) {
    dialog.classList.add('property-picker');
    dialog.style.setProperty('--effects', String(groups.length));
  }
  const columns = element('div', '', compact ? 'roll-list' : 'tier-columns');
  content.append(element('p', details.join(' · ')), columns);
  const apply = element('button', '', 'primary');
  const note = element('p');
  if (multi) {
    if (compact) content.append(note);
    else if (!hybrid) footer.prepend(note);
    else content.append(note);
    footer.append(apply);
    apply.onclick = () => commit(propertyRange(item, filter.key, chosen), chosen);
  }
  let mode: Mode;
  const renderButtons: (() => void)[] = [];
  function update() {
    for (const render of renderButtons) render();
    if (!multi) return;
    const count = (side: string) => groups.filter(g => g.side === side &&
      (chosen.has(g) ? chosen.get(g) : g.current.length)).length;
    const tooMany = count('P') > 3 || count('S') > 3;
    apply.disabled = tooMany;
    if (hybrid) {
      keys.forEach((key, i) => {
        totals.children[i].querySelector('strong')!.textContent = valueText(propertyRange(item, key, chosen), mode);
      });
      apply.textContent = 'Apply';
    } else apply.textContent = 'Apply ' + valueText(propertyRange(item, filter.key, chosen), mode);
    note.textContent = tooMany ? 'Choose up to three prefixes and three suffixes.' :
      hybrid ? 'Linked values update together. Only checked filters apply to Trade.' :
      compact ? 'Only the estimated total applies to Trade.' : 'Click a selected tier to remove it. Only the estimated total applies to Trade.';
    note.classList.toggle('invalid', tooMany);
  }
  const values = (lines: string[], high?: string[], edge: Mode = 'both') => lines.flatMap((line, i) => {
    const affected = propertyKeys(line).filter(k => keys.includes(k) || (k === 'total-res' && filter.key === 'native-res'));
    if (!affected.length) return [];
    const digits = (text: string) => text.match(/[+-]?\d+(?:\.\d+)?%?/g)?.join('-') ?? '';
    const min = digits(line), max = high ? digits(high[i] ?? line) : min;
    const value = edge === 'both' && min !== max ? min + '–' + max.replace(/^\+/, '') : edge === 'max' ? max : min;
    const key = hybrid && affected.length === 1 ? affected[0] : '';
    const label = key === 'p-ar' ? 'AR' : key === 'p-ev' ? 'EV' : defences.get(key);
    return [{ key, value, text: label ? label + ' ' + value : value }];
  });
  const effect = (lines: string[], high?: string[]) => values(lines, high).map(v => v.text).join(hybrid ? ' / ' : ' + ');
  const hasCurrent = groups.some(g => g.current.length);
  for (const group of groups) {
    // An absent entry keeps the exact copied roll. Null omits the effect.
    if (!saved && group.selected !== undefined) chosen.set(group, group.choices[group.selected]);
    else if (!chosen.has(group) && !group.current.length) chosen.set(group, null);
    if (compact) {
      const row = element('label', '', 'roll-choice');
      const select = element('select');
      select.setAttribute('aria-label', group.label);
      if (group.current.length) select.add(new Option('Current · ' + effect(group.current), 'keep'));
      select.add(new Option('None', 'none'));
      let section: HTMLOptGroupElement | undefined;
      for (const [i,c] of group.choices.entries()) {
        const code = c.tier ? group.side + c.tier : 'Roll';
        const low = effect(c.min), high = effect(c.max);
        const range = hybrid ? effect(c.min, c.max) : low === high ? low : low + ' – ' + high;
        const option = new Option(code + ' · ' + range, String(i));
        option.title = propertyTierTitle(c);
        warnLevel(option, c.requiredLevel, item.itemLevel);
        if (c.variant && section?.label !== c.variant) {
          section = element('optgroup');
          section.label = c.variant;
          select.append(section);
        }
        (section ?? select).append(option);
      }
      const initial = chosen.get(group);
      select.value = initial === undefined ? 'keep' : initial === null ? 'none' : String(group.choices.indexOf(initial));
      const sync = () => {
        row.classList.toggle('selected', select.value !== 'none');
        select.classList.toggle('over-level', select.selectedOptions[0].classList.contains('over-level'));
        select.title = select.selectedOptions[0].title || select.selectedOptions[0].text;
      };
      sync();
      select.onchange = () => {
        if (select.value === 'keep') chosen.delete(group);
        else chosen.set(group, select.value === 'none' ? null : group.choices[Number(select.value)]);
        sync();
        update();
      };
      const caption = element('span', effectHeading(group.label));
      caption.title = group.label;
      row.append(caption, select);
      columns.append(row);
      continue;
    }
    const column = element('div');
    const heading = element('h3', effectHeading(group.label));
    heading.title = group.label;
    const options = element('div');
    column.append(heading, options);
    columns.append(column);
    const add = (choice: PropertyTier | null | undefined, button: HTMLButtonElement, amount: HTMLElement) => {
      const select = (map: RollSelection) => {
        if (choice === undefined) map.delete(group);
        else map.set(group, choice);
        return map;
      };
      const range = !multi && propertyRange(item, filter.key, select(new Map()));
      const low = choice ? effect(choice.min) : '', high = choice ? effect(choice.max) : '';
      const lines = choice?.min ?? (choice === undefined ? group.current : []);
      const split = hybrid && values(lines).length > 1;
      if (split) button.classList.add('hybrid-roll');
      renderButtons.push(() => {
        if (multi && choice !== null) button.setAttribute('aria-pressed', String(chosen.get(group) === choice));
        if (multi && choice === null) button.disabled = chosen.get(group) === null;
        if (range) amount.textContent = valueText(range, mode);
        else if (split) {
          const parts = values(lines, choice?.max, mode);
          amount.setAttribute('aria-label', parts.map(p => p.text).join(', '));
          amount.replaceChildren(...parts.flatMap(({ key, value }, index) => {
            const number = value.replace('–', '-');
            const line = element('span', index ? number.replace(/^\+/, '') : number);
            line.dataset.stat = key;
            return index ? [' / ', line] : [line];
          }));
        } else if (choice) amount.textContent = mode === 'both' && low !== high ? low + ' – ' + high : mode === 'max' ? high : low;
      });
      button.onclick = () => {
        if (range) return commit(range, select(chosen));
        if (chosen.get(group) === choice) chosen.set(group, null);
        else select(chosen);
        update();
      };
      options.append(button);
    };
    if (group.current.length) {
      const current = element('button', '', 'copied-roll');
      const amount = element('strong', effect(group.current));
      current.append(element('span', 'Current'), amount);
      current.title = group.current.join('\n');
      add(undefined, current, amount);
    }
    if (!multi || (hasCurrent && !group.current.length)) {
      const omit = element('button', '', 'omit-roll');
      const base = element('strong');
      omit.append(element('span', multi ? 'None' : 'Without roll'), base);
      add(null, omit, base);
    }
    for (const choice of group.choices) {
      const code = choice.tier ? group.side + choice.tier : 'Roll';
      const { button, amount } = tierButton(code, choice.tier, choice.name || 'Copied', propertyTierTitle(choice));
      warnLevel(button, choice.requiredLevel, item.itemLevel);
      add(choice, button, amount);
    }
  }
  return (next: Mode) => {
    mode = next;
    columns.classList.toggle('show-range', mode === 'both');
    update();
  };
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
  query.placeholder = 'Find a property, modifier or source';
  query.type = 'search';
  query.setAttribute('aria-label', query.placeholder);
  const active = element('button', 'Selected');
  active.setAttribute('aria-pressed', 'false');
  const tools = element('div', '', 'tools');
  tools.append(query, active);
  head.append(element('p', 'Checked properties apply whenever available. Modifier rules replace automatic modifier picks. P3+ accepts P1 through P3.'), keep, tools);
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
  const options = [...(item.pickOptions ?? [])].sort((a, b) =>
    Number(here.has(b.id)) - Number(here.has(a.id)) ||
    Number(b.domain === 'normal') - Number(a.domain === 'normal') ||
    a.side.localeCompare(b.side) || a.label.localeCompare(b.label));
  const short: Record<string, string> = { 'p-pdps': 'pDPS', 'p-edps': 'eDPS', 'p-aps': 'APS', 'p-ilvl': 'iLvl' };
  const available = new Map(item.filters.filter(canPickProperty).map(f => [f.key, f]));
  const entries = (item.pickProperties ?? []).map(({ key, label }) => {
    const id = propertyRuleId(key);
    const row = element('div', '', 'rule');
    row.dataset.property = key;
    const box = element('input');
    box.type = 'checkbox';
    box.checked = rules[id] === 0;
    const name = 'Auto select: ' + (short[key] ?? label.replace(/ %$/, ''));
    const description = element('span', name);
    if (short[key]) description.append(element('small', label));
    const line = element('label');
    line.append(box, description);
    const current = available.get(key);
    const amount = current ? String(current.value) + (label.endsWith(' %') ? '%' : '') : '—';
    const value = element('span', amount, 'rule-value');
    value.title = current ? 'Current filter value' : 'Applies when this property is available';
    row.append(line, value);
    box.onchange = () => {
      if (box.checked) rules[id] = 0;
      else delete rules[id];
      update();
    };
    content.append(row);
    return { row, box, terms: (name + ' ' + label + ' property' + (current ? ' on item' : '')).toLowerCase() };
  });
  for (const o of options) {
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
    entries.push({ row, box, terms: (o.label + ' ' + note.join(' ')).toLowerCase() });
  }
  const empty = element('p', 'No matching properties or modifiers.');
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
