import type { OverlayVersion } from '../../types/overlayVersion.js';
import type { ExchangeFamily, ExchangePeer } from '../../shared/price.js';
import { currencyId } from '../../shared/historyPrices.js';

// Only list known peers. Trade categories mix unrelated mechanics, old items
// and whole sets of levels. A shared word alone is not an exchange family.
const groups = { poe1: new Map<string, ExchangeFamily>(), poe2: new Map<string, ExchangeFamily>() };

const noArt = new Set(['Perfect Tempered Rune', 'Omen of Trichromatism']);
function peer(name: string, dir?: string): ExchangePeer {
  const file = name.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/_$/, '');
  return { name, image: dir && !noArt.has(name) ? dir + '/' + file + '.webp' : undefined };
}
const list = (names: string[], dir?: string) => names.map(n => peer(n, dir));
const suffix = (prefixes: string, end: string) => prefixes.split(' ').map(p => p + ' ' + end);
const prefix = (start: string, ends: string) => ends.split('|').map(e => start + ' ' + e);

// Recipes are explicit, low to high. The displayed list goes the other way.
// Never infer a recipe from price, stack capacity or the presence of a tier.
function ladder(names: string[], dir: string, steps: number) {
  const rows = list(names, dir);
  for (let i = 0; i < steps; i++) rows[i].converts = { count: 3, into: names[i + 1] };
  return rows.reverse();
}

// Two columns leave little room, and these names mostly repeat the heading.
const level = (name: string) => name.replace(/^.*\((Level \d+)\)$/, '$1');
const shorten: Record<string, ((name: string) => string) | undefined> = {
  'Liquid Emotions': name => name.replace(/^Ancient /, '').replace('Liquid ', ''),
  'Uncut Skill Gem': level, 'Uncut Spirit Gem': level, 'Uncut Support Gem': level, 'Thaumaturgic Flux': level,
  Catalysts: name => name.replace(/ Catalyst$/, ''),
  Omens: name => name.replace(/^Omen of (?:the )?/, ''),
  'Soul cores': name => name.replace(/^Soul Core of /, '')
};

function register(game: OverlayVersion, title: string, groupsOrItems: ExchangeFamily['groups'] | ExchangePeer[], byPrice = false, extra?: ExchangePeer) {
  const own = groupsOrItems.every((g): g is ExchangeFamily['groups'][number] => 'items' in g)
    ? groupsOrItems : [{ label: title, items: groupsOrItems as ExchangePeer[] }];
  for (const group of own) for (const item of group.items) {
    const label = shorten[title]?.(item.name);
    if (label && label !== item.name) item.label = label;
  }
  const family: ExchangeFamily = { title, unit: game === 'poe1' ? 'chaos' : 'exalted', groups: own, byPrice, extra };
  for (const group of family.groups) for (const item of group.items) groups[game].set(currencyId(item.name), family);
}
const two = (title: string, items: ExchangePeer[]) => register('poe2', title, items);
const one = (title: string, items: ExchangePeer[]) => register('poe1', title, items);
// No tier order. The panel sorts these by their current price.
const mixed2 = (title: string, items: ExchangePeer[]) => register('poe2', title, items, true);
const mixed1 = (title: string, items: ExchangePeer[]) => register('poe1', title, items, true);

const liquids = [
  'Diluted Liquid Ire', 'Diluted Liquid Guilt', 'Diluted Liquid Greed', 'Liquid Paranoia', 'Liquid Envy',
  'Liquid Disgust', 'Liquid Despair', 'Concentrated Liquid Fear', 'Concentrated Liquid Suffering', 'Concentrated Liquid Isolation'
];
const potent = prefix('Potent Liquid', 'Contempt|Ferocity|Melancholy');
register('poe2', 'Liquid Emotions', [
  { label: 'Regular', items: [...ladder(liquids, 'liquid_emotions', 9), ...list(potent, 'liquid_emotions')] },
  { label: 'Ancient', items: list([...liquids].reverse().concat(potent).map(n => 'Ancient ' + n), 'liquid_emotions') }
], false, peer('Simulacrum Splinter', 'currency'));

