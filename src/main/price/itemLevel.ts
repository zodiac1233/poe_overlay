import type { Range } from '../../shared/price.js';
import type { OverlayVersion } from '../../types/overlayVersion.js';
import type { ParsedItem } from '../item-parser.js';
import type { tierIndex } from './tiers.js';
import type { PricePlan } from './item.js';

type Breakpoints = ReturnType<typeof tierIndex>['breakpoints'];

export const clusterBase = /^(Small|Medium|Large) Cluster Jewel$/;

// The numbers are Trade enchant.stat_3948993189 option IDs. These enchantments
// have no positive-weight level 75 notable in PoB's ModJewelCluster pool.
// Physical damage is distinct from physical damage over time, for example.
const no75 = new Set([12, 19, 22, 29, 30, 31, 32, 33, 34, 35, 37, 38, 49, 55]);

function clusterRange(level: number, small: boolean, option?: number): Range {
  // A lower pool can be desirable even if a higher jewel can roll the same
  // notable. Small clusters gain extra tiers of small-passive bonuses.
  const starts = [1];
  if (option !== 50) starts.push(50); // spell suppression has no level 50 notable
  starts.push(68);
  if (small) starts.push(73);
  if (!option || !no75.has(option)) starts.push(75);
  if (small) starts.push(78);
  starts.push(84); // 35% increased effect
  const next = starts.findIndex(n => n > level);
  return next < 0 ? { min: 84 } : { min: starts[next - 1], max: starts[next] - 1 };
}

function clusterFilters(plan: PricePlan) {
  let option: number | undefined;
  for (const row of plan.card.filters) {
    if (row.source !== 'enchant' || row.unavailable) continue;
    const target = plan.targets.get(row.key);
    if (!target || !('id' in target)) continue;
    const [stat, suffix] = target.id.split('|');
    if (stat === 'enchant.stat_3948993189') {
      option = target.option ?? Number(suffix);
    } else if (stat === 'enchant.stat_3086156145' && row.value) {
      // Four and five passive mediums both reach two notables in four points.
      // Keep 12-passive bases out of searches for short paths and vice versa.
      const n = row.value;
      row.suggestion = n === 4 || n === 5 ? { min: 4, max: 5 } : { min: n, max: n };
    } else continue;
    row.picked = row.basePick = true;
  }
  return option;
}

// Offline fallbacks for a missing tier file. Never use the other game's cap.
function equipmentLevels(game: OverlayVersion, slot: string): number[] | undefined {
  if (game === 'poe2') {
    switch (slot) {
      case 'weapon.wand': case 'weapon.staff': return [70, 73, 74, 75, 76, 77, 78, 79, 80];
      case 'weapon.sceptre': return [70, 72, 73, 74, 75, 76, 78, 79, 80, 82];
      case 'weapon.bow': case 'weapon.crossbow': return [74, 75, 77, 78, 81, 82];
      case 'armour.boots': return [74, 75, 80, 81, 82];
      case 'armour.chest': return [72, 74, 75, 76, 78, 79, 80, 81, 82];
      case 'armour.quiver': return [72, 74, 75, 76, 77, 80, 81, 82];
      case 'accessory.ring': return [68, 70, 74, 75, 79, 81, 82];
      case 'accessory.belt': return [68, 72, 74, 75, 80, 81, 82];
      case 'accessory.amulet': return [72, 74, 75, 77, 79, 80, 81, 82];
      case 'flask': return [81, 82, 83];
      case 'flask.charm': return [75, 76, 78, 81, 82, 83];
      case 'sanctum.relic': return [74, 76, 78, 80];
    }
    if (/^(weapon|armour)\./.test(slot)) return [75, 78, 81, 82];
  } else {
    switch (slot) {
      case 'armour.chest': return [68, 77, 78, 79, 81, 82, 84, 86];
      case 'armour.boots': return [68, 74, 78, 79, 81, 82, 84, 85, 86];
      case 'armour.helmet': case 'armour.gloves': return [78, 81, 84, 85];
      case 'armour.shield': case 'armour.quiver': return [77, 81, 82, 83, 84, 85, 86];
      case 'accessory.ring': return [68, 74, 75, 76, 77, 79, 81, 82, 84, 85];
      case 'accessory.belt': case 'accessory.amulet': return [75, 77, 79, 80, 81, 82, 84, 85, 86];
      case 'weapon.bow': return [73, 77, 80, 81, 82, 83, 85, 86];
      case 'weapon.wand': return [73, 75, 77, 80, 81, 82, 83, 84, 85, 86];
      case 'weapon.sceptre': case 'weapon.staff': case 'weapon.runedagger': return [75, 80, 81, 82, 83, 84, 86];
      case 'weapon.rod': return;
      case 'jewel.abyss': return [75, 80, 82, 83, 84, 86];
      case 'flask': return [76, 78, 80, 81, 82, 83, 84];
      case 'tincture': return [77, 80, 82, 84, 85];
      case 'accessory.trinket': return [70, 75, 77, 78, 80, 81, 82, 83];
    }
    if (slot.startsWith('weapon.')) return [73, 75, 77, 80, 81, 82, 83, 86];
    if (slot.startsWith('heistequipment.')) return [81, 82, 83];
  }
}

