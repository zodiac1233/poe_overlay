import type { PriceFilter, PriceRow } from '../../shared/price';

type Side = PriceFilter['side'];

// One displayed stat can combine multiple affixes. Keep a mixed roll intact
// without claiming that the whole value belongs to a prefix or a suffix.
export function listingSide(line: PriceRow['details'][number]): Side {
  if (typeof line === 'string' || line.source === 'implicit' || !line.tiers.length) return;
  if (line.tiers.every(t => /^P\d*$/i.test(t))) return 'Prefix';
  if (line.tiers.every(t => /^S\d*$/i.test(t))) return 'Suffix';
}

export function filterSide(filter: PriceFilter): Side {
  const parts = filter.contributors;
  if (!parts?.length) return filter.side;
  if (parts.every(p => p.side === 'Prefix')) return 'Prefix';
  if (parts.every(p => p.side === 'Suffix')) return 'Suffix';
}

// Group at the first known affix, leaving headers and implicits in front.
// Keep the original order within each group and never mutate cached results.
export function groupAffixes<T>(lines: readonly T[], sideOf: (line: T) => Side) {
  const before: T[] = [], prefixes: T[] = [], suffixes: T[] = [], after: T[] = [];
  for (const line of lines) {
    const side = sideOf(line);
    if (side === 'Prefix') prefixes.push(line);
    else if (side === 'Suffix') suffixes.push(line);
    else if (prefixes.length || suffixes.length) after.push(line);
    else before.push(line);
  }
  if (!prefixes.length || !suffixes.length) return { lines, firstSuffix: undefined };
  return { lines: [...before, ...prefixes, ...suffixes, ...after], firstSuffix: suffixes[0] };
}
