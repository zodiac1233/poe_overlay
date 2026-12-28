import { propertyRange } from '../../shared/priceStats';
import { chooseBound, linkedProperties, type RollSelection } from './pickers';
import { adjustValue, suggestedRange, type PriceItem, type PriceFilter, type PriceSelection, type Range } from '../../shared/price';
import { filterSide, groupAffixes } from './affixes';

const fields = ['min', 'max'] as const;

export function element<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, css?: string): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (text) el.textContent = text;
  if (css) el.className = css;
  return el;
}

export function sourceBadge(source: PriceFilter['source'], corruptedEnchant = false) {
  if (source !== 'implicit' && source !== 'enchant') return;
  const badge = source === 'implicit' ? element('span', 'IMP', 'source implicit')
    : corruptedEnchant ? element('span', 'Vaal', 'source corrupted-enchant')
    : element('span', 'Enchant', 'source enchant');
  badge.title = source === 'implicit' ? 'Implicit modifier'
    : corruptedEnchant ? 'Corruption Enhancement · Searched as an enchant' : 'Enchantment';
  return badge;
}

function annotate(filter: PriceFilter, text: HTMLElement) {
  const { source, unavailable, bounds } = filter;
  const details = element('div', '', 'mod-detail');
  const hints: string[] = [filter.label];
  const badge = sourceBadge(source, filter.corruptedEnchant);
  if (badge) details.append(badge);
  for (const part of filter.propertyTiers ?? filter.contributors ?? [filter]) {
    if (part.tier || part.side) {
      const code = part.side === 'Prefix' ? 'P' : part.side === 'Suffix' ? 'S' : 'T';
      const badge = element('span', (part.inferred ? '~' : '') + code + (part.tier ?? ''), 'tier');
      if (part.tier) badge.dataset.tier = String(part.tier);
      if (filter.propertyTiers && 'label' in part) {
        // Only combined stats need colour to identify the roll's element.
        const label = String(part.label);
        const elements = new Set(label.toLowerCase().match(/\b(?:fire|cold|lightning)\b/g));
        if (elements.size === 1 && /\b(?:fire|cold|lightning) (?:damage|resistances?)\b/i.test(label)) {
          badge.dataset.element = [...elements][0];
        }
        badge.title = [label, part.affix, part.inferred ? 'Inferred tier' : ''].filter(Boolean).join(' · ');
        hints.push(badge.title);
      }
      details.append(badge);
      if (part.inferred) hints.push('Tier inferred from the named affix in the local catalog.');
    }
    if (!filter.propertyTiers && (part.affix || part.side)) hints.push([part.affix, part.side].filter(Boolean).join(' · '));
  }
  if (filter.rank) details.append(element('span', 'Rank ' + filter.rank, 'tier'));
  if (filter.contributors) {
    const combined = 'Combined roll ' + filter.value;
    details.append(element('span', combined, 'combined-roll'));
    hints.push(combined);
  }
  if (source !== 'property' && source !== 'explicit' && source !== 'total') {
    hints.push(badge?.title ?? source[0].toUpperCase() + source.slice(1));
  }
  if (unavailable) details.append(element('span', 'Skipped', 'skipped'));
  if (bounds) hints.push('Roll range ' + bounds.min + ' to ' + bounds.max);
  if (unavailable) hints.push(unavailable);
  if (details.childElementCount) text.append(details);
  if (filter.propertyTiers) {
    text.classList.add('with-tiers');
    text.title = hints.join('\n');
  }
  if (source !== 'property' && source !== 'total') {
    text.dataset.source = source;
    text.title = hints.join('\n');
  }
}

