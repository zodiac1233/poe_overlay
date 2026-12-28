import type { OverlayVersion } from '../types/overlayVersion.js';

export type ListingStatus = 'securable' | 'available' | 'online' | 'any';
export const priceCurrencies = ['divine', 'exalted', 'chaos'] as const;
export type PriceCurrency = typeof priceCurrencies[number];
export function pairedWithDivine(game: OverlayVersion) {
  return game === 'poe2' ? 'exalted' : 'chaos';
}

// Keep saved switches and local exchange rates in individual currencies.
// Only combine the pair supported by this game's listing search.
export function groupedCurrencies(game: OverlayVersion, units: PriceCurrency[] = []): PriceCurrency[][] {
  const other = pairedWithDivine(game);
  if (!units.length) return [[]];
  if (!units.includes('divine') || !units.includes(other)) return units.map(unit => [unit]);
  return [['divine', other], ...units.filter(u => u !== 'divine' && u !== other).map(u => [u])];
}

export const comparisonUnits = ['chaos', 'exalted', 'divine'] as const;
export type ComparisonUnit = typeof comparisonUnits[number];
/** Each game's main trading currency: Exalted in PoE 2, Chaos in PoE 1. */
export function defaultComparison(game: OverlayVersion): ComparisonUnit {
  return game === 'poe2' ? 'exalted' : 'chaos';
}
export type PriceRate = { value: number; time: number; daily?: boolean };
export type LocalRates = Record<string, PriceRate>;
export type GearKind = 'armour' | 'weapon' | 'caster';
export type RuneDefaults = Partial<Record<GearKind, string>>;
export type GearEdit = { catalyst?: string; runes: string[] };
export type RuneArt = { name: string; imageLocal: string };
export type RuneChoice = RuneArt & { effect: string; limit?: string };
export interface PriceGear {
  kind: GearKind;
  quality: number;
  canImprove: boolean;
  sockets: number;
  capacity: number;
  original: string[];
  runes: string[];
  /** Slots whose rolled totals allow more than one combination of rune tiers. */
  uncertain?: boolean[];
  locked: boolean[];
  choices: RuneChoice[];
  notes: string[];
}
export const editDelays = [0, 400, 750, 1000, 1500, 2000, 3000, 5000] as const;
export type PickRules = { properties: boolean; thresholds: Record<string, number> };
export type TierChoice = { requiredLevel?: number; tier?: number; name?: string; min: number; max: number };
export type TierGroup = { id: string; label: string; choices: TierChoice[] };
export type PickOption = { id: string; label: string; side: string; count: number; domain: string };
export interface PriceSettings {
  // Only store exceptions to the per-game unique defaults.
  uniqueUnidOnly?: Record<string, boolean>;
  pickRules?: Record<string, PickRules>;
  currencies?: PriceCurrency[];
  tradeOrder?: boolean;
  searchOnOpen?: boolean;
  stayOpen?: boolean;
  salesExpanded?: boolean;
  editDelay?: number;
  defaults?: RuneDefaults;
  detailedMods?: boolean;
  compare?: ComparisonUnit;
  /** The player picked the sort themselves. Older saves stored the default. */
  compareChosen?: boolean;
}
export type ModSource = 'explicit' | 'fractured' | 'desecrated' | 'crafted' | 'implicit' | 'enchant' | 'rune' | 'veiled' | 'mutated' | 'imbued';
export type Range = { min?: number; max?: number };
export type PriceFilter = {
  key: string;
  label: string;
  source: ModSource | 'property' | 'total';
  corruptedEnchant?: boolean;
  runeArt?: RuneArt[];
  value?: number;
  original?: number;
  copiedLabel?: string;
  qualityPreview?: { image: string; title: string };
  step?: number;
  direction?: -1 | 0 | 1;
  fixed?: boolean;
  // Do not relax a roll past a meaningful whole-effect threshold.
  minimumSuggested?: number;
  bounds?: Range;
  tierGroups?: TierGroup[];
  rules?: { id: string; tier?: number }[];
  hiddenSocketCount?: boolean;
  tier?: number;
  rank?: number;
  // Display only. These tiers describe the affixes behind a calculated property.
  propertyTiers?: Array<{ tier: number; side?: string; inferred?: boolean; label: string; affix?: string }>;
  contributors?: Array<{ tier?: number; inferred?: boolean; affix?: string; side?: string }>;
  side?: 'Prefix' | 'Suffix';
  affix?: string;
  inferred?: boolean;
  picked?: boolean;
  secondary?: boolean;
  itemLevelRange?: boolean;
  // A crafting bracket is independent of roll tolerance and the copied value.
  suggestion?: Range;
  suggestionHint?: string;
  basePick?: boolean;
  openAffix?: 'prefix' | 'suffix';
  bloodforged?: boolean;
  unavailable?: string;
};