for (const [dir, title, bases] of [
  ['essences', 'Essences', prefix('Essence of', 'the Body|the Mind|Enhancement|Abrasion|Flames|Ice|Electricity|Ruin|Battle|Sorcery|Haste|the Infinite|Seeking|Insulation|Thawing|Grounding|Alacrity|Opulence|Command')],
  ['augments', 'Runes', suffix('Desert Glacial Storm Iron Body Mind Rebirth Inspiration Stone Vision Robust Adept Resolve Tempered Ward Charging', 'Rune')]
] as const) {
  for (const base of bases) two(title, ladder(['Lesser ' + base, base, 'Greater ' + base, 'Perfect ' + base], dir, 2));
}
mixed2('Special essences', list(prefix('Essence of', 'Delirium|Horror|Hysteria|Insanity|the Abyss|the Breach'), 'essences'));
for (const base of ['Chaos Orb', 'Exalted Orb', 'Regal Orb', 'Orb of Transmutation', 'Orb of Augmentation']) {
  two('Currency tiers', list(['Perfect ' + base, 'Greater ' + base, base], 'currency'));
}
two("Jeweller's Orbs", list(suffix('Perfect Greater Lesser', "Jeweller's Orb"), 'currency'));
mixed2('Catalysts', list(suffix("Adaptive Carapace Chayula's Esh's Flesh Necrotic Neural Reaver Sibilant Skittering Tul's Uul-Netol's Xoph's", 'Catalyst')
  .flatMap(n => [n, 'Refined ' + n]), 'catalysts'));
two('Abyss bones', list(['Jawbone', 'Rib', 'Collarbone'].flatMap(n => suffix('Ancient Preserved Gnawed', n))
  .concat('Altered Collarbone', 'Preserved Cranium', 'Preserved Vertebrae'), 'currency'));
mixed2('Soul cores', list(prefix('Soul Core of', 'Tacati|Zalatl|Tzamoto|Topotante|Atmohua|Opiloti|Citaqualotl|Xopec|Quipolatl|Cholotl|Jiquani|Puhuarte|Azcapa|Ticaba|Zantipi'), 'augments'));
mixed2('Sagas', list(suffix("Aldur's Medved's Olroth's Uhtred's Vorana's", 'Saga'), 'omens'));
for (const names of [
  'Whittling|Sinistral Erasure|Dextral Erasure|Sinistral Annulment|Dextral Annulment|Greater Annulment',
  'Sinistral Exaltation|Dextral Exaltation|Greater Exaltation|Catalysing Exaltation|Homogenising Exaltation',
  'Sinistral Alchemy|Dextral Alchemy|Sinistral Coronation|Dextral Coronation|Homogenising Coronation',
  'Sinistral Crystallisation|Dextral Crystallisation|Sinistral Necromancy|Dextral Necromancy|Abyssal Echoes|Putrefaction|Light',
  'Chaotic Effectiveness|Chaotic Monsters|Chaotic Quantity|Chaotic Rarity',
  'the Ancients|the Blackblooded|the Blessed|the Sovereign|the Liege',
  'Bartering|Gambling|Refreshment|Secret Compartments|Answered Prayers',
  'Resurgence|Reinforcements|Amelioration|the Hunt',
  'Chance|Corruption|Sanctification|Recombination'
]) mixed2('Omens', list(prefix('Omen of', names), 'omens'));
for (const [name, first, last] of [
  ['Uncut Skill Gem', 1, 20], ['Uncut Spirit Gem', 4, 20], ['Uncut Support Gem', 1, 5], ['Thaumaturgic Flux', 2, 20]
] as const) {
  const names = Array.from({ length: last - first + 1 }, (_, i) => name + ' (Level ' + (last - i) + ')');
  two(name, list(names));
}
for (const [splinter, whole] of [['Breach Splinter', 'Breachstone'], ['Simulacrum Splinter', 'Simulacrum']]) {
  two('Fragments', [{ ...peer(splinter, 'currency'), converts: { count: 300, into: whole } }, peer(whole, 'bases/map_fragments')]);
}
two('Fates', list(suffix('Cowardly Deadly Victorious', 'Fate'), 'bases/map_fragments'));
two('Crisis fragments', list(suffix('Ancient Faded Weathered', 'Crisis Fragment')));
two('Origin fragments', list(prefix('Origin', 'Spark|Cradle|Core')));

