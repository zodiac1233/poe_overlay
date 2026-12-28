import type { ModSource, PriceItem } from './price.js';

type Damage = 'Physical' | 'Fire' | 'Cold' | 'Lightning' | 'Chaos' | 'Elemental';
type Defence = 'ar' | 'es' | 'ev' | 'ward';
type LocalStat = Defence | 'speed' | 'phys' | 'spirit' | 'block' | 'crit';
type Pair = [number, number];
const defences = new Map<string, Defence>([['armour', 'ar'], ['evasion', 'ev'], ['energy shield', 'es'], ['runic ward', 'ward'], ['ward', 'ward']]);
const round = (n: number) => Math.round(n + 1e-8);
const percent = (n: number) => 1 + n / 100;

// Use the same exact patterns for previews and for grouping rolls under
// their final properties. A conditional or global modifier must stay separate.
const increased = /^(\d+(?:\.\d+)?)% (increased|reduced) (.+)$/i;
const added = /^([+-]?\d+(?:\.\d+)?) to (?:maximum )?(armour|evasion rating|energy shield|(?:runic )?ward|spirit)$/i;
const damage = /^Adds (\d+(?:\.\d+)?) to (\d+(?:\.\d+)?) (Physical|Fire|Cold|Lightning|Chaos) damage$/i;

function defenceKeys(stat: string): Defence[] {
  const keys = stat.replace('evasion rating', 'evasion').split(/, (?:and )?| and /);
  return keys.every(k => defences.has(k)) ? keys.map(k => defences.get(k)!) : [];
}

// Only unconditional flat rolls contribute. A paired roll adds its value
// twice and an all-attributes roll adds it once per attribute.
export function attributeRoll(label: string) {
  const match = /^([+-]?\d+) to (all Attributes|(?:Strength|Dexterity|Intelligence)(?: and (?:Strength|Dexterity|Intelligence))?)$/i.exec(label);
  if (!match) return;
  const names = match[2].toLowerCase() === 'all attributes'
    ? ['strength', 'dexterity', 'intelligence'] : match[2].toLowerCase().split(' and ');
  return { names, total: Number(match[1]) * names.length };
}

// Trade uses the midpoint of a flat damage range. Keep local weapon
// damage, spells, conditional bonuses and non-elemental rolls separate.
export function elementalAttackDamage(label: string) {
  const match = /^Adds (\d+(?:\.\d+)?) to (\d+(?:\.\d+)?) (?:Fire|Cold|Lightning) damage to Attacks$/i.exec(label);
  if (match) return (Number(match[1]) + Number(match[2])) / 2;
}

export function elementalResistance(label: string) {
  const res = label.match(/^([+-]?\d+)% to (all Elemental|Fire|Cold|Lightning|Fire and Cold|Cold and Lightning|Fire and Lightning|(?:Fire|Cold|Lightning) and Chaos) Resistances?$/i);
  if (!res) return undefined;
  const weight = /all/i.test(res[2]) ? 3 : / and /i.test(res[2]) && !/chaos/i.test(res[2]) ? 2 : 1;
  return Number(res[1]) * weight;
}

// The item's own rolls. Crafted, fractured and desecrated only say how an
// affix got there. Runes and enchants can be added to any item.
export function isNativeRoll(source?: ModSource | string) {
  return ['explicit', 'implicit', 'crafted', 'fractured', 'desecrated'].includes(source ?? '');
}

export function localProperties(label: string): string[] {
  const flat = added.exec(label);
  if (flat) return flat[2].toLowerCase() === 'spirit' ? ['spirit'] : defenceKeys(flat[2].toLowerCase());
  const element = damage.exec(label)?.[3].toLowerCase();
  if (element) return [element === 'physical' ? 'pdps' : element === 'chaos' ? 'dps' : 'edps'];
  const stat = increased.exec(label)?.[3].toLowerCase();
  if (!stat) return [];
  if (stat === 'physical damage') return ['pdps'];
  if (stat === 'spirit') return ['spirit'];
  if (stat === 'block chance' || stat === 'chance to block') return ['block'];
  if (stat === 'attack speed') return ['aps'];
  if (stat === 'critical hit chance' || stat === 'critical strike chance') return ['crit'];
  return defenceKeys(stat);
}

