/**
 * Gem-Quest Matcher
 * 
 * Cross-matches PoB gems with our leveling guide using quest data.
 * This enriches our leveling steps with specific gem information from the PoB build.
 */

import type questsData from '../../data/leveling-data/quests.json';
import type gemsData from '../../data/leveling-data/gems.json';
import gemColours from '../../data/leveling-data/gem-colours.json';
import type { GemRequirement } from './types';
import { loadLevelingData } from './levelingData.js';

interface QuestGemReward {
  classes: string[];
}

interface QuestRewardOffer {
  quest_npc: string;
  quest: Record<string, QuestGemReward>;
  vendor: Record<string, { classes: string[]; npc: string }>;
}

interface Quest {
  id: string;
  name: string;
  act: string;
  reward_offers: Record<string, QuestRewardOffer>;
}

interface GemData {
  id: string;
  name: string;
  oldName?: string;
  primary_attribute: string;
  required_level: number;
  is_support: boolean;
}

type QuestsData = Record<string, Quest>;
type GemsData = Record<string, GemData>;

function readQuests(): QuestsData {
  return loadLevelingData<typeof questsData>('quests.json');
}

interface GemSource {
  quest: string;
  act: string;
  npc: string;
  classes: string[];
  kind: 'quest' | 'vendor';
}

// Build the index only on a PoE1 import or gem lookup. Both the guide and
// the gem details window use exactly these NPCs and class restrictions.
function indexGems() {
  const byName = new Map<string, [string, GemData]>();
  const sources = new Map<string, GemSource[]>();
  for (const quest of Object.values(readQuests())) {
    for (const [key, offer] of Object.entries(quest.reward_offers)) {
      if (key.endsWith('_tencent')) continue;
      for (const kind of ['quest', 'vendor'] as const) {
        for (const [id, reward] of Object.entries(offer[kind])) {
          const rows = sources.get(id) ?? [];
          rows.push({
            quest: quest.name, act: 'Act ' + quest.act, kind,
            npc: kind === 'quest' ? offer.quest_npc : offer.vendor[id].npc,
            classes: reward.classes
          });
          sources.set(id, rows);
        }
      }
    }
  }
  const catalog: GemsData = loadLevelingData<typeof gemsData>('gems.json');
  for (const entry of Object.entries(catalog)) {
    for (const name of [entry[1].name, entry[1].oldName]) {
      if (!name) continue;
      const key = name.toLowerCase();
      const previous = byName.get(key);
      // Convocation has retired and current IDs with the same display name.
      if (!previous || (!sources.has(previous[0]) && sources.has(entry[0]))) byName.set(key, entry);
    }
  }
  return { byName, sources };
}

let index: ReturnType<typeof indexGems> | undefined;

function findGemEntry(name: string) {
  const key = name.replace(/^Support:\s*/i, '').trim().toLowerCase();
  const { byName } = index ??= indexGems();
  return byName.get(key) ?? byName.get(key + ' support');
}

export function guideGemInfo(name: string) {
  const entry = findGemEntry(name);
  if (!entry) return;
  const [id, gem] = entry;
  return { gem, sources: index!.sources.get(id) ?? [] };
}

interface GuideGemStep {
  id: string;
  type: string;
  hidden?: string;
  quest?: string;
  whenOptionalHidden?: { quest?: string };
  rewardNpc?: string;
}

export interface GuideGem {
  name: string;
  vendor: string;
  rewardType: 'quest' | 'vendor';
  color: string;
  skillSetTitle?: string;
}

/** Walk the route in order. Only an explicit quest turn-in unlocks its offers.
 * A quest can have multiple choices, sometimes at different NPCs and visits.
 * For each choice, take one eligible gem in build order, then buy the rest.
 */
