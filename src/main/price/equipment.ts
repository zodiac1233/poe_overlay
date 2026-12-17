import type { OverlayVersion } from '../../types/overlayVersion.js';
import type { GearEdit, GearKind, PriceGear, PriceItem, PriceSettings, RuneArt, RuneChoice, RuneDefaults } from '../../shared/price.js';
import { parseRoll, priceCatalog } from './catalog.js';
import { projectStats } from '../../shared/priceStats.js';

const shields = new Set(['Shields', 'Crest Shields', 'Tower Shields', 'Targes', 'Bucklers']);
const armour = new Set(['Body Armours', 'Helmets', 'Gloves', 'Boots', 'Foci', ...shields]);
const twoHand = new Set(['Bows', 'Crossbows', 'Two Hand Swords', 'Two Hand Maces', 'Two Hand Axes',
  'Staves', 'Warstaves', 'Quarterstaves', 'Talismans', 'Traps']);
const weapons = new Set(['One Hand Axes', 'One Hand Maces', 'One Hand Swords', 'Thrusting One Hand Swords',
  'Claws', 'Daggers', 'Rune Daggers', 'Spears', 'Flails', 'Wands', 'Sceptres', ...twoHand]);
export function normalSockets(itemClass: string, poe2: boolean) {
  if (twoHand.has(itemClass) || itemClass === 'Body Armours') return poe2 ? 2 : 6;
  if (poe2) return weapons.has(itemClass) || armour.has(itemClass) ? 1 : 0;
  if (['Gloves', 'Boots', 'Helmets'].includes(itemClass)) return 4;
  return weapons.has(itemClass) || shields.has(itemClass) ? 3 : 0;
}

const specialSockets = new Map([
  ["Atziri's Splendour", 6], ["Runeseeker's Call", 5], ['Greymake', 4], ['Morior Invictus', 4],
  ['The Bringer of Rain', 4], ["Serle's Grit", 3], ["Mahuxotl's Machination", 2], ['Darkness Enthroned', 2],
  ['Kalguuran Forgehammer', 3], ['Runeforged Kalguuran Forgehammer', 3],
  ['Runic Shortsword', 2], ['Kalguuran Shortsword', 2]
]);
const socketAs = new Map([
  ['The Bringer of Rain', 'Body Armours'], ['Darkness Enthroned', 'Body Armours'],
  ['Grasping Ring', 'Gloves'], ['Corona Amulet', 'Helmets'], ['Stalking Belt', 'Boots']
]);
const jewelOnly = new Set(['Tabula Rasa', "Safrin's Resolve", "Eshtera's Path", "Zaida's Longevity"]);

function scopes(kind: GearKind, itemClass: string) {
  const names = [itemClass];
  if (kind === 'armour') {
    if (shields.has(itemClass)) names.push('Shields', itemClass === 'Bucklers' ? 'Parrying Shields' : 'Other Shields');
    names.push('Armour');
  } else {
    if (itemClass.endsWith(' Swords')) names.push('Sword');
    if (['Bows', 'Crossbows', 'Spears'].includes(itemClass)) names.push('Crossbow, Bow or Spear');
    if (['Quarterstaves', 'Spears'].includes(itemClass)) names.push('Quarterstaff or Spear');
    if (['Quarterstaves', 'One Hand Maces'].includes(itemClass)) names.push('One Hand Mace or Quarterstaff');
    if (['Talismans', 'One Hand Maces', 'Two Hand Maces'].includes(itemClass)) names.push('One Hand Mace, Two Hand Mace or Talisman');
    if (kind === 'caster') {
      names.push('Caster Weapon');
      if (itemClass !== 'Sceptres') names.push('Wand or Staff');
    } else names.push('Martial Weapon');
    if (itemClass !== 'Sceptres') names.push('Martial Weapon, Wand or Staff');
    names.push('Weapon');
  }
  return [...names, 'All Equipment'];
}

const priority = ['Greater Iron Rune', 'Perfect Iron Rune', 'Iron Rune', 'Lesser Iron Rune',
  'Greater Tempered Rune', 'Greater Storm Rune', 'Greater Desert Rune', 'Greater Glacial Rune',
  'Greater Ward Rune', 'Perfect Ward Rune', 'Soul Core of Quipolatl'];
