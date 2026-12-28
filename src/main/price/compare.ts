import type { ComparedStat, PriceListing, PriceSelection } from '../../shared/price.js';
import { listingStatId, parseRoll, priceCatalog } from './catalog.js';
import type { PricePlan, Target } from './item.js';
import { copyDetailHashes, detailHashes } from './market.js';
import { attributeRoll, elementalAttackDamage, elementalResistance, isNativeRoll } from '../../shared/priceStats.js';

type StatTarget = Extract<Target, { id: string }>;

function statLabel(template: string) {
  const name = template.replace(/^Adds # (?:to|-) # /i, '').replace(/^#%? (?:to )?/, '')
    .replace(/#%? /g, '').replace(/\s+/g, ' ').trim();
  return name.charAt(0).toUpperCase() + name.slice(1);
}

function sourceBucket(source: string) {
  return source === 'implicit' || source === 'enchant' || source === 'rune' ? source : 'explicit';
}

function statHashMatches(rawHash: string, target: StatTarget): 'match' | 'mismatch' | 'opaque' {
  const [id, option] = listingStatId(rawHash).split('|');
  const [targetId, suffix] = target.id.split('|');
  const expected = target.option ?? (suffix == null ? undefined : Number(suffix));
  if (!id || !/^(?:[a-z]+\.)?stat_\d+$/i.test(id)) return 'opaque';
  const normalized = id.toLowerCase();
  const baseTarget = targetId.toLowerCase();
  const idMatch = normalized === baseTarget || normalized === baseTarget.split('.')[1]
    || !!target.alternatives?.some(other => {
      const alt = other.toLowerCase().split('|')[0];
      return normalized === alt || normalized === alt.split('.')[1];
    });
  if (!idMatch) return 'mismatch';
  if (expected !== undefined && option !== undefined && Number(option) !== expected
      && !target.alternatives?.some(other => other.toLowerCase() === normalized + '|' + option)) return 'mismatch';
  return 'match';
}

function lineMatchesHash(line: { statId?: string }, hashes: readonly string[] | undefined, target: StatTarget) {
  // A per-line hash from Trade is authoritative on every item class.
  if (line.statId) return statHashMatches(line.statId, target) !== 'mismatch';
  // Legacy extended.hashes arrays are unordered relative to display lines.
  if (!hashes?.length) return true;
  return hashes.some(h => statHashMatches(h, target) !== 'mismatch');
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
  const needAttributes = keys.has('total-attributes');
  const needRes = keys.has('total-res') || keys.has('native-res');
  const needAttack = keys.has('total-ele-attack');
  const needTotal = needAttributes || needRes || needAttack;
  const needStats = selected.some(f => f.source !== 'property' && f.source !== 'total');
  const neededBuckets = needStats
    ? new Set(selected.filter(f => f.source !== 'property' && f.source !== 'total').map(f => sourceBucket(f.source)))
    : undefined;
  const catalog = needStats ? priceCatalog(game) : undefined;
  return rows.map(row => {
    const scope = { category, itemClass: card.itemClass, name: row.title, base: row.base,
      unique: /^(Unique|Relic|Foil)$/i.test(row.rarity ?? card.rarity) };
    const details = row.details.map(line => {
      if (typeof line === 'string') return line;
      const clone = { ...line };
      copyDetailHashes(clone, line);
      return clone;
    });
    const mods = (needStats || needTotal) ? details.flatMap((line, i) => {
      if (typeof line === 'string' || !line.source) return [];
      const orig = row.details[i];
      const hashes = orig && typeof orig === 'object' ? detailHashes(orig) : undefined;
      if (hashes && !line.statId) line.matched = false;
      const wantStat = !!neededBuckets?.has(sourceBucket(line.source));
      if (!wantStat && !needTotal) return [];
      const roll = parseRoll(line.text.replace(/^[A-Za-z]+ · /, '').replace(/[\u200b\u200e\u200f\ufeff]/g, ''));
      const match = wantStat ? catalog!.resolve(roll, line.source, scope) : undefined;
      const res = needRes ? elementalResistance(roll.label) : undefined;
      const attributes = needAttributes ? attributeRoll(roll.label)?.total : undefined;
      const attack = needAttack ? elementalAttackDamage(roll.label) : undefined;
      return match || res !== undefined || attributes !== undefined || attack !== undefined
        ? [{ line, hashes, match, res, attributes, attack }] : [];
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
        for (const { res, attributes, attack, line } of mods) {
          const contribution = key === 'total-attributes' ? attributes : key === 'total-ele-attack' ? attack : res;
          if (contribution === undefined) continue;
          if (key === 'native-res' && !isNativeRoll(line.source)) continue;
          line.matched = true;
          listed = (listed ?? 0) + contribution;
        }
      } else {
        label = statLabel(target.template);
        if (filter.source === 'implicit') label = 'IMP · ' + label;
        if (filter.source === 'enchant') label = (filter.corruptedEnchant ? 'Vaal' : 'Enchant') + ' · ' + label;
        unit = target.template.includes('#%') ? '%' : '';
        if (target.pair) yours = target.pair.join('–');
        let low = 0, high = 0;
        for (const { match, line, hashes } of mods) {
          // Hashless listings must resolve to the same scoped stat and
          // option, not just contain a word like "Lightning".
          if (!match || match.id !== target.id || match.option !== target.option) continue;
          if (!lineMatchesHash(line, hashes, target)) continue;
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