export function planGuideGems(
  acts: { actNumber: number; steps: GuideGemStep[] }[],
  gems: Pick<GemRequirement, 'name' | 'skillSetTitle'>[],
  characterClass: string,
  showOptional: boolean
): Record<string, GuideGem[]> {
  const plan: Record<string, GuideGem[]> = {};
  const wanted = new Map<string, { gem: GemData; skillSetTitle?: string }>();
  for (const item of gems) {
    const entry = typeof item?.name === 'string' && findGemEntry(item.name);
    if (entry && !wanted.has(entry[0])) {
      const title = typeof item.skillSetTitle === 'string' ? item.skillSetTitle : undefined;
      wanted.set(entry[0], { gem: entry[1], skillSetTitle: title });
    }
  }
  const available = (reward?: QuestGemReward) => reward &&
    (!reward.classes.length || reward.classes.includes(characterClass));
  const chosen = new Set<string>();
  const take = (stepId: string, id: string, vendor: string, rewardType: GuideGem['rewardType']) => {
    const {gem, skillSetTitle} = wanted.get(id)!;
    const color = gemColours[gem.primary_attribute as keyof typeof gemColours] ?? gemColours.none;
    (plan[stepId] ??= []).push({name: gem.name, vendor, rewardType, color, skillSetTitle});
    wanted.delete(id);
  };
  for (const act of acts) {
    for (const step of act.steps) {
      if (!wanted.size) return plan;
      if (!showOptional && (step.type === 'optional' || step.hidden === 'optional')) continue;
      const name = showOptional ? step.quest : step.whenOptionalHidden?.quest ?? step.quest;
      if (!name) continue;
      const names = name.split(/\s*&\s*/);
      const offers = Object.values(readQuests())
        .filter(q => Number(q.act) === act.actNumber && names.includes(q.name))
        .flatMap(q => Object.entries(q.reward_offers))
        .filter(([, offer]) => !step.rewardNpc || offer.quest_npc === step.rewardNpc);

      // Mercy Mission lists the vendor inventory on its flask choice and
      // the free gems on another. Process all free choices before shopping.
      for (const [offerId, offer] of offers) {
        if (chosen.has(offerId)) continue;
        for (const id of wanted.keys()) {
          if (!available(offer.quest?.[id])) continue;
          take(step.id, id, offer.quest_npc, 'quest');
          chosen.add(offerId);
          break;
        }
      }
      for (const [, offer] of offers) {
        for (const id of wanted.keys()) {
          const sale = offer.vendor?.[id];
          if (available(sale)) take(step.id, id, sale.npc, 'vendor');
        }
      }
    }
  }
  return plan;
}

export interface GemQuestMatch {
  gemId: string;
  gemName: string;
  questId: string;
  questName: string;
  questAct: string;
  rewardType: 'quest' | 'vendor';
  npc: string;
  isSupport: boolean;
}

/**
 * Finds which quest gives a specific gem as a QUEST REWARD (Take)
 * Following leveling data pattern: check quest rewards first
 */
export function findQuestRewardGem(
  gemName: string,
  characterClass: string
): GemQuestMatch | null {
  // Find gem by name (case-insensitive)
  const gemEntry = findGemEntry(gemName);

  if (!gemEntry) {
    return null;
  }

  const [gemId, gemData] = gemEntry;

  // Search through all quests for this gem as a QUEST REWARD
  for (const quest of Object.values(readQuests())) {
    for (const [rewardOfferId, rewardOffer] of Object.entries(quest.reward_offers)) {
      const questReward = rewardOffer.quest[gemId];
      if (questReward) {
        const validClass =
          questReward.classes.length === 0 ||
          questReward.classes.includes(characterClass);

        if (validClass) {
          return {
            gemId,
            gemName: gemData.name,
            questId: quest.id,
            questName: quest.name,
            questAct: quest.act,
            rewardType: 'quest',
            npc: rewardOffer.quest_npc,
            isSupport: gemData.is_support,
          };
        }
      }
    }
  }

  return null;
}

/**
 * Finds which quest gives a specific gem as a VENDOR REWARD (Buy)
 * Following leveling data pattern: check vendor rewards separately
 */
export function findVendorRewardGem(
  gemName: string,
  characterClass: string
): GemQuestMatch | null {
  // Find gem by name (case-insensitive)
  const gemEntry = findGemEntry(gemName);

  if (!gemEntry) {
    return null;
  }

  const [gemId, gemData] = gemEntry;

  // Search through all quests for this gem as a VENDOR REWARD
  for (const quest of Object.values(readQuests())) {
    for (const [rewardOfferId, rewardOffer] of Object.entries(quest.reward_offers)) {
      const vendorReward = rewardOffer.vendor[gemId];
      if (vendorReward) {
        const validClass =
          vendorReward.classes.length === 0 ||
          vendorReward.classes.includes(characterClass);

        if (validClass) {
          return {
            gemId,
            gemName: gemData.name,
            questId: quest.id,
            questName: quest.name,
            questAct: quest.act,
            rewardType: 'vendor',
            npc: vendorReward.npc,
            isSupport: gemData.is_support,
          };
        }
      }
    }
  }

  return null;
}

