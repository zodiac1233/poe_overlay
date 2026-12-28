import type { OverlayVersion } from '../../types/overlayVersion.js';
import type { GearEdit, ModSource, PriceFilter, PriceItem, PriceSettings } from '../../shared/price.js';
import { canPickProperty } from '../../shared/price.js';
import { gameText, stripItemWarning } from '../../shared/gameText.js';
import { ItemParser } from '../item-parser.js';
import type { ModifierData } from '../modifier-database.js';
import { parseRoll, priceCatalog, type StatMatch } from './catalog.js';
import { attachPropertyRolls, copiedRange, mergeTiers, tierIndex } from './tiers.js';
import { clusterBase, suggestItemLevel } from './itemLevel.js';
import { exchangeFamily } from './exchangeFamily.js';
import { uniqueChoices } from './uniqueChoices.js';
import { autoPick } from './pick.js';
import { weaponDamage } from './weapon.js';
import { attributeRoll, damageRolls, elementalAttackDamage, elementalResistance, localProperties, propertyKeys, isNativeRoll } from '../../shared/priceStats.js';
import { catalystMark, catalystPreview, catalystScale, catalystTags, scaleRoll } from './catalysts.js';
import { poe2ModifierCategory } from '../../shared/poe2Categories.js';
import { normalSockets, previewEquipment, runeArtForLine } from './equipment.js';

export type Target = { group: string; property: string } | Pick<StatMatch, 'id' | 'alternatives' | 'inverted' | 'option' | 'template' | 'pair' | 'origins'> & { mixed?: boolean };

export interface PricePlan {
  card: PriceItem;
  category?: string;
  game: OverlayVersion;
  targets: Map<string, Target>;
}

export const categories: Record<string, string> = {
  Bows: 'weapon.bow', Crossbows: 'weapon.crossbow', Wands: 'weapon.wand',
  Sceptres: 'weapon.sceptre', Daggers: 'weapon.dagger', 'Rune Daggers': 'weapon.runedagger',
  Staves: 'weapon.staff', Warstaves: 'weapon.warstaff', Quarterstaves: 'weapon.warstaff', Claws: 'weapon.claw',
  'One Hand Swords': 'weapon.onesword', 'Thrusting One Hand Swords': 'weapon.onesword',
  'Two Hand Swords': 'weapon.twosword', 'One Hand Axes': 'weapon.oneaxe', 'Two Hand Axes': 'weapon.twoaxe',
  'One Hand Maces': 'weapon.onemace', 'Two Hand Maces': 'weapon.twomace', 'Fishing Rods': 'weapon.rod',
  Spears: 'weapon.spear', Flails: 'weapon.flail', Traps: 'weapon.trap', Talismans: 'weapon.talisman',
  'Body Armours': 'armour.chest', Helmets: 'armour.helmet', Gloves: 'armour.gloves',
  Boots: 'armour.boots', Shields: 'armour.shield', 'Tower Shields': 'armour.shield',
  'Crest Shields': 'armour.shield', Targes: 'armour.shield', Bucklers: 'armour.buckler',
  Foci: 'armour.focus', Quivers: 'armour.quiver', Amulets: 'accessory.amulet',
  Rings: 'accessory.ring', Belts: 'accessory.belt', Jewels: 'jewel', 'Abyss Jewels': 'jewel.abyss',
  'Cluster Jewels': 'jewel.cluster', 'Life Flasks': 'flask', 'Mana Flasks': 'flask',
  'Hybrid Flasks': 'flask', 'Utility Flasks': 'flask', Charms: 'flask.charm',
  Waystones: 'map.waystone', Maps: 'map', Tablet: 'map.tablet', Tablets: 'map.tablet', Tinctures: 'tincture',
  'Heist Tools': 'heistequipment.heisttool', 'Heist Brooches': 'heistequipment.heistreward',
  'Heist Cloaks': 'heistequipment.heistutility', 'Heist Gear': 'heistequipment.heistweapon',
  'Trinkets': 'accessory.trinket', 'Blueprints': 'heistmission.blueprint', 'Contracts': 'heistmission.contract',
  Relics: 'sanctum.relic', Idols: 'idol'
};

// PoE 2 split its shield category in December 2026.
const shieldFamilies: Record<string, string> = {
  Shields_str: 'armour.towershield', Shields_str_dex: 'armour.targe', Shields_str_int: 'armour.crestshield'
};

interface Line {
  tags?: string[];
  block: number;
  label: string;
  source: ModSource;
  corruptedEnchant?: boolean;
  side?: PriceFilter['side'];
  bloodforged?: boolean;
  affix?: string;
  tier?: number;
  rank?: number;
  inferred?: boolean;
}