export interface ExchangePeer {
  name: string;
  /** Shorter name where the list's heading already says the rest. */
  label?: string;
  image?: string;
  /** Number of these needed to produce one of the named item. */
  converts?: { count: number; into: string };
}
export interface ExchangeFamily {
  title: string;
  unit: 'exalted' | 'chaos';
  groups: { label: string; items: ExchangePeer[] }[];
  /** These items have no tier order. Show the most valuable first. */
  byPrice?: boolean;
  /** An associated item from a different market feed. */
  extra?: ExchangePeer;
}

export interface PriceItem {
  revision: number;
  itemClass: string;
  name: string;
  base: string;
  rarity: string;
  /** Quantity for the exchange panel, including single items without a stack line. */
  stackSize?: number;
  family?: ExchangeFamily;
  itemLevel?: number;
  corrupted: boolean;
  mirrored: boolean;
  sanctified: boolean;
  unidentified: boolean;
  uniqueChoices?: Array<{ name: string; image?: string; unidOnly: boolean }>;
  blight?: 'blighted' | 'ravaged';
  canRelaxBase: boolean;
  filters: PriceFilter[];
  propertyRolls?: import('./priceStats.js').PropertyRolls;
  pickCategory?: string;
  pickOptions?: PickOption[];
  pickProperties?: { key: string; label: string }[];
  gear?: PriceGear;
  catalyst?: { types: string[]; selected?: string; copied?: string; quality: number; maximum: number };
}

type PixelSize = { width: number; height: number };
export type PricePanel = { side: 'left' | 'right'; welcome: boolean; currencyHeight?: number };
export interface PriceViewport {
  display: PixelSize;
  scaleFactor: number;
  gameArea?: PixelSize;
  overlay: PixelSize;
  /** Capture in DIPs relative to the overlay (game area when pinned). Never saved. */
  target?: { x: number; y: number; edge: 'left' | 'right'; panelWidth: number };
}

export type TradeLimit = {
  rule: string; seconds: number; used: number; limit: number;
  // Display only. Omitted when all usage expires one window after observedAt.
  expiries?: [at: number, count: number][];
};

export function estimatedTradeUsage(rule: TradeLimit, observedAt: number, now: number) {
  if (now >= observedAt + rule.seconds * 1000) return 0;
  let used = rule.used;
  for (const [at, count] of rule.expiries ?? []) {
    if (at > now) break;
    used -= count;
  }
  return used;
}

export type TradeLimits = {
  pending?: { endpoint: 'search' | 'fetch'; startedAt: number };
  windows: Array<{ endpoint: 'search' | 'fetch'; observedAt: number; rules: TradeLimit[] }>;
  readyAt: number;
  autoAt: number;
};