/**
 * Finds which quest/NPC gives a specific gem for a given character class
 * CRITICAL: Checks quest rewards FIRST, only returns vendor if NOT available as quest
 * This matches our priority system
 */
export function findGemQuest(
  gemName: string,
  characterClass: string
): GemQuestMatch | null {
  // First, try to find as quest reward (Take)
  const questReward = findQuestRewardGem(gemName, characterClass);
  if (questReward) {
    return questReward;
  }

  // If not available as quest reward, try vendor (Buy)
  const vendorReward = findVendorRewardGem(gemName, characterClass);
  if (vendorReward) {
    return vendorReward;
  }

  console.warn(`[GemQuestMatcher] No quest found for gem: ${gemName} (${characterClass})`);
  return null;
}

/**
 * Matches all PoB gems with quest rewards for the character class
 */
export function matchPobGemsToQuests(
  pobGems: GemRequirement[],
  characterClass: string
): Map<string, GemQuestMatch[]> {
  const questGemMap = new Map<string, GemQuestMatch[]>();

  for (const pobGem of pobGems) {
    const match = findGemQuest(pobGem.name, characterClass);
    if (match) {
      const questKey = `${match.questAct}_${match.questId}`;
      const existing = questGemMap.get(questKey) || [];
      existing.push(match);
      questGemMap.set(questKey, existing);
    }
  }

  return questGemMap;
}

/**
 * Gets gems available at a specific quest for a character class
 * Following our buildGemSteps pattern:
 * 1. Find FIRST quest reward that matches (you can only pick ONE gem per quest!)
 * 2. Then find vendor rewards, EXCLUDING the gem already obtained as quest reward
 */
export function getGemsForQuest(
  questId: string,
  characterClass: string,
  pobGems: GemRequirement[]
): GemQuestMatch[] {
  const quest = readQuests()[questId];
  if (!quest) return [];

  const matches: GemQuestMatch[] = [];
  let questGemId: string | null = null; // Track THE gem obtained as quest reward (only ONE!)

  // FIRST PASS: Find FIRST quest reward (Take) - you can only pick ONE!
  for (const pobGem of pobGems) {
    const gemEntry = findGemEntry(pobGem.name);

    if (!gemEntry) continue;

    const [gemId, gemData] = gemEntry;

    // Check all reward offers for this quest
    for (const [rewardOfferId, rewardOffer] of Object.entries(quest.reward_offers)) {
      const questReward = rewardOffer.quest[gemId];
      if (questReward) {
        const validClass =
          questReward.classes.length === 0 ||
          questReward.classes.includes(characterClass);

        if (validClass) {
          matches.push({
            gemId,
            gemName: gemData.name,
            questId: quest.id,
            questName: quest.name,
            questAct: quest.act,
            rewardType: 'quest',
            npc: rewardOffer.quest_npc,
            isSupport: gemData.is_support,
          });
          questGemId = gemId; // Mark as obtained via quest
          break; // Found quest reward, STOP - you can only pick ONE!
        }
      }
    }

    // If we found a quest reward, stop looking
    if (questGemId) break;
  }

  // SECOND PASS: Find vendor rewards (Buy), EXCLUDING quest reward
  for (const pobGem of pobGems) {
    const gemEntry = findGemEntry(pobGem.name);

    if (!gemEntry) continue;

    const [gemId, gemData] = gemEntry;

    // SKIP if this is the gem we got as quest reward
    if (questGemId && gemId === questGemId) continue;

    // Check all reward offers for this quest
    for (const [rewardOfferId, rewardOffer] of Object.entries(quest.reward_offers)) {
      const vendorReward = rewardOffer.vendor[gemId];
      if (vendorReward) {
        const validClass =
          vendorReward.classes.length === 0 ||
          vendorReward.classes.includes(characterClass);

        if (validClass) {
          matches.push({
            gemId,
            gemName: gemData.name,
            questId: quest.id,
            questName: quest.name,
            questAct: quest.act,
            rewardType: 'vendor',
            npc: vendorReward.npc,
            isSupport: gemData.is_support,
          });
          break; // Found vendor reward, move to next gem
        }
      }
    }
  }

  return matches;
}