function localBonuses(lines: string[]) {
  const inc: Record<LocalStat, number> = { ar: 0, ev: 0, es: 0, ward: 0, phys: 0, speed: 0, spirit: 0, block: 0, crit: 0 };
  const flat: Record<LocalStat, number> = { ...inc };
  const ranges: Record<Damage, Pair> = {
    Physical: [0, 0], Fire: [0, 0], Cold: [0, 0], Lightning: [0, 0], Chaos: [0, 0], Elemental: [0, 0]
  };
  for (const l of lines) {
    // Local item effects only. Exclude global, conditional, bonded, thorns,
    // damage to attacks and "with this weapon" bonuses from the item header.
    const incr = increased.exec(l);
    if (incr) {
      const n = Number(incr[1]) * (incr[2].toLowerCase() === 'reduced' ? -1 : 1);
      const stat = incr[3].toLowerCase();
      if (stat === 'physical damage') inc.phys += n;
      else if (stat === 'critical hit chance' || stat === 'critical strike chance') inc.crit += n;
      else if (stat === 'attack speed') inc.speed += n;
      else if (stat === 'spirit') inc.spirit += n;
      else if (stat === 'block chance' || stat === 'chance to block') inc.block += n;
      else for (const key of defenceKeys(stat)) inc[key] += n;
    }
    const addition = added.exec(l);
    if (addition) {
      const key = addition[2].toLowerCase().replace(' rating', '');
      flat[key === 'spirit' ? 'spirit' : defences.get(key)!] += Number(addition[1]);
    }
    const dmg = damage.exec(l);
    if (dmg) {
      const kind = (dmg[3][0].toUpperCase() + dmg[3].slice(1).toLowerCase()) as Damage;
      ranges[kind][0] += Number(dmg[1]);
      ranges[kind][1] += Number(dmg[2]);
    }
  }
  return { inc, flat, ranges };
}

// The item header includes base damage, quality and runes. A separate DPS
// filter is useful by default only for damage rolled on the weapon itself.
export function damageRolls(affixes: string[]) {
  const { inc, ranges } = localBonuses(affixes);
  return {
    chaos: ranges.Chaos.some(Boolean),
    physical: inc.phys !== 0 || ranges.Physical.some(Boolean),
    elemental: [ranges.Fire, ranges.Cold, ranges.Lightning].some(pair => pair.some(Boolean))
  };
}

// Invert only what changes. The item header already includes all local
// effects, quality and existing augments. Unknown effects remain baked in.
// Work from the original copy every time to avoid accumulating rounding.
export function projectStats(card: PriceItem, header: string, affixes: string[], before: string[], after: string[],
    quality20 = card.gear?.canImprove, fixedSpeed?: number) {
  const slot = card.gear?.kind ?? 'armour';
  const quality = card.gear?.quality ?? card.filters.find(f => f.key === 'p-quality')?.value ?? 0;
  const next: Record<string, number> = {};
  const old = localBonuses([...affixes, ...before]);
  const changed = localBonuses([...affixes, ...after]);
  const prop = (key: string) => {
    const row = card.filters.find(f => f.key === 'p-' + key);
    return row?.original ?? row?.value ?? 0;
  };
  function update(kind: LocalStat, total: number, qualityApplies: boolean, diff: number) {
    const start = percent(old.inc[kind]) * (qualityApplies ? percent(quality) : 1);
    const end = percent(changed.inc[kind]) * (qualityApplies ? percent(quality20 ? 20 : quality) : 1);
    if (start <= 0 || end < 0 || (start === end && !diff)) return total;
    return Math.max(0, (total / start + diff) * end);
  }
  if (quality20) next.quality = 20;
  for (const kind of ['ar', 'ev', 'es', 'ward', 'block', 'spirit'] as const) {
    const current = prop(kind);
    const diff = changed.flat[kind] - old.flat[kind];
    if (!current && !diff) continue;
    // A wand can grant the player Energy Shield, and a martial weapon can
    // grant Spirit. Those are searchable modifiers, not equipment totals.
    if (!current && (kind === 'spirit' || slot !== 'armour')) continue;
    const applyQuality = kind !== 'block' && kind !== 'spirit';
    next[kind] = round(update(kind, current, applyQuality, diff));
  }
  const speed = prop('aps');
  if (!speed) return next;
  const aps = fixedSpeed ?? round(update('speed', speed, false, 0) * 100) / 100;
  next.aps = aps;
  if (prop('crit')) next.crit = round(update('crit', prop('crit'), false, 0) * 100) / 100;
  const reload = prop('reload_time');
  if (reload && card.itemClass === 'Crossbows' && changed.inc.speed > -100 && old.inc.speed > -100) {
    next.reload_time = round(reload * percent(old.inc.speed) / percent(changed.inc.speed) * 100) / 100;
  }
  let physical = 0, elemental = 0, combined = 0, chaos = 0;
  let hasPhysical = false;
  for (const [, kind, text] of header.matchAll(/^(Physical|Fire|Cold|Lightning|Elemental|Chaos) Damage: (.*)$/gmi)) {
    for (const [, min, max] of text.matchAll(/(\d+)\s*[-–]\s*(\d+)/g)) {
      const sum = Number(min) + Number(max);
      if (/physical/i.test(kind)) {
        hasPhysical = true;
        for (const i of [0, 1]) {
          physical += round(update('phys', Number(i ? max : min), true, changed.ranges.Physical[i] - old.ranges.Physical[i]));
        }
      } else if (/chaos/i.test(kind)) chaos += sum;
      else if (/elemental/i.test(kind)) combined += sum;
      else elemental += sum;
    }
  }
  if (!hasPhysical && ![...affixes, ...before].some(l => /^(?:(?:Deals?|Has) )?no Physical Damage$/i.test(l))) {
    for (const i of [0, 1]) physical += round(update('phys', 0, true, changed.ranges.Physical[i] - old.ranges.Physical[i]));
  }
  elemental = combined || elemental;
  for (const key of ['Fire', 'Cold', 'Lightning', 'Chaos'] as const) {
    const amount = (pair: Pair) => pair[0] + pair[1];
    const delta = amount(changed.ranges[key]) - amount(old.ranges[key]);
    if (key === 'Chaos') chaos += delta;
    else elemental += delta;
  }
  elemental = Math.max(0, elemental);
  next.pdps = round(physical * aps / 2);
  next.edps = round(elemental * aps / 2);
  next.dps = round((physical + elemental + Math.max(0, chaos)) * aps / 2);
  return next;
}

