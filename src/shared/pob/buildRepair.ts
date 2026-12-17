/**
 * Local-only repair helpers for saved PoB builds affected by earlier
 * gem-enrichment clobbering (where first-occurrence gem level and skillSetTitle
 * were spread onto later skill sets / duplicate gems).
 */

import { isLocalPobCode } from './decoder.js';
import { enrichGemSocketGroups, enrichSkillSets, extractUniqueGems } from './gemMatcher.js';
import { parseLocalPobSkills } from './parser.js';
import type { GemSocketGroup, StoredPobBuild } from './types.js';

export const POB_GEM_DATA_VERSION = 2;

function normalizeGemKey(nameSpec: string | undefined): string {
  if (!nameSpec) return '';
  return nameSpec
    .replace(/^(Anomalous|Divergent|Phantasmal)\s+/i, '')
    .trim()
    .toLowerCase();
}

function hasMismatchedSkillSetTitle(build: StoredPobBuild): boolean {
  if (!Array.isArray(build.skillSets) || build.skillSets.length === 0) {
    return false;
  }

  for (const skillSet of build.skillSets) {
    const expectedTitle = skillSet?.title;
    if (!expectedTitle || !Array.isArray(skillSet.socketGroups)) {
      continue;
    }
    for (const group of skillSet.socketGroups) {
      if (!Array.isArray(group?.gems)) continue;
      for (const gem of group.gems) {
        if (gem?.skillSetTitle && gem.skillSetTitle !== expectedTitle) {
          return true;
        }
      }
    }
  }

  return false;
}

function hasDuplicateGemInGroups(socketGroups: GemSocketGroup[]): boolean {
  const seen = new Set<string>();
  for (const group of socketGroups) {
    if (!Array.isArray(group?.gems)) continue;
    for (const gem of group.gems) {
      const key = normalizeGemKey(gem?.nameSpec);
      if (!key) continue;
      if (seen.has(key)) {
        return true;
      }
      seen.add(key);
    }
  }
  return false;
}

/**
 * Returns true if a saved build may have been affected by gem enrichment clobbering
 * and has an inline local PoB code that can be reparsed offline.
 */
export function needsLocalPobGemRepair(build: StoredPobBuild | null | undefined): boolean {
  if (!build) {
    return false;
  }
  if ((build.gemDataVersion ?? 0) >= POB_GEM_DATA_VERSION) {
    return false;
  }
  if (build.buildSource && build.buildSource !== 'pob') {
    return false;
  }
  if (!isLocalPobCode(build.code)) {
    return false;
  }
  if (hasMismatchedSkillSetTitle(build)) {
    return true;
  }

  if (Array.isArray(build.skillSets) && build.skillSets.length > 0) {
    const allGroups: GemSocketGroup[] = [];
    for (const skillSet of build.skillSets) {
      if (Array.isArray(skillSet?.socketGroups)) {
        allGroups.push(...skillSet.socketGroups);
      }
    }
    return hasDuplicateGemInGroups(allGroups);
  }

  if (Array.isArray(build.socketGroups) && build.socketGroups.length > 0) {
    return hasDuplicateGemInGroups(build.socketGroups);
  }

  return false;
}

/**
 * Safely repair an affected saved PoB build's skillSets and socketGroups from its
 * stored inline local PoB code (strictly offline, no network).
 * Preserves all unrelated build fields. Returns null if no repair is needed or
 * if local decoding/parsing cannot safely recover the skills.
 */
export function repairStoredPobBuildGems(
  build: StoredPobBuild | null | undefined,
  gameVersion: 'poe1' | 'poe2'
): StoredPobBuild | null {
  if (!build || !needsLocalPobGemRepair(build)) {
    return null;
  }

  const parsed = parseLocalPobSkills(build.code, gameVersion);
  if (!parsed) {
    return null;
  }

  const hadSkillSets = Array.isArray(build.skillSets) && build.skillSets.length > 0;
  const hadSocketGroups = Array.isArray(build.socketGroups) && build.socketGroups.length > 0;

  // Never wipe existing skill sets or socket groups if the local code yielded none
  if (hadSkillSets && parsed.skillSets.length === 0) {
    return null;
  }
  if (hadSocketGroups && parsed.gems.length === 0) {
    return null;
  }

  const allSocketGroups = parsed.skillSets.length > 0
    ? parsed.skillSets.flatMap(skillSet => skillSet.socketGroups)
    : parsed.gems;
  const uniqueGems = extractUniqueGems(allSocketGroups);

  const enrichedSocketGroups = enrichGemSocketGroups(parsed.gems, uniqueGems);
  const enrichedSkillSets = enrichSkillSets(parsed.skillSets, uniqueGems);

  return {
    ...build,
    socketGroups: hadSocketGroups || enrichedSocketGroups.length > 0 ? enrichedSocketGroups : build.socketGroups,
    skillSets: hadSkillSets || enrichedSkillSets.length > 0 ? enrichedSkillSets : build.skillSets,
    gemDataVersion: POB_GEM_DATA_VERSION,
  };
}
