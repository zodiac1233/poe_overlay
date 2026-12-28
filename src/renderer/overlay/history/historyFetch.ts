/**
 * historyFetch.ts
 * 
 * Trade history API fetching:
 * - Fetch history from GGG API via main process
 * - Handle rate limiting
 * - Process and normalize API responses
 * - Update local store
 * - Trigger UI updates
 */

import { mergeSales } from '../../../shared/historySales';
import { historyState, pendingHistoryDelete, saveHistory } from './historyData';
import { refreshResults } from './historyResults';
import { recomputeTotalsFromEntries } from './historyTotals';
import { nextAllowedRefreshAt, updateHistoryRefreshButton, setRateLimitInfo, parseRateLimitHeaders } from './historyRateLimit';
import { currentLogin, setHistoryAccess, updateSessionUI } from './sessionManager';
import { formatLeagueLabel } from './historyLeague';
import { escapeHtml } from '../utils';
import { POE1_LEAGUE_ENDED, POE2_LEAGUE_ENDED, LEAGUE_ENDED_MESSAGE, LEAGUE_ENDED_TOOLTIP } from '../../../shared/leagueStatus';

// Tab activation, manual refresh and the timer can all overlap. Each league
// selection has its own store. A new sign-in supersedes any in-flight fetch.
const pendingRefreshes = new WeakMap<object, number>();

function isPoe1Mode(): boolean {
  try {
    return ((window as any).__overlayVersionMode || 'poe2') === 'poe1';
  } catch {
    return false;
  }
}

function extractRowsFromResponse(res: any): any[] {
  if (!res) return [];
  const payload = (res as any).data ?? res;
  if (Array.isArray(payload?.result)) return payload.result;
  if (Array.isArray(payload?.entries)) return payload.entries;
  if (Array.isArray(payload)) return payload;
  return [];
}

function showInfoBadge(message: string, duration = 4000): void {
  const info = document.getElementById('historyInfoBadge');
  if (!info) return;
  info.textContent = message;
  (info as HTMLElement).style.display = '';
  window.setTimeout(() => {
    if (info.textContent === message) {
      (info as HTMLElement).style.display = 'none';
    }
  }, duration);
}

// Auto-detection removed to prevent rate-limit loops when users have no history in their league

async function handleRateLimitedResponse(
  res: any,
  histList: HTMLElement,
  renderListCallback: (renderDetailCallback: (idx: number) => void) => void,
  renderDetailCallback: (idx: number) => void
): Promise<void> {
  // A failed attempt must not change the displayed last successful sync.
  if (res.headers) setRateLimitInfo(res.headers);
  const retry = Number(res.retryAfter);
  // XileHUD's own check answers with saved headers. Their windows started long
  // ago, so only the remaining wait counts.
  const headers = res.local ? {} : { ...res.headers };
  if (retry > 0 && !headers['retry-after']) headers['retry-after'] = String(Math.ceil(retry));
  historyState.rateLimitUntil = Math.max(historyState.rateLimitUntil || 0,
    parseRateLimitHeaders(headers, 429), retry > 0 ? Date.now() + retry * 1000 : 0);

  historyState.lastResponseStatus = 429;
  try { updateHistoryRefreshButton(); } catch {}

  if (!historyState.store.entries?.length) {
    histList.innerHTML = '<div class="no-mods" style="padding:8px;">Trade history is rate limited. Wait for the countdown before refreshing.</div>';
  } else {
    refreshResults(renderListCallback, renderDetailCallback);
  }
}

/**
 * Refresh trade history from GGG API.
 * 
 * Workflow:
 * 1. Call main process to fetch history
 * 2. Handle rate limiting (show countdown)
 * 3. Handle auth failures (prompt login)
 * 4. Process successful response:
 *    - Normalize API data
 *    - Merge with existing store
 *    - Recalculate totals
 *    - Save to disk
 *    - Update UI
 * 5. Send to popout window if open
 * 
 * @returns true if successful, undefined/void on failure
 */