// PoE 1. Only the tiers that exist for a given essence belong in its list.
const tiers = 'Whispering Muttering Weeping Wailing Screaming Shrieking Deafening'.split(' ');
for (const [i, names] of ['Hatred Woe Greed Contempt', 'Sorrow Anger Torment Fear', 'Suffering Rage Wrath Doubt',
  'Loathing Zeal Anguish Spite', 'Scorn Envy Misery Dread'].entries()) {
  for (const n of names.split(' ')) one('Essences', ladder(tiers.slice(i).map(t => t + ' Essence of ' + n), 'poe1/essences', 6 - i));
}
mixed1('Special essences', list([...prefix('Essence of', 'Delirium|Desolation|Horror|Hysteria|Insanity|Trickery'), 'Remnant of Corruption'], 'poe1/essences'));
mixed1('Threads', list(suffix('Abyss Bestiary Betrayal Blight Breach Expedition Incursion Legion Ritual Ultimatum', 'Thread'), 'poe1/scarabs'));
one('Oils', [...ladder(suffix('Clear Sepia Amber Verdant Teal Azure Indigo Violet Crimson Black Opalescent Silver Golden', 'Oil'),
  'poe1/crafting/anointments/oils', 12), peer('Prismatic Oil', 'poe1/crafting/anointments/oils'), peer('Tainted Oil'), peer('Reflective Oil')]);
mixed1('Catalysts', list(suffix('Abrasive Accelerating Fertile Imbued Intrinsic Noxious Prismatic Tempering Turbulent Unstable Dextral Sinistral Tainted', 'Catalyst'), 'poe1/currency'));
mixed1('Harvest lifeforce', list(suffix('Wild Vivid Primal Sacred', 'Crystallised Lifeforce'), 'poe1/currency'));
one('Eldritch currency', list(['Exceptional','Grand','Greater','Lesser'].flatMap(t => [t+' Eldritch Ember', t+' Eldritch Ichor']), 'poe1/currency'));
mixed1('Delirium orbs', list(suffix("Armoursmith's Blacksmith's Blighted Cartographer's Diviner's Fine Jeweller's Singular Thaumaturge's Threaded Whispering", 'Delirium Orb'), 'poe1/currency'));
mixed1('Fossils', list(suffix('Aberrant Aetheric Bloodstained Bound Corroded Deft Dense Faceted Fractured Frigid Fundamental Gilded Glyphic Hollow Jagged Lucent Metallic Opulent Prismatic Pristine Sanctified Scorched Serrated Shuddering Tangled', 'Fossil'), 'poe1/fossils'));
one('Resonators', list(suffix('Primitive Potent Powerful Prime', 'Chaotic Resonator')));
mixed1('Omens', list(prefix('Omen of', "Adrenaline|Amelioration|Brilliance|Connections|Death's Door|Death-dancing|Fortune|Refreshment|Return|Trichromatism|the Jeweller|the Soul Devourer"), 'poe1/currency'));
mixed1('Shaper fragments', list(prefix('Fragment of the', 'Chimera|Hydra|Minotaur|Phoenix')));
mixed1('Elder fragments', list(prefix('Fragment of', 'Constriction|Enslavement|Eradication|Purification')));
mixed1('Uber Elder fragments', list(prefix('Fragment of', 'Knowledge|Shape|Emptiness|Terror')));
mixed1('Conqueror crests', list(suffix("Al-Hezmin's Baran's Drox's Veritania's", 'Crest')));
mixed1('Labyrinth offerings', list(suffix('Offering Dedication Gift Tribute', 'to the Goddess')));
one('Legion', list(['Eternal', 'Karui', 'Maraketh', 'Templar', 'Vaal'].flatMap(n =>
  ['Timeless ' + (n === 'Eternal' ? 'Eternal Empire' : n) + ' Splinter', 'Timeless ' + n + ' Emblem'])));
one('Delirium', list(['Simulacrum Splinter', 'Simulacrum']));
one('Maven', list(['Crescent Splinter', "The Maven's Writ"]));
one('Ritual', list(['Ritual Splinter', 'Ritual Vessel']));

export function exchangeFamily(game: OverlayVersion, name: string) {
  return groups[game].get(currencyId(name));
}

/** Every family once, so tests can check names and artwork. */
export function exchangeFamilies(game: OverlayVersion) {
  return [...new Set(groups[game].values())];
}
