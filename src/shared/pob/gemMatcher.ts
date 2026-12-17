/**
 * Gem Matcher - Match PoB gems to quest rewards
 * 
 * Maps gems from PoB build to leveling quest steps using quest data
 */

import type { GemInfo, GemSocketGroup, GemRequirement, SkillSet } from './types.js';

// Gem metadata (name normalization, support flag, etc.)
interface GemMetadata {
  cleanName: string;
  isSupport: boolean;
  aliases: string[];
}

// Support gem keywords
const SUPPORT_KEYWORDS = [
  'Support',
  'Awakened',
  'Empower',
  'Enlighten',
  'Enhance'
];

function normalizeGemName(nameSpec: string): GemMetadata {
  // Remove quality/corruption prefixes
  let cleanName = nameSpec
    .replace(/^(Anomalous|Divergent|Phantasmal)\s+/i, '')
    .trim();

  // Check if support gem
  const isSupport = SUPPORT_KEYWORDS.some(keyword => 
    cleanName.includes(keyword)
  );

  return {
    cleanName,
    isSupport,
    aliases: [cleanName.toLowerCase()]
  };
}

export function extractUniqueGems(socketGroups: GemSocketGroup[]): GemRequirement[] {
  const gemMap = new Map<string, GemRequirement>();

  for (const group of socketGroups) {
    if (!group.enabled) {
      continue;
    }

    for (const gem of group.gems) {
      if (!gem.enabled) {
        continue;
      }

      const metadata = normalizeGemName(gem.nameSpec);
      const key = metadata.cleanName.toLowerCase();

      // Skip if already added - we only want the FIRST occurrence (earliest skillSet)
      if (gemMap.has(key)) {
        continue;
      }

      gemMap.set(key, {
        name: metadata.cleanName,
        level: gem.level,
        quest: undefined,
        act: 0,
        availableFrom: undefined,
        vendor: undefined,
        isSupport: metadata.isSupport,
        rewardType: undefined as 'quest' | 'vendor' | undefined,
        skillSetTitle: gem.skillSetTitle // Preserve skillSet title from POB parser
      });
    }
  }

  return Array.from(gemMap.values());
}

/**
 * Enrich gems in socket groups with normalized display name and support flag
 * without clobbering each gem's own level or skillSetTitle.
 */
export function enrichGemSocketGroups(
  socketGroups: GemSocketGroup[],
  uniqueGems: GemRequirement[],
  fallbackSkillSetTitle?: string
): GemSocketGroup[] {
  const uniqueByName = new Map(uniqueGems.map(g => [g.name.toLowerCase(), g]));

  return socketGroups.map(group => ({
    ...group,
    gems: group.gems.map(gem => {
      const normalizedKey = normalizeGemName(gem.nameSpec || '').cleanName.toLowerCase();
      const matchedGem = uniqueByName.get((gem.nameSpec || '').toLowerCase()) ?? uniqueByName.get(normalizedKey);
      const skillSetTitle = gem.skillSetTitle ?? fallbackSkillSetTitle;
      if (!matchedGem) {
        return skillSetTitle !== undefined && gem.skillSetTitle === undefined
          ? { ...gem, skillSetTitle }
          : gem;
      }
      const enriched: GemInfo = {
        ...gem,
        name: matchedGem.name,
        isSupport: matchedGem.isSupport || Boolean(gem.supportGem),
        level: gem.level,
        ...(skillSetTitle !== undefined ? { skillSetTitle } : {}),
      };
      return enriched;
    }),
  }));
}

/**
 * Enrich all skill sets with gem metadata while preserving per-set gem levels and skillSetTitle.
 */
export function enrichSkillSets(
  skillSets: SkillSet[],
  uniqueGems: GemRequirement[]
): SkillSet[] {
  return skillSets.map(skillSet => ({
    ...skillSet,
    socketGroups: enrichGemSocketGroups(skillSet.socketGroups, uniqueGems, skillSet.title),
  }));
}

export function matchGemsToQuestSteps(
  gems: GemRequirement[],
  levelingData: any,
  characterClass: string
): GemRequirement[] {
  // Simply return the gems without pre-matching to quests
  // Matching will happen at render time per-step to properly handle multiple reward offers
  return gems;
}

function extractVendorName(description: string): string {
  const vendors = ['Tarkleigh', 'Nessa', 'Bestel', 'Siosa', 'Lilly', 'Yeena', 'Helena', 'Petarus', 'Vanja'];
  
  for (const vendor of vendors) {
    if (description.includes(vendor)) {
      return vendor;
    }
  }
  
  return 'Vendor';
}
