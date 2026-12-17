/**
 * historyRateLimit.ts
 * 
 * Rate limit utilities for trade history:
 * - Calculate next allowed refresh time
 * - Parse rate limit headers from API responses
 * - Update refresh button UI based on rate limit status
 */

import { historyWindows } from '../../../shared/historyLimits';
export { historyDeadline as parseRateLimitHeaders } from '../../../shared/historyLimits';
import { historyState } from './historyData';
import { historyVisible } from './historyView';
import { updateRefreshButtonUI } from './refreshButton';
import { autoRefreshManager } from './autoRefresh';
import { POE1_LEAGUE_ENDED, POE2_LEAGUE_ENDED } from '../../../shared/leagueStatus';

/**
 * Calculate the next allowed refresh timestamp based on:
 * - Global minimum interval (default 5 minutes)
 * - Last fetch timestamp (local or remote)
 * - Rate limit enforcement timestamp
 */
export function nextAllowedRefreshAt(
  state: Pick<typeof historyState, 'globalMinInterval' | 'remoteLastFetchAt' | 'lastRefreshAt' | 'rateLimitUntil'> = historyState
): number {
  const minInterval = state.globalMinInterval || 300_000;
  const base = state.remoteLastFetchAt || state.lastRefreshAt || 0;
  return Math.max(base + minInterval, state.rateLimitUntil || 0);
}

let _refreshBtnTimer: ReturnType<typeof setTimeout> | null = null;
export function stopRefreshCountdown(): void {
  if (_refreshBtnTimer) clearTimeout(_refreshBtnTimer);
  _refreshBtnTimer = null;
}
let _lastRateLimitInfo: { limits: string; state: string; budget: string } | null = null;

/**
 * Store rate limit info from last fetch for display
 */
export function setRateLimitInfo(headers: any): void {
  try {
    const windows = historyWindows(headers);
    const describe = (w: typeof windows[number]) =>
      (w.rule === 'ip' ? 'IP' : 'Account') + ' · ' + formatWindow(w.seconds);
    _lastRateLimitInfo = {
      limits: windows.map(w => `• ${describe(w)} · ${w.limit} requests`).join('\n') || 'Unknown',
      state: windows.map(w => `• ${describe(w)} · ${w.used} used` +
        (w.penalty ? ' · penalty ' + formatReset(w.penalty) : '')).join('\n') || 'Unknown',
      budget: windows.map(w => `• ${describe(w)} · ${Math.max(0, w.limit - w.used)}/${w.limit} remaining`).join('\n') || 'Unknown'
    };
    try {
      (window as any).__lastRateLimitInfo = _lastRateLimitInfo; // expose for UI dialogs
    } catch {}
  } catch (e) {
    console.warn('[RateLimit] Failed to parse rate limit info:', e);
  }
}

// ===== Formatting helpers =====
function formatWindow(periodSec: number): string {
  if (!periodSec || periodSec <= 0) return 'unknown window';
  if (periodSec < 60) return `${periodSec}s`;
  const mins = Math.floor(periodSec / 60);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  const remM = mins % 60;
  return remM ? `${hrs}h ${remM}m` : `${hrs}h`;
}

function formatReset(resetSec: number): string {
  if (resetSec <= 0) return 'soon';
  if (resetSec < 60) return `${resetSec}s`;
  const mins = Math.floor(resetSec / 60);
  if (mins < 60) {
    const secs = resetSec % 60;
    return secs ? `${mins}m ${secs}s` : `${mins}m`;
  }
  const hrs = Math.floor(mins / 60);
  const remM = mins % 60;
  return remM ? `${hrs}h ${remM}m` : `${hrs}h`;
}

/**
 * Update the refresh button UI to reflect current rate limit status.
 * Shows countdown timer if rate limited, enables button if ready.
 * Schedules next update if waiting for rate limit to expire.
 */
export function updateHistoryRefreshButton(): void {
  if (!historyVisible()) return;
  
  // Check global league ended flag first (but allow permanent leagues)
  const isPermanentLeague = /^(standard|hardcore)$/i.test(historyState.league.trim());
  const isPoe1 = ((window as any).__overlayVersionMode || 'poe2') === 'poe1';
  const globalLeagueEnded = (isPoe1 ? POE1_LEAGUE_ENDED : POE2_LEAGUE_ENDED) && !isPermanentLeague;
  
  // Check if current league has ended (either globally or cached 410)
  const leagueEnded = globalLeagueEnded || (historyState.store.endedLeague === historyState.league);
  
  const now = Date.now();
  const nextAt = nextAllowedRefreshAt();
  const waitMs = Math.max(0, nextAt - now);
  const canRefresh = waitMs === 0 && !leagueEnded; // Disable refresh if league ended
  const retryAfterSecs = Math.ceil(waitMs / 1000);
  const autoRefreshActive = autoRefreshManager.isRunning();
  
  updateRefreshButtonUI(canRefresh, retryAfterSecs, autoRefreshActive, _lastRateLimitInfo || undefined, leagueEnded);
  
  // Use one deadline and one visible timer for the button and 429 badge.
  const info = document.getElementById('historyInfoBadge');
  if (info && historyState.lastResponseStatus === 429 && historyState.rateLimitUntil > now) {
    const secs = Math.ceil((historyState.rateLimitUntil - now) / 1000);
    info.textContent = 'Rate limited • ' + (secs >= 60 ? Math.floor(secs / 60) + 'm ' : '') + secs % 60 + 's';
    info.style.display = '';
  } else if (info?.textContent?.startsWith('Rate limited • ')) {
    info.textContent = '';
    info.style.display = 'none';
  }
  stopRefreshCountdown();
  if (waitMs > 0) _refreshBtnTimer = setTimeout(updateHistoryRefreshButton, Math.min(waitMs, 1000));
}
