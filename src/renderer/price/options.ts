import { editDelays, type GearEdit, type PriceContext, type PriceGear, type PriceSettings } from '../../shared/price';
import { element } from './filters';
import { showPriceDialog } from './pickers';
import { runeIcons } from './runeArt';

const get = (id: string) => document.getElementById(id)!;
const select = (id: string) => get(id) as HTMLSelectElement;
const input = (id: string) => get(id) as HTMLInputElement;
const dialog = get('settings') as HTMLDialogElement;
const delay = select('delay');
const runeDefaults = { weapon: select('defaultWeapon'), armour: select('defaultArmour'), caster: select('defaultCaster') };
const kinds = Object.keys(runeDefaults) as (keyof typeof runeDefaults)[];
const units = (ms: number) => ms >= 1000 ? ms / 1000 + 's' : ms + 'ms';

export function showMode(ctx: PriceContext) {
  get('rows').classList.toggle('detailed-mods', !!ctx.detailedMods);
  const modes = ctx.item?.stackSize ? [] : [ctx.searchOnOpen && 'On open', ctx.editDelay && units(ctx.editDelay)].filter(Boolean);
  get('mode').textContent = modes.length ? 'Auto · ' + modes.join(' + ') : 'Manual';
  get('mode').classList.toggle('active', !!modes.length);
  get('pasteMode').textContent = ctx.searchOnOpen ?
    'Auto-search is on. Pasting an item will send its filters to Trade.' : 'Press Enter to send the search to Trade.';
}

export function setupSettings(ctx: PriceContext, apply: (opts: PriceSettings) => void) {
  for (const ms of editDelays) delay.add(new Option(ms ? units(ms) : 'Off', String(ms)));
  get('settingsGame').textContent = ctx.game === 'poe2' ? 'Path of Exile 2' : 'Path of Exile 1';
  get('runeDefaults').hidden = ctx.game !== 'poe2';
  for (const kind of kinds) {
    const box = runeDefaults[kind];
    box.add(new Option('Leave empty', ''));
    for (const name of ctx.defaultChoices?.[kind] ?? []) box.add(new Option(name, name));
  }
  get('mode').onclick = get('preferences').onclick = () => {
    input('stayOpen').checked = !!ctx.stayOpen;
    input('onOpen').checked = !!ctx.searchOnOpen;
    input('detailedMods').checked = !!ctx.detailedMods;
    delay.value = String(ctx.editDelay || 0);
    for (const kind of kinds) runeDefaults[kind].value = ctx.defaults?.[kind] ?? '';
    showPriceDialog(dialog);
  };
  get('cancelPrefs').onclick = () => dialog.close();
  get('pricePrefs').onsubmit = e => {
    e.preventDefault();
    const defaults: PriceSettings['defaults'] = {};
    for (const kind of kinds) if (runeDefaults[kind].value) defaults[kind] = runeDefaults[kind].value;
    dialog.close();
    apply({ stayOpen: input('stayOpen').checked, searchOnOpen: input('onOpen').checked, editDelay: Number(delay.value),
      detailedMods: input('detailedMods').checked, defaults });
  };
  showMode(ctx);
}

export function applyDefaults(gear: PriceGear, ctx: PriceContext): GearEdit {
  const name = ctx.item?.itemClass !== 'Sceptres' && ctx.defaults?.[gear.kind];
  const use = name && gear.choices.some(r => r.name === name) ? name : '';
  return { catalyst: ctx.item?.catalyst?.selected, runes: gear.original.map((old, i) => old || (gear.locked[i] ? '' : use)) };
}

