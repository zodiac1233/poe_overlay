import type { OverlayVersion } from '../../types/overlayVersion.js';
import type { GemInfo, GemSocketGroup, StoredPobBuild } from './types.js';
import type acquisitionData from '../../data/leveling-data/gem-acquisition.json';
import { loadLevelingData } from './levelingData.js';
import { guideGemInfo } from './gemQuestMatcher.js';
import { poe2GemIcon } from './importNames.js';

const classes = ['Witch', 'Shadow', 'Ranger', 'Duelist', 'Marauder', 'Templar', 'Scion'];

// Use the guide's quest records for both NPCs and class availability. The
// wiki-derived file supplements those with descriptions and acquisition tips.
function acquisition(name: string, info: ReturnType<typeof guideGemInfo>) {
  const catalog = loadLevelingData<typeof acquisitionData>('gem-acquisition.json');
  const entry = Object.hasOwn(catalog, name) ? catalog[name as keyof typeof catalog] : undefined;
  if (!info) return entry;
  function rewards(kind: 'quest' | 'vendor') {
    const rows = info!.sources.filter(source => source.kind === kind).map(source => ({
      quest: source.quest, act: source.act, npc: source.npc,
      availability: classes.map(cls => !source.classes.length || source.classes.includes(cls) ? 'yes' : 'no')
    }));
    return rows.length ? { classes, rows } : null;
  }
  return { ...entry, questRewards: rewards('quest'), vendorRewards: rewards('vendor') };
}

type ImportedGem = GemInfo & {
  gemId?: string;
  isSupport?: boolean;
  version?: number;
  metadataVersion?: number;
};

function iconPath(name: string, game: OverlayVersion) {
  const slug = name.toLowerCase().replace(/['():]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  return (game === 'poe1' ? 'poe1/gems/' : 'gems/') + slug + '.webp';
}

// Send only the build fields needed by the gem panel. A full build may also
// contain several passive trees, notes, item sets and a compressed import.
export function levelingGemData(build: StoredPobBuild | undefined | null, game: OverlayVersion) {
  const acquisitionByName: Record<string, unknown> = Object.create(null);
  function prepareGem(gem: ImportedGem) {
    const raw = (gem.nameSpec || gem.gemId || '').trim();
    const name = raw.replace(/^Support:\s*/i, '');
    const support = gem.supportGem || gem.isSupport || /support/i.test(gem.skillId || '')
      || /^Support:/i.test(raw) || / Support$/i.test(name);
    const level = Number(gem.level) || 1;
    const quality = Number(gem.quality) || 0;
    if (game === 'poe2') {
      const version = gem.gemVersion || gem.version || gem.metadataVersion;
      const icon = poe2GemIcon(name, support, version)
        ?? (gem.oldName ? poe2GemIcon(gem.oldName, support, version) : undefined);
      return {
        name: icon?.name ?? name, support: icon?.isSupport ?? support,
        level, quality, image: icon?.imageLocal ?? iconPath(name, game)
      };
    }
    const lookup = support && !/ Support$/i.test(name) ? name + ' Support' : name;
    const info = guideGemInfo(lookup) ?? guideGemInfo(name);
    const canonical = info?.gem.name ?? lookup;
    const attribute = info?.gem.primary_attribute;
    if (!Object.hasOwn(acquisitionByName, canonical)) {
      acquisitionByName[canonical] = acquisition(canonical, info);
    }
    return {
      name: canonical, support: info?.gem.is_support ?? support,
      color: attribute === 'dexterity' ? 'dex' : attribute === 'strength' ? 'str' : 'int',
      level, quality, image: iconPath(canonical, game)
    };
  }
  function groups(socketGroups?: GemSocketGroup[]) {
    return (socketGroups ?? []).filter(group => group?.gems?.length)
      .map(group => group.gems.filter(Boolean).map(prepareGem))
      .filter(gems => gems.length)
      .sort((a,b) => b.length - a.length);
  }
  // Preserve the build's original index for IPC and saved selections even
  // when a planner includes empty steps or placeholder sets.
  const skillSets = (build?.skillSets ?? []).map((set, index) => ({
    title: set?.title || 'Set ' + (index + 1), index, groups: groups(set?.socketGroups)
  })).filter(set => set.groups.length);
  return {
    className: build?.className, ascendancyName: build?.ascendancyName, level: build?.level,
    skillSets, groups: skillSets.length ? [] : groups(build?.socketGroups), acquisitionByName
  };
}