export class FilterRow {
  readonly el = element('div', '', 'row');
  readonly checkbox = element('input');
  private values: Partial<Record<keyof Range, HTMLInputElement>> = {};
  private edited = false;
  private rolls: Partial<Record<keyof Range, RollSelection>> = {};
  constructor(readonly filter: PriceFilter, private onChange: () => void, item: PriceItem, rows: FilterRow[]) {
    const { key, label, value, source, unavailable } = filter;
    this.el.dataset.key = key;
    if (filter.secondary) this.el.classList.add('secondary');
    this.checkbox.type = 'checkbox';
    this.checkbox.disabled = !!unavailable;
    this.el.classList.toggle('unmatched', !!unavailable);
    this.checkbox.onchange = () => {
      // An empty level range cannot be searched, so start from the item's own.
      const { min, max } = this.values;
      if (key === 'p-ilvl' && this.checkbox.checked && min && !min.value && !max?.value) min.value = String(value ?? '');
      onChange();
    };
    const wrapper = element('label');
    const text = element('div', '', 'text');
    const itemLevel = key === 'p-ilvl';
    const main = element('span', itemLevel ? 'iLvl' : label.replace(/ %$/, ''), 'mod-label');
    if (!itemLevel && value !== undefined && (source === 'property' || source === 'total')) {
      const suffix = label.endsWith(' %') ? '%' : '';
      if (filter.original !== undefined) {
        main.append(element('span', ' ' + filter.original + suffix + ' →', 'before'));
        main.title = 'Copied value → projected value. Estimates use the item’s rounded stats.';
        this.el.classList.add('projected');
      }
      main.append(element('b', String(value) + suffix));
    }
    if (filter.qualityPreview) {
      const mark = element('img', '', 'quality-mark');
      mark.src = 'local-image:///' + filter.qualityPreview.image;
      mark.alt = mark.title = filter.qualityPreview.title;
      main.append(mark);
      main.title = mark.title + (filter.copiedLabel ? '\nCopied: ' + filter.copiedLabel : '');
      if (filter.copiedLabel) main.classList.add('catalysed');
    }
    if (key === 'native-res') main.title = 'Adds a separate requirement for the item\'s own resistances, including crafted, fractured and desecrated ones. Runes and enchants are left out.';
    if (key === 'total-ele-attack') main.title = 'Sum of average fire, cold and lightning damage added to attacks. Any mix can meet this total.';
    if (key === 'total-attributes') main.title = 'Adds flat Strength, Dexterity and Intelligence. Any combination can meet this total.';
    text.append(main);
    annotate(filter, text);
    wrapper.append(this.checkbox, text);
    this.el.append(wrapper);
    const maxLevel = key === 'p-lvl';
    if (filter.openAffix && value === undefined) {
      main.append(element('b', '?'));
      main.title = 'Cannot count open slots from this copy. Use advanced descriptions or enter a search range.';
    }
    if ((value !== undefined || filter.openAffix) && !unavailable) for (const field of fields) {
      if (maxLevel && field === 'min') continue;
      if (itemLevel && !filter.itemLevelRange && field === 'max') continue;
      const input = this.values[field] = element('input');
      input.type = 'number';
      input.step = maxLevel || itemLevel || filter.openAffix ? '1' : 'any';
      if (source === 'property') input.min = maxLevel ? '1' : '0';
      if (maxLevel) input.max = '100';
      input.placeholder = '·';
      input.setAttribute('aria-label', maxLevel ? label : label + (field === 'min' ? ' minimum' : ' maximum'));
      input.title = 'Scroll or use arrow keys to adjust. Shift moves ten steps. Right-click clears.';
      if (itemLevel) {
        input.title = (field === 'min' ? 'Minimum' : 'Maximum') + ' item level · Right-click to use copied iLvl ' + value;
        if (filter.suggestionHint) input.title = filter.suggestionHint + '\n' + input.title;
        if (filter.itemLevelRange) input.placeholder = field === 'min' ? 'Min' : 'Max';
      }
      input.onfocus = () => input.select();
      input.oninput = () => {
        delete this.rolls[field];
        this.edited = true;
        this.checkbox.checked = !filter.itemLevelRange || !!this.values.min?.value || !!this.values.max?.value || input.validity.badInput;
        onChange();
      };
      const adjust = (delta: number, fast: boolean) => {
        const prev = Number.isFinite(input.valueAsNumber) ? input.valueAsNumber : value ?? 0;
        const next = adjustValue(prev, delta, filter.step ?? 1, fast);
        input.value = String(maxLevel ? Math.min(100, Math.max(1, next)) : source === 'property' ? Math.max(0, next) : next);
        input.dispatchEvent(new Event('input'));
      };
      input.addEventListener('wheel', e => {
        // Some devices send a horizontal wheel event while Shift is held.
        const delta = e.deltaY || (e.shiftKey ? e.deltaX : 0);
        if (!delta) return;
        e.preventDefault();
        adjust(-delta, e.shiftKey);
      }, { passive: false });
      input.onkeydown = e => {
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          adjust(e.key === 'ArrowUp' ? 1 : -1, e.shiftKey);
        }
      };
      const clear = (both = false) => {
        for (const side of both ? fields : [field]) {
          if (this.values[side]) this.values[side]!.value = '';
          delete this.rolls[side];
        }
        this.edited = true;
        if (!this.values.min?.value && !this.values.max?.value) this.checkbox.checked = false;
        onChange();
      };
      const tiers = filter.tierGroups?.length || item.propertyRolls?.groups.some(g => g.keys.includes(key));
      if (tiers) input.title = 'Right-click to choose tiers or clear. Hold Ctrl to fill both bounds.';
      input.oncontextmenu = e => {
        e.preventDefault();
        if (itemLevel && value !== undefined) {
          if (e.ctrlKey && this.values.max) for (const side of fields) this.values[side]!.value = String(value);
          else if (input.valueAsNumber === value && this.checkbox.checked) return;
          input.value = String(value);
          input.dispatchEvent(new Event('input'));
        } else if (tiers) {
          chooseBound(input, field, filter, item, e.ctrlKey, clear, (range, rolls) => {
            for (const side of fields) {
              if (range[side] === undefined || !this.values[side]) continue;
              this.values[side]!.value = String(range[side]);
              this.rolls[side] = rolls;
            }
            if (rolls) {
              const linked = linkedProperties(item, key);
              for (const other of rows) {
                if (other === this || !linked.includes(other.filter.key)) continue;
                const next = propertyRange(item, other.filter.key, rolls);
                for (const side of fields) {
                  if (range[side] === undefined || !other.values[side]) continue;
                  other.values[side]!.value = String(next[side]);
                  other.rolls[side] = new Map(rolls);
                }
                other.edited = true;
              }
            }
            this.edited = this.checkbox.checked = true;
            onChange();
          }, this.rolls[field], rows.find(r => r.filter.key === 'p-aps')?.filled());
        } else clear();
      };
      if (itemLevel && field === 'min') {
        wrapper.title = input.title;
        wrapper.oncontextmenu = input.oncontextmenu;
      }
      this.el.append(input);
    }
  }

  // The range the player set. Suggestions with a search tolerance don't count.
  filled(): Required<Range> | undefined {
    if (!this.edited) return undefined;
    const [min, max] = fields.map(f => Number(this.values[f]?.value) || 0);
    return min > 0 || max > 0 ? { min: min > 0 ? min : max, max: max > 0 ? max : min } : undefined;
  }

  focus() {
    this.el.scrollIntoView({ block: 'center' });
    const field = this.values.max?.value && !this.values.min?.value ? 'max' : 'min';
    (this.values[field] ?? this.values.max ?? this.checkbox).focus({ preventScroll: true });
  }

  // Projection can add or remove rows. Preserve explicitly chosen ranges by
  // identity, not array index. Original roll suggestions change with the item.
  get identity() {
    const f = this.filter;
    return f.source === 'property' || f.source === 'total' ? f.key : [f.source, f.copiedLabel ?? f.label, f.side, f.affix].join('|');
  }

  restore(old: FilterRow, includeChecks: boolean) {
    if (this.checkbox.disabled) return;
    if (includeChecks) this.checkbox.checked = old.checkbox.checked;
    if (!old.edited) return;
    this.edited = true;
    for (const key of fields) {
      const input = this.values[key];
      if (input) input.value = old.values[key]?.value ?? '';
      if (this.filter === old.filter && old.rolls[key]) this.rolls[key] = Object.assign(new Map(old.rolls[key]), { aps: old.rolls[key].aps });
    }
  }

  suggest(tolerance: number, reset = false, picked = this.filter.picked) {
    if (reset) {
      this.rolls = {};
      this.checkbox.checked = !!picked && !this.filter.unavailable;
      this.edited = false;
    }
    if (this.edited) return;
    const range: Range = this.filter.itemLevelRange ? this.filter.suggestion ?? {} : this.filter.openAffix ? { min: this.filter.value || 1 } : suggestedRange(this.filter, tolerance);
    for (const field of fields) {
      const input = this.values[field];
      if (input) input.value = String(range[field] ?? '');
    }
  }

  read(): { selected?: PriceSelection['filters'][number]; error?: string } {
    const checked = this.checkbox.checked && !this.checkbox.disabled;
    this.el.classList.toggle('on', checked);
    this.el.classList.remove('invalid');
    if (!checked) return {};
    const selected: PriceSelection['filters'][number] = { key: this.filter.key };
    let error = '';
    for (const field of fields) {
      const input = this.values[field];
      if (!input) continue;
      if (!input.validity.valid || Math.abs(input.valueAsNumber) > 1e7) error = 'Enter a valid number in the highlighted range.';
      if (input.value) selected[field] = input.valueAsNumber;
    }
    const { min, max } = selected;
    if (this.filter.key === 'p-lvl' && (!max || error)) error = 'Choose a maximum required level from 1 to 100.';
    if (min !== undefined && max !== undefined && min > max) error = 'Minimum cannot exceed maximum.';
    if (!error && min === undefined && max === undefined && (this.filter.source === 'property' ||
        this.filter.key === 'native-res' || this.filter.key === 'total-attributes' || this.filter.key === 'total-ele-attack')) {
      error = 'Enter a minimum or maximum for ' + this.filter.label + '.';
    }
    this.el.classList.toggle('invalid', !!error);
    return { selected, error };
  }
}