const slots = get('slots');
const catalyst = select('catalyst');
export function gearPanel(item: PriceContext['item'], game: PriceContext['game'],
    project: (edit: GearEdit) => void, newItem = false) {
  const root = get('equipment');
  const runes = get('runes');
  const reset = get('asCopied') as HTMLButtonElement;
  const gear = item?.gear;
  const preview = item?.catalyst;
  catalyst.hidden = !preview;
  if (preview) {
    const { types, selected, copied, quality, maximum } = preview;
    const initial = copied ? 'As copied · ' + quality + 'Q ' + copied : 'Catalyst';
    catalyst.replaceChildren(new Option(initial, ''), ...types.map(type => new Option(maximum + 'Q · ' + type, type)));
    catalyst.value = selected ?? '';
    catalyst.classList.toggle('active', !!selected);
    catalyst.title = 'Preview catalyst quality on matching modifiers. Replaces existing quality.' +
      (copied ? '\nCopied at ' + quality + '% ' + copied : '') + '\nEstimated from the copied rolls and modifier tags.';
    catalyst.onchange = () => project({ catalyst: catalyst.value || undefined, runes: gear?.runes ?? [] });
  }
  const changed = !!gear?.runes.some((v, i) => v !== gear.original[i]);
  root.classList.toggle('projected', changed);
  reset.hidden = !changed && !preview?.selected;
  reset.onclick = () => project({ runes: gear?.original ?? [] });
  runes.hidden = true;
  const scroll = slots.scrollTop;
  slots.replaceChildren();
  if (newItem) slots.hidden = true;
  if (!gear) return;
  const { capacity, sockets, original, notes, choices } = gear;
  const filled = gear.runes.filter(Boolean);
  const art = gear.runes.map((name, i) => {
    const choice = choices.find(c => c.name === name);
    return choice && gear.uncertain?.[i] ? { ...choice, estimated: true } : choice;
  });
  const summary = !capacity ? 'No augment sockets' : filled.length + '/' + capacity;
  const icons = runeIcons(art.filter((_, i) => gear.runes[i]), filled.length ? 'Unknown augment' : 'Choose runes');
  runes.querySelector('.rune-art')?.remove();
  if (game === 'poe2') runes.prepend(icons);
  get('runeTitle').textContent = summary;
  runes.hidden = game !== 'poe2' || !capacity;
  runes.title = 'Preview augments · ' + sockets + ' sockets on the item · ' + capacity + ' usable' +
    (filled.length ? '\n' + Array.from(icons.children, mark => (mark as HTMLElement).title).join('\n') : '');
  runes.setAttribute('aria-label', 'Choose runes, ' + filled.length + ' of ' + capacity + ' sockets filled');
  runes.setAttribute('aria-expanded', String(!slots.hidden));
  runes.onclick = () => {
    slots.hidden = !slots.hidden;
    runes.setAttribute('aria-expanded', String(!slots.hidden));
  };
  if (game === 'poe1') return;
  const meta = element('div', '', 'socket-info');
  meta.append(element('span', 'Sockets on item ' + sockets + ' · Maximum ' + capacity));
  if (capacity > 1 && !gear.locked.every(Boolean)) {
    const fill = element('button', 'Fill with Iron');
    fill.title = 'Fill all free slots with Greater Iron Runes';
    const fillName = 'Greater Iron Rune';
    if (choices.find(v => v.name === fillName) && gear.runes.some((v, i) => !v && !gear.locked[i])) {
      fill.onclick = () => project({ catalyst: preview?.selected,
        runes: gear.runes.map((name, i) => name || (gear.locked[i] ? '' : fillName)) });
      meta.append(fill);
    }
  }
  slots.append(meta);
  gear.runes.forEach((name, i) => {
    const slot = element('div', '', 'socket');
    const box = element('select');
    box.setAttribute('aria-label', 'Rune ' + (i + 1));
    box.dataset.slot = String(i);
    const choice = choices.find(v => v.name === name);
    if (!original[i]) box.add(new Option(i < sockets ? 'Empty socket' : 'No socket added', ''));
    if (gear.locked[i] && original[i]) box.add(new Option(original[i], original[i]));
    for (const rune of choices) {
      const option = new Option(rune.name, rune.name);
      option.title = rune.effect;
      option.disabled = !!rune.limit && gear.runes.some((v, j) => j !== i && choices.find(c => c.name === v)?.limit === rune.limit);
      box.add(option);
    }
    box.value = name;
    box.disabled = gear.locked[i];
    box.onchange = () => {
      const runes = gear.runes.slice();
      runes[i] = box.value;
      project({ catalyst: preview?.selected, runes });
    };
    const summary = choice?.effect || (gear.locked[i] ? 'Kept as copied' :
      i < sockets ? 'Ready for an augment' : 'Requires an added socket');
    const label = element('span', summary, 'socket-effect');
    label.title = summary;
    slot.append(name ? runeIcons([art[i]]) : element('span', String(i + 1), 'socket-n'), box, label);
    slots.append(slot);
  });
  if (capacity === 0 && notes.length === 0) slots.append(element('p', 'This item has no usable sockets.'));
  if (notes.length) slots.append(element('p', notes.join(' '), 'gear-notes'));
  slots.scrollTop = newItem ? 0 : scroll;
}
