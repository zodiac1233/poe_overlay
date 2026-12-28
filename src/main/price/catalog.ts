import { elementalResistance } from '../../shared/priceStats.js';
import { lowerIsBetter } from './lowerIsBetter.js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { brotliDecompressSync } from 'node:zlib';
import type { OverlayVersion } from '../../types/overlayVersion.js';
import type { ModSource, Range, RuneArt } from '../../shared/price.js';

type Matcher = [template: string, sign: 1 | -1, constant: number | null];
type Entry = [ids: Partial<Record<ModSource | 'sanctum', string>>, better: 1 | -1 | 0, inverted: boolean,
  option: boolean, scope: string | null, local: boolean, matchers: Matcher[]];
type Translation = { entry: Entry; matcher: Matcher; tokens: string[] };
export interface StatMatch {
  id: string;
  alternatives?: string[];
  origins?: string[];
  template: string;
  pair?: [number, number];
  value?: number;
  direction: 1 | -1 | 0;
  step?: number;
  // The line has no number of its own, so a tolerance would be meaningless.
  constant?: boolean;
  bounds?: Range;
  inverted: boolean;
  option?: number;
  // Persisted auto-pick rules identify the original affix family.
  ruleId?: string;
}

// Only trusted local templates are indexed. The signature groups identical
// wording, but numeric constants still have to agree before selecting a stat.
const token = /#|[+-]?\d+(?:\.\d+)?/g;
function casedSignature(s: string) {
  return s.replace(/[‘’]/g, "'").replace(/\s+/g, ' ')
    // A few templates spell out the sign ("+# to Limit"). Rolls include theirs.
    .replace(/(?<![\w#])[+-]#/g, '#').replace(token, '#').trim();
}
export function signature(s: string) {
  return casedSignature(s).toLowerCase();
}
function average(values: number[]): number {
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

export function parseRoll(text: string) {
  const ranges = new Map<number, [number, number]>();
  let index = 0;
  const label = text.replace(/\s+[—–-] Unscalable Value$/i, '')
    // The advanced copy marks variable words, too. Keep the actual skill
    // or conqueror. Never strip ordinary parenthesized parts of a modifier.
    .replace(/\(\.\.\.\)/g, '')
    .replace(/(\bto Level of all [A-Za-z '-]+)\(Fireball-Mana-Infused Staff\)(?= Gems?$)/gim, '$1')
    .replace(/^(Commissioned .+ coins to commemorate \w+)\(Cadiro-Victario\)$/gim, '$1')
    .replace(/([+-]?\d+(?:\.\d+)?)(?:\(([+-]?\d+(?:\.\d+)?)(?:-([+-]?\d+(?:\.\d+)?))?\))?/g,
      (_, current: string, lo?: string, hi?: string) => {
        if (lo !== undefined) ranges.set(index, [Number(lo), Number(hi ?? lo)]);
        index++;
        return current;
      });
  return { label, ranges, tokens: label.match(token) ?? [] };
}

type Scope = { category?: string; itemClass: string; name: string; base: string; unique: boolean };
function matchesScope(scope: string, { category = '', itemClass, name, base, unique }: Scope) {
  switch (scope) {
    case 'ARMOUR': return category.startsWith('armour.') && category !== 'armour.quiver';
    case 'WEAPON': return category.startsWith('weapon.');
    // PoE 2 has a category for each shield family, all sharing these stats.
    case 'BLOCK': return /^armour\.(?:\w*shield|targe|buckler)?$/.test(category);
    case 'Shield': return /^armour\.(?:\w*shield|targe)$/.test(category);
    case 'HEIST_EQUIPMENT': return category.startsWith('heistequipment.');
    case 'Sanctum Relic': return category === 'sanctum.relic';
    case 'TowerAugment': return category === 'map.tablet';
    case 'Flask': return category === 'flask';
    case 'Unique': return unique;
    default: return scope === base || scope === name || itemClass === scope || itemClass === scope + 's';
  }
}

// These describe how an affix was obtained, not a requirement on a seller.
// Implicits, enchants and socket effects occupy different slots and stay distinct.
const affixOrigins = new Set<string>(['fractured', 'crafted', 'desecrated', 'mutated', 'veiled', 'imbued', 'bloodforged', 'bloodmark', 'cow']);

export function listingStatId(id: string) {
  const dot = id.indexOf('.');
  return dot > 0 && affixOrigins.has(id.slice(0, dot).toLowerCase()) ? 'explicit' + id.slice(dot) : id;
}

class PriceCatalog {
  readonly augments: (RuneArt & { lines: string[] })[];
  readonly names: Record<string, string[]>;
  readonly byText = new Map<string, Translation[]>();
  readonly multiline = new Map<string, Set<number>>();
  constructor(private game: OverlayVersion) {
    const root = __dirname.includes('app.asar') ? process.resourcesPath : join(__dirname, '../../../resources');
    const input: { rows: Entry[]; names: Record<string, string[]>; augments?: PriceCatalog['augments'] } =
      JSON.parse(brotliDecompressSync(readFileSync(join(root, 'price', game + '.json.br'))).toString());
    this.names = input.names;
    if (game === 'poe2') {
      // A clipboard shield can come from any of these catalogue groups.
      this.names.Shields = [...new Set(['Shields', 'Targes', 'Tower_Shields', 'Crest_Shields']
        .flatMap(key => input.names[key] ?? []))];
    }
    this.augments = input.augments ?? [];
    for (const entry of input.rows) {
      // PoE 2 words global and local stats alike. The source data leaves the
      // weapon crit chance unscoped and allows shield block on any armour.
      if (entry[5] && entry[0].explicit === 'explicit.stat_2375316951') entry[4] = 'WEAPON';
      if (entry[5] && entry[0].explicit === 'explicit.stat_2481353198') entry[4] = 'BLOCK';
      if (entry[1] === 1 && !entry[2] && lowerIsBetter.has(Number(Object.values(entry[0])[0]?.match(/stat_(\d+)/)?.[1]))) entry[1] = -1;
      for (const matcher of entry[6]) {
        const key = signature(matcher[0]);
        const lines = matcher[0].split('\n');
        if (lines.length > 1) {
          const head = signature(lines[0]);
          const lengths = this.multiline.get(head) ?? new Set<number>();
          lengths.add(lines.length);
          this.multiline.set(head, lengths);
        }
        const pool = this.byText.get(key) ?? [];
        pool.push({ entry, matcher, tokens: matcher[0].match(token) ?? [] });
        this.byText.set(key, pool);
      }
    }
    // Some stats only list their "increased" wording. A roll can be reduced.
    for (const [key, pool] of [...this.byText]) {
      if (!key.includes('#% increased ')) continue;
      const reduced = key.replace('#% increased ', '#% reduced ');
      if (this.byText.has(reduced)) continue;
      this.byText.set(reduced, pool.flatMap(({ entry, matcher: [text, sign, constant], tokens }) =>
        /#% increased /i.test(text) ? [{ entry, tokens,
          matcher: [text.replace(/#% increased /i, '#% reduced '), sign === 1 ? -1 : 1, constant] as Matcher }] : []));
    }
  }

  // Magic items have only one name line. Prefer the longest complete base in
  // the supplied class, so a prefix like "Crackling" cannot enter the search.
  baseFor(itemClass: string, fullName: string) {
    const key = itemClass.replace(/ /g, '_').replace(/Handed_/g, 'Hand_');
    const full = ' ' + fullName.toLowerCase() + ' ';
    const candidates = Object.hasOwn(this.names, key) ? this.names[key] : Object.values(this.names).flat();
    let best = '';
    for (const base of candidates) {
      if (base.length > best.length && full.includes(' ' + base.toLowerCase() + ' ')) best = base;
    }
    return best;
  }

  // Use the same templates and factors as the clipboard and listing totals.
  // Some combined resistances have no implicit ID in the Trade catalog.
  private resistanceWeights = new Map<string, number>();
  get resistanceFilters() {
    if (!this.resistanceWeights.size) {
      for (const [key, entries] of this.byText) {
        if (!key.startsWith('#% to ')) continue;
        const weight = elementalResistance(key.replace('#', '1'));
        if (!weight) continue;
        for (const { entry: [ids] } of entries) {
          // PoE 2's explicit ID covers every affix. PoE 1 lists these apart.
          const apart = this.game === 'poe1' ? [ids.fractured, ids.crafted] : [];
          for (const id of [ids.explicit, ids.implicit, ...apart]) if (id) this.resistanceWeights.set(id, weight);
        }
      }
    }
    return Array.from(this.resistanceWeights, ([id, weight]) => ({ id, value: { weight } }));
  }

  // PoE 2 indexes fractured and desecrated rolls as explicit too.
  // Include each origin once even if the catalog has alternate wording.
  get elementalAttackFilters() {
    const stats = new Set<string>();
    for (const element of ['fire', 'cold', 'lightning']) {
      const key = 'adds # to # ' + element + ' damage to attacks';
      for (const { entry: [ids] } of this.byText.get(key) ?? []) {
        for (const id of [ids.explicit, ids.implicit, ids.rune]) if (id) stats.add(id);
      }
    }
    return Array.from(stats, id => ({ id, value: { weight: 1 } }));
  }

  continuationSizes(label: string) {
    const sizes = this.multiline.get(signature(label));
    return sizes ? Array.from(sizes).sort((a, b) => b - a) : [];
  }

  resolve(roll: ReturnType<typeof parseRoll>, source: ModSource, item: Scope): StatMatch | undefined {
    const origin = source;
    if (affixOrigins.has(source)) source = 'explicit';
    let key = signature(roll.label);
    // Older English copies used the long form for this local item affix.
    if (this.game === 'poe1' && key === '#% increased rarity of items found') key = '#% to item rarity';
    const translations = this.byText.get(key) ?? [];
    const matches: Array<StatMatch & { score: number }> = [];
    for (const { entry, matcher, tokens } of translations) {
      const [ids, direction, inverted, usesOption, scope, local] = entry;
      const [, sign, constant] = matcher;
      // The Shield discriminator resolves two *explicit* mana-on-kill stats.
      // Only the first has a rune ID, used by Zalatl on martial weapons.
      const zalatl = source === 'rune' && this.game === 'poe2' && scope === 'Shield'
        && key === 'recover #% of maximum mana on kill' && item.category?.startsWith('weapon.');
      // Gloves take a block rune, which Trade only lists under the shield stat.
      const blockRune = source === 'rune' && scope === 'BLOCK' && item.category?.startsWith('armour.');
      if (scope && !zalatl && !blockRune && !matchesScope(scope, item)) continue;
      if (tokens.length !== roll.tokens.length || tokens.some((t, i) => t !== '#' && t !== roll.tokens[i])) continue;
      const relic = this.game === 'poe2' && item.category === 'sanctum.relic' && source === 'explicit';
      const id = relic ? ids.sanctum ?? ids.explicit : ids[source];
      if (!id || (usesOption && constant == null)) continue;
      const indices = tokens.flatMap((t, i) => t === '#' ? [i] : []);
      // Flat damage uses the midpoint. Some single effects repeat the same
      // roll across lines. Do not average unrelated values into one stat.
      // "-# seconds" already states the sign, so the number itself is positive.
      const minus = indices.length === 1 && /(?<![\w#])-#/.test(matcher[0]);
      if (minus && !roll.tokens[indices[0]].startsWith('-')) continue;
      const values = indices.map(i => minus ? -Number(roll.tokens[i]) : Number(roll.tokens[i]));
      const pair = indices.length === 2 && /#%? (?:to|-) #%?/i.test(matcher[0]);
      const multiline = matcher[0].includes('\n');
      if (indices.length > 1 && !pair && !multiline) continue;
      // Distinct multiline rolls have one Trade ID but no verified scalar.
      // Allow presence checks without inventing a threshold.
      const presence = multiline && !pair && values.some(v => v !== values[0]);
      const value = presence ? undefined : values.length ? average(values) : (usesOption ? undefined : constant ?? undefined);
      if (value !== undefined && !Number.isFinite(value)) continue;
      let bounds: Range | undefined;
      if (!presence && indices.length && indices.every(i => roll.ranges.has(i))) {
        const limits = indices.map(i => roll.ranges.get(i)!.map(n => minus ? -n : n));
        bounds = { min: average(limits.map(pair => Math.min(...pair))), max: average(limits.map(pair => Math.max(...pair))) };
      }
      const step = indices.some(i => (roll.tokens[i].split('.')[1]?.length ?? 0) > 1) ? 0.01 :
        indices.some(i => roll.tokens[i].includes('.')) || (value != null && !Number.isInteger(value)) ? 0.1 : 1;
      const isEquipment = item.category?.startsWith('weapon.') || item.category?.startsWith('armour.');
      // Weapons have no Runic Ward of their own, but either stat may be listed.
      const either = item.category?.startsWith('weapon.') && key === '# to maximum runic ward';
      const score = (relic && ids.sanctum ? 32 : 0) + (scope ? 16 : 0) + (either || local === !!isEquipment ? 2 : 0)
        + (indices.length === 0 ? 1 : 0);
      // Keep "reduced 7%" as 7 with an editable maximum. Trade may store
      // that as -7 increased, or invert the sign again in its own index.
      const negate = sign === -1 && indices.length > 0;
      // A negative constant is the opposite of the stat, e.g. one fewer Curse.
      const flag = indices.length === 0 && !usesOption;
      matches.push({ id, constant: flag, direction: flag && (value ?? 0) < 0 ? 0 : negate && direction ? (direction === 1 ? -1 : 1) : direction,
        inverted: inverted !== negate, value, step, bounds, score, template: matcher[0],
        pair: pair ? [values[0], values[1]] : undefined,
        origins: this.game === 'poe1' && source === 'explicit' && origin !== source && !usesOption ?
          [ids.fractured, ids.crafted].filter((other): other is string => !!other && other !== id) : undefined,
        option: usesOption ? constant! : undefined, ruleId: ids[origin] });
    }
    matches.sort((a, b) => b.score - a.score);
    let best = matches[0];
    if (!best) return;
    let ties = matches.filter(m => m.score === best.score && (m.id !== best.id || m.option !== best.option));
    if (ties.length) {
      // Capital letters are the only difference between a few PoE 1 stats.
      const written = casedSignature(roll.label);
      const exact = [best, ...ties].filter(m => casedSignature(m.template) === written);
      if (exact.length) [best, ...ties] = exact;
      ties = ties.filter(m => m.id !== best.id || m.option !== best.option);
    }
    if (ties.length) {
      // Trade lists some lines under several IDs, such as both PoE1 block
      // hashes. Accept any of them with the same bounds. Leave stats that
      // read the number differently unresolved.
      const options = this.game === 'poe2';
      if (ties.some(m => casedSignature(m.template) !== casedSignature(best.template) || m.value !== best.value
          || m.direction !== best.direction || m.inverted !== best.inverted
          || (!options && (m.option !== undefined || best.option !== undefined)))) return;
      best.alternatives = [...new Set(ties.map(m => m.option === undefined ? m.id : m.id + '|' + m.option))];
      const origins = [best, ...ties].flatMap(m => m.origins ?? []);
      if (origins.length) best.origins = [...new Set(origins)];
    }
    return best;
  }
}

// A price check in the selected game is the only operation that loads this.
// Switching games replaces the index instead of keeping both in memory.
let loaded: { game: OverlayVersion; catalog: PriceCatalog } | undefined;
export function priceCatalog(game: OverlayVersion) {
  if (loaded?.game !== game) loaded = { game, catalog: new PriceCatalog(game) };
  return loaded.catalog;
}