const order = (name: string) => priority.includes(name) ? priority.indexOf(name) : 100;
type Augment = RuneChoice & { parts?: string[] };
const choicesByClass = new Map<string, Augment[]>();

export function runeChoices(kind: GearKind, itemClass: string) {
  const key = kind + '/' + itemClass;
  const cached = choicesByClass.get(key);
  if (cached) return cached;
  const types = scopes(kind, itemClass);
  const choices: Augment[] = [];
  const catalog = priceCatalog('poe2');
  const scope = { itemClass, category: kind === 'armour' ? 'armour.' : 'weapon.', base: '', name: '', unique: false };
  for (const { name, lines, imageLocal } of catalog.augments) {
    // Omit transformations, socket-bound and conditional item editors. They
    // are not a reversible change to the local properties of this item.
    if (lines.includes('Socket-bound') || name === 'Masterwork Rune' || name === "Aldur's Legacy") continue;
    for (const type of types) {
      const line = lines.find(l => l.startsWith(type + ': '));
      if (!line) continue;
      const effect = line.slice(type.length + 2).replace(/, display additional socketable mods for idols \[1\]$/, '')
        .replace('companions gain onslaught when you parry [1]', 'Companions gain Onslaught when you Parry');
      if (/\[\d+\]|destroys .*socket|additional (?:augment )?sockets?|replaces? .*sockets?/i.test(effect)) break;
      const limit = lines.find(l => l.startsWith('Limited to: 1'));
      // The augment catalogue joins several independent stats with commas.
      // Only split when every part maps to a separate rune filter. Keep
      // single stats such as "Armour, Evasion and Energy Shield" intact.
      const pieces = effect.split(', ');
      const parts = pieces.length > 1 && !catalog.resolve(parseRoll(effect), 'rune', scope) &&
        pieces.every(line => catalog.resolve(parseRoll(line), 'rune', scope)) ? pieces : undefined;
      choices.push({ name, imageLocal, effect, parts, limit: limit?.slice('Limited to: 1'.length).trim() || (limit ? name : undefined) });
      break;
    }
  }
  choices.sort((a, b) => order(a.name) - order(b.name) || a.name.localeCompare(b.name));
  choicesByClass.set(key, choices);
  return choices;
}

export function defaultRuneChoices() {
  const forKind = (kind: GearKind) => runeChoices(kind, '').filter(v => !v.limit && /\bRune\b/.test(v.name)).map(v => v.name);
  return { weapon: forKind('weapon'), armour: forKind('armour'), caster: forKind('caster') };
}

export function validDefaults(runes?: RuneDefaults) {
  const out: RuneDefaults = {};
  if (runes) {
    const available = defaultRuneChoices();
    for (const kind of ['weapon', 'armour', 'caster'] as const) {
      const name = runes[kind];
      if (name && available[kind].includes(name)) out[kind] = name;
    }
  }
  return out;
}

const numeric = /[+-]?\d+(?:\.\d+)?/g;
const normalize = (s: string) => s.toLowerCase().replace('an additional arrow', '1 additional arrows').trim();
// "+3 per 10" twice is "+6 per 10". The divisor identifies the stat.
const signature = (s: string) => normalize(s).replace(/^.*?(?=\bper \d|$)/, main => main.replace(numeric, '#'));
const numbers = (s: string) => normalize(s).split(/\bper \d/, 1)[0].match(numeric)?.map(Number) ?? [];

