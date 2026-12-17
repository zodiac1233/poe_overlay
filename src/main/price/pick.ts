import { type damageRolls, elementalResistance } from '../../shared/priceStats.js';
import type { PriceFilter, PriceItem } from '../../shared/price.js';

function bestTier(f: PriceFilter): number | undefined {
  let best = f.tier && f.tier > 0 ? f.tier : undefined;
  for (const part of f.contributors ?? []) {
    if (part.tier && part.tier > 0 && (best === undefined || part.tier < best)) best = part.tier;
  }
  return best;
}

function isPureElementalResistance(label: string) {
  return label.split(' + ').every(part => elementalResistance(part) !== undefined && !/\bchaos\b/i.test(part));
}

// Suggest a short, deterministic first search. Local damage rolls already
// contributed to displayed DPS, as did local defences to the armour totals.
export function autoPick(card: PriceItem, rolls?: ReturnType<typeof damageRolls>) {
  const rows = card.filters.filter(row => !row.hiddenSocketCount && !row.unavailable && !row.secondary && row.source !== 'rune');
  const value = (key: string) => rows.find(f => f.key === key)?.value ?? 0;
  const base = /^(?:Normal|Magic)$/.test(card.rarity) || card.unidentified;
  const named = /^(?:Unique|Relic)$/.test(card.rarity);
  const dps = value('p-dps');
  // A caster base can also be rolled as an attack weapon. An incidental
  // damage-over-time suffix needn't suppress the DPS of a hit bow.
  const rolledHit = rolls?.physical || rolls?.elemental || rolls?.chaos;
  const has = (pattern: RegExp) => rows.some(r => pattern.test(r.label));
  const gemBow = card.itemClass === 'Bows' && (has(/\blevel of socketed/i) ||
    (!rolledHit && has(/damage over time multiplier/i)));
  const caster = !rolledHit && /^(?:Wands|Sceptres|Staves|Rune Daggers)$/i.test(card.itemClass);
  const damage = value('p-edps') >= dps * 0.65 ? 'p-edps' :
    value('p-pdps') >= dps * 0.65 ? 'p-pdps' : 'p-dps';
  const defence = ['p-ar', 'p-es', 'p-ev', 'p-ward'].sort((a, b) => value(b) - value(a))[0];
  function score(f: PriceFilter): number {
    if (['p-gem_level', 'p-gem_sockets', 'p-map_tier', 'p-area_level', 'p-unidentified_tier'].includes(f.key)) return 120;
    if (card.itemClass === 'Maps' || card.itemClass === 'Waystones') {
      if (named || base) return 0;
      return ['p-map_iiq', 'p-map_bonus', 'p-map_packsize'].includes(f.key) ? 80 : 0;
    }
    if (f.key === 'p-links' && value(f.key) >= 5) return 115;
    if (f.key === 'p-rune_sockets' && value(f.key) >= 3) return 112;
    if (f.key === 'p-quality' && value(f.key) > 20) return 110;
    if (named) return 0;
    if (f.source === 'fractured' && base) return 108;
    if (base) return 0;
    if (f.key === damage && !caster && dps > 0 && !gemBow) return 114;
    if (f.key === 'p-aps' && dps > 0 && !caster && (gemBow || f.propertyTiers?.length)) return 62;
    if (f.key === 'p-crit' && !caster && !gemBow && f.propertyTiers?.length) return 66;
    if (f.key === 'p-spirit') return 90;
    if (f.key === defence) return 60;
    if (f.key === 'total-res') return 83;
    if (f.source === 'property' || f.source === 'implicit' || f.source === 'enchant') return 0;
    const label = f.label;
    const tier = bestTier(f);
    if (/\blevel of (?:all|socketed|.+ gems)|surpassing chance to fire an additional projectile/i.test(label) ||
        (/additional (?:arrows?|projectiles?|bolts?)\b/i.test(label) && !/\bchance\b/i.test(label))) return 119;
    if (/movement speed penalty|reduced attribute requirements|stun and block recovery|light radius/i.test(label)) return 0;
    if (/\bincreased movement speed\b/i.test(label)) return 101;
    if (/to maximum life\b|increased maximum life\b|to spirit\b|damage over time multiplier/i.test(label)) return 90;
    if (/to (?:all )?maximum .*resistances?\b|chance to suppress spell damage/i.test(label)) return 85;
    if (/to (?:(?:fire|cold|lightning) and )?chaos resistances?\b|to all resistances\b/i.test(label)) return 68;
    // Suppress only the components already covered by total-res.
    if (isPureElementalResistance(label)) return value('total-res') ? 0 : 68;
    if (/\b(?:spell damage|spell critical (?:strike|hit) chance|cast speed|critical (?:spell )?(?:damage|strike multiplier)|increased maximum energy shield|to all attributes)\b/i.test(label) ||
        /^Adds .+ damage to (?:spells|attacks)\b/i.test(label)) return 70;
    if (/to maximum mana\b/i.test(label) && tier && tier <= 2) return 70;
    if (f.source === 'fractured') return 65;
    if (dps && /accuracy rating|damage leeched|per enemy killed/i.test(label)) return 0;
    return tier === 1 ? 54 : tier === 2 ? 35 : 0;
  }
  const ranked = rows.map(row => ({ row, rank: score(row) })).filter(x => x.rank > 0);
  ranked.sort((a, b) => b.rank - a.rank);
  for (const { row } of ranked.slice(0, 3)) row.picked = true;
}