export function drawFilters(root: HTMLElement, item: PriceItem, onChange: () => void): FilterRow[] {
  const rows: FilterRow[] = [];
  const level = document.getElementById('levelFilter')!;
  level.replaceChildren();
  root.replaceChildren();
  root.scrollTop = 0;
  const groups = new Map<string, PriceFilter[]>();
  for (const filter of item.filters) {
    if (filter.source === 'rune' || filter.hiddenSocketCount) continue;
    if (filter.key === 'p-ilvl') {
      const row = new FilterRow(filter, onChange, item, rows);
      level.append(row.el);
      rows.push(row);
      continue;
    }
    const group = filter.source === 'property' ? 'Properties' : filter.source === 'total' ? 'Combined' : 'Modifiers';
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group)!.push(filter);
  }
  for (const [group, groupFilters] of groups) {
    const head = element('div', '', 'section-label');
    const title = element('span', group);
    const extra = groupFilters.filter(f => f.secondary);
    if (extra.length) {
      const expansion = group === 'Modifiers' ? 'more-modifiers' : 'more-properties';
      const toggle = element('button', '', 'more-toggle');
      toggle.dataset.group = group;
      toggle.type = 'button';
      toggle.title = extra.map(f => f.label).join(', ');
      const update = () => {
        const expanded = root.classList.contains(expansion);
        toggle.textContent = expanded ? 'Less ▴' : 'More ▾';
        toggle.setAttribute('aria-expanded', String(expanded));
      };
      toggle.onclick = () => {
        root.classList.toggle(expansion);
        update();
      };
      update();
      title.append(toggle);
    }
    const dropped = groupFilters.filter(f => f.unavailable).length;
    if (dropped) title.append(element('em', dropped + ' skipped'));
    head.append(title, element('span', 'Min'), element('span', 'Max'));
    root.append(head);
    const vaal: PriceFilter[] = [], beforeAffixes: PriceFilter[] = [], rest: PriceFilter[] = [];
    for (const f of groupFilters) {
      if (f.corruptedEnchant) vaal.push(f);
      else if (f.source === 'enchant' || f.source === 'implicit') beforeAffixes.push(f);
      else rest.push(f);
    }
    const { lines, firstSuffix } = groupAffixes(rest, filterSide);
    for (const filter of [...vaal, ...beforeAffixes, ...lines]) {
      if (vaal.length && filter === beforeAffixes[0]) {
        root.append(element('hr', '', 'affix-divider'));
      } else if (((vaal.length || beforeAffixes.length) && filter === lines[0]) || filter === firstSuffix) {
        const line = element('hr', '', 'affix-divider');
        if (filter === firstSuffix) line.classList.add('suffix-divider');
        else line.classList.add('implicit-divider');
        root.append(line);
      }
      const row = new FilterRow(filter, onChange, item, rows);
      if (group === 'Modifiers') {
        row.el.classList.add('modifier');
        if (filter.source !== 'implicit' && filter.source !== 'enchant') row.el.dataset.side = filterSide(filter) ?? 'other';
      }
      root.append(row.el);
      rows.push(row);
    }
  }
  if (!rows.length) root.append(element('p', 'Searching by item type. This copy has no additional filters.', 'no-results'));
  return rows;
}