export interface PriceContext extends PriceSettings {
  tradeLimits: TradeLimits;
  game: OverlayVersion;
  loggedIn: boolean;
  viewport?: PriceViewport;
  leagues: string[];
  league: string;
  status: ListingStatus;
  signedInMode: boolean;
  side: 'left' | 'right';
  tolerance: number;
  item?: PriceItem;
  message?: string;
  defaultChoices?: Partial<Record<GearKind, string[]>>;
}
export interface PriceSelection {
  uniqueName?: string;
  unidOnly?: boolean;
  revision: number;
  league: string;
  status: ListingStatus;
  signedInMode: boolean;
  exactBase: boolean;
  exactRarity?: boolean;
  baseItem?: boolean;
  currency?: PriceCurrency;
  currencies?: PriceCurrency[];
  includeCorrupted: boolean;
  filters: Array<Range & { key: string }>;
}

// An unknown base keeps the conservative default. For a named unique,
// the player's explicit choice takes precedence over the catalog.
export function unidentifiedOnly(item: PriceItem, selection: Pick<PriceSelection, 'uniqueName' | 'unidOnly'>) {
  if (!item.unidentified) return false;
  if (!/^(Unique|Relic)$/.test(item.rarity)) return true;
  if (typeof selection.unidOnly === 'boolean') return selection.unidOnly;
  return item.uniqueChoices?.find(c => c.name === selection.uniqueName)?.unidOnly ?? true;
}

export function uniqueLevelMinimum(name: string, level: number, unidentified: boolean) {
  if (unidentified && name === "Watcher's Eye") return level;
  if (/^Agnerod(?: East| West| North| South)?$/.test(name) && level >= 75) {
    return level >= 82 ? 82 : level >= 80 ? 80 : level >= 78 ? 78 : 75;
  }
}

// A sale is evidence of a completed trade. It must never enter a summary of
// asking prices.
export type ComparedStat = { key: string; label: string; yours: string; amount?: number; listed?: string; difference?: number };
type Comparable = {
  title: string;
  base: string;
  price: { amount: number; currency: string };
  summary?: string[];
  values?: Record<string, number>;
  comparisons?: ComparedStat[];
  rarity?: string;
  requirements?: string[];
  sockets?: string;
  flags?: string[];
  details: Array<string | { text: string; tiers: string[]; states?: string[]; matched: boolean; runeArt?: RuneArt[]; source?: ModSource; statId?: string }>;
};
export type PriceListing = Comparable & {
  kind: 'listing';
  listingId?: string;
  listedAt?: number;
  seller?: string;
  stock?: number;
  /** Trade offered Travel to Hideout. The token itself stays in the main process. */
  travel?: boolean;
};
export type TravelState = 'idle' | 'sending' | 'sent' | { error: string } | { confirm: string };
export type TravelAnswer = { kind: 'sent' } | { kind: 'confirm' | 'error'; message: string };
export type PriceSale = Comparable & { kind: 'sale'; soldAt: number };
export type PriceRow = PriceListing | PriceSale;

export type PriceResponse = {
  rows: PriceListing[];
  progress?: string;
  loginRequired?: boolean;
  total: number;
  inexact: boolean;
  complete?: boolean;
  checkedAt: number;
  cached?: boolean;
  message?: string;
  retryAt?: number;
  readyAt?: number;
  deferred?: boolean;
  manualAt?: number;
  rates?: LocalRates;
};
export type PricePreferences = Pick<PriceContext, 'league' | 'status' | 'signedInMode' | 'side' | 'tolerance'> & PriceSettings;
export type AddLiveResult =
  | { ok: true; name: string; duplicate: boolean }
  | { ok: false; message: string; retryAt?: number; loginRequired?: boolean };