export async function refreshHistory(
  renderListCallback: (renderDetailCallback: (idx: number) => void) => void,
  renderDetailCallback: (idx: number) => void
): Promise<boolean | void> {
  // PoE1 merchant history is now enabled - removed PoE1 mode check
  
  if (historyState.store.unreadable) return;

  // Defensive: log the types we were passed (helps diagnose minified t() errors)
  try {
    const rlType = typeof renderListCallback;
    const rdType = typeof renderDetailCallback;
    if (rlType !== 'function' || rdType !== 'function') {
      console.warn('[History] refreshHistory called with non-function callbacks', { rlType, rdType, renderListCallback, renderDetailCallback });
      return; // Abort to avoid mysterious "t is not a function" crashes
    }
  } catch {}
  const histList = document.getElementById("historyList");
  const histDet = document.getElementById("historyDetail");
  if (!histList || !histDet) return;
  
  // Check if league has been explicitly set by user
  if (!historyState.leagueExplicitlySet) {
    (histList as HTMLElement).innerHTML = `
      <div class="no-mods" style="padding:16px;line-height:1.6;">
        <div style="font-size:14px;font-weight:500;margin-bottom:12px;">👋 Welcome to Merchant History!</div>
        <div style="font-size:13px;color:#bbb;">Select your trade league above, then sign in to see your trades.</div>
      </div>`;
    console.log('[History] League not explicitly set – showing welcome message');
    return;
  }
  
  // Check global league ended flag first (but allow permanent leagues)
  const isPermanentLeague = /^(standard|hardcore)$/i.test(historyState.league.trim());
  const isPoe1 = isPoe1Mode();
  const globalLeagueEnded = (isPoe1 ? POE1_LEAGUE_ENDED : POE2_LEAGUE_ENDED) && !isPermanentLeague;
  
  if (globalLeagueEnded) {
    console.log(`[History] Global ${isPoe1 ? 'POE1' : 'POE2'}_LEAGUE_ENDED flag is true - skipping fetch for "${historyState.league}"`);
    
    // Show cached data if available
    if (historyState.store.entries && historyState.store.entries.length > 0) {
      refreshResults(renderListCallback, renderDetailCallback);
    } else {
      (histList as HTMLElement).innerHTML = '<div class="no-mods" style="padding:8px;">This league has ended. No trade history available.</div>';
    }
    
    // Show global league ended badge
    const info = document.getElementById("historyInfoBadge");
    if (info) {
      (info as HTMLElement).style.display = "";
      (info as HTMLElement).textContent = LEAGUE_ENDED_MESSAGE;
      (info as HTMLElement).title = LEAGUE_ENDED_TOOLTIP;
    }
    
    try { updateHistoryRefreshButton(); } catch {}
    return;
  }
  
  // Check if current league matches a league we know has ended (cached from previous 410)
  if (historyState.store.endedLeague && historyState.store.endedLeague === historyState.league) {
    console.log(`[History] League "${historyState.league}" already marked as ended - skipping fetch`);
    
    // Show cached data if available
    if (historyState.store.entries && historyState.store.entries.length > 0) {
      refreshResults(renderListCallback, renderDetailCallback);
    } else {
      (histList as HTMLElement).innerHTML = '<div class="no-mods" style="padding:8px;">This league has ended. No trade history available.</div>';
    }
    
    // Show league ended badge
    const info = document.getElementById("historyInfoBadge");
    if (info) {
      (info as HTMLElement).style.display = "";
      (info as HTMLElement).textContent = LEAGUE_ENDED_MESSAGE;
      (info as HTMLElement).title = LEAGUE_ENDED_TOOLTIP;
    }
    
    try { updateHistoryRefreshButton(); } catch {}
    return;
  }
  
  const login = currentLogin();
  if (login === null || pendingRefreshes.get(historyState.store) === login) return;
  // Show loading state only if we don't already have cached entries in the store
  if (!historyState.store.entries || historyState.store.entries.length === 0) {
    (histList as HTMLElement).innerHTML = '<div class="no-mods" style="padding:8px;">Loading…</div>';
  }
  
  const league = historyState.league;
  const store = historyState.store;
  const isCurrent = () => currentLogin() === login && historyState.league === league && historyState.store === store;
  pendingRefreshes.set(store, login);
  try {
    const res = await (window as any).electronAPI.poeFetchHistory(league);
    const deletion = pendingHistoryDelete(store);
    if (deletion) await deletion;
    // Changing leagues while a request is in flight must never mix two histories.
    if (!isCurrent() || (res?.league && res.league !== league)) return;
    
    if (res?.loginRequired) {
      await updateSessionUI();
      return;
    }
    // Track last response status for debugging
    if (res?.status !== undefined) {
      historyState.lastResponseStatus = res.status;
    }
    
    // ========== Handle Rate Limiting ==========
    if ((res as any)?.rateLimited) {
      await handleRateLimitedResponse(res, histList, renderListCallback, renderDetailCallback);
      return;
    }
    
    // ========== Handle League Ended ==========
    if ((res as any)?.leagueEnded) {
      historyState.lastRefreshAt = Date.now();
      
      // Save the name of the league that ended
      historyState.store.endedLeague = historyState.league;
      const saved = await saveHistory(store, league);
      if (!isCurrent()) return;
      
      // Show cached data if available
      if (historyState.store.entries && historyState.store.entries.length > 0) {
        // Re-render from cache
        refreshResults(renderListCallback, renderDetailCallback);
      } else {
        // No cached data
        (histList as HTMLElement).innerHTML = '<div class="no-mods" style="padding:8px;">This league has ended. No trade history available.</div>';
      }
      
      // Show league ended badge with tooltip
      const info = document.getElementById("historyInfoBadge");
      if (info) {
        (info as HTMLElement).style.display = "";
        (info as HTMLElement).textContent = saved ? LEAGUE_ENDED_MESSAGE : 'League ended. Could not save history.';
        (info as HTMLElement).title = LEAGUE_ENDED_TOOLTIP;
        // Keep the badge visible permanently for ended leagues
      }
      
      try { updateHistoryRefreshButton(); } catch {}
      return;
    }
    
    // ========== Handle Fetch Failure ==========
    if (!(res as any)?.ok) {
      if (res?.status !== 401) {
        historyState.rateLimitUntil = Math.max(historyState.rateLimitUntil || 0,
          Date.now() + 30_000, parseRateLimitHeaders(res?.headers ?? {}, res?.status));
      }
      
      // Only a current 401 invalidates the login. A failed request, a busy
      // site or an unexpected page shouldn't make a signed-in user log in again.
      if (res?.status === 401) {
        setHistoryAccess(false);
      } else {
        showInfoBadge('Could not refresh history');
        if (!historyState.store.entries.length) {
          histList.innerHTML = '<div class="no-mods" style="padding:8px;">Could not load Merchant History. Try refreshing later.</div>';
        }
      }

      if (historyState.store.entries.length) {
        // Re-render from cache
        refreshResults(renderListCallback, renderDetailCallback);
      }

      try { updateHistoryRefreshButton(); } catch {}
      return;
    }
    
    setHistoryAccess(true);
    // Successful empty responses count towards the same cooldown as trades.
    const lf = Number((res as any)?.lastFetchAt || 0) || 0;
    if (lf) historyState.remoteLastFetchAt = lf;

    const mi = Number((res as any)?.minInterval || 0) || 0;
    if (mi > 0) historyState.globalMinInterval = mi;

    // Store rate limit info from headers for display
    if ((res as any)?.headers) {
      try { setRateLimitInfo((res as any).headers); } catch {}
      try {
        const until = parseRateLimitHeaders((res as any).headers, (res as any)?.status);
        if (typeof until === 'number') {
          historyState.rateLimitUntil = until > Date.now() ? until : 0;
        }
      } catch (e) {
        console.warn('[History] Failed to interpret rate limit headers', e);
      }
    }

    const rows = extractRowsFromResponse(res);

    // A quiet league may have no trades. Keep any local history visible.
    if (!rows || rows.length === 0) {
      const hasExistingEntries = Array.isArray(historyState.store.entries) && historyState.store.entries.length > 0;
      const leagueLabel = formatLeagueLabel(historyState.league);

      const now = Date.now();
      historyState.lastRefreshAt = now;
      historyState.store.lastFetchAt = now;

      // Save timestamp even when no data returned (critical for rate limiting!)
      const saved = await saveHistory(store, league);
      if (!isCurrent()) return;
      if (!hasExistingEntries) {
        histList.innerHTML = `<div class="no-mods" style="padding:8px;">No merchant trades yet in ${escapeHtml(leagueLabel)}. Use the league button above to change leagues.</div>`;
      } else {
        refreshResults(renderListCallback, renderDetailCallback, historyState.selectedIndex, true);
        if (saved) showInfoBadge('No new trades. Showing saved history.');
      }
      if (!saved) showInfoBadge('Could not save history.', 8000);

      try { updateHistoryRefreshButton(); } catch {}
      return;
    }
    
    // ========== Normalize and Merge Data ==========
    const { newCount, replacedCount, incompleteCount, backfilledCount } = mergeSales(store.entries, rows, store.deleted);
    let needsPersist = newCount + replacedCount + backfilledCount > 0;

    // Log summary
    if (incompleteCount > 0) {
      console.warn(`[History] Received ${incompleteCount} incomplete ${incompleteCount === 1 ? 'entry' : 'entries'} (item: null). Keeping for price data - will be replaced when complete data arrives.`);
    }
    if (replacedCount > 0) {
      console.log(`[History] ✅ Replaced ${replacedCount} incomplete ${replacedCount === 1 ? 'entry' : 'entries'} with complete data!`);
      showInfoBadge(`✅ Updated ${replacedCount} ${replacedCount === 1 ? 'entry' : 'entries'} with complete data!`, 4000);
    }
    if (newCount > 0) {
      console.log(`[History] Added ${newCount} new ${newCount === 1 ? 'entry' : 'entries'}`);
    }

    if (needsPersist) {
      historyState.store.lastSync = Date.now();
      
      // Reconcile totals with entries to avoid drift
      try { recomputeTotalsFromEntries(historyState.store); } catch {}
    }
    
    const prevLastFetch = Number(historyState.store.lastFetchAt || 0);
    const fetchTimestamp = historyState.remoteLastFetchAt || Date.now();
    if (fetchTimestamp && fetchTimestamp !== prevLastFetch) {
      historyState.store.lastFetchAt = fetchTimestamp;
      needsPersist = true;
    }
    
    const refreshTs = historyState.store.lastFetchAt || historyState.remoteLastFetchAt || Date.now();
    historyState.lastRefreshAt = refreshTs;
    historyState.store.lastFetchAt = refreshTs;
    refreshResults(renderListCallback, renderDetailCallback);

    if (needsPersist && !await saveHistory(store, league) && isCurrent()) {
      showInfoBadge('Could not save history. New trades are in memory only.', 8000);
    }

    try {
      updateHistoryRefreshButton();
    } catch {}
    
    if (!isCurrent()) return;

    return true;
  } catch (e) {
    if (!isCurrent()) return;
    console.error('[History] Exception during refresh:', e);
    
    // Re-render from cache if we have it
    if (historyState.store.entries && historyState.store.entries.length > 0) {
      refreshResults(renderListCallback, renderDetailCallback);
    } else {
      // No cache - show error message
      (histList as HTMLElement).innerHTML =
        '<div class="no-mods" style="padding:8px;">Could not load Merchant History (timeout or network error).<br/><br/>Check your connection, verify you are signed in to pathofexile.com, and click Refresh to try again.</div>';
    }
    
    try { updateHistoryRefreshButton(); } catch {}
  } finally {
    if (pendingRefreshes.get(store) === login) pendingRefreshes.delete(store);
  }
}