// Copied lines are totals. Prefer equal contributions, but allow a mix
// (e.g. 16% + 18%). Never infer a free socket from an unknown effect.
function identify(line: string, choices: RuneChoice[], count: number) {
  if (!count) return;
  const values = numbers(line);
  const key = signature(line);
  const matches = choices.filter(c => signature(c.effect) === key)
    .map(c => ({ name: c.name, limit: c.limit, nums: numbers(c.effect) })).filter(c => c.nums.length && c.nums[0] > 0);
  if (matches.length < 1 || !values.length || values[0] <= 0) {
    const exact = choices.filter(c => normalize(c.effect) === normalize(line));
    return exact.length ? exact.map(c => [c.name]) : undefined;
  }
  const candidates: string[][] = [];
  function find(start: number, rest: number[], names: string[]) {
    if (rest.every(n => Math.abs(n) < 0.00001)) { candidates.push(names); return; }
    if (names.length >= count || candidates.length > 20 || rest[0] <= 0) return;
    for (let i = start; i < matches.length; i++) {
      if (matches[i].nums[0] <= rest[0] + 0.00001) {
        find(matches[i].limit ? i + 1 : i, rest.map((n, j) => n - matches[i].nums[j]), [...names, matches[i].name]);
      }
    }
  }
  find(0, values, []);
  if (!candidates.length || candidates.length > 20) return;
  return candidates.sort((a, b) => a.length - b.length || new Set(a).size - new Set(b).size);
}

function withRolls(text: string, values: number[]) {
  let i = 0;
  return text.replace(numeric, initial => {
    if (i >= values.length) return initial;
    const n = Number(values[i++].toFixed(3));
    return (initial.startsWith('+') && n > 0 ? '+' : '') + n;
  });
}

function combineEffects(names: string[], byName: Map<string, Augment>, scale: (name: string) => number) {
  const groups = new Map<string, { text: string; values: number[] }>();
  for (const name of names) {
    const entry = byName.get(name);
    if (!entry) continue;
    for (const text of entry.parts ?? [entry.effect]) {
      const key = signature(text);
      const values = numbers(text).map(v => v * scale(name));
      const group = groups.get(key);
      if (group) values.forEach((v, i) => { group.values[i] += v; });
      else groups.set(key, { text, values });
    }
  }
  return [...groups.values()].map(({ text, values }) => withRolls(text, values));
}

// A unique companion line can identify a two-effect augment even when its
// second bonus is combined with another rune's. The remainder must still
// resolve to valid effects within the remaining socket budget.
function takeCompound(remaining: string[], parts: string[], choices: Augment[]) {
  if (parts.every(line => remaining.includes(line))) {
    for (const line of parts) remaining.splice(remaining.indexOf(line), 1);
    return true;
  }
  if (parts.length !== 2) return false;
  const anchor = parts.findIndex(line => remaining.includes(line));
  if (anchor === -1) return false;
  const key = signature(parts[anchor]);
  if (choices.filter(c => (c.parts ?? [c.effect]).some(l => signature(l) === key)).length !== 1) return false;
  const shared = parts[1 - anchor];
  const other = remaining.findIndex(l => signature(l) === signature(shared));
  if (other === -1) return false;
  const contribution = numbers(shared);
  const rest = numbers(remaining[other]).map((v, i) => v - contribution[i]);
  if (!rest.length || !rest.every(n => n > 0)) return false;
  remaining[other] = withRolls(remaining[other], rest);
  remaining.splice(remaining.indexOf(parts[anchor]), 1);
  return true;
}