// Use the pool already loaded for this exact base/attribute combination.
// Count the strongest spawnable tier of each family, not every intermediate
// tier, bench craft, essence, corruption, or unrelated influence in the file.
function poolFloor(breakpoints: Breakpoints, parsed: ParsedItem, level: number) {
  const domains = new Set(['normal']);
  if (parsed.isShaper) domains.add('shaper');
  if (parsed.isElder) domains.add('elder');
  if (parsed.isHunter) domains.add('hunter');
  if (parsed.isRedeemer) domains.add('redeemer');
  if (parsed.isCrusader) domains.add('crusader');
  if (parsed.isWarlord) domains.add('warlord');
  let best = 0;
  let example = '';
  for (const entry of breakpoints) {
    if (domains.has(entry.domain) && entry.level > best && entry.level <= level) {
      best = entry.level;
      example = entry.example;
    }
  }
  return { best, example };
}

export function suggestItemLevel(plan: PricePlan, parsed: ParsedItem, breakpoints: Breakpoints, locked: boolean) {
  const { card, category, game } = plan;
  const { itemLevel: level, rarity, base } = card;
  const row = card.filters.find(f => f.key === 'p-ilvl');
  const craftable = !locked && !card.corrupted && !card.mirrored && !card.sanctified;
  if (game === 'poe1' && rarity === 'Unique' && row && level) {
    if (card.unidentified && card.name === "Watcher's Eye") {
      row.suggestion = { min: level };
      row.picked = true;
    } else if (/^Agnerod(?: East| West| North| South)?$/.test(card.name) && level >= 75) {
      row.suggestion = { min: level >= 82 ? 82 : level >= 80 ? 80 : level >= 78 ? 78 : 75 };
      row.picked = true;
    }
    return;
  }
  if (!/^(Normal|Magic|Rare)$/.test(rarity)) return;
  if (game === 'poe1' && clusterBase.test(base)) {
    const option = clusterFilters(plan);
    if (!row || !level || !craftable) return;
    row.suggestion = clusterRange(level, base.startsWith('Small'), option);
    row.suggestionHint = level >= 84 ? 'Unlocks 35% increased effect of small passives.' :
      'Matches the available cluster notable and small passive tiers.';
    row.basePick = true;
    row.picked = rarity !== 'Rare' || card.unidentified;
    return;
  }
  if (!row || !level || !category || !craftable) return;
  let levels = equipmentLevels(game, category);
  if (!levels) return;
  if (game === 'poe1' && card.itemClass === 'Utility Flasks') levels = [72, 74, 76, 82, 84, 85];
  const { best, example } = poolFloor(breakpoints, parsed, level);
  const min = breakpoints.some(b => b.domain === 'normal') ? best : Math.max(best, ...levels.filter(n => n <= level));
  if (!min) return;
  row.suggestion = { min };
  row.suggestionHint = example ? 'Unlocks a top tier at iLvl ' + min + ' · ' + example :
    'Suggested crafting level for ' + card.itemClass + '.';
  row.basePick = true;
  // Finished rares are compared by their rolls. A base search opts in to
  // crafting potential, independently of the inline exact-base switch.
  row.picked = rarity === 'Normal' || card.unidentified ||
    (rarity === 'Magic' && !category.startsWith('flask') && category !== 'tincture');
}
