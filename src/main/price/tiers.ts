import type { OverlayVersion } from '../../types/overlayVersion.js';
import type { ModifierData } from '../modifier-database.js';
import type { ModSource, PickOption, PriceFilter, TierChoice, TierGroup } from '../../shared/price.js';
import { gameText } from '../../shared/gameText.js';
import { parseRoll, type StatMatch } from './catalog.js';
import { propertyKeys, type PropertyGroup, type PropertyTier } from '../../shared/priceStats.js';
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
      if (!tiers.length || tiers.length > 50) continue;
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
            family = { effect, domain, side, choices: [] };
            effects.set(effect, family);
            propertyFamilies.push(family);
          }
          family.choices.push({ name: t.tier_name, tier: tiers.length - i, min: lowLines,
            max: parts.map(p => p.replace(range, '$2')) });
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
            f = { id, label, effect, key, template: a.template, domain, side, count: tiers.length, choices: [], names: new Set() };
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
          if (t.tier_name) f.names.add(clean(t.tier_name));
          if (a.value == null || b.value == null) continue;
          f.choices.push({ name: t.tier_name, tier: tiers.length - i, min: Math.min(a.value, b.value), max: Math.max(a.value, b.value) });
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

type PropertyFamily = { effect: string; domain: string; side: string; choices: PropertyTier[] };
type Part = Pick<PriceFilter, 'label' | 'side' | 'tier' | 'affix' | 'source'> & { block: number };

function groupLabel(lines: string[]) {
  return lines.map(line => line
    .replace(/^Adds [\d.]+ to [\d.]+ (\w+) Damage$/i, 'Added $1')
    .replace(/^[+-]?[\d.]+% increased /i, '% ')
    .replace(/^[+-]?[\d.]+% to /i, '')
    .replace(/^[+-]?[\d.]+ to (?:maximum )?/i, 'Flat ')
    .replace(/ Rating$/i, '')).join(' + ');
}

// Build the calculator before the separate Trade rows lose their provenance.
// The copied header includes the old runes. The chosen rolls use the new ones.
export function attachPropertyRolls(card: PriceItem, header: string, mods: Part[], families: PropertyFamily[], oldRunes?: string[]) {
  const available = new Set(card.filters.map(f => f.key));
  const keysFor = (parts: string[]) => [...new Set(parts.flatMap(propertyKeys))].filter(k =>
    available.has(k) && (k !== 'p-reload_time' || card.itemClass === 'Crossbows'));
  const fixed: string[] = [], before: string[] = [...(oldRunes ?? [])];
  const groups: PropertyGroup[] = [];
  const used = new Set<PropertyFamily>();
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
  for (const block of blocks.values()) {
    const rolls = block.map(m => parseRoll(m.label));
    const current = rolls.map(r => r.label);
    const keys = keysFor(current);
    if (!keys.length) { fixed.push(...current); continue; }
    const { side, tier, affix, source } = block[0];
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
    const selected = choices.findIndex(c => tier ? c.tier === tier : !!affix && !!c.name && clean(c.name) === clean(affix));
    groups.push({ label: groupLabel(current), side: side?.[0] ?? family?.side ?? 'T', keys, choices, current,
      selected: selected >= 0 ? selected : undefined });
  }
  // Offer the slot's other normal local rolls, e.g. hybrid physical damage
  // alongside pure physical damage. Don't invent new mods on uniques.
  for (const family of families) {
    if (family.domain !== 'normal' || used.has(family) || occupied.has(family.effect)) continue;
    const lines = family.choices[0].min;
    const keys = keysFor(lines).filter(k => k !== 'total-res');
    if (!keys.length) continue;
    occupied.add(family.effect);
    groups.push({ label: groupLabel(lines), side: family.side, keys, choices: family.choices, current: [] });
  }
  if (groups.length) {
    const damage = header.split('\n').filter(l => /^(Physical|Fire|Cold|Lightning|Elemental|Chaos) Damage:/i.test(l));
    card.propertyRolls = { header: damage.join('\n'), fixed, before, groups };
  }
}