function identifyRunes(copied: string[], choices: Augment[], sockets: number, otherLines: string[]) {
  const changedEffect = otherLines.some(l => /effect of (?:socketed |.* )?(?:runes|augment items|soul cores)/i.test(l));
  const compound = choices.filter(c => c.parts);
  const runeLines = copied.flatMap(line => compound.find(c => c.effect === line)?.parts ?? [line]);
  const names: string[] = [];
  const uncertain: boolean[] = [];
  // Multiple bonuses from one rune still occupy exactly one slot, even
  // when the clipboard orders them differently from the item catalogue.
  const limit = new Map(choices.map(c => [c.name, c.limit]));
  const limits = (group: string[]) => group.map(n => limit.get(n)).filter(Boolean);
  const remaining = runeLines.slice();
  for (const { name, parts } of compound) {
    if (changedEffect || names.length === sockets) break;
    if (parts && takeCompound(remaining, parts, choices)) names.push(name);
  }
  if (remaining.length) {
    // A single line can describe one strong rune or two smaller ones. Reserve
    // the minimum slots needed for every other line before deciding. If the
    // spare capacity still allows either interpretation, keep the copy locked.
    const available = sockets - names.length;
    const groups = !changedEffect && remaining.length <= available
      ? remaining.map(line => identify(line, choices, available - remaining.length + 1)) : [];
    // A required augment on one line can disambiguate a different
    // line. Never infer two copies of a shared one-per-item limit.
    const reserved = limits(names);
    for (const [index, group] of groups.entries()) {
      if (!group) continue;
      const taken = new Set(reserved);
      groups.forEach((other, j) => {
        if (j !== index && other?.length === 1) limits(other[0]).forEach(l => taken.add(l));
      });
      const legal = group.filter(option => {
        const used = limits(option);
        return new Set(used).size === used.length && !used.some(l => taken.has(l));
      }).sort((a, b) => a.length - b.length || new Set(a).size - new Set(b).size || limits(a).length - limits(b).length);
      groups[index] = legal.length ? legal : undefined;
    }
    const free = available - groups.reduce((n, group) => n + (group?.[0].length ?? 0), 0);
    if (groups.length && free >= 0 && groups.every(group => group && group.every(candidate =>
      candidate.length === group[0].length || candidate.length > group[0].length + free))) {
      for (const group of groups) {
        const best = group![0];
        // Equal socket counts can still leave the tier unknown. For example,
        // 36% is either two Greater Iron or one Iron and one Perfect Iron.
        if (group!.some(g => g.length === best.length && g !== best)) {
          for (let i = 0; i < best.length; i++) uncertain[names.length + i] = true;
        }
        names.push(...best);
      }
    } else {
      names.length = 0;
    }
  }
  const used = limits(names);
  if (new Set(used).size !== used.length) names.length = 0;
  const unknown = runeLines.length > 0 && !names.length;
  return { names, unknown, runeLines, uncertain };
}

// A single socket can supply several lines, and one line can combine several
// sockets. Match effects, never the order they appear in the tooltip.
export function runeArtForLine(line: string, gear: Pick<PriceGear, 'runes' | 'choices' | 'uncertain'>): RuneArt[] {
  const key = signature(line);
  const icons: RuneArt[] = [];
  for (const [i, name] of gear.runes.entries()) {
    if (!name) continue;
    const choice: Augment | undefined = gear.choices.find(c => c.name === name);
    if (!choice || (signature(choice.effect) !== key && !choice.parts?.some(p => signature(p) === key))) continue;
    if (gear.uncertain?.[i]) return [];
    icons.push({ name, imageLocal: choice.imageLocal });
  }
  return icons;
}

function kindFor(slot: string): GearKind {
  return armour.has(slot) ? 'armour' : ['Wands', 'Staves', 'Sceptres'].includes(slot) ? 'caster' : 'weapon';
}

export function listingRuneArt(base: string, title: string, sockets: number, socketed: string[][],
    lines: string[], otherLines: string[]): RuneArt[][] {
  const catalog = priceCatalog('poe2');
  const slot = socketAs.get(title) || socketAs.get(base) ||
    Object.keys(catalog.names).find(cls => catalog.names[cls].includes(base))?.replace(/_/g, ' ');
  const choices = slot ? runeChoices(kindFor(slot), slot) : [];
  if (socketed.length) {
    // Only trust the names that match a bundled augment. The remote item's
    // icon URL never goes to Chromium, even for a previously unseen rune.
    const named = socketed.flatMap(labels => {
      const entry = catalog.augments.find(r => labels.includes(r.name));
      return entry ? [entry] : [];
    });
    if (named.length !== socketed.length) return [];
    const runes = named.map(r => r.name);
    if (new Set(runes).size === 1) {
      const icons = named.map(({ name, imageLocal }) => ({ name, imageLocal }));
      return lines.map(() => icons);
    }
    // Include even socket-bound augments omitted by the preview editor.
    const sources = named.map(r => choices.find(c => c.name === r.name) ?? {
      ...r, effect: '', parts: r.lines.filter(l => l.includes(': ') && !l.startsWith('Limited to:')).flatMap(l => {
        const effect = l.replace(/^[^:]+: /, '');
        const parts = effect.split(', ');
        return parts.length > 1 && parts.every(p => lines.some(line => signature(line) === signature(p)))
          ? [effect, ...parts] : [effect];
      })
    });
    return lines.map(line => runeArtForLine(line, { runes, choices: sources }));
  }
  if (!slot || !sockets || sockets > 8 || !choices.length) return [];
  const { names, uncertain } = identifyRunes(lines, choices, sockets, otherLines);
  return lines.map(line => runeArtForLine(line, { runes: names, choices, uncertain }));
}

