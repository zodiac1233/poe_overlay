// What the trade site's live connection sends, and the rows we show for a fetch.
// PoE 2 auth confirmed by a browser capture. Result format from Xiletrade:
//   {"auth":true}                         after connecting
//   {"result":"<short-lived token>","count":n}  for each new listing
// Older format: {"new":["<item id>", ...]}.
import { gameText, modText } from '../../shared/gameText.js';

export type LiveMessage =
  | { kind: 'auth'; ok: boolean }
  | { kind: 'result'; token: string; count?: number }
  | { kind: 'ids'; ids: string[] };

/** Safe URL path segment for a live result token (no /, ?, #, whitespace, or traversal). */
const RESULT_TOKEN = /^[A-Za-z0-9._~=-]{1,2048}$/;
const FRAME_RARITIES = ['Normal', 'Magic', 'Rare', 'Unique', 'Gem', 'Currency', 'Divination Card', 'Quest', 'Prophecy', 'Foil', 'Foil'];
const MOD_KEYS = ['enchantMods', 'implicitMods', 'runeMods', 'fracturedMods', 'explicitMods', 'craftedMods', 'desecratedMods', 'bondedMods', 'veiledMods'] as const;

export function parseLiveMessage(text: string): LiveMessage[] {
  let json: any;
  try { json = JSON.parse(text); } catch { return []; }
  if (!json || typeof json !== 'object' || Array.isArray(json)) return [];
  const out: LiveMessage[] = [];
  if (typeof json.auth === 'boolean') out.push({ kind: 'auth', ok: json.auth });
  if (typeof json.result === 'string' && RESULT_TOKEN.test(json.result) && json.result !== '.' && json.result !== '..') {
    out.push({ kind: 'result', token: json.result, ...(Number.isFinite(json.count) && { count: json.count }) });
  }
  if (Array.isArray(json.new)) {
    const ids = json.new.filter((id: unknown): id is string => typeof id === 'string' && /^[0-9a-f]{16,128}$/i.test(id));
    if (ids.length) out.push({ kind: 'ids', ids });
  }
  return out;
}

export interface LiveRow {
  /** The trade listing id. */
  id: string;
  name: string;
  baseType: string;
  rarity?: string;
  price?: { amount: number; currency: string };
  seller?: string;
  indexed?: string;
  /** Short mod lines for the row, already plain text. */
  mods: string[];
  /** True when the listing offers Travel to Hideout. */
  travel: boolean;
}

/** What makes a listing new again: the seller changed the price or relisted it. */
export const listingKey = (row: LiveRow) => `${row.price?.amount ?? ''}|${row.price?.currency ?? ''}|${row.indexed ?? ''}`;

const clean = (value: unknown) => typeof value === 'string' ? gameText(value.slice(0, 350)).trim() : '';

/**
 * Rows for one fetch response. Listings that are gone (gone flag, or no item
 * or listing) are skipped. Hideout tokens are returned separately so they
 * never reach a renderer.
 */
export function liveRows(body: unknown): { rows: LiveRow[]; tokens: Map<string, string> } {
  const rows: LiveRow[] = [];
  const tokens = new Map<string, string>();
  for (const result of Array.isArray((body as any)?.result) ? (body as any).result : []) {
    const item = result?.item; const listing = result?.listing;
    if (typeof result?.id !== 'string' || !item || !listing || result?.gone) continue;
    const price = listing.price;
    const hideout = typeof listing.hideout_token === 'string' && listing.hideout_token ? listing.hideout_token : undefined;
    if (hideout) tokens.set(result.id, hideout);
    const mods: string[] = [];
    for (const key of MOD_KEYS) {
      const list = item[key];
      if (!Array.isArray(list)) continue;
      for (const line of list) {
        const text = modText(line).trim();
        if (text) mods.push(text.slice(0, 200));
        if (mods.length >= 6) break;
      }
      if (mods.length >= 6) break;
    }
    const rarity = clean(item.rarity) || clean(item.frameTypeId) ||
      (Number.isInteger(item.frameType) ? FRAME_RARITIES[item.frameType] : undefined);
    const seller = clean(listing.account?.lastCharacterName) || clean(listing.account?.name) || undefined;
    const currency = clean(price?.currency);
    rows.push({
      id: result.id,
      name: clean(item.name),
      baseType: clean(item.typeLine) || clean(item.baseType),
      ...(rarity && { rarity }),
      ...(price && Number.isFinite(price.amount) && currency && { price: { amount: price.amount, currency } }),
      ...(seller && { seller }),
      ...(typeof listing.indexed === 'string' && { indexed: listing.indexed }),
      mods,
      travel: !!hideout
    });
  }
  return { rows, tokens };
}

