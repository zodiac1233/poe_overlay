import type { PriceFilter, PriceItem } from '../../shared/price.js';

// Suggest a short, deterministic first search. Local damage rolls already
// contributed to displayed DPS, as did local defences to the armour totals.
export function autoPick(card: PriceItem) {
  const rows = card.filters.filter(row => !row.hiddenSocketCount && !row.unavailable && !row.secondary && row.source !== 'rune');
  const value = (key: string) => rows.find(f => f.key === key)?.value ?? 0;
  const base = /^(?:Normal|Magic)$/.test(card.rarity) || card.unidentified;
  const named = /^(?:Unique|Relic)$/.test(card.rarity);
  const gemBow = card.itemClass === 'Bows' && rows.some(r =>
    /\blevel of socketed|damage over time multiplier/i.test(r.label));
  const caster = /wands|sceptres|staves/i.test(card.itemClass) && !/quarter|warstaves/i.test(card.itemClass);
  const dps = value('p-dps');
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
    if (f.key === 'p-aps' && dps > 0 && !caster && !gemBow) return 62;
    if (f.key === 'p-spirit' || f.key === defence) return 54;
    if (f.key === 'total-res') return 83;
    if (f.source === 'property' || f.source === 'implicit' || f.source === 'enchant') return 0;
    const label = f.label;
    if (/\blevel of (?:all|socketed|.+ gems)|additional (?:arrows?|projectiles?)\b/i.test(label)) return 119;
    if (/\bmovement speed\b/i.test(label)) return 101;
    if (/to maximum life\b|to spirit\b|damage over time multiplier/i.test(label)) return 90;
    if (/\bresistance[s]?\b/i.test(label)) return value('total-res') && !/chaos/i.test(label) ? 0 : 68;
    if (/\b(?:spell damage|cast speed|critical (?:damage|strike multiplier)|maximum mana)\b/i.test(label)) return 70;
    if (dps && /(?:adds .+ damage|physical damage|attack speed|critical (?:hit|strike) chance|accuracy rating)/i.test(label)) return 0;
    if (value(defence) && /\b(?:armour|energy shield|evasion|ward)\b/i.test(label)) return 0;
    if (f.source === 'fractured') return 65;
    return f.tier === 1 ? 54 : f.tier === 2 ? 35 : 0;
  }
  const ranked = rows.map(row => ({ row, rank: score(row) })).filter(x => x.rank > 0);
  ranked.sort((a, b) => b.rank - a.rank);
  for (const { row } of ranked.slice(0, 3)) row.picked = true;
}