export function previewEquipment(card: PriceItem, game: OverlayVersion, header: string,
    mods: { source: string; label: string }[], prefs?: PriceSettings, edit?: GearEdit) {
  const { itemClass, corrupted, sanctified, mirrored, unidentified } = card;
  const poe2 = game === 'poe2';
  const unique = card.rarity === 'Unique' || card.rarity === 'Relic' ? card.name : '';
  const slot = poe2 && (socketAs.get(unique) || socketAs.get(card.base)) || itemClass;
  const isArmour = armour.has(slot);
  if (!isArmour && !weapons.has(itemClass)) return;
  const kind = poe2 ? kindFor(slot) : isArmour ? 'armour' : 'weapon';
  const fixed = corrupted || sanctified || mirrored;
  const clean = mods.map(m => ({ source: m.source, label: parseRoll(m.label).label }));
  const quality = card.filters.find(row => row.key === 'p-quality')?.value ?? 0;
  const canImprove = slot === itemClass && !fixed && !unidentified && quality < 20 && !/^Quality \(/mi.test(header)
    && !clean.some(m => /(?:quality .*instead|quality (?:does not|cannot)|cannot (?:have|gain|be modified by) quality|maximum quality is (?:[01]?\d)%|per \d+% quality|no (?:physical damage|quality))/i.test(m.label))
    && card.filters.some(f => ['p-ar', 'p-ev', 'p-es', 'p-pdps', 'p-ward'].includes(f.key));
  if (!poe2 && !canImprove) return;
  const tokens = header.match(/^Sockets:[ \t]*([SJG \t]*)$/mi)?.[1]?.toUpperCase() ?? '';
  const sockets = poe2 ? tokens.split('S').length - 1 : 0;
  const other = tokens.replace(/[\sS]/g, '').length;
  const override = clean.map(m => /^Has (\d+) (?:Augment )?Sockets?\b/i.exec(m.label)).find(Boolean);
  const extra = clean.reduce((count, m) => count + Number(/^\+(\d+) to maximum (?:Augment )?Sockets?$/i.exec(m.label)?.[1] ?? 0), 0);
  const maximum = Number(override?.[1]) || specialSockets.get(unique) || specialSockets.get(card.base) ||
    Math.max(1, normalSockets(itemClass, true)) + extra;
  const fixedSockets = fixed || other > 0 || unidentified || jewelOnly.has(unique) ||
    clean.some(m => /cannot have .*sockets|no augment sockets|^Has \d+ Jewel Sockets?/i.test(m.label));
  const capacity = poe2 ? Math.min(8, Math.max(sockets, fixedSockets ? 0 : maximum)) : 0;
  if (sockets > capacity) return;
  let choices = poe2 && capacity ? runeChoices(kind, slot) : [];
  const coresOnly = unique === "Atziri's Splendour" || clean.some(m => /^Only Soul Cores can be Socketed/i.test(m.label));
  const runesOnly = unique === "Runeseeker's Call" || clean.some(m => /^Only Runes can be Socketed/i.test(m.label));
  if (coresOnly) choices = choices.filter(c => /\bSoul Core\b/i.test(c.name));
  if (runesOnly) choices = choices.filter(c => /\bRune\b/i.test(c.name));
  const byName = new Map(choices.map(c => [c.name, c]));
  const copied = clean.filter(m => m.source === 'rune').map(m => m.label);
  const otherLines = clean.filter(m => m.source !== 'rune').map(m => m.label);
  const notes: string[] = [];
  if (slot !== itemClass) notes.push('Uses ' + (slot === 'Body Armours' ? 'body armour' : slot.toLowerCase()) + ' effects.');
  if (runesOnly) notes.push('Only runes can be socketed.');
  if (coresOnly) notes.push('Soul Cores only. Preview covers the base equipment type.');
  if (poe2 && unidentified) notes.push('Identify this item before changing augments.');
  const { names, unknown, runeLines, uncertain } = identifyRunes(copied, choices, sockets, otherLines);
  if (unknown) {
    notes.push('Copied effects kept. The occupied slots cannot be identified reliably.');
    for (let i = 0; i < sockets; i++) names.push('Copied augment');
  } else if (!uncertain.length && names.length > runeLines.length) {
    notes.push('Rune names are inferred from combined bonuses.');
  }
  if (poe2 && fixed) notes.push('Only existing augment sockets can be used.');
  if (other) notes.push('Jewel and gem sockets are excluded.');
  const locked = Array.from({ length: capacity }, (_, i) => unidentified || (unknown && (!sockets || i < sockets)));
  while (names.length < capacity) names.push('');
  const normal = itemClass !== 'Sceptres' && prefs?.defaults?.[kind];
  const runes = names.map((old, i) => {
    if (locked[i]) return old;
    if (!edit) return old || (normal && byName.has(normal) && !byName.get(normal)?.limit ? normal : '');
    const name = edit.runes?.[i];
    if (name && !byName.has(name)) throw Error('Choose a rune for this item.');
    // An occupied slot can only be overwritten. Empty is not a removal operation.
    return name || old;
  });
  const limits = new Set<string>();
  for (const name of runes) {
    const limit = byName.get(name)?.limit;
    if (!limit) continue;
    if (limits.has(limit)) throw Error('Choose only one ' + limit + '.');
    limits.add(limit);
  }
  const gear: PriceGear = { kind, sockets, capacity, quality, canImprove, choices, locked, original: names, runes, notes };
  if (uncertain.length) {
    gear.uncertain = runes.map((r, i) => !!uncertain[i] && names[i] === r);
    if (gear.uncertain.some(Boolean)) notes.push('Several augments give this bonus. Outlined sockets show an estimate.');
  }
  card.gear = gear;
  const changed = runes.some((n, i) => n !== names[i]);
  const split = copied.length !== runeLines.length;
  if (!changed && !canImprove && !split) return;
  const scale = (name: string) => otherLines.reduce((v, l) => {
    const m = l.match(/^(\d+)% increased effect of Socketed (Runes|Augment Items|Soul Cores)$/i);
    if (!m || (/^Runes$/i.test(m[2]) && !/\bRune\b/.test(name)) ||
        (/^Soul Cores$/i.test(m[2]) && !/\bSoul Core\b/.test(name))) return v;
    return v + Number(m[1]) / 100;
  }, 1);
  const effects = !changed ? runeLines : [...(unknown ? runeLines : []), ...combineEffects(runes, byName, scale)];
  const next = projectStats(card, header, otherLines, runeLines, effects);
  if (changed) {
    if (names.some((n, i) => n && n !== runes[i])) notes.push('Replaces an existing augment in this preview.');
    const count = Math.max(sockets, runes.reduce((max, n, i) => n ? i + 1 : max, 0));
    if (count > sockets) notes.push('Assumes ' + (count - sockets) + ' additional socket' + (count - sockets > 1 ? 's' : '') + '.');
    next.rune_sockets = count;
  }
  // Isolate the quality contribution even when runes change at the same time.
  const unpolished = canImprove && changed ? projectStats(card, header, otherLines, runeLines, effects, false) : undefined;
  const qualityPreview = canImprove ? {
    image: (poe2 ? '' : 'poe1/') + 'currency/' + (isArmour ? 'armourers_scrap' : 'blacksmiths_whetstone') + '.webp',
    title: '20% quality preview · copied at ' + quality + '%'
  } : undefined;
  return { next, unpolished, qualityPreview, before: runeLines, effects: changed || split ? effects : undefined };
}