/** Parses an integer-seconds or HTTP-date Retry-After header into seconds from now. */
export function parseRetryAfterSeconds(value: string | null | undefined, now = Date.now()): number | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  // Zero gives no pause to keep; a 429 then falls back to its default wait.
  if (/^\d+$/.test(trimmed)) return Number(trimmed) || undefined;
  const parsed = Date.parse(trimmed);
  if (Number.isFinite(parsed) && parsed > now) return Math.ceil((parsed - now) / 1000);
  return undefined;
}

/** WebSocket starts and listing lookups have different limits. A server
 * restriction can outlast the entire retry delay. Never shorten it. */
export function liveStartWaitSeconds(status: number, header: (name: string) => string | null, now = Date.now()): number {
  const retry = parseRetryAfterSeconds(header('retry-after'), now);
  let wait = Number.isFinite(retry) ? retry! : 0;
  for (const rule of (header('x-rate-limit-rules') ?? '').toLowerCase().split(',')) {
    const name = rule.trim();
    if (!/^[a-z0-9-]+$/.test(name)) continue;
    for (const window of (header(`x-rate-limit-${name}-state`) ?? '').split(',')) {
      const restricted = Number(window.split(':')[2]);
      if (Number.isFinite(restricted)) wait = Math.max(wait, restricted);
    }
  }
  return wait || (status === 429 ? 60 : 0);
}

/**
 * How long live lookups should wait, from the trade site's rate limit headers.
 * Live keeps clear of the last part of every window so Price Check, which
 * shares the same limits, always has room. Returns 0 when there is headroom.
 *   x-rate-limit-rules: ip,account
 *   x-rate-limit-ip: 12:4:60,16:12:300        (max:period:penalty)
 *   x-rate-limit-ip-state: 3:4:0,5:12:0       (current:period:restricted)
 */
export function lookupWaitSeconds(header: (name: string) => string | null, share = 0.5): number {
  let wait = 0;
  for (const rule of (header('x-rate-limit-rules') ?? '').split(',').map(r => r.trim().toLowerCase()).filter(Boolean)) {
    if (!/^[a-z0-9-]+$/.test(rule)) continue;
    const limits = (header(`x-rate-limit-${rule}`) ?? '').split(',').map(s => s.split(':').map(Number));
    const states = (header(`x-rate-limit-${rule}-state`) ?? '').split(',').map(s => s.split(':').map(Number));
    limits.forEach(([max, period], i) => {
      const state = states.find(s => s[1] === period) ?? states[i];
      if (!state) return;
      const [current, , restricted] = state;
      if (Number.isFinite(restricted) && restricted > 0) wait = Math.max(wait, restricted);
      if (!(max > 0 && period > 0 && Number.isFinite(current))) return;
      // Live may use only its share of each window. Bound soft pacing on long
      // multi-minute tiers so Live backs off without freezing for hours.
      if (current >= Math.max(1, Math.floor(max * share))) wait = Math.max(wait, Math.min(period, 30));
    });
  }
  return wait;
}

/**
 * The two Travel details the live check log settles. Until then Travel never
 * reports a warning and offers no confirm, so a warning shows as the site's
 * plain message and the player uses the trade site for that one listing.
 */
export const travelProtocol = {
  /** The site's "Travel anyway?" warning in a Travel answer, as text to show. */
  warning(_status: number, _json: unknown): string | undefined { return undefined; },
  /** The request body the site sends when the player confirms the warning. */
  confirmBody(_token: string, _warning: unknown): string | undefined { return undefined; }
};