const typeSuffix = /\s*\((implicit|enchant|rune|desecrated|fractured|crafted|veiled|mutated|imbued|bloodforged|bloodmark|cow)\)$/i;
// PoE 2 prints this enchant header without the word "Modifier".
const corruptionHeader = /^\{\s*Corruption Enhancement\b/i;
function modifierLines(parts: string[][], unique: boolean, itemClass: string, known: (block: string[]) => boolean): Line[] {
  const out: Line[] = [];
  let afterLevel = false;
  let blockId = 0;
  for (const block of parts) {
    if (block.some(line => /^Item Level:/i.test(line))) { afterLevel = true; continue; }
    const advanced = block.some(line => /^\{.*Modifier/i.test(line) || corruptionHeader.test(line));
    if (!afterLevel && !advanced && !block.some(line => typeSuffix.test(line))) continue;
    if (/^(?:Monster Level:|Chart Shape:|Foil \(|Open portals to |Unmodifiable$|Modifiable only with |Hunted by |")/i.test(block[0])) continue;
    if (!advanced && itemClass === 'Map Fragments' && !block.some(line => typeSuffix.test(line))) continue;
    if (/^(?:Note:|Right[- ]click|Place (?:into|this item)|Can be (?:placed|used in)|Can only be equipped|Travel to|Take this item|Use Intelligence to Reveal|Give this Contract|Used automatically when|Stack Size:|Requirements:|Requires:|Sockets:|This item(?! gains bonuses from Socketed)|Unidentified|\w+ Item$|(?:Twice )?Corrupted$|Mirrored$|Sanctified$|Split$|Synthesised$|[A-Za-z -]+ Influence$)/i.test(block[0])) continue;
    // A separate block of unique flavour text is not a collection of stats.
    if (!advanced && unique && !block.some(line => typeSuffix.test(line) || /[\d%]/.test(line)) && !known(block)) continue;
    // Plain copies may mark just one half of the two-line tablet implicit.
    const tabletUses = !advanced && /^Tablets?$/.test(itemClass) && block.length === 2 &&
      /^\d+ uses? remaining$/i.test(block[1].replace(typeSuffix, ''));
    let info: Omit<Line, 'label'> = { source: tabletUses ? 'implicit' : 'explicit', block: ++blockId };
    let reminder = false;
    for (const line of block) {
      if (/^\{/.test(line)) {
        const corruptedEnchant = corruptionHeader.test(line);
        const kind = line.split(/\bModifier\b/i, 1)[0].match(/\b(implicit|enchant|rune|desecrated|fractured|crafted|veiled|mutated|imbued)\b/i)?.[1];
        const side = line.match(/\b(prefix|suffix)\b/i)?.[1].toLowerCase();
        info = {
          block: ++blockId,
          tags: line.match(/\s[—–-]\s+([^}]+)\}/)?.[1].split(',').map(t => t.trim()),
          bloodforged: /\b(?:Bloodforged|Bloodmark)\b/i.test(line) || undefined,
          source: corruptedEnchant ? 'enchant' : (kind?.toLowerCase() as ModSource) || 'explicit',
          corruptedEnchant: corruptedEnchant || undefined,
          side: side === 'prefix' ? 'Prefix' : side === 'suffix' ? 'Suffix' : undefined,
          affix: line.match(/["“]([^"”]+)["”]/)?.[1],
          rank: Number(line.match(/\bRank:\s*(\d+)/i)?.[1]) || undefined,
          tier: Number(line.match(/\bTier:\s*(\d+)/i)?.[1]) || undefined
        };
        reminder = false;
        continue;
      }
      if (reminder || /^\([^\d+-]/.test(line)) { reminder = !line.endsWith(')'); continue; }
      if (/^(?:Corrupted|Twice Corrupted|Mirrored|Split|Fractured Item|Unidentified|Forged by the Passion of Aldur|Note:.*|Grants Skill:.*|Monster Level: \d+)$/i.test(line)) continue;
      // On tablets the remaining uses are part of a searchable two-line implicit.
      if (!/^Tablets?$/.test(itemClass) && /^\d+ uses? remaining$/i.test(line)) continue;
      const suffix = line.match(typeSuffix)?.[1];
      if (itemClass === 'Expedition Logbooks' && !suffix && !advanced && block.some(l => typeSuffix.test(l))) continue;
      const blood = suffix && /^(bloodforged|bloodmark|cow)$/i.test(suffix);
      out.push({ ...info, ...(blood && { bloodforged: true }),
        source: suffix && !blood ? suffix.toLowerCase() as ModSource : info.source,
        label: line.replace(typeSuffix, '') });
    }
  }
  return out;
}

// Prefer the tier printed by the game. A named affix can be resolved when
// all matching tiers in this item's own category agree. Never assume T1.
function recoverTiers(lines: Line[], sections: ModifierData[]) {
  for (const line of lines) {
    if (line.tier || line.rank || !line.affix || !line.side) continue;
    const candidates = new Set<number>();
    for (const section of sections) {
      if (line.side.toLowerCase() !== section.side?.toLowerCase()) continue;
      for (const mod of section.mods) {
        const tiers = mod.tiers ?? [];
        tiers.forEach((t, i) => {
          if (t.tier_name?.toLowerCase() !== line.affix!.toLowerCase()) return;
          const words = (s: string) => s.toLowerCase().replace(/[^a-z]/g, '');
          if (words(t.text_plain).includes(words(line.label))) candidates.add(tiers.length - i);
        });
      }
    }
    if (candidates.size === 1) {
      line.tier = candidates.values().next().value;
      line.inferred = true;
    }
  }
}

// Count headers before grouping by Trade stat. A hybrid has several lines
// but only one header. Plain copies can merge mods, so leave those unknown.
function addOpenAffixes(plan: PricePlan, mods: Line[]) {
  const { card, category, targets } = plan;
  if (!/^(Rare|Magic)$/.test(card.rarity) || !category ||
      !/^(weapon\.|armour\.|accessory\.|jewel\b|map\.tablet$|sanctum\.relic$)/.test(category)) return;
  const affixes = mods.filter(m => !['implicit', 'enchant', 'rune'].includes(m.source));
  const known = !card.unidentified && affixes.length > 0 && affixes.every(m => m.side);
  const limit = card.rarity === 'Magic' ? 1 : /^(jewel|map\.tablet|sanctum\.relic)/.test(category) ? 2 : 3;
  const adjustments = mods.filter(m => /Modifiers? allowed$/i.test(m.label))
    .map(m => parseRoll(m.label).label.match(/^([+-]\d+) (Prefix|Suffix) Modifiers? allowed$/i));
  for (const side of ['prefix', 'suffix'] as const) {
    const key = 'p-open-' + side;
    const used = new Set(affixes.filter(m => m.side?.toLowerCase() === side).map(m => m.block)).size;
    let capacity = limit;
    for (const adjust of adjustments) {
      if (adjust?.[2].toLowerCase() === side) capacity += Number(adjust[1]);
    }
    const label = side === 'prefix' ? 'Open prefixes' : 'Open suffixes';
    card.filters.push({ key, label, source: 'property', secondary: true, openAffix: side,
      value: known && capacity >= used ? capacity - used : undefined, fixed: true });
    targets.set(key, { id: 'pseudo.pseudo_number_of_empty_' + side + '_mods', inverted: false, template: label });
  }
}

function stripBasePrefix(base: string) {
  return base.replace(/^(?:(?:Superior|Synthesised|Vestigial|Foulborn|Blighted|Blight-ravaged)\s+)+/i, '').trim();
}

// A stack of one may omit "Stack Size". Match the clipboard class first,
// including items with Normal rarity that trade by name alone.
// Rolled versions of fragments, maps, trials and equipment belong on Trade.
function usesExchange(card: PriceItem, game: OverlayVersion, displayed: string, tags: string, raw: string) {
  const { itemClass, rarity } = card;
  if (rarity === 'Currency' && /^(?:Stackable )?Currency$/i.test(itemClass)) return true;
  if (card.corrupted || card.unidentified) return false;
  if (rarity === 'Gem') {
    return game === 'poe2' && (/^Lineage Supports?(?: Gems?)?$/i.test(itemClass) ||
      (itemClass === 'Support Gems' && tags.split(',').some(tag => tag.trim().toLowerCase() === 'lineage')));
  }
  if (game === 'poe1' && rarity === 'Divination Card') return true;
  if (rarity !== 'Currency' && rarity !== 'Normal') return false;
  if (/^(?:Omens?|Breachstones?|(?:Vault|Reliquary) Keys?)$/i.test(itemClass)) return true;
  if (/Trial Coin|Ultimatum|Logbook|Waystone|Tablet|^Maps$/i.test(itemClass) ||
      /^(?:Inscribed Ultimatum|Expedition Logbook|Djinn Barya)$/i.test(displayed)) return false;
  if (/^(?:Map )?Fragments?$/i.test(itemClass)) return true;
  if (game === 'poe1') {
    if (/^(?:Divination Cards?|Threads?|Delve Stackable Socketable Currency|Resonators?)$/i.test(itemClass)) return true;
  } else {
    if (/^(?:Socketables?|Augments?|Runes?|Soul Cores?|Pinnacle Keys?|Wombgifts?)$/i.test(itemClass)) return true;
    if (/^Uncut (?:Skill|Spirit|Support) Gem \(Level \d+\)$/i.test(displayed)) return true;
    if (/^(?:Vaal Siphoner|Thaumaturgic Flux \(Level \d+\))$/i.test(displayed)) return true;
  }
  // Dedicated currency classes also appear on newer patches. A genuine
  // currency stack is sufficient, even when that class is new to us.
  return rarity === 'Currency' && (/^Stack Size:/mi.test(raw) || /^Omen of /i.test(displayed));
}

type ReadTiers = (category: string) => Promise<ModifierData[]>;

// Rune and quality edits reuse the original item's sections. Compiling the
// trade mappings for every tier is the expensive part of an edit. Keep one
// scope per snapshot and let it expire when the panel releases the snapshot.
const tierIndexes = new WeakMap<ModifierData[], { scope: string; index: ReturnType<typeof tierIndex> }>();

export async function planPriceCheck(text: string, game: OverlayVersion, revision: number, readTiers?: ReadTiers,
    prefs?: PriceSettings, edit?: GearEdit, dataDir?: string): Promise<PricePlan> {
  if (typeof text !== 'string' || text.length > 32768 || text.includes('\0')) throw Error('Paste one copied item.');
  const raw = stripItemWarning(text).replace(/\r/g, '');
  const parts = raw.split(/^[-]{8,}\s*$/m).map(p => p.trim().split('\n').map(l => gameText(l.trim())).filter(Boolean)).filter(p => p.length);
  const header = parts.shift();
  if (!header || header.length > 5 || !parts.length || !/^Item Class: .+/.test(header[0]) ||
      !/^Rarity: (?:Normal|Magic|Rare|Unique|Currency|Gem|Divination Card|Relic)$/i.test(header[1]) ||
      !header[2] || header.some(l => l.length > 150) || (raw.match(/^Item Class:/gm)?.length ?? 0) !== 1) {
    throw Error('Copy one item in English with Ctrl+C, then paste it here.');
  }
  const parsed = await new ItemParser(game).parse(raw);
  const { rarity } = parsed;
  let { itemClass } = parsed;
  const unique = /^(?:Unique|Relic)$/i.test(rarity);
  const gem = rarity === 'Gem';
  const gear = /^(Normal|Rare|Magic|Unique|Relic)$/i.test(rarity);
  const catalog = priceCatalog(game);
  const statusText = parts.flat().join('\n');
  const unmodifiable = /^(?:Unmodifiable$|Modifiable only with )/mi.test(statusText);
  const unidentified = /^Unidentified(?: \(Tier \d+\))?$/mi.test(statusText);
  const displayed = header[3] || header[2];
  const name = header[3] ? header[2] : '';
  const tieredMap = itemClass === 'Maps' || itemClass === 'Waystones';
  const uncut = displayed.match(/^(Uncut (?:Skill|Spirit|Support) Gem) \(Level (\d+)\)$/i);
  const typed = tieredMap ? displayed.replace(/\s+\(Tier \d+\)/, '') : displayed;
  let base = uncut ? uncut[1] : rarity === 'Magic' && !header[3] && !unidentified
    ? catalog.baseFor(itemClass, typed) : gear || gem ? stripBasePrefix(typed) : typed;
  // A PoE 1 Vaal gem is headed by its normal name, with the Vaal name on its
  // own further down.
  if (gem && game === 'poe1' && parts.some(p => p.length === 1 && p[0] === 'Vaal ' + base)) base = 'Vaal ' + base;
  // Older copies sometimes disagree about handedness. Only override a
  // failed class lookup when both the weapon header and catalog agree.
  if (!base && /^(One|Two) Hand (Axes|Maces|Swords)$/.test(itemClass)) {
    const weaponClass = parts[0][0].match(/^(One|Two) Handed (Axe|Mace|Sword)$/);
    if (weaponClass && itemClass.endsWith(weaponClass[2] + 's')) {
      const candidate = weaponClass[1] + ' Hand ' + weaponClass[2] + 's';
      base = catalog.baseFor(candidate, typed);
      if (base) itemClass = candidate;
    }
  }
  const shieldCategory = game === 'poe2' ? shieldFamilies[poe2ModifierCategory(itemClass, base) ?? ''] : undefined;
  // Real cluster copies often say "Item Class: Jewels".
  const category = game === 'poe1' && clusterBase.test(base) ? 'jewel.cluster' :
    game === 'poe1' && itemClass === 'Charms' ? 'azmeri.charm' :
    shieldCategory ? shieldCategory :
    Object.hasOwn(categories, itemClass) ? categories[itemClass] : undefined;
  if (!base && !category) throw Error('Could not identify the base. Try copying with Ctrl+C.');
  const itemLevel = Number(raw.match(/^Item Level: (\d+)/mi)?.[1]) || undefined;
  const card: PriceItem = {
    revision, itemClass, name, base, rarity, itemLevel, corrupted: /^(?:Twice )?Corrupted$/mi.test(statusText),
    mirrored: /^Mirrored$/mi.test(statusText), sanctified: /^Sanctified$/mi.test(statusText),
    unidentified, canRelaxBase: !!category && !unique && !!base && !tieredMap,
    blight: itemClass !== 'Maps' ? undefined : /^Blight-ravaged /i.test(displayed) ? 'ravaged'
      : /^Blighted /i.test(displayed) ? 'blighted' : undefined,
    filters: []
  };
  if (unique && unidentified && !name && base) card.uniqueChoices = await uniqueChoices(game, base, dataDir);
  const targets = new Map<string, Target>();
  const plan = { game, card, category, targets };
  if (usesExchange(card, game, displayed, parts[0]?.[0] ?? '', raw)) {
    // The exchange quotes each gem level separately. Keep the full name.
    card.base = displayed;
    card.family = exchangeFamily(game, displayed);
    const count = /^Stack Size:\s*([\d,]+)\s*(?:\/|$)/mi.exec(raw)?.[1];
    const size = Number(count?.replace(/,/g, ''));
    card.stackSize = Number.isSafeInteger(size) && size > 0 ? size : 1;
    return plan;
  }
  const poe2 = game === 'poe2';
  const levelBlock = parts.findIndex(p => p.some(l => /^Item Level:/.test(l)));
  const headerText = parts.slice(0, levelBlock < 0 ? parts.length : levelBlock + 1).flat().join('\n');
  const definitions = new Map<string, { label: string; group: string; step: number; fixed: boolean }>();
  const prop = (property: string, label: string, group: string, value: number | undefined, step = 1, fixed = false) => {
    definitions.set(property, { label, group, step, fixed });
    if (value === undefined || !Number.isFinite(value) || value <= 0) return;
    const key = 'p-' + property;
    const direction = property === 'map_tier' ? 0 : property === 'reload_time' || property === 'lvl' ? -1 : 1;
    card.filters.push({ key, label, source: 'property', value, step, fixed, direction });
    targets.set(key, { group: group + '_filters', property });
  };
  const read = (pattern: RegExp) => Number(headerText.match(pattern)?.[1]);
  const armour = poe2 ? 'equipment' : 'armour';
  const weapon = poe2 ? 'equipment' : 'weapon';
  const general = poe2 ? 'type' : 'misc';
  // A high item level doesn't prevent low-level characters from equipping it.
  // Never substitute the gem's rank, the item level or the area level here.
  const requiredLevel = parsed.requirements?.level ?? read(/^Requires Level (\d+)\b/mi);
  if (!unique && requiredLevel < 65) prop('lvl', 'Max required level', 'req', requiredLevel, 1, true);
  const damage = weaponDamage(headerText);
  if (damage) {
    prop('dps', 'Total DPS', weapon, damage.dps);
    prop('pdps', 'Physical DPS', weapon, damage.pdps);
    prop('edps', 'Elemental DPS', weapon, damage.edps);
    prop('aps', 'Attacks per second', weapon, damage.aps, 0.01);
    prop('crit', 'Critical chance %', weapon, read(/^Critical (?:Hit|Strike) Chance: ([\d.]+)/mi), 0.1);
  }
  prop('ar', 'Armour', armour, read(/^Armour: (\d+)/mi));
  prop('es', 'Energy Shield', armour, read(/^Energy Shield: (\d+)/mi));
  prop('ev', 'Evasion', armour, read(/^Evasion Rating: (\d+)/mi));
  prop('ward', poe2 ? 'Runic Ward' : 'Ward', armour, read(/^(?:Runic )?Ward: (\d+)/mi));
  prop('block', 'Block chance %', armour, read(/^(?:Chance to Block|Block Chance): (\d+)/mi));
  if (poe2) {
    prop('spirit', 'Spirit', 'equipment', read(/^Spirit: (\d+)/mi));
    prop('reload_time', 'Reload time', 'equipment', read(/^Reload Time: ([\d.]+)/mi), 0.01);
    prop(gem ? 'gem_sockets' : 'rune_sockets', gem ? 'Gem sockets' : 'Augment sockets',
      gem ? 'misc' : 'equipment', gem ? parsed.sockets : headerText.match(/^Sockets:[ \t]*([SJG \t]+)$/mi)?.[1].match(/S/gi)?.length, 1, true);
  } else if (parsed.socketsPoe1) {
    prop('links', 'Linked sockets', 'socket', Math.max(...parsed.socketsPoe1.map(g => g.length)), 1, true);
    prop('sockets', 'Sockets', 'socket', parsed.sockets, 1, true);
  }
  if (gem) prop('gem_level', 'Gem level', 'misc', read(/^Level: (\d+)/mi), 1, true);
  if (uncut) prop('gem_level', 'Gem level', 'misc', Number(uncut[2]), 1, true);
  if (tieredMap) {
    prop('map_tier', poe2 ? 'Waystone tier' : 'Map tier', 'map',
      read(/^(?:Map|Waystone) Tier: (\d+)/mi) || Number(displayed.match(/\(Tier (\d+)\)/)?.[1]), 1, true);
    prop('map_packsize', 'Pack size %', 'map', read(/^(?:Monster )?Pack Size: \+?(\d+)%/mi));
    prop('map_iir', 'Item rarity %', 'map', read(/^Item Rarity: \+?(\d+)%/mi));
    if (poe2) {
      prop('map_revives', 'Revives available', 'map', read(/^Revives Available: (\d+)/mi), 1, true);
      prop('map_bonus', 'Waystone drop chance %', 'map', read(/^Waystone Drop Chance: \+?(\d+)%/mi));
      prop('map_gold', 'Gold found %', 'map', read(/^Gold Found: \+?(\d+)%/mi));
      // Older copies used different names for the same two Trade fields.
      const current = /^Monster (Rarity|Effectiveness):/mi.test(headerText);
      prop('map_magic_monsters', current ? 'Monster effectiveness %' : 'Magic monsters %', 'map',
        read(current ? /^Monster Effectiveness: \+?(\d+)%/mi : /^Magic Monsters: \+?(\d+)%/mi));
      prop('map_rare_monsters', current ? 'Monster rarity %' : 'Rare monsters %', 'map',
        read(current ? /^Monster Rarity: \+?(\d+)%/mi : /^Rare Monsters: \+?(\d+)%/mi));
    } else {
      prop('map_iiq', 'Item quantity %', 'map', read(/^Item Quantity: \+?(\d+)%/mi));
    }
  }
  if (/Expedition Logbook|Blueprint|Contract|Trial Coin|Ultimatum/i.test(itemClass)) {
    prop('area_level', 'Area level', poe2 ? 'misc' : 'map', read(/^Area Level: (\d+)/mi), 1, true);
  }
  if (poe2 && unidentified) prop('unidentified_tier', 'Unidentified tier', 'misc',
    Number(raw.match(/^Unidentified \(Tier (\d+)\)$/mi)?.[1]), 1, true);
  prop('quality', 'Quality %', general, read(/^Quality(?: \(.+?\))?: \+?(\d+)/mi), 1, true);
  prop('ilvl', 'Item level', general, itemLevel, 1, true);
  const scope = { category: category ?? (damage ? 'weapon.unknown' : undefined), itemClass, name, base, unique };
  const knownUniqueBlock = (lines: string[]) => lines.some((line, i) =>
    [1, ...catalog.continuationSizes(line)].some(size => i + size <= lines.length &&
      catalog.resolve(parseRoll(lines.slice(i, i + size).join('\n')), 'explicit', scope)));
  let mods = gear ? modifierLines(parts, unique, itemClass, knownUniqueBlock).filter(m => !unidentified || m.source === 'enchant' || m.source === 'implicit') : [];
  const rolls = damage && damageRolls(mods.filter(m => m.source !== 'rune').map(m => parseRoll(m.label).label));
  const projection = gear && !unmodifiable && previewEquipment(card, game, headerText, mods, prefs, edit);
  if (projection) {
    for (const [property, value] of Object.entries(projection.next)) {
      const key = 'p-' + property;
      const row = card.filters.find(f => f.key === key);
      if (row) {
        if (row.value === value) continue;
        if (value <= 0) {
          card.filters.splice(card.filters.indexOf(row), 1);
          targets.delete(key);
        } else {
          row.original = row.value;
          row.value = value;
        }
      } else if (value > 0 && definitions.has(property)) {
        const { label, group, step, fixed } = definitions.get(property)!;
        prop(property, label, group, value, step, fixed);
        card.filters[card.filters.length - 1].original = 0;
      }
      const projected = row ?? card.filters.find(f => f.key === key);
      if (projected && projection.qualityPreview && /^(?:quality|ar|ev|es|ward|dps|pdps)$/.test(property) &&
          (projection.unpolished?.[property] ?? projected.original) !== value) {
        projected.qualityPreview = projection.qualityPreview;
      }
    }
    if (projection.effects) {
      mods = mods.filter(m => m.source !== 'rune');
      const additional: Line[] = projection.effects.map((label, i) => ({ label, source: 'rune', block: -i - 1 }));
      mods.unshift(...additional);
    }
  }
  const catalyst = gear && !unmodifiable ? catalystPreview(card, game, headerText, mods, edit?.catalyst) : undefined;
  const mark = catalyst?.selected ? catalystMark(game, catalyst) : undefined;
  let pool: ReturnType<typeof catalystTags> | undefined;
  addOpenAffixes(plan, mods);
  const matches = new Map<string, PriceFilter>();
  const properties = new Map(card.filters.map(row => [row.key, row]));
  const resistance: PriceFilter = { key: 'total-res', label: 'Total elemental resistance %', source: 'total' };
  const attack: PriceFilter = { key: 'total-ele-attack', label: 'Added elemental damage to attacks', source: 'total', step: 0.5 };
  let attackTotal = 0, copiedAttack = 0;
  const attributes: PriceFilter = { key: 'total-attributes', label: 'Total attributes', source: 'total' };
  const attributeNames = new Set<string>();
  let totalAttributes = 0, originalAttributes = 0;
  const nativeRes: PriceFilter = { key: 'native-res', label: 'Explicit + implicit elemental resistance %', source: 'total' };
  const lastBlock = new Map<string, number>();
  let totalRes = 0, originalRes = 0, native = 0, copiedNative = 0;
  let index: ReturnType<typeof tierIndex> | undefined;
  if (readTiers && gear && !unique && parsed.itemClass === itemClass && parsed.category && parsed.category !== 'unknown') {
    try {
      const sections = await readTiers(parsed.category);
      if (mark) pool = catalystTags(sections);
      recoverTiers(mods, sections);
      const scopeKey = JSON.stringify([game, scope]);
      const cached = tierIndexes.get(sections);
      if (cached?.scope === scopeKey) {
        index = cached.index;
      } else {
        index = tierIndex(sections, game, (text, source) => catalog.resolve(parseRoll(text), source, scope));
        tierIndexes.set(sections, { scope: scopeKey, index });
      }
      card.pickCategory = parsed.category;
      card.pickOptions = index.options;
    } catch { /* Copied bounds remain available without a local catalog. */ }
  }
  for (let i = 0; i < Math.min(mods.length, 80); i++) {
    const { block, tags, ...mod } = mods[i];
    let roll = parseRoll(mod.label);
    let match = catalog.resolve(roll, mod.source, scope);
    for (const size of catalog.continuationSizes(roll.label)) {
      const group = mods.slice(i, i + size);
      if (group.length !== size || group.some(line => line.block !== block || line.source !== mod.source)) continue;
      const combined = parseRoll(group.map(line => line.label).join('\n'));
      const joint = catalog.resolve(combined, mod.source, scope);
      if (!joint) continue;
      roll = combined;
      match = joint;
      i += size - 1;
      break;
    }
    const copiedLabel = roll.label;
    const scale = catalyst?.selected && match && !roll.label.includes('\n') ?
      catalystScale(catalyst, mods[i], pool) : undefined;
    if (match && scale) {
      const label = scaleRoll(mod.label, match, scale);
      const projected = parseRoll(label);
      const resolved = catalog.resolve(projected, mod.source, scope);
      if (resolved?.id === match.id) {
        mods[i].label = label;
        match = resolved;
        roll = projected;
      }
    }
    originalRes += elementalResistance(copiedLabel) ?? 0;
    const addedAttack = elementalAttackDamage(roll.label);
    if (addedAttack !== undefined) {
      attackTotal += addedAttack;
      copiedAttack += elementalAttackDamage(copiedLabel) ?? 0;
    }
    const attr = attributeRoll(roll.label);
    if (attr) {
      for (const name of attr.names) attributeNames.add(name);
      totalAttributes += attr.total;
      originalAttributes += copiedLabel === roll.label ? attr.total : attributeRoll(copiedLabel)?.total ?? 0;
    }
    const res = elementalResistance(roll.label);
    const nativeSource = isNativeRoll(mod.source);
    if (res !== undefined) {
      totalRes += res;
      if (nativeSource) {
        native += res;
        copiedNative += elementalResistance(copiedLabel) ?? 0;
      }
    }
    const key = 'm-' + card.filters.length;
    const row: PriceFilter = { ...mod, label: roll.label, key };
    if (roll.label !== copiedLabel) {
      row.copiedLabel = copiedLabel;
      row.qualityPreview = mark;
    }
    // Collect before merging Trade IDs so each actual affix retains its roll
    // and tier. A hybrid can affect several totals, but only once per total.
    if (mod.source !== 'rune') {
      const keys = localProperties(roll.label);
      const totals = keys.map(k => properties.get('p-' + k));
      if (addedAttack !== undefined) totals.push(attack);
      if (attr) totals.push(attributes);
      if (res !== undefined) {
        totals.push(resistance);
        if (nativeSource) totals.push(nativeRes);
      }
      if (mod.tier) for (const total of totals) {
        if (!total || lastBlock.get(total.key) === block) continue;
        lastBlock.set(total.key, block);
        (total.propertyTiers ??= []).push({ tier: mod.tier, side: mod.side, affix: mod.affix,
          inferred: mod.inferred, label: roll.label });
      }
      if (match && keys.length && totals.every(Boolean) && mod.source !== 'implicit' && mod.source !== 'enchant') {
        row.secondary = true;
      }
    }
    if (poe2 && mod.affix?.toLowerCase() === 'of blood') row.bloodforged = true;
    if (poe2 && mod.source === 'rune') row.runeArt = card.gear ? runeArtForLine(roll.label, card.gear) : [];
    if (!match) {
      row.unavailable = 'No reliable trade match. This line is excluded from searches.';
    } else {
      const { id, value, bounds, inverted, option, step, direction } = match;
      row.value = value;
      row.direction = direction;
      row.step = step;
      row.bounds = bounds;
      if (poe2 && category === 'map.tablet' && row.source === 'implicit' &&
          value !== undefined && /# uses? remaining$/i.test(match.template)) {
        // Compare tablets with the same remaining uses, independent of roll tolerance.
        row.suggestion = { min: value, max: value };
        row.picked = row.basePick = true;
      }
      index?.attach(row, match, roll.label, mod.affix
        ? mods.filter(line => line.block === block).map(line => parseRoll(line.label).label) : undefined);
      if (scale && row.tierGroups) {
        row.tierGroups = row.tierGroups.map(g => ({ ...g,
          choices: g.choices.map(c => ({ ...c, min: scale(c.min, true), max: scale(c.max, true) })) }));
      }
      copiedRange(row, block);
      row.fixed = match.constant || /(?:additional (?:arrow|projectile)|\blevel of\b|\bmaximum .+ charges\b)/i.test(row.label) && !/chance/i.test(row.label);
      if (option == null && value != null) {
        const existing = matches.get(id);
        if (existing && existing.value !== undefined) {
          if (existing.copiedLabel || row.copiedLabel) {
            existing.copiedLabel = (existing.copiedLabel ?? existing.label) + ' + ' + copiedLabel;
            existing.qualityPreview = mark;
          }
          existing.label += ' + ' + roll.label;
          if (!row.secondary) existing.secondary = false;
          const prior = targets.get(existing.key);
          if (prior && 'id' in prior) {
            prior.origins ??= match.origins;
            if (row.source !== existing.source) prior.mixed = true;
          }
          const sign = prior && 'id' in prior && !!prior.inverted !== inverted ? -1 : 1;
          mergeTiers(existing, row, sign);
          if (row.bloodforged) existing.bloodforged = true;
          if (row.source === 'fractured' || existing.source === 'explicit') existing.source = row.source;
          if (prior && 'pair' in prior && prior.pair) {
            prior.pair = match.pair ? [prior.pair[0] + sign * match.pair[0], prior.pair[1] + sign * match.pair[1]] : undefined;
          }
          existing.value = Number((existing.value + sign * value).toFixed(3));
          // Keep the component tiers visible without ascribing a single
          // tier or roll range to the total.
          const part = ({ tier, inferred, affix, side }: PriceFilter) => ({ tier, inferred, affix, side });
          (existing.contributors ??= [part(existing)]).push(part(row));
          existing.bounds = existing.tier = existing.affix = existing.side = existing.rank = existing.inferred = undefined;
          existing.step = Math.min(existing.step ?? 1, step ?? 1);
          continue;
        }
        matches.set(id, row);
      }
      targets.set(key, { id, inverted, option, template: match.template, pair: match.pair, alternatives: match.alternatives, origins: match.origins });
    }
    card.filters.push(row);
  }
  // Keep guaranteed projectile thresholds intact, including totals formed
  // by two smaller contributions to the same modifier.
  if (poe2) for (const row of matches.values()) {
    if (row.value !== undefined && row.value >= 100 && /surpassing chance to fire an additional projectile/i.test(row.label)) {
      row.minimumSuggested = Math.floor(row.value / 100) * 100;
    }
  }
  if (attackTotal > 0) {
    attack.value = attackTotal;
    if (mark && copiedAttack !== attackTotal) {
      attack.original = copiedAttack;
      attack.qualityPreview = mark;
    }
    card.filters.splice(card.filters.findIndex(r => r.source !== 'property'), 0, attack);
    targets.set(attack.key, { id: poe2 ? attack.key : 'pseudo.pseudo_adds_elemental_damage_to_attacks',
      inverted: false, template: attack.label });
  }
  if (attributeNames.size >= 2 && totalAttributes > 0) {
    attributes.value = totalAttributes;
    if (mark && originalAttributes !== totalAttributes) {
      attributes.original = originalAttributes;
      attributes.qualityPreview = mark;
    }
    card.filters.splice(card.filters.findIndex(r => r.source !== 'property'), 0, attributes);
    targets.set(attributes.key, { id: poe2 ? 'pseudo.pseudo_total_attributes' : attributes.key,
      inverted: false, template: '# Total attributes' });
  }
  if (totalRes > 0) {
    resistance.value = totalRes;
    if (mark && originalRes !== totalRes) {
      resistance.original = originalRes;
      resistance.qualityPreview = mark;
    }
    const first = card.filters.findIndex(r => r.source !== 'property');
    card.filters.splice(first, 0, resistance);
    if (native > 0) {
      nativeRes.value = native;
      if (mark && copiedNative !== native) {
        nativeRes.original = copiedNative;
        nativeRes.qualityPreview = mark;
      }
      card.filters.splice(first + 1, 0, nativeRes);
      targets.set(nativeRes.key, { id: 'native-res', inverted: false, template: nativeRes.label });
    }
    targets.set(resistance.key, { id: 'pseudo.pseudo_total_elemental_resistance', inverted: false, template: '#% Total elemental resistance' });
  }
  // Keep all values for projections, comparisons and manual searches.
  // Decide visibility after projection, including newly added properties.
  for (const row of card.filters) {
    if (row.key === 'p-rune_sockets' || row.key === 'p-sockets') {
      const count = row.original ?? row.value ?? 0;
      row.hiddenSocketCount = !card.corrupted && count <= normalSockets(itemClass, poe2);
    }
    if (row.key === 'p-ilvl' && !unique) row.itemLevelRange = true;
    if (row.key === 'p-ilvl' || (row.key === 'p-quality' && (row.value ?? 0) < 21) ||
        (row.key === 'p-pdps' && !rolls?.physical) || (row.key === 'p-edps' && !rolls?.elemental)) {
      row.secondary = true;
    }
  }
  if (!unidentified && gear) {
    attachPropertyRolls(card, headerText, mods, index?.propertyFamilies ?? [], projection ? projection.before : undefined);
  }
  if (mark && catalyst) {
    const quality = properties.get('p-quality');
    if (quality) quality.label = 'Copied quality %';
    // Pool tier bounds are unqualified even if the copied jewellery already
    // has quality. Scale only fresh choices, never the projected current roll.
    for (const group of card.propertyRolls?.groups ?? []) {
      if (!group.keys.some(k => k.startsWith('total-')) || !group.choices.some(c => c.requiredLevel !== undefined)) continue;
      const apply = (label: string) => {
        if (!propertyKeys(label).some(key => key.startsWith('total-'))) return label;
        const scale = catalystScale({ ...catalyst, quality: 0 }, { label, source: 'explicit',
          side: group.side === 'S' ? 'Suffix' : 'Prefix' }, pool);
        return scale ? label.replace(/\d+(?:\.\d+)?/g, n => String(scale(Number(n), true))) : label;
      };
      group.choices = group.choices.map(c => ({ ...c, min: c.min.map(apply), max: c.max.map(apply) }));
    }
  }
  autoPick(card, rolls);
  suggestItemLevel(plan, parsed, index?.breakpoints ?? [], unmodifiable);
  if (card.pickCategory) {
    const choices = new Map<string, string>();
    // A physical weapon can lack elemental damage, and a Waystone can lack
    // pack size. Still let users set those rules for the next copy.
    for (const [property, { label, group }] of definitions) {
      if (property.startsWith('map_') || (damage && group === weapon && ['dps','pdps','edps','aps','crit'].includes(property))) {
        choices.set('p-' + property, label);
      }
    }
    for (const row of card.filters) if (canPickProperty(row)) choices.set(row.key, row.label);
    if (index?.options.some(option => /(?:Fire|Cold|Lightning) damage to Attacks$/i.test(option.label))) {
      choices.set(attack.key, attack.label);
    }
    if (index?.options.some(option => /to (?:Strength|Dexterity|Intelligence|all Attributes)\b/i.test(option.label))) {
      choices.set(attributes.key, attributes.label);
    }
    if (index?.options.some(option => /to (?:Fire|Cold|Lightning|all Elemental) Resistances?\b/i.test(option.label))) {
      choices.set(resistance.key, resistance.label);
      choices.set(nativeRes.key, nativeRes.label);
    }
    card.pickProperties = Array.from(choices, ([key, label]) => ({ key, label }));
  }
  return plan;
}
