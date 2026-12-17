import { modText } from './gameText.js';

// Numeric frame types are still present on older sales.
const FRAME_TYPES = ['Normal', 'Magic', 'Rare', 'Unique', 'Gem', 'Currency', 'Divination Card', 'Quest', 'Prophecy', 'Foil', 'Foil'];
const FRAMES = new Map(FRAME_TYPES.map(label => {
  const key = label.toLowerCase().replace(/ /g, '');
  return [key, { label, token: key === 'divinationcard' ? 'divination' : key }];
}));
FRAMES.set('divination', FRAMES.get('divinationcard')!);
FRAMES.set('supporterfoil', FRAMES.get('foil')!);

/** Clean an item name, base type, or property label for user display. */
export function cleanItemText(raw: unknown): string {
  return modText(raw).trim();
}

/** Resolve human-readable rarity/frame label and safe CSS token from item fields. */
export function resolveItemRarity(item: any): { label: string; token: string } {
  const frame = item?.rarity || item?.frameTypeId || FRAME_TYPES[item?.frameType] || 'Normal';
  const key = String(frame).toLowerCase().replace(/[^a-z0-9]/g, '');
  return FRAMES.get(key) ?? { label: cleanItemText(frame), token: 'normal' };
}
