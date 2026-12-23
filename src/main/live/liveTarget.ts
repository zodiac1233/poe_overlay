// Pure helpers for trade live searches. No Electron imports, so tests can load them.
import { isLiveLeague, isLiveSearchId } from '../../shared/liveSearch.js';

export type Game = 'poe1' | 'poe2';
export interface LiveTarget {
  game: Game;
  league: string;
  searchId: string;
  origin: string;
  apiRoot: 'trade' | 'trade2';
  wsUrl: string;
  referer: string;
}

export const TRADE_ORIGIN = 'https://www.pathofexile.com';
export const POE2_TRADE_ORIGIN = 'https://pathofexile2.com';
export const tradeOriginFor = (game: Game) => game === 'poe2' ? POE2_TRADE_ORIGIN : TRADE_ORIGIN;
export const tradeWsOriginFor = (game: Game) => game === 'poe2' ? 'wss://pathofexile2.com' : 'wss://www.pathofexile.com';

const TRADE_HOST = /(^|\.)pathofexile2?\.com$/i;
const POE2_HOST = /(^|\.)pathofexile2\.com$/i;

/** Accepts a pathofexile.com / pathofexile2.com trade search link or live socket URL. */
export function parseTradeTarget(input: string): LiveTarget | undefined {
  let url: URL;
  let parts: string[];
  try {
    url = new URL(input.trim());
    if (url.protocol !== 'https:' && url.protocol !== 'wss:') return undefined;
    if (!TRADE_HOST.test(url.hostname)) return undefined;
    parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  } catch {
    return undefined;
  }
  let game: Game | undefined;
  let league = '';
  let searchId = '';
  let extra: string[] = [];
  let explicitApiRoot: 'trade' | 'trade2' | undefined;
  const at = (word: string) => parts.indexOf(word);
  if (parts[0] === 'api' && (parts[1] === 'trade2' || parts[1] === 'trade') && parts[2] === 'live') {
    explicitApiRoot = parts[1];
    const rest = parts.slice(3);
    const hasPoe2Seg = rest[0] === 'poe2';
    game = parts[1] === 'trade2' || hasPoe2Seg || POE2_HOST.test(url.hostname) ? 'poe2' : 'poe1';
    if (game === 'poe2' && hasPoe2Seg) rest.shift();
    [league, searchId, ...extra] = rest;
  } else if (at('search') >= 0) {
    const rest = parts.slice(at('search') + 1);
    game = parts[0] === 'trade2' || rest[0] === 'poe2' || POE2_HOST.test(url.hostname) ? 'poe2' : 'poe1';
    if (rest[0] === 'poe2') rest.shift();
    [league, searchId, ...extra] = rest;
  }
  if (extra.length > 1 || (extra.length === 1 && extra[0].toLowerCase() !== 'live')) return undefined;
  if (!game || !isLiveLeague(league) || !isLiveSearchId(searchId)) return undefined;
  const cleanLeague = league.trim();
  const enc = encodeURIComponent(cleanLeague);
  // Both pathofexile2.com (PoE 2) and www.pathofexile.com (PoE 1) serve their API under /api/trade/.
  const apiRoot: 'trade' | 'trade2' = explicitApiRoot ?? 'trade';
  // Preserve explicit wss:// host when recording the live site directly, otherwise
  // route PoE 2 through pathofexile2.com (where PoE 2 live search runs) and PoE 1 through www.pathofexile.com.
  const origin = url.protocol === 'wss:' ? `https://${url.host}` : tradeOriginFor(game);
  const wsOrigin = url.protocol === 'wss:' ? `wss://${url.host}` : tradeWsOriginFor(game);
  return game === 'poe2'
    ? {
        game, league: cleanLeague, searchId, origin, apiRoot,
        wsUrl: url.protocol === 'wss:' ? url.toString() : `${wsOrigin}/api/${apiRoot}/live/poe2/${enc}/${searchId}`,
        referer: `${origin}/trade/search/poe2/${enc}/${searchId}`
      }
    : {
        game, league: cleanLeague, searchId, origin, apiRoot,
        wsUrl: url.protocol === 'wss:' ? url.toString() : `${wsOrigin}/api/${apiRoot}/live/${enc}/${searchId}`,
        referer: `${origin}/trade/search/${enc}/${searchId}`
      };
}
