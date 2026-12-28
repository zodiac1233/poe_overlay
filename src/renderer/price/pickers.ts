import { middleRoll, pinTier, propertyRange, propertyKeys, type Pinned, type PropertyGroup, type PropertyTier, type RollEdge } from '../../shared/priceStats';
import type { PriceFilter, PickRules, PriceItem, Range, TierChoice, TierGroup } from '../../shared/price';
import { adjustValue, canPickProperty, propertyRuleId } from '../../shared/price';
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
    // It also crashes if an input here was the last thing focused, even after
    // that input lost focus. The header has no such state, so end on it.
    head.focus();
    head.blur();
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
// A typed APS belongs to one DPS value. It lapses when the APS filter changes.
export type RollSelection = Map<PropertyGroup, Pinned<PropertyTier> | null> & { aps?: { value: number; filter: string } };

const rollNames = { item: 'Item', min: 'Low', mid: 'Mid', max: 'High' };
const opposite = (edge: keyof Range) => edge === 'min' ? 'max' : 'min';
const baseOf = <T>(choice: Pinned<T>): T => choice.base ?? choice;

// A tier starts at the roll for the box being filled, then goes to the middle
// and the other end. Undefined means the cycle is complete.
function nextRoll(choice: Pinned<TierChoice> | Pinned<PropertyTier>, start: keyof Range): RollEdge | undefined {
  return !choice.roll ? 'mid' : choice.roll === 'mid' ? opposite(start) : undefined;
}

function rollHint(start: keyof Range, multi: boolean) {
  const steps = start === 'min' ? 'low, mid and high' : 'high, mid and low';
  return multi ? 'Click a picked tier again to step through its ' + steps + ' rolls, then off.'
    : 'Right-click a tier to step through its ' + steps + ' rolls. Click to apply.';
}

function pinChoice(base: TierChoice, roll: RollEdge): Pinned<TierChoice> {
  const value = roll === 'mid' ? middleRoll(base.min, base.max) : base[roll];
  return { ...base, min: value, max: value, base, roll };
}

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
    saved?: RollSelection, aps?: Bounds) {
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
    ? propertyPicker(content, footer, dialog, item, filter, groups, commit, field, saved, aps)
    : tierColumns(content, footer, dialog, filter.tierGroups!, commit, field, item.itemLevel);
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
  const roll = element('small', '', 'roll-tag');
  button.append(badge, element('span', name), roll, amount);
  return { button, amount, roll };
}

function tierColumns(content: HTMLElement, footer: HTMLElement, dialog: HTMLDialogElement, groups: TierGroup[],
    commit: (range: Bounds) => void, field: keyof Range, level?: number) {
  const multi = groups.length > 1;
  dialog.classList.toggle('single', !multi);
  const apply = element('button', 'Apply', 'primary');
  const chosen = new Map<TierGroup, Pinned<TierChoice>>();
  let mode: Mode;
  // Filling both bounds always uses the whole tier.
  const active = (choice: Pinned<TierChoice>) => mode === 'both' ? baseOf(choice) : choice;
  const total = () => {
    const sum = (edge: keyof Range) => Number([...chosen.values()].reduce((n,c) => n + active(c)[edge], 0).toFixed(3));
    return { min: sum('min'), max: sum('max') };
  };
  if (multi) {
    apply.onclick = () => commit(total());
    footer.append(apply);
    content.append(element('p', 'Pick one tier per effect. Checked values add together. ' + rollHint(field, true)));
  } else content.append(element('p', rollHint(field, false)));
  const columns = element('div', '', 'tier-columns');
  content.append(columns);
  const renderButtons: (() => void)[] = [];
  const update = () => {
    for (const render of renderButtons) render();
    apply.disabled = !chosen.size;
    apply.textContent = chosen.size ? 'Apply ' + valueText(total(), mode) : 'Apply';
  };
  for (const group of groups) {
    const column = element('div');
    column.append(element('h3', group.label));
    columns.append(column);
    for (const choice of group.choices) {
      const code = choice.tier ? (/^[PS] · /.test(group.label) ? group.label[0] : 'T') + choice.tier : 'Roll';
      const { button, amount, roll } = tierButton(code, choice.tier, choice.name || 'Copied',
        [choice.name, choice.min + ' to ' + choice.max].filter(Boolean).join(' · '));
      warnLevel(button, choice.requiredLevel, level);
      const picked = () => {
        const current = chosen.get(group);
        return current && baseOf(current) === choice ? current : undefined;
      };
      const cycle = () => {
        const current = picked();
        const next = choice.min !== choice.max && mode !== 'both' ? nextRoll(current ?? choice, field) : undefined;
        if (current && next) chosen.set(group, pinChoice(choice, next));
        else if (current) chosen.delete(group);
        else chosen.set(group, !multi && next ? pinChoice(choice, next) : choice);
        update();
      };
      renderButtons.push(() => {
        const current = picked();
        if (multi) button.setAttribute('aria-pressed', String(!!current));
        amount.textContent = valueText(active(current ?? choice), mode);
        roll.textContent = current && mode !== 'both' && choice.min !== choice.max ? rollNames[current.roll ?? field] : '';
      });
      button.onclick = () => multi ? cycle() : commit(active(picked() ?? choice));
      if (!multi) button.oncontextmenu = e => { e.preventDefault(); cycle(); };
      column.append(button);
    }
  }
  return (next: Mode) => {
    mode = next;
    update();
  };
}

