import type { OverlayVersion } from '../../types/overlayVersion.js';
import type { ModifierData } from '../modifier-database.js';
import type { ModSource, PickOption, PriceFilter, TierChoice, TierGroup } from '../../shared/price.js';
import { gameText } from '../../shared/gameText.js';
import { parseRoll, type StatMatch } from './catalog.js';
import { propertyKeys, type PropertyGroup, type PropertyTier, isNativeRoll } from '../../shared/priceStats.js';
import type { PriceItem } from '../../shared/price.js';

type Resolve = (label: string, source: ModSource) => StatMatch | undefined;
type Family = PickOption & { effect: string; choices: TierChoice[]; template: string; key: string; names: Set<string> };

const range = /\(([+-]?\d+(?:\.\d+)?)[–-]([+-]?\d+(?:\.\d+)?)\)/g;
const clean = (s: string) => s.replace(/[‘’]/g, "'").toLowerCase().trim();
const keyOf = (s: string) => clean(s).replace(/[+-]?\d+(?:\.\d+)?/g, '#');

// PoE1 often glues a second hybrid effect directly to the last word.
// Do this before expanding ranges so "Adds (x-y) to (a-b)" stays intact.
function lines(text: string, level: number) {
  const prefix = level + ' ';
  return gameText(text.startsWith(prefix) ? text.slice(prefix.length) : text)
    .split(/\s+\/\s+|\n|(?<=[a-z%])(?=[+−-]?(?:\(\d|\d))/i)
    .map(s => s.trim()).filter(Boolean);
}

export function tierIndex(sections: ModifierData[], game: OverlayVersion, resolve: Resolve) {
  const breakpoints: Array<{ domain: string; level: number; example: string }> = [];
  const propertyFamilies: PropertyFamily[] = [];
  const byKey = new Map<string, Family[]>();
  const options = new Map<string, Family>();
  const effectOf = (parts: string[]) => parts.map(keyOf).sort().join('/');
  for (const section of sections) {
    if (!/^(prefix|suffix)$/i.test(section.side)) continue;
    const side = section.side[0].toUpperCase();
    const domain = section.domain || 'normal';
    const source = domain === 'master' ? 'crafted' : domain === 'desecrated' ? 'desecrated' : 'explicit';
    for (const mod of section.mods) {
      const tiers = mod.tiers ?? [];
      // The cache is per pool. Apply the copied item's level and influences
      // later, so a preview edit never has to rescan the modifier files.
      // PoE2 has entire pools with unreported (zero) weights. PoE1 has
      // zero-weight elevated tiers that cannot be rolled at any item level.
      let top: typeof tiers[number] | undefined;
      for (const tier of tiers) {
        if (game === 'poe1' && tier.weight === 0) continue;
        if (!top || tier.tier_level > top.tier_level) top = tier;
      }
      if (top && top.tier_level >= 68) {
        const example = lines(top.text_plain || mod.text_plain || '', top.tier_level)[0] || '';
        breakpoints.push({ domain, level: top.tier_level, example });
      }
      // Tri-defence pools hold more than 50 tiers across several variants.
      if (!tiers.length) continue;
      const familyId = (mod as { family?: string }).family ?? mod.family_name;
      const families = new Map<string, Family>();
      const effects = new Map<string, PropertyFamily>();
      for (let i = tiers.length - 1; i >= 0; i--) {
        const t = tiers[i];
        if (!t.text_plain) continue;
        const parts = lines(t.text_plain, t.tier_level);
        // Index the whole affix before splitting it into searchable Trade stats.
        // Hybrid flat and percentage rolls must always change tier together.
        const lowLines = parts.map(p => p.replace(range, '$1'));
        if (lowLines.some(line => propertyKeys(line).length) && !(game === 'poe1' && t.weight === 0)) {
          const effect = effectOf(lowLines);
          let family = effects.get(effect);
          if (!family) {
            family = { effect, domain, side, familyId, choices: [] };
            effects.set(effect, family);
            propertyFamilies.push(family);
          }
          family.choices.push({ name: t.tier_name, tier: family.choices.length + 1, requiredLevel: t.tier_level,
            min: lowLines, max: parts.map(p => p.replace(range, '$2')) });
        }
        const templates = parts.map(s => s.replace(range, '#').replace(/[+-]?(?:#|\d+(?:\.\d+)?)/g, '#'));
        for (const [part, text] of parts.entries()) {
          const low = text.replace(range, '$1');
          const high = text.replace(range, '$2');
          const a = resolve(low, source);
          if (!a || a.option !== undefined) continue;
          const b = low === high ? a : resolve(high, source);
          if (!b || a.id !== b.id || a.inverted !== b.inverted) continue;
          const rest = templates.filter((_, n) => n !== part);
          const label = templates[part] + (rest.length ? ' · Hybrid with ' + rest.join(' / ') : '');
          const id = [domain, side, (mod as { family?: string }).family || mod.family_name || templates.join('/'), part, a.ruleId ?? a.id].join(':');
          const effect = effectOf(templates);
          const familyKey = id + ':' + effect;
          let f = families.get(familyKey);
          if (!f) {
            const key = keyOf(low);
            f = { id, label, effect, key, template: a.template, domain, side, count: 0, choices: [], names: new Set() };
            families.set(familyKey, f);
            if (!byKey.has(key)) byKey.set(key, []);
            byKey.get(key)!.push(f);
            // Existing settings refer to the last displayed variant. Retain
            // its ID and qualify only the previously hidden variants.
            const former = options.get(id);
            if (former && former.effect !== effect) {
              former.id = id + ':' + former.effect;
              options.set(former.id, former);
            }
            options.set(id, f);
          }
          f.count++;
          if (t.tier_name) f.names.add(clean(t.tier_name));
          if (a.value == null || b.value == null) continue;
          f.choices.push({ name: t.tier_name, tier: f.choices.length + 1, requiredLevel: t.tier_level,
            min: Math.min(a.value, b.value), max: Math.max(a.value, b.value) });
        }
      }
    }
  }

  function attach(row: PriceFilter, match: StatMatch, text: string, siblings?: string[]) {
    if (!['explicit', 'fractured', 'crafted', 'desecrated'].includes(row.source)) return;
    const domain = row.source === 'crafted' ? 'master' : row.source === 'desecrated' ? 'desecrated' : 'normal';
    const candidates = (byKey.get(keyOf(text)) ?? []).filter(f =>
      (!row.side || f.side === row.side[0]) && f.template === match.template);
    let named = row.affix ? candidates.filter(f => f.names.has(clean(row.affix!))) : [];
    if (siblings && named.length > 1) {
      const effect = effectOf(siblings);
      const exact = named.filter(f => f.effect === effect);
      if (exact.length) named = exact;
    }
    // A plain copy may identify a Bloodmark-only effect without an affix name.
    const possible = row.affix ? named : candidates;
    if (possible.length && possible.every(f => f.domain === 'bloodmark')) row.bloodforged = true;
    const preferred = named.filter(f => f.domain === domain);
    const primary = preferred.length ? preferred : named.length ? named : candidates.filter(f => f.domain === domain);
    // A plain copy can report the sum of a pure and a hybrid roll. Never
    // decide which affix was present from a numerical overlap.
    if (primary.length === 1 && (named.length || !row.affix)) {
      const family = primary[0];
      row.rules = [{ id: family.id, tier: row.tier }];
    }
    const groups: TierGroup[] = [];
    for (const f of candidates) {
      if (!f.choices.length || !primary.some(p => p.domain === f.domain && p.side === f.side)) continue;
      if (groups.some(g => g.id === f.id)) continue;
      const label = f.label.includes(' · ') ? f.label.split(' · ')[1] : 'Single modifier';
      groups.push({ id: f.id, label: f.side + ' · ' + label, choices: f.choices });
    }
    if (groups.length) row.tierGroups = groups;
  }
  return { propertyFamilies, breakpoints, options: [...options.values()].map(({ id, label, domain, side, count }) => ({ id, label, domain, side, count })), attach };
}

export function copiedRange(row: PriceFilter, block: number) {
  const { min, max } = row.bounds ?? {};
  if (row.tierGroups || min == null || max == null) return;
  row.tierGroups = [{ id: 'copy:' + block, label: row.affix || 'Copied range',
    choices: [{ tier: row.tier, min, max }] }];
}

export function mergeTiers(existing: PriceFilter, row: PriceFilter, sign: number) {
  if (row.rules) (existing.rules ??= []).push(...row.rules);
  for (const group of row.tierGroups ?? []) {
    if (existing.tierGroups?.some(g => g.id === group.id)) continue;
    (existing.tierGroups ??= []).push(sign === 1 ? group : { ...group,
      choices: group.choices.map(c => ({ ...c, min: -c.max, max: -c.min })) });
  }
}

type PropertyFamily = { familyId?: string; effect: string; domain: string; side: string; choices: PropertyTier[] };
type Part = Pick<PriceFilter, 'label' | 'side' | 'tier' | 'affix' | 'source'> & { block: number };

function groupLabel(lines: string[]) {
  return lines.map(line => line
    .replace(/^Adds [\d.]+ to [\d.]+ (\w+) Damage(?: to Attacks)?$/i, 'Added $1')
    .replace(/^[+-]?[\d.]+% increased /i, '% ')
    .replace(/^[+-]?[\d.]+% to /i, '')
    .replace(/^[+-]?[\d.]+ to (?:maximum )?/i, 'Flat ')
    .replace(/ Rating$/i, '')).join(' + ');
}

const flatDefence = /^# to (?:maximum )?(?:armour|evasion rating|energy shield|(?:runic )?ward)$/;

// Build the calculator before the separate Trade rows lose their provenance.
// The copied header includes the old runes. The chosen rolls use the new ones.
export function attachPropertyRolls(card: PriceItem, header: string, mods: Part[], families: PropertyFamily[], oldRunes?: string[]) {
  const available = new Set(card.filters.map(f => f.key));
  const keysFor = (parts: string[]) => [...new Set(parts.flatMap(propertyKeys))].filter(k =>
    available.has(k) && (k !== 'p-reload_time' || card.itemClass === 'Crossbows'));
  const fixed: string[] = [], before: string[] = [...(oldRunes ?? [])];
  const groups: PropertyGroup[] = [];
  const used = new Set<PropertyFamily>();
  const variants = new Map<string, PropertyGroup[]>();
  function add(group: PropertyGroup, family?: PropertyFamily) {
    groups.push(group);
    if (!family?.familyId || family.domain !== 'normal' || !/^BaseLocalDefences(?:AndLife)?$/.test(family.familyId)) return;
    const related = variants.get(family.familyId) ?? [];
    related.push(group);
    variants.set(family.familyId, related);
  }
  const occupied = new Set<string>();
  const blocks = new Map<number, Part[]>();
  for (const [i, mod] of mods.entries()) {
    const line = parseRoll(mod.label).label;
    if (mod.source !== 'rune' || !oldRunes) before.push(line);
    if (['implicit', 'enchant', 'rune'].includes(mod.source)) {
      fixed.push(line);
      continue;
    }
    // Plain clipboard blocks contain unrelated mods on adjacent lines.
    const id = mod.affix || mod.side ? mod.block : -i - 1;
    if (!blocks.has(id)) blocks.set(id, []);
    blocks.get(id)!.push(mod);
  }
  // On dual-defence gear, plain copies split the two flat defence lines of
  // a single prefix. Pair them with their normal multi-line family when the
  // pool has no matching single-line normal family.
  const normalEffects = new Set(families.filter(f => f.domain === 'normal').map(f => f.effect));
  const plainFlats = [...blocks.entries()].flatMap(([id, block]) => {
    if (id >= 0 || block.length !== 1) return [];
    const [{ label, source }] = block;
    if (source !== 'explicit' && source !== 'fractured') return [];
    const key = keyOf(parseRoll(label).label);
    return flatDefence.test(key) && !normalEffects.has(key) ? [{ id, key, source }] : [];
  });
  if (plainFlats.length > 1) {
    const paired = new Set<number>();
    for (const family of families) {
      if (family.domain !== 'normal') continue;
      const parts = family.effect.split('/');
      if (parts.length < 2 || !parts.every(p => flatDefence.test(p) && !normalEffects.has(p))) continue;
      for (const source of new Set(plainFlats.map(p => p.source))) {
        const matched = parts.map(part => plainFlats.find(p => !paired.has(p.id) && p.source === source && p.key === part));
        if (matched.some(m => !m)) continue;
        const [first, ...rest] = matched as Array<{ id: number; key: string; source: ModSource }>;
        for (const entry of rest) {
          blocks.get(first.id)!.push(...blocks.get(entry.id)!);
          blocks.delete(entry.id);
          paired.add(entry.id);
        }
        paired.add(first.id);
      }
    }
  }
  for (const block of blocks.values()) {
    const rolls = block.map(m => parseRoll(m.label));
    const current = rolls.map(r => r.label);
    const keys = keysFor(current);
    if (!keys.length) { fixed.push(...current); continue; }
    const { side, tier, affix, source } = block[0];
    if (source !== 'implicit' && isNativeRoll(source) && keys.includes('total-res') && available.has('native-res')) keys.push('native-res');
    const effect = current.map(keyOf).sort().join('/');
    const domain = source === 'crafted' ? 'master' : source === 'desecrated' ? source : 'normal';
    const candidates = families.filter(f => f.effect === effect && (!side || f.side === side[0]));
    const named = affix && candidates.find(f => f.choices.some(c => c.name && clean(c.name) === clean(affix)));
    const family = named || candidates.find(f => f.domain === domain);
    let choices = family?.choices;
    if (!choices && rolls.some(r => r.ranges.size)) {
      const bound = (edge: number) => rolls.map(r => {
        let i = 0;
        return r.label.replace(/[+-]?\d+(?:\.\d+)?/g, n => String(r.ranges.get(i++)?.[edge] ?? n));
      });
      choices = [{ tier, name: affix, min: bound(0), max: bound(1) }];
    }
    occupied.add(effect);
    if (!choices?.length) { fixed.push(...current); continue; }
    if (family) used.add(family);
    const byAffix = (c: PropertyTier) => !!affix && !!c.name && clean(c.name) === clean(affix);
    let selected = tier ? choices.findIndex(c => c.tier === tier && (!affix || !c.name || byAffix(c))) : -1;
    if (selected < 0 && affix) selected = choices.findIndex(byAffix);
    if (selected < 0 && tier) selected = choices.findIndex(c => c.tier === tier);
    add({ label: groupLabel(current), side: side?.[0] ?? family?.side ?? 'T', keys, choices, current,
      selected: selected >= 0 ? selected : undefined }, family);
  }
  // Offer the slot's other normal local rolls, e.g. hybrid physical damage
  // alongside pure physical damage. Don't invent new mods on uniques.
  for (const family of families) {
    if (family.domain !== 'normal' || used.has(family) || occupied.has(family.effect)) continue;
    const lines = family.choices[0].min;
    const keys = keysFor(lines).filter(k => !k.startsWith('total-'));
    if (!keys.length) continue;
    occupied.add(family.effect);
    add({ label: groupLabel(lines), side: family.side, keys, choices: family.choices, current: [] }, family);
  }
  // The six single/paired flat variants on a tri-defence base share
  // a prefix family. Pick one, or keep the complete copied contribution.
  for (const [id, options] of variants) {
    if (options.length < 2) continue;
    const current = options.flatMap(o => o.current);
    const occupied = options.filter(o => o.current.length);
    const choices = options.flatMap(o => o.choices.map(c => ({ ...c, variant: o.label })));
    const selected = occupied.length === 1 && occupied[0].selected !== undefined
      ? choices.findIndex(c => c.variant === occupied[0].label && c.tier === occupied[0].choices[occupied[0].selected!].tier) : -1;
    const first = groups.indexOf(options[0]);
    for (const option of options) groups.splice(groups.indexOf(option), 1);
    groups.splice(first, 0, { label: id === 'BaseLocalDefences' ? 'Flat defences' : 'Hybrid flat defences',
      side: options[0].side, keys: [...new Set(options.flatMap(o => o.keys))], current, choices,
      selected: selected < 0 ? undefined : selected });
  }
  if (groups.length) {
    const damage = header.split('\n').filter(l => /^(Physical|Fire|Cold|Lightning|Elemental|Chaos) Damage:/i.test(l));
    card.propertyRolls = { header: damage.join('\n'), fixed, before, groups };
  }
}
