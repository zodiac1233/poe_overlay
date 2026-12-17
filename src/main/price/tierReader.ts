import { ModifierDatabase } from '../modifier-database.js';
import type { OverlayVersion } from '../../types/overlayVersion.js';

// Price Check can run with Craft disabled or just the leveling guide open.
// Keep those modes lightweight until the first actual tier request and
// never expose disabled categories in the main overlay's filtered index.
export function priceTierReader(game: OverlayVersion, dataPath: () => string, shared: ModifierDatabase | null) {
  let local: ModifierDatabase | undefined;
  return async (category: string) => {
    if (shared) {
      const sections = await shared.getModifiersForCategory(category);
      if (sections.length) return sections;
    }
    local ??= new ModifierDatabase(dataPath(), false, game);
    await local.loadAsync();
    return local.getModifiersForCategory(category);
  };
}