/**
 * Formats gem quest info for display
 */
export function formatGemQuestInfo(match: GemQuestMatch): string {
  const type = match.rewardType === 'quest' ? 'Quest' : 'Vendor';
  const supportTag = match.isSupport ? ' (Support)' : '';
  return `${match.gemName}${supportTag} - ${type}: ${match.questName} (${match.npc}, Act ${match.questAct})`;
}

/**
 * Matches PoB gems to a specific quest step, filtering by NPC and quest
 * This is called at render time for each step to ensure proper gem-to-step matching
 */
export function matchGemsForStep(
  pobGems: GemRequirement[],
  questId: string,
  npcName: string | null,
  characterClass: string
): { takeGems: GemQuestMatch[], buyGems: GemQuestMatch[] } {
  const quest = readQuests()[questId];
  if (!quest) {
    return { takeGems: [], buyGems: [] };
  }

  const takeGems: GemQuestMatch[] = [];
  const buyGems: GemQuestMatch[] = [];
  const takenGemIds = new Set<string>();
  let hasSelectedQuestReward = false; // Track if we've already selected a quest reward (only ONE per quest!)

  // Normalize NPC name for comparison
  const normalizedNpcFilter = npcName?.toLowerCase().trim();

  // Process each PoB gem
  for (const pobGem of pobGems) {
    // Normalize gem name - add " Support" if it's a support gem and doesn't have it
    const gemNameToMatch = pobGem.isSupport && !pobGem.name.toLowerCase().includes('support')
      ? pobGem.name + ' Support'
      : pobGem.name;

    // Find gem in database
    const gemEntry = findGemEntry(gemNameToMatch);

    if (!gemEntry) {
      continue;
    }

    const [gemId, gemData] = gemEntry;

    // FIRST PASS: Check ALL reward offers for quest rewards (TAKE)
    // This ensures we prioritize quest rewards over vendor rewards, even across multiple NPCs
    let foundAsQuestReward = false;
    
    if (!takenGemIds.has(gemId)) {
      for (const [rewardOfferId, rewardOffer] of Object.entries(quest.reward_offers)) {
        const offerNpc = rewardOffer.quest_npc.toLowerCase().trim();
        
        // Skip if we have an NPC filter and this offer doesn't match
        if (normalizedNpcFilter && offerNpc !== normalizedNpcFilter) {
          continue;
        }

        const questReward = rewardOffer.quest[gemId];
        if (questReward) {
          const validClass =
            questReward.classes.length === 0 ||
            questReward.classes.includes(characterClass);

          if (validClass) {
            // Only actually add as TAKE if we haven't already selected a quest reward
            if (!hasSelectedQuestReward) {
              takeGems.push({
                gemId,
                gemName: gemData.name,
                questId: quest.id,
                questName: quest.name,
                questAct: quest.act,
                rewardType: 'quest',
                npc: rewardOffer.quest_npc,
                isSupport: gemData.is_support,
              });
              takenGemIds.add(gemId); // Mark as taken so we don't show it as vendor too
              hasSelectedQuestReward = true;
              foundAsQuestReward = true;
            }
            break; // Found quest reward, move to next gem
          }
        }
      }
    }

    // SECOND PASS: Check vendor rewards (BUY)
    // Show as BUY if: not taken as quest reward AND not already taken
    if (!foundAsQuestReward && !takenGemIds.has(gemId)) {
      for (const [rewardOfferId, rewardOffer] of Object.entries(quest.reward_offers)) {
        const offerNpc = rewardOffer.quest_npc.toLowerCase().trim();
        
        // Skip if we have an NPC filter and this offer doesn't match
        if (normalizedNpcFilter && offerNpc !== normalizedNpcFilter) {
          continue;
        }

        const vendorReward = rewardOffer.vendor[gemId];
        if (vendorReward) {
          const validClass =
            vendorReward.classes.length === 0 ||
            vendorReward.classes.includes(characterClass);

          if (validClass) {
            buyGems.push({
              gemId,
              gemName: gemData.name,
              questId: quest.id,
              questName: quest.name,
              questAct: quest.act,
              rewardType: 'vendor',
              npc: vendorReward.npc,
              isSupport: gemData.is_support,
            });
            break; // Found vendor reward, move to next gem
          }
        }
      }
    }
  }

  return { takeGems, buyGems };
}