// Keep both endpoints of added damage, and all effects of a hybrid, together.
// Individual Trade filters use a midpoint which is insufficient for DPS.
export type PropertyTier = { variant?: string; requiredLevel?: number; tier?: number; name?: string; min: string[]; max: string[] };
export type PropertyGroup = {
  label: string; side: string; keys: string[]; choices: PropertyTier[];
  current: string[]; selected?: number;
};
export type PropertyRolls = {
  header: string; before: string[]; fixed: string[]; groups: PropertyGroup[];
};

export function propertyKeys(line: string) {
  if (elementalResistance(line) !== undefined) return ['total-res'];
  if (elementalAttackDamage(line) !== undefined) return ['total-ele-attack'];
  if (attributeRoll(line)) return ['total-attributes'];
  const keys = localProperties(line);
  if (keys.includes('aps')) keys.push('pdps', 'edps', 'reload_time');
  if (keys.includes('pdps') || keys.includes('edps')) keys.push('dps');
  return keys.map(k => 'p-' + k);
}

// A tier fixed at one roll has equal ends, so every total works unchanged.
// It remembers the full tier it came from.
export type RollEdge = 'min' | 'mid' | 'max';
export type Pinned<T> = T & { base?: T; roll?: RollEdge | 'item' };

// Items roll in the step shown, so a middle roll keeps the same decimals.
export function middleRoll(low: string | number, high: string | number) {
  const places = Math.max(...[low, high].map(n => String(n).split('.')[1]?.length ?? 0));
  return Number(((Number(low) + Number(high)) / 2 + 1e-9).toFixed(places));
}

export function pinTier(base: PropertyTier, roll: RollEdge): Pinned<PropertyTier> {
  const number = /[+-]?\d+(?:\.\d+)?/g;
  const lines = roll !== 'mid' ? base[roll] : base.min.map((line, i) => {
    const highs = base.max[i].match(number) ?? [];
    let index = 0;
    return line.replace(number, low => {
      const high = highs[index++];
      if (!high || low === high) return low;
      const value = middleRoll(low, high);
      return (low[0] === '+' && value >= 0 ? '+' : '') + value;
    });
  });
  return { ...base, min: lines, max: lines, base, roll };
}

// Undefined keeps the exact copied roll. Null removes that contribution.
// A filled attack speed replaces the calculated one in DPS totals.
export function propertyRange(card: PriceItem, key: string, selection: Map<PropertyGroup, PropertyTier | null>,
    aps?: { min: number; max: number }) {
  const { header, before, fixed, groups } = card.propertyRolls!;
  const calculate = (edge: 'min' | 'max') => {
    if (key === 'native-res') {
      // Start with the explicit + implicit total. Replace only the selected
      // explicit rolls so runes, enchants and other fixed effects stay out.
      let total = card.filters.find(f => f.key === key)?.value ?? 0;
      const sum = (lines: string[]) => lines.reduce((n, line) => n + (elementalResistance(line) ?? 0), 0);
      for (const [group, choice] of selection) {
        if (group.keys.includes(key)) total += sum(choice?.[edge] ?? []) - sum(group.current);
      }
      return total;
    }
    const next = [...fixed];
    for (const group of groups) {
      const choice = selection.get(group);
      if (choice !== null) next.push(...(choice ? choice[edge] : group.current));
    }
    if (key === 'total-res') return next.reduce((n, line) => n + (elementalResistance(line) ?? 0), 0);
    if (key === 'total-ele-attack') return next.reduce((n, line) => n + (elementalAttackDamage(line) ?? 0), 0);
    if (key === 'total-attributes') return next.reduce((n, line) => n + (attributeRoll(line)?.total ?? 0), 0);
    return projectStats(card, header, [], before, next, undefined, aps?.[edge])[key.slice(2)] ?? 0;
  };
  const low = calculate('min'), high = calculate('max');
  // Faster attacks shorten crossbow reload time.
  return { min: Math.min(low, high), max: Math.max(low, high) };
}