function propertyPicker(content: HTMLElement, footer: HTMLElement, dialog: HTMLDialogElement,
    item: PriceItem, filter: PriceFilter, groups: PropertyGroup[],
    commit: (range: Bounds, rolls: RollSelection) => void, field: keyof Range, saved?: RollSelection, aps?: Bounds) {
  const keys = linkedProperties(item, filter.key);
  const hybrid = keys.length > 1;
  const multi = hybrid || groups.length > 1;
  const chosen: RollSelection = new Map(saved);
  // Faster attacks shorten reload time, so its minimum needs the high roll.
  const start = filter.key === 'p-reload_time' ? opposite(field) : field;
  // Filling both bounds always uses the whole tier.
  const active = (selection: RollSelection): RollSelection => {
    if (mode !== 'both') return selection;
    const full: RollSelection = new Map([...selection].map(([group, choice]) => [group, choice && baseOf(choice)]));
    for (const group of groups) {
      const own = ownTier(group);
      if (own && !full.has(group) && !speedGroups.includes(group)) full.set(group, own);
    }
    return full;
  };
  // DPS totals use the filled attack speed, or the item's, until an attack
  // speed tier is picked here. No entry means the box, so an item's own tier
  // needs an entry that holds its exact roll.
  const speed = item.filters.find(f => f.key === 'p-aps')?.value;
  const usesSpeed = ['p-dps', 'p-pdps', 'p-edps'].includes(filter.key) && !!speed;
  const filterSpeed = JSON.stringify(aps ?? null);
  let typed = usesSpeed && saved?.aps?.filter === filterSpeed ? saved.aps.value : undefined;
  const speedGroups = usesSpeed ? groups.filter(g => g.keys.includes('p-aps')) : [];
  const boxed = (selection: RollSelection) => speedGroups.every(g => !selection.has(g));
  const calculate = (key: string, selection: RollSelection) =>
    propertyRange(item, key, active(selection), usesSpeed && boxed(selection) ? typed ? { min: typed, max: typed } : aps : undefined);
  const finish = (selection: RollSelection): RollSelection =>
    Object.assign(new Map(active(selection)), { aps: typed ? { value: typed, filter: filterSpeed } : undefined });
  const speedRange = () => typed ? { min: typed, max: typed } : aps ?? { min: speed ?? 0, max: speed ?? 0 };
  const speedName = () => typed ? 'Typed APS' : aps ? 'APS filter' : 'Item APS';
  const speedTitle = 'Uses the attacks per second in the APS box above';
  const speedText = () => {
    const range = speedRange();
    return mode === 'both' && range.min !== range.max ? valueText(range, mode) : String(range[mode === 'both' ? field : mode]);
  };
  const ownRoll = (group: PropertyGroup, own: PropertyTier): Pinned<PropertyTier> =>
    ({ ...own, min: group.current, max: group.current, base: own, roll: 'item' });
  const hasRange = (choice: PropertyTier) => choice.min.some((line, i) => line !== choice.max[i]);
  // The tier the copied item has. Its first step is the item's exact roll,
  // held as an absent entry like any other kept roll.
  const ownTier = (group: PropertyGroup) => group.current.length && group.selected !== undefined ? group.choices[group.selected] : undefined;
  const step = (entry: Pinned<PropertyTier> | undefined, choice: PropertyTier) => {
    if (!hasRange(choice)) return undefined;
    if (!entry || entry.roll === 'item') return choice;
    const next = nextRoll(entry, start);
    return next && pinTier(choice, next);
  };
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
  let mode: Mode;
  const renderButtons: (() => void)[] = [];
  const info = element('div', '', 'picker-info');
  info.append(element('p', details.join(' · ')));
  content.append(info);
  if (usesSpeed) {
    const label = element('label', 'APS', 'picker-aps');
    const input = element('input');
    input.type = 'number';
    input.min = '0';
    input.step = '0.01';
    input.setAttribute('aria-label', 'Attacks per second for this calculation');
    label.title = 'Attacks per second for this calculation. It does not change the APS filter. Clear it to go back to the ' + (aps ? 'APS filter.' : 'item\'s APS.');
    label.append(input);
    info.append(label);
    const use = () => {
      const value = input.valueAsNumber;
      typed = value > 0 && value <= 100 ? value : undefined;
      for (const g of speedGroups) chosen.delete(g);
      update();
    };
    input.onfocus = () => input.select();
    input.oninput = use;
    // Leave the text alone while typing, e.g. an empty box or "1.".
    const show = () => {
      input.value = String(boxed(chosen) ? speedRange()[field] : propertyRange(item, 'p-aps', chosen)[field]);
    };
    input.onblur = show;
    renderButtons.push(() => { if (document.activeElement !== input) show(); });
    input.addEventListener('wheel', e => {
      if (!e.deltaY) return;
      e.preventDefault();
      input.value = String(Math.max(0.01, adjustValue(input.valueAsNumber || speedRange()[field], -e.deltaY, 0.01, e.shiftKey)));
      use();
    }, { passive: false });
    input.onkeydown = e => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      if (multi && !apply.disabled) apply.click();
    };
  }
  if (!multi) content.append(element('p', rollHint(start, false)));
  content.append(columns);
  const apply = element('button', '', 'primary');
  const note = element('p');
  if (multi) {
    if (compact) content.append(note);
    else if (!hybrid) footer.prepend(note);
    else content.append(note);
    footer.append(apply);
    apply.onclick = () => commit(calculate(filter.key, chosen), finish(chosen));
  }
  function update() {
    for (const render of renderButtons) render();
    if (!multi) return;
    const count = (side: string) => groups.filter(g => g.side === side &&
      (chosen.has(g) ? chosen.get(g) : g.current.length)).length;
    const tooMany = count('P') > 3 || count('S') > 3;
    apply.disabled = tooMany;
    if (hybrid) {
      keys.forEach((key, i) => {
        totals.children[i].querySelector('strong')!.textContent = valueText(calculate(key, chosen), mode);
      });
      apply.textContent = 'Apply';
    } else apply.textContent = 'Apply ' + valueText(calculate(filter.key, chosen), mode);
    note.textContent = tooMany ? 'Choose up to three prefixes and three suffixes.' :
      (compact ? '' : rollHint(start, true) + ' ') + (hybrid ? 'Linked values update together. Only checked filters apply to Trade.' :
      'Only the estimated total applies to Trade.');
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
  const hasCurrent = speedGroups.length > 0 || groups.some(g => g.current.length);
  for (const group of groups) {
    // An absent entry keeps the exact copied roll. Null omits the effect.
    const own = ownTier(group);
    const isSpeed = speedGroups.includes(group);
    if (!chosen.has(group) && !group.current.length && !isSpeed) chosen.set(group, null);
    if (compact) {
      const row = element('label', '', 'roll-choice');
      const select = element('select');
      select.setAttribute('aria-label', group.label);
      if (isSpeed) {
        const option = new Option('', 'keep');
        option.title = speedTitle;
        renderButtons.push(() => { option.text = speedName() + ' · ' + speedText(); });
        select.add(option);
      } else {
        if (group.current.length && !own) select.add(new Option('Current · ' + effect(group.current), 'keep'));
        select.add(new Option('None', 'none'));
      }
      let section: HTMLOptGroupElement | undefined;
      for (const [i,c] of group.choices.entries()) {
        const code = c.tier ? group.side + c.tier : 'Roll';
        const low = effect(c.min), high = effect(c.max);
        const range = hybrid ? effect(c.min, c.max) : low === high ? low : low + ' – ' + high;
        const option = new Option(code + ' · ' + (c === own ? effect(group.current) + ' (' + range + ')' : range), String(i));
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
      select.value = initial === undefined ? own && !isSpeed ? String(group.selected) : 'keep' : initial === null ? 'none' : String(group.choices.indexOf(baseOf(initial)));
      const roll = element('button', '', 'roll-step');
      roll.type = 'button';
      const sync = () => {
        row.classList.toggle('selected', select.value !== 'none');
        select.classList.toggle('over-level', select.selectedOptions[0].classList.contains('over-level'));
        select.title = select.selectedOptions[0].title || select.selectedOptions[0].text;
      };
      sync();
      renderButtons.push(() => {
        const entry = chosen.get(group);
        const tier = chosen.has(group) || isSpeed ? entry && baseOf(entry) : own;
        const usable = !!tier && hasRange(tier);
        roll.disabled = !usable || mode === 'both';
        roll.textContent = !usable ? '-' : mode === 'both' ? 'Both' : entry ? rollNames[entry.roll ?? start] : 'Item';
        roll.title = usable ? 'Click to change between the ' + (tier === own ? 'item\'s own, ' : '') + 'low, mid and high roll' : '';
        roll.setAttribute('aria-label', 'Roll for ' + group.label + ': ' + roll.textContent);
      });
      roll.onclick = () => {
        const entry = chosen.get(group);
        const tier = chosen.has(group) ? entry && baseOf(entry) : own;
        if (!tier) return;
        const next = step(entry ?? undefined, tier);
        if (next) chosen.set(group, next);
        else if (tier === own && isSpeed) chosen.set(group, ownRoll(group, own));
        else if (tier === own) chosen.delete(group);
        else chosen.set(group, tier);
        update();
      };
      select.onchange = () => {
        const onOwn = own && select.value === String(group.selected);
        if (onOwn && isSpeed) chosen.set(group, ownRoll(group, own));
        else if (select.value === 'keep' || onOwn) chosen.delete(group);
        else chosen.set(group, select.value === 'none' ? null : group.choices[Number(select.value)]);
        sync();
        update();
      };
      const caption = element('span', effectHeading(group.label));
      caption.title = group.label;
      row.append(caption, select, roll);
      columns.append(row);
      continue;
    }
    const column = element('div');
    const heading = element('h3', effectHeading(group.label));
    heading.title = group.label;
    const options = element('div');
    column.append(heading, options);
    columns.append(column);
    const add = (choice: PropertyTier | null | undefined, button: HTMLButtonElement, amount: HTMLElement, tag?: HTMLElement) => {
      const kept = choice === undefined || choice === own;
      const first = kept ? isSpeed && own ? ownRoll(group, own) : undefined : choice;
      // The entry for this button's first click. Kept rolls have no entry.
      const select = (map: RollSelection, entry: Pinned<PropertyTier> | null | undefined = first) => {
        if (entry === undefined) map.delete(group);
        else map.set(group, entry);
        return map;
      };
      const pressed = () => {
        const entry = chosen.get(group);
        return chosen.has(group) ? entry ? baseOf(entry) === choice : choice === null : kept && !(isSpeed && boxed(chosen));
      };
      let single: Pinned<PropertyTier> | undefined;
      const rolls = () => select(new Map(), single ?? first);
      const split = hybrid && values(choice?.min ?? (kept ? group.current : [])).length > 1;
      if (split) button.classList.add('hybrid-roll');
      renderButtons.push(() => {
        const on = multi ? pressed() : !!single || (!!choice && kept);
        const entry = multi ? on ? chosen.get(group) : undefined : single;
        // Without an entry, the item's own tier shows its exact roll.
        const shown = mode === 'both' ? choice : entry ?? (kept ? undefined : choice);
        const low = shown?.min ?? (kept ? group.current : []), high = shown?.max;
        if (tag) {
          tag.textContent = !choice || !on || mode === 'both' ? '' :
            (!entry || entry.roll === 'item') && kept ? 'Item' : hasRange(choice) ? rollNames[entry?.roll ?? start] : '';
          tag.title = tag.textContent === 'Item' ? 'The exact roll on your item' : '';
        }
        if (multi && choice !== null) button.setAttribute('aria-pressed', String(on));
        if (multi && choice === null) button.disabled = on;
        if (!multi) amount.textContent = valueText(calculate(filter.key, rolls()), mode);
        else if (split) {
          const parts = values(low, high, mode);
          amount.setAttribute('aria-label', parts.map(p => p.text).join(', '));
          amount.replaceChildren(...parts.flatMap(({ key, value }, index) => {
            const number = value.replace('–', '-');
            const line = element('span', index ? number.replace(/^\+/, '') : number);
            line.dataset.stat = key;
            return index ? [' / ', line] : [line];
          }));
        } else if (low.length) {
          const from = effect(low), to = effect(high ?? low);
          amount.textContent = mode === 'both' && from !== to ? from + ' – ' + to : start === 'max' ? to : from;
        }
      });
      button.onclick = () => {
        if (!multi) return commit(calculate(filter.key, rolls()), finish(rolls()));
        if (pressed()) {
          const next = choice && mode !== 'both' ? step(chosen.get(group) ?? undefined, choice) : undefined;
          if (!next && isSpeed) chosen.delete(group);
          else chosen.set(group, next ?? null);
        } else select(chosen);
        update();
      };
      if (!multi && choice && hasRange(choice)) button.oncontextmenu = e => {
        e.preventDefault();
        if (mode === 'both') return;
        single = step(single ?? first ?? undefined, choice);
        update();
      };
      options.append(button);
    };
    // Only when the item's tier is unknown. Otherwise its own tier holds it.
    if (isSpeed) {
      const box = element('button', '', 'speed-roll');
      const amount = element('strong');
      box.title = speedTitle;
      const name = element('span');
      box.append(name, amount);
      renderButtons.push(() => {
        name.textContent = speedName();
        amount.textContent = multi ? speedText() : valueText(calculate(filter.key, new Map()), mode);
        if (multi) box.setAttribute('aria-pressed', String(boxed(chosen)));
      });
      box.onclick = () => {
        if (!multi) return commit(calculate(filter.key, new Map()), finish(new Map()));
        for (const g of speedGroups) chosen.delete(g);
        update();
      };
      options.append(box);
    } else if (group.current.length && !own) {
      const current = element('button', '', 'copied-roll');
      const amount = element('strong', effect(group.current));
      current.append(element('span', 'Current'), amount);
      current.title = group.current.join('\n');
      add(undefined, current, amount);
    }
    if (!multi || (!isSpeed && hasCurrent && (own || !group.current.length))) {
      const omit = element('button', '', 'omit-roll');
      const base = element('strong');
      omit.append(element('span', multi ? 'None' : 'Without roll'), base);
      add(null, omit, base);
    }
    for (const choice of group.choices) {
      const code = choice.tier ? group.side + choice.tier : 'Roll';
      const { button, amount, roll } = tierButton(code, choice.tier, choice.name || 'Copied', propertyTierTitle(choice));
      warnLevel(button, choice.requiredLevel, item.itemLevel);
      add(choice, button, amount, roll);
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
    line.append(value);
    row.append(line);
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
