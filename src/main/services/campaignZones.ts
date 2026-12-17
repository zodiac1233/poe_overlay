export interface CampaignZone {
  zoneId: string;
  zoneName: string;
  actNumber: number;
}

interface ZoneRegistry {
  zonesByAct?: Array<{
    actId?: number;
    actNumber?: number;
    locations?: Array<{ zoneKey: string; zoneName: string; alternativeName?: string }>;
    zones?: Array<{ id: string; name: string }>;
  }>;
}

// Match the client message itself. Chat can include copies of system messages.
const GENERATED = /^[^\[\]\r\n]{0,160}\[(?:DEBUG|INFO) Client(?: \d+)?\]\s+Generating level \d+ area "([^"]+)"/i;
const ENTERED = /^[^\[\]\r\n]{0,160}\[INFO Client(?: \d+)?\]\s*(?::\s*)?You have entered (.{1,140}?)\.?\s*$/i;
// A PoE2 book can also emit "Weapon Set Passive Skill Points". That line
// describes the same reward. Neither line names the quest or character.
const GRANT = /^[^\[\]\r\n]{0,160}\[INFO Client(?: \d+)?\]\s*(?::\s*)?You have received ((?:a|1) Passive Skill Point|2 Passive Skill Points)\.?\s*$/;

export function passivePointGrant(line: string): 1 | 2 | undefined {
  const points = GRANT.exec(line)?.[1];
  if (points) return points.startsWith('2') ? 2 : 1;
}

const normalize = (name: string) => name.trim().toLowerCase().replace(/^the\s+/, '').replace(/[’‘]/g, "'").replace(/\s+/g, ' ');

export class CampaignZones {
  private readonly byId = new Map<string, CampaignZone[]>();
  private readonly byName = new Map<string, CampaignZone[]>();
  private readonly routeIds = new Map<number, Set<string>>();
  private readonly actExits = new Map<number, { from: string; to: string }>();

  constructor(registry: ZoneRegistry, guide?: { acts?: Array<{ actNumber: number; steps: Array<{ zoneId: string; zone: string; nextZoneId?: string }> }> }) {
    const titles = new Map<string, string>();
    for (const act of guide?.acts ?? []) {
      const route = new Set<string>();
      for (const step of act.steps) {
        if (!step.zoneId || !step.zone) continue;
        route.add(step.zoneId.toLowerCase());
        titles.set(step.zoneId.toLowerCase(), step.zone);
      }
      this.routeIds.set(act.actNumber, route);
      const exit = act.steps[act.steps.length - 1];
      if (exit?.zoneId && exit.nextZoneId) {
        this.actExits.set(act.actNumber, { from: exit.zoneId.toLowerCase(), to: exit.nextZoneId.toLowerCase() });
      }
    }
    const add = (zoneId: string, name: string, actNumber: number, alias?: string) => {
      const id = zoneId.toLowerCase();
      const zoneName = titles.get(id) ?? name.replace(/(^|\s)\w/g, c => c.toUpperCase());
      const zone = { zoneId, zoneName, actNumber };
      this.byId.set(id, [...(this.byId.get(id) ?? []), zone]);
      for (const label of new Set([name, zoneName, alias || name].map(normalize))) {
        this.byName.set(label, [...(this.byName.get(label) ?? []), zone]);
      }
    };
    for (const act of registry.zonesByAct ?? []) {
      for (const z of act.locations ?? []) add(z.zoneKey, z.zoneName, act.actId!, z.alternativeName);
      for (const z of act.zones ?? []) add(z.id, z.name, act.actNumber!);
    }
  }

  // undefined = unrelated line, null = zone outside the guide or ambiguous name.
  // Preserve the ID when a confirmation follows a generated area. Names such as
  // "The Coast" recur in several acts, sometimes with the same character.
  read(line: string, act: number, previous?: CampaignZone | null): CampaignZone | null | undefined {
    if (line.includes('Generating level')) {
      const code = GENERATED.exec(line)?.[1];
      if (!code) return;
      const id = code.toLowerCase();
      // Older logs omit the trailing underscore on Act 8 Lunaris Temple.
      const matches = this.byId.get(id === '2_8_7_1' ? '2_8_7_1_' : id);
      return matches?.find(z => z.actNumber === act) ?? matches?.[0] ?? null;
    }
    if (!line.includes('You have entered')) return;
    const name = ENTERED.exec(line)?.[1];
    if (!name) return;
    const label = normalize(name);
    const matches = this.byName.get(label);
    if (!matches) return null;
    // The client can confirm a precise area code without the guide's qualifier.
    // Preserve the previous variant only for the same display name.
    if (previous && / \((?:blocked|hostile)\)$/i.test(previous.zoneName) &&
        normalize(previous.zoneName.replace(/ \([^)]+\)$/, '')) === label) return previous;
    if (matches.length === 1) return matches[0];
    if (previous && matches.includes(previous)) return previous;
    // The guide still shows the old act when the first area of the next act
    // arrives. Only use that destination after a confirmed final area.
    const exit = this.actExits.get(act);
    if (exit && previous?.zoneId.toLowerCase() === exit.from) {
      const destination = matches.find(z => z.zoneId.toLowerCase() === exit.to);
      if (destination) return destination;
    }
    // The guide sometimes returns to another act's town. Prefer locations
    // actually visited by this act's route and exact titles over aliases.
    const route = this.routeIds.get(act);
    const routed = matches.filter(z => route?.has(z.zoneId.toLowerCase()));
    const selected = (routed.length ? routed : matches).filter(z => z.actNumber === act);
    const local = selected.length ? selected : routed;
    const primary = local.filter(z => normalize(z.zoneName) === label);
    if (primary.length === 1) return primary[0];
    return local.length === 1 ? local[0] : null;
  }
}
