import type { ModSource, PriceItem } from '../../shared/price.js';
import type { OverlayVersion } from '../../types/overlayVersion.js';
import type { ModifierData } from '../modifier-database.js';
import { parseRoll, type StatMatch } from './catalog.js';

const poe1 = {
  Attribute: 'Intrinsic', Resistance: 'Prismatic', 'Life and Mana': 'Fertile', Defence: 'Tempering',
  Attack: 'Abrasive', Caster: 'Imbued', Critical: 'Unstable', Speed: 'Accelerating',
  'Elemental Damage': 'Turbulent', 'Physical and Chaos Damage': 'Noxious', Prefix: 'Sinistral', Suffix: 'Dextral'
};
const poe2 = {
  Attribute: 'Adaptive', Life: 'Flesh', Mana: 'Neural', Defence: 'Carapace', Attack: 'Reaver',
  Caster: 'Sibilant', Speed: 'Skittering', Minion: 'Necrotic', Physical: "Uul-Netol's", Fire: "Xoph's",
  Cold: "Tul's", Lightning: "Esh's", Chaos: "Chayula's"
};

type Mod = { label: string; source: ModSource; side?: string; tags?: string[] };
type Preview = NonNullable<PriceItem['catalyst']>;
const key = (text: string) => text.toLowerCase().replace(/\([+-]?\d+(?:\.\d+)?[–-][+-]?\d+(?:\.\d+)?\)/g, '#')
  .replace(/[+-]?(?:#|\d+(?:\.\d+)?)/g, '#');
const normalized = (tag: string) => tag.toLowerCase().trim().replace(/_/g, ' ');

export function catalystPreview(card: PriceItem, game: OverlayVersion, header: string, mods: Mod[], selected?: string) {
  if (card.corrupted || card.mirrored || card.sanctified || card.unidentified ||
      !(['Amulets', 'Rings'].includes(card.itemClass) || (game === 'poe1' && card.itemClass === 'Belts'))) return;
  const types = Object.keys(game === 'poe1' ? poe1 : poe2);
  const quality = card.filters.find(f => f.key === 'p-quality')?.value ?? 0;
  const label = header.match(/^Quality \((.+?) Modifiers?\):/mi)?.[1]?.toLowerCase();
  const copied = types.find(type => type.toLowerCase() === label || type.toLowerCase().replace(/ damage$/, '') === label);
  if (quality && !copied) return;
  const text = mods.map(m => parseRoll(m.label).label).join('\n');
  if (/cannot (?:have|gain) quality|no quality|cannot (?:use|apply) catalysts/i.test(text)) return;
  const maximum = Number(text.match(/^Maximum Quality is (\d+)%/mi)?.[1] ??
    (20 + Number(text.match(/^\+(\d+)% to Maximum Quality/mi)?.[1] ?? 0)));
  if (!maximum || maximum < quality || maximum > 100) return;
  card.catalyst = { types, copied, quality, maximum, selected: selected && types.includes(selected) ? selected : undefined };
  return card.catalyst;
}

export function catalystMark(game: OverlayVersion, preview: Preview) {
  const names: Record<string, string> = game === 'poe1' ? poe1 : poe2;
  const name = names[preview.selected!];
  return { image: (game === 'poe1' ? 'poe1/currency/' : 'catalysts/') + name.toLowerCase().replace(/'/g, '') + '_catalyst.webp',
    title: name + ' Catalyst · ' + preview.maximum + '% ' + preview.selected + ' quality estimate' };
}

// The advanced clipboard gives the modifier tags. For plain copies use only
// tags agreed on by every matching affix in this slot's modifier pool.
export function catalystTags(sections: ModifierData[]) {
  const map = new Map<string, string[]>();
  for (const section of sections) for (const mod of section.mods) {
    if (!mod.text_plain || !mod.tags?.length) continue;
    const id = key(mod.text_plain);
    const tags = [...mod.tags, section.side].map(normalized);
    const old = map.get(id);
    map.set(id, old ? old.filter(t => tags.includes(t)) : tags);
  }
  return map;
}

// Common implicit rolls and plain copies without a matching affix family.
function basicTags(label: string) {
  const tags: string[] = [];
  if (/^#%? to (?:all attributes|strength|intelligence|dexterity)/.test(label)) tags.push('attribute');
  if (/^#% to .+ resistances?$/.test(label)) tags.push('resistance');
  if (/^# to maximum (life|mana)$/.test(label)) tags.push(label.split(' ').pop()!);
  if (/^# (?:to (?:maximum )?)?(?:armour|evasion rating|energy shield)$/.test(label)) tags.push('defences');
  if (/^#% increased (?:attack|cast) speed$/.test(label)) tags.push('speed', label.includes('attack') ? 'attack' : 'caster');
  if (/^(?:adds # to # |#% increased ).*damage/.test(label)) {
    tags.push('damage');
    if (/to attacks$/.test(label)) tags.push('attack');
    if (/to spells$|spell damage/.test(label)) tags.push('caster');
  }
  if (tags.includes('damage') || tags.includes('resistance')) {
    tags.push(...(label.match(/\b(?:physical|cold|lightning|fire|chaos|elemental)\b/g) ?? []));
  }
  return tags;
}

function applies(type: string | undefined, tags: string[]) {
  if (!type) return false;
  const has = (name: string) => tags.includes(name);
  switch (type) {
    case 'Defence': return ['defences', 'defence', 'armour', 'energy shield', 'evasion', 'energyshield'].some(has);
    case 'Life and Mana': return has('life') || has('mana');
    case 'Elemental Damage': return has('elemental damage') || (has('damage') && ['elemental','fire','cold','lightning'].some(has));
    case 'Physical and Chaos Damage': return ['physical','chaos'].some(t => has(t + ' damage') || (has('damage') && has(t)));
    default: return has(normalized(type));
  }
}

export function catalystScale(preview: Preview, mod: Mod, pool?: Map<string, string[]>) {
  if (mod.source === 'rune' || mod.source === 'enchant' || /Unscalable Value/i.test(mod.label)) return;
  const id = key(parseRoll(mod.label).label);
  const tags = mod.tags?.length ? mod.tags.map(normalized) :
    (mod.source !== 'implicit' && pool?.get(id)) || basicTags(id);
  const known = mod.side ? [...tags.filter(t => t !== 'prefix' && t !== 'suffix'), normalized(mod.side)] : tags;
  const from = applies(preview.copied, known) ? preview.quality : 0;
  const to = applies(preview.selected, known) ? preview.maximum : 0;
  if (from === to) return;
  // Undo the old truncated bonus before applying its replacement. The input
  // always comes from the original copy, never from a previous preview.
  return (value: number, base = false) => {
    const unit = Number.isInteger(value) ? 1 : 100;
    const scaled = Math.round(Math.abs(value) * unit);
    const raw = base ? scaled : Math.ceil(scaled * 100 / (100 + from));
    return Math.sign(value) * Math.floor(raw * (100 + to) / 100) / unit;
  };
}

export function scaleRoll(label: string, match: StatMatch, scale: (value: number) => number) {
  if (match.option !== undefined || match.value == null) return label;
  const tokens = match.template.match(/#|[+-]?\d+(?:\.\d+)?/g) ?? [];
  let index = 0;
  return label.replace(/([+-]?\d+(?:\.\d+)?)(?:\(([+-]?\d+(?:\.\d+)?)(?:-([+-]?\d+(?:\.\d+)?))?\))?/g,
    (all, value: string, lo?: string, hi?: string) => {
      if (tokens[index++] !== '#') return all;
      const range = lo === undefined ? '' : '(' + scale(Number(lo)) + (hi === undefined ? '' : '-' + scale(Number(hi))) + ')';
      return (value.startsWith('+') ? '+' : '') + scale(Number(value)) + range;
    });
}
