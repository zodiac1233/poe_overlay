import { cleanItemText } from '../../../shared/historyItem';
export { cleanItemText, resolveItemRarity } from '../../../shared/historyItem';
import { modText } from '../shared/gameText';
import { normalizeCurrency } from '../utils';

const CURRENCY_LABELS: Record<string, string> = {
  divine: 'Divine',
  exalted: 'Exalted',
  annul: 'Annul',
  chaos: 'Chaos',
  regal: 'Regal',
  alch: 'Alchemy',
  alt: 'Alteration',
  aug: 'Augmentation',
  bauble: "Glassblower's Bauble",
  blessed: 'Blessed',
  chance: 'Chance',
  chisel: 'Chisel',
  chrome: 'Chromatic',
  artificers: "Artificer's Orb",
  etcher: "Arcanist's Etcher",
  engineers: "Engineer's Orb",
  regret: 'Regret',
  fusing: 'Fusing',
  gcp: "Gemcutter's Prism",
  jewellers: "Jeweller's",
  mirror: 'Mirror',
  portal: 'Portal',
  scour: 'Scouring',
  scrap: "Armourer's Scrap",
  transmute: 'Transmutation',
  vaal: 'Vaal',
  whetstone: "Blacksmith's Whetstone",
  wisdom: 'Wisdom',
};

const POSSESSIVE_WORDS: Record<string, string> = {
  armourers: "Armourer's",
  artificers: "Artificer's",
  arcanists: "Arcanist's",
  awakeners: "Awakener's",
  mavens: "Maven's",
  rogues: "Rogue's",
  blacksmiths: "Blacksmith's",
  cartographers: "Cartographer's",
  engineers: "Engineer's",
  gemcutters: "Gemcutter's",
  glassblowers: "Glassblower's",
  harbingers: "Harbinger's",
  hinekoras: "Hinekora's",
  jewellers: "Jeweller's",
};

const MINOR_WORDS = new Set(['of', 'the', 'to', 'in', 'on', 'and']);

// A field containing only grammar tags is empty after formatting. Try the
// next label so a nameless ring and a belt never group under the same name.
export function itemLabel(item: any): string {
  return cleanItemText(item?.name) || cleanItemText(item?.typeLine) || cleanItemText(item?.baseType);
}

export function baseLabel(item: any): string {
  return cleanItemText(item?.baseType) || cleanItemText(item?.typeLine);
}

/** Format a trade currency slug or alias into a human-readable label. */
export function formatCurrencyLabel(raw: unknown): string {
  const id = normalizeCurrency(raw);
  const source = id || (typeof raw === 'string' ? raw.trim() : '');
  if (!source) return '';

  const lower = source.toLowerCase();
  if (Object.hasOwn(CURRENCY_LABELS, lower)) return CURRENCY_LABELS[lower];

  const words = source.split(/[-_\s]+/).filter(Boolean);
  if (!words.length) return '';

  return words
    .map((word, index) => {
      const w = word.toLowerCase();
      if (Object.hasOwn(POSSESSIVE_WORDS, w)) return POSSESSIVE_WORDS[w];
      if (index > 0 && MINOR_WORDS.has(w)) return w;
      return w.charAt(0).toUpperCase() + w.slice(1);
    })
    .join(' ');
}

export const modifierFields = [
  'implicitMods', 'explicitMods', 'fracturedMods', 'desecratedMods', 'mutatedMods',
  'craftedMods', 'enchantMods', 'corruptedMods', 'veiledMods', 'utilityMods',
  'scourgeMods', 'crucibleMods', 'runeMods', 'bondedMods'
] as const;
type ModifierField = typeof modifierFields[number];

export function itemModifiers(item: any, field: ModifierField): unknown[] {
  const value = item?.[field] ?? (field === 'implicitMods' ? item?.mods?.implicit
    : field === 'explicitMods' ? item?.mods?.explicit : undefined);
  return Array.isArray(value) ? value : value ? [value] : [];
}

/** Project legacy arrays and newer flagged modifiers into the same display groups. */
export function modifierGroups(item: any) {
  const groups: Partial<Record<ModifierField, string[]>> = {};
  for (const field of modifierFields) {
    if (!item?.[field] && !item?.mods) continue;
    for (const line of itemModifiers(item, field)) {
      const text = modText(line).trim();
      if (!text || (field === 'bondedMods' && /^bonded:?$/i.test(text))) continue;
      const flags = field === 'explicitMods' && (line as any)?.flags;
      const section = flags?.fractured ? 'fracturedMods'
        : flags?.desecrated ? 'desecratedMods'
        : flags?.mutated ? 'mutatedMods'
        : flags?.crafted ? 'craftedMods' : field;
      (groups[section] ??= []).push(text);
    }
  }
  return groups;
}