export interface PriceBridge {
  ready(): void;
  start(): Promise<PriceContext>;
  onTradeLimits(callback: (limits: TradeLimits) => void): void;
  onViewport(callback: (view: PriceViewport) => void): void;
  paste(text?: string, fromHotkey?: boolean): Promise<Pick<PriceContext, 'item' | 'message'>>;
  project(revision: number, edit: GearEdit): Promise<Pick<PriceContext, 'item' | 'message'>>;
  sales(selection: PriceSelection): Promise<PriceSale[]>;
  panelLayout(layout: PricePanel): void;
  onCapture(callback: (text: string) => void): void;
  search(selection: PriceSelection, automatic?: boolean): Promise<PriceResponse>;
  rates(revision: number, league: string, currency?: PriceCurrency | 'family' | 'extra'): Promise<LocalRates>;
  openTrade(selection: PriceSelection): Promise<string | undefined>;
  /** Saves this exact search to the Live tab (stopped). */
  addLive(selection: PriceSelection): Promise<AddLiveResult>;
  /** One click, one request. `confirm` is the second click on "Travel anyway?". */
  travel(listingId: string, confirm: boolean): Promise<TravelAnswer>;
  onTravel(callback: (listingId: string, state: TravelState) => void): void;
  cancel(): void;
  close(): void;
  login(): void;
  /** The sign-in window closed; tells whether there is a session now. */
  onSession(callback: (loggedIn: boolean) => void): void;
  preferences(preferences: PricePreferences): void;
}

// Smaller is better for some stats. Always loosen towards worse outcomes,
// including negative rolls, and never round a whole extra arrow down to zero.
export function suggestedRange(filter: PriceFilter, tolerance: number): Range {
  if (filter.suggestion) return { ...filter.suggestion };
  const { value, step = 1, direction = 1, bounds } = filter;
  if (value === undefined) return {};
  if (direction === 0) return { min: value, max: value };
  const delta = filter.fixed ? 0 : Math.abs(value) * tolerance / 100;
  const precision = Math.round(1 / step);
  if (direction < 0) {
    const max = Math.ceil((value + delta) * precision - 1e-7) / precision;
    const ceiling = Math.min(bounds?.max ?? Infinity, value < 0 ? -step : Infinity);
    return { max: Math.min(max, Math.max(value, ceiling)) };
  }
  const min = Math.floor((value - delta) * precision + 1e-7) / precision;
  const floor = Math.max(bounds?.min ?? -Infinity, filter.minimumSuggested ?? -Infinity, value > 0 ? step : -Infinity);
  return { min: Math.max(min, Math.min(value, floor)) };
}

export function adjustValue(current: number, delta: number, step: number, fast: boolean): number {
  return Number((current + Math.sign(delta) * step * (fast ? 10 : 1)).toFixed(3));
}

// Properties use the existing "any tier" rule format, keyed by their stable
// filter IDs so projected values and translated labels don't affect a match.
export const propertyRuleId = (key: string) => 'property:' + key;

export function canPickProperty(row: PriceFilter) {
  return (row.source === 'property' || row.source === 'total') &&
    !row.unavailable && !row.hiddenSocketCount && (row.value ?? 0) > 0 &&
    (!row.itemLevelRange || !!row.suggestion);
}

// Custom choices replace the default modifier picks for this one category.
// A zero threshold means any tier, including an unknown tier.
export function selectedByRule(row: PriceFilter, rules?: PickRules) {
  if (!rules) return !!row.picked;
  if (row.source === 'property' || row.source === 'total') {
    return (rules.properties && !!row.picked) ||
      (rules.thresholds[propertyRuleId(row.key)] === 0 && canPickProperty(row));
  }
  return !!row.rules?.some(({ id, tier }) => {
    const threshold = rules.thresholds[id];
    return threshold === 0 || (tier !== undefined && tier <= threshold);
  });
}

export function baseItemPick(filter: PriceFilter, rarity: string) {
  if (filter.unavailable) return false;
  if (filter.basePick) return true;
  if (rarity === 'Rare') return filter.source === 'fractured' || !!filter.bloodforged;
  if (rarity !== 'Magic' || !['explicit', 'fractured', 'desecrated'].includes(filter.source)) return false;
  return (filter.contributors ?? [filter]).every(part => part.tier === 1 || part.tier === 2);
}
