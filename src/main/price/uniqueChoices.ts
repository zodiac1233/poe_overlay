import { join } from 'node:path';
import type { OverlayVersion } from '../../types/overlayVersion.js';
import type { PriceItem } from '../../shared/price.js';
import { unidOnlyUniques } from './uniquePricing.js';
import { JsonCache } from '../utils/jsonCache.js';

type Unique = { name: string; typeLine?: string; baseType?: string; imageLocal?: string };
type Catalog = { categories?: { items: Unique[] }[]; uniques?: Record<string, Unique[]> };
type Choices = NonNullable<PriceItem['uniqueChoices']>;
const cache = new JsonCache();

// Read only on an unidentified unique. Cache the small base index in place
// of the full item descriptions, including for compressed installer data.
export async function uniqueChoices(game: OverlayVersion, base: string, dataDir?: string) {
  const poe1 = game === 'poe1';
  const root = __dirname.includes('app.asar') ? process.resourcesPath : join(__dirname, '../../..');
  const dir = dataDir ?? join(root, 'data', game, poe1 ? 'PoE1Modules' : 'Rise of the Abyssal');
  const file = join(dir, poe1 ? 'items/uniques' : '', 'Uniques.json');
  try {
    const index = await cache.get(file, { loader(raw) {
      const data: Catalog = JSON.parse(raw);
      const items = poe1 ? data.categories?.flatMap(c => c.items) : Object.values(data.uniques ?? {}).flat();
      const groups = new Map<string, Choices>();
      for (const item of items ?? []) {
        const key = (poe1 ? item.baseType : item.typeLine)?.trim().toLowerCase();
        const name = item.name?.trim();
        if (!key || !name) continue;
        const choices = groups.get(key) ?? [];
        if (choices.some(c => c.name === name)) continue;
        const image = item.imageLocal && (poe1 ? 'poe1/' : '') + item.imageLocal;
        choices.push({ name, image, unidOnly: unidOnlyUniques[game].has(name) });
        groups.set(key, choices);
      }
      for (const choices of groups.values()) choices.sort((a, b) => a.name.localeCompare(b.name, 'en'));
      return groups;
    } });
    return index.get(base.toLowerCase());
  } catch {
    // A missing or outdated data folder must leave the base search usable.
    return undefined;
  }
}