/**
 * Refresh history if rate limit allows, otherwise just re-render from cache.
 * 
 * @param origin - Optional string describing where the refresh was triggered from
 * @returns true if fetch was allowed, false if rate limited
 */
export async function refreshHistoryIfAllowed(
  origin: string | undefined,
  renderListCallback: (renderDetailCallback: (idx: number) => void) => void,
  renderDetailCallback: (idx: number) => void
): Promise<boolean | void> {
  // PoE1 merchant history is now enabled - removed PoE1 mode check
  
  try {
    if (typeof renderListCallback !== 'function' || typeof renderDetailCallback !== 'function') {
      console.warn('[History] refreshHistoryIfAllowed invoked with bad callbacks', { origin, renderListCallbackType: typeof renderListCallback, renderDetailCallbackType: typeof renderDetailCallback });
      return; 
    }
  } catch {}
  
  const now = Date.now();
  const nextAt = nextAllowedRefreshAt();
  
  if (now < nextAt) {
    // Rate limited - just re-render from cache
    // Navigation already rendered this snapshot in onEnterView.
    if (origin !== 'nav') refreshResults(renderListCallback, renderDetailCallback);
    updateHistoryRefreshButton();
    return false;
  }
  
  // Allowed - fetch from API
  return await refreshHistory(renderListCallback, renderDetailCallback);
}
