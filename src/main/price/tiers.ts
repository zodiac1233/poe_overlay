import type { OverlayVersion } from '../../types/overlayVersion.js';
import type { ModifierData } from '../modifier-database.js';
import type { ModSource, PickOption, PriceFilter, TierChoice, TierGroup } from '../../shared/price.js';
import { gameText } from '../../shared/gameText.js';
import type { StatMatch } from './catalog.js';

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
      for (let i = tiers.length - 1; i >= 0; i--) {
        const t = tiers[i];
        if (!t.text_plain) continue;
        const parts = lines(t.text_plain, t.tier_level);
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
  return { breakpoints, options: [...options.values()].map(({ id, label, domain, side, count }) => ({ id, label, domain, side, count })), attach };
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
