import type { ComparedStat, PriceListing, PriceSelection } from '../../shared/price.js';
import { listingStatId, parseRoll, priceCatalog } from './catalog.js';
import type { PricePlan } from './item.js';
import { elementalResistance } from '../../shared/priceStats.js';

function statLabel(template: string) {
  const name = template.replace(/^Adds # (?:to|-) # /i, '').replace(/^#%? (?:to )?/, '')
    .replace(/#%? /g, '').replace(/\s+/g, ' ').trim();
  return name.charAt(0).toUpperCase() + name.slice(1);
}

// A Trade query can be reused for two different rolls (including damage
// ranges with the same midpoint). Never save the comparison in that cache.
export function compareListings(plan: PricePlan, filters: PriceSelection['filters'], rows: PriceListing[]) {
  const { card, game, category, targets } = plan;
  const keys = new Set(filters.map(f => f.key));
  // Listing lines alone cannot distinguish a hybrid from two separate affixes.
  const selected = card.filters.filter(f => keys.has(f.key) && !f.openAffix)
    .sort((a, b) => Number(a.source === 'property') - Number(b.source === 'property'));
  if (!selected.length) return rows;
  const catalog = selected.some(f => f.source !== 'property') ? priceCatalog(game) : undefined;
  return rows.map(row => {
    const scope = { category, itemClass: card.itemClass, name: row.title, base: row.base,
      unique: /^(Unique|Relic|Foil)$/i.test(row.rarity ?? card.rarity) };
    const details = row.details.map(line => typeof line === 'string' ? line : { ...line });
    const mods = catalog ? details.flatMap(line => {
      if (typeof line === 'string' || !line.source) return [];
      const roll = parseRoll(line.text.replace(/^[A-Za-z]+ · /, '').replace(/[\u200b\u200e\u200f\ufeff]/g, ''));
      const match = catalog.resolve(roll, line.source, scope);
      return [{ line, match, res: elementalResistance(roll.label) }];
    }) : [];
    const comparisons: ComparedStat[] = [];
    for (const filter of selected) {
      const { key, value, direction = 1 } = filter;
      const target = targets.get(key);
      if (!target) continue;
      let label = filter.label.replace(/ %$/, '');
      let unit = filter.label.endsWith(' %') ? '%' : '';
      let listed: number | undefined;
      let yours = value?.toString();
      let theirs: string | undefined;
      if ('property' in target) {
        listed = row.values?.[key];
        if (key === 'p-lvl') label = 'Required level';
        if (key === 'p-reload_time') unit = 's';
      } else if (filter.source === 'total') {
        for (const { res, line } of mods) {
          if (res === undefined) continue;
          line.matched = true;
          listed = (listed ?? 0) + res;
        }
      } else {
        label = statLabel(target.template);
        if (filter.source === 'implicit') label = 'IMP · ' + label;
        unit = target.template.includes('#%') ? '%' : '';
        if (target.pair) yours = target.pair.join('–');
        let low = 0, high = 0;
        for (const { match, line } of mods) {
          // Hashless listings must resolve to the same scoped stat and
          // option, not just contain a word like "Lightning".
          if (!match || match.id !== target.id || match.option !== target.option) continue;
          // A display hash need not be a Trade filter ID. On jewels, a
          // resolved, unambiguous line of the same source is authoritative
          // even when the parallel hash array uses a different order.
          const [id, option] = listingStatId(line.statId ?? '').split('|');
          const [targetId, suffix] = target.id.split('|');
          const expected = target.option ?? (suffix == null ? undefined : Number(suffix));
          const jewel = category === 'jewel' || category?.startsWith('jewel.');
          if (!jewel && id && /^(?:[a-z]+\.)?stat_\d+$/i.test(id)
              && id !== targetId && id !== targetId.split('.')[1]
              && !target.alternatives?.some(other => id === other || id === other.split('.')[1])) continue;
          if (expected !== undefined && option !== undefined && Number(option) !== expected) continue;
          line.matched = true;
          if (value === undefined) {
            theirs = 'Yes';
            continue;
          }
          if (match.value === undefined || (!!target.pair !== !!match.pair)) continue;
          const sign = match.inverted === target.inverted ? 1 : -1;
          listed = (listed ?? 0) + sign * match.value;
          if (match.pair) {
            low += sign * match.pair[0];
            high += sign * match.pair[1];
            theirs = low + '–' + high;
          }
        }
      }
      if (listed !== undefined) listed = Number(listed.toFixed(3));
      comparisons.push({ key, label, amount: listed, yours: yours !== undefined ? yours + unit : 'Yes',
        listed: theirs ?? (listed !== undefined ? listed + unit : undefined),
        difference: listed !== undefined && value !== undefined ? (listed - value) * direction : undefined });
    }
    return { ...row, details, comparisons };
  });
}
