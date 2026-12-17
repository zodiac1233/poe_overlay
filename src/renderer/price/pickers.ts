import type { PickRules, PriceItem, Range, TierChoice, TierGroup } from '../../shared/price';
import { element } from './filters';

export function showPriceDialog(dialog: HTMLDialogElement) {
  // Electron 28 can crash on a fast dialog close while the background
  // marker is animating. Settle it once, without replaying on dismissal.
  const marker = document.getElementById('item-marker')!;
  for (const animation of marker.getAnimations({ subtree: true })) animation.finish();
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
  dialog.onmousedown = e => {
    const r = dialog.getBoundingClientRect();
    if (e.target === dialog && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) dialog.close();
  };
  const cancel = element('button', 'Cancel');
  cancel.onclick = () => dialog.close();
  footer.append(cancel);
  return { dialog, head, content, footer };
}

export function chooseBound(input: HTMLInputElement, field: keyof Range, groups: TierGroup[], clear: () => void) {
  const { dialog, content, footer } = modal(field === 'min' ? 'Tier minimum' : 'Tier maximum', 'tier-picker');
  const multi = groups.length > 1;
  dialog.classList.toggle('single', !multi);
  const apply = element('button', 'Apply', 'primary');
  const chosen = new Map<TierGroup, TierChoice>();
  const total = () => Number([...chosen.values()].reduce((sum, choice) => sum + choice[field], 0).toFixed(3));
  const fill = (n: number) => {
    input.value = String(n);
    input.dispatchEvent(new Event('input'));
    dialog.close();
  };
  const reset = element('button', 'Clear bound');
  reset.onclick = () => { dialog.close(); clear(); };
  footer.prepend(reset);
  if (multi) {
    apply.disabled = true;
    apply.onclick = () => fill(total());
    footer.append(apply);
    content.append(element('p', 'Pick one tier per effect. Checked values add together.'));
  }
  const columns = element('div', '', 'tier-columns');
  content.append(columns);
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
      button.append(badge, element('span', choice.name || 'Copied'), element('strong', String(choice[field])));
      if (multi) button.setAttribute('aria-pressed', 'false');
      button.onclick = () => {
        if (!multi) return fill(choice[field]);
        const checked = chosen.get(group) !== choice;
        column.querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed', 'false');
        if (checked) chosen.set(group, choice);
        else chosen.delete(group);
        button.setAttribute('aria-pressed', String(checked));
        apply.disabled = !chosen.size;
        apply.textContent = chosen.size ? 'Apply ' + total() : 'Apply';
      };
      column.append(button);
    }
  }
  showPriceDialog(dialog);
  dialog.dispatchEvent(new Event('tier-open', { bubbles: true }));
  const box = input.getBoundingClientRect();
  const panel = document.getElementById('panel')!.getBoundingClientRect();
  dialog.style.left = Math.max(panel.left, Math.min(panel.right, box.right) - dialog.offsetWidth) + 'px';
  dialog.style.top = Math.max(0, Math.min(innerHeight - dialog.offsetHeight, box.top - dialog.offsetHeight)) + 'px';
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
