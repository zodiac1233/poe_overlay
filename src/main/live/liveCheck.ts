// TEST BUILD ONLY. Records how the official trade site runs a live search and
// travels to a hideout, then checks whether XileHUD can hold the same live
// connection itself. Every game action here needs its own click by the user.
import { app, BrowserWindow, ipcMain, session, shell, type WebContents } from 'electron';
import * as path from 'path';
import { LiveCheckLog, pickHeaders, scrubText, summarizeFetch } from './liveCheckLog.js';
import { buildLiveCheckHtml } from './liveCheckPage.js';
import { parseTradeTarget, POE2_TRADE_ORIGIN, TRADE_ORIGIN, type Game, type LiveTarget } from './liveTarget.js';
import { mergeCookieHeader, readTradeCookies, setHeader } from './liveTransport.js';

interface OwnRun { attempt: 'plain' | 'cookie'; cookies?: Array<{ name: string; value: string }>; target: LiveTarget; }
interface OwnRow { id: string; name: string; price: string; seller: string; travel: boolean; }

const FETCH_SPACING_MS = 2500;
const MAX_FETCHES = 12;

let control: BrowserWindow | undefined;
let site: BrowserWindow | undefined;
let log: LiveCheckLog | undefined;
let lastLive: LiveTarget | undefined;
let lastSiteUrl = '';
let own: OwnRun | undefined;
let ownQueue: string[] = [];
let ownFetches = 0;
let ownTimer: NodeJS.Timeout | undefined;
let ownStopped = false;
const ownTokens = new Map<string, { token: string; referer: string; origin: string; apiRoot: 'trade' | 'trade2'; game: Game }>();
let registered = false;

const userAgent = () => `XileHUD/${app.getVersion()} (+https://github.com/zodiac1233/poe_overlay)`;
const isPoeHost = (url: string) => {
  try { return /(^|\.)pathofexile2?\.com$/i.test(new URL(url).hostname); } catch { return false; }
};
const tradeApi = (url: string) => {
  try {
    const parsed = new URL(url);
    return /(^|\.)pathofexile2?\.com$/i.test(parsed.hostname) && /^\/api\//.test(parsed.pathname);
  } catch { return false; }
};
const endpoint = (url: string) => /\/api\/trade2?\/(search|fetch|whisper|live|data|exchange|history)/.exec(url)?.[1] ?? 'other';

function ensureLog(game: Game): LiveCheckLog {
  if (!log) {
    const created = log = new LiveCheckLog(path.join(app.getPath('userData'), 'live-check'));
    created.write('start', { version: app.getVersion(), electron: process.versions.electron, platform: process.platform, game });
    for (const origin of [TRADE_ORIGIN, POE2_TRADE_ORIGIN]) {
      void session.defaultSession.cookies.get({ url: origin, name: 'POESESSID' })
        .then(cookies => created.addSecret(cookies[0]?.value))
        .catch(() => {});
    }
  }
  return log;
}

function sendState() {
  if (!control || control.isDestroyed()) return;
  control.webContents.send('live-check:state', {
    logFile: log?.file,
    lastLive: lastLive && { game: lastLive.game, league: lastLive.league, searchId: lastLive.searchId, link: lastLive.referer }
  });
}

function sendOwn(event: string, data?: unknown) {
  if (control && !control.isDestroyed()) control.webContents.send('live-check:own', { event, data });
}

// ---------- Part 1: record the official site ----------

function attachRecorder(wc: WebContents) {
  const dbg = wc.debugger;
  const requests = new Map<string, { url: string; kind: string }>();
  const sockets = new Set<string>();
  let fetchSamples = 0;
  let frames = 0;
  try { dbg.attach('1.3'); } catch (error) { log?.write('recorder-attach-failed', String(error)); return; }
  void dbg.sendCommand('Network.enable', { maxPostDataSize: 65536 }).catch(error => log?.write('recorder-enable-failed', String(error)));
  dbg.on('detach', (_event, reason) => log?.write('recorder-detached', { reason }));
  dbg.on('message', (_event, method: string, p: any) => {
    try {
      switch (method) {
        case 'Network.requestWillBeSent': {
          if (!tradeApi(p.request.url)) return;
          const kind = endpoint(p.request.url);
          requests.set(p.requestId, { url: p.request.url, kind });
          log?.write('site-request', {
            id: p.requestId, kind, method: p.request.method, url: p.request.url,
            headers: pickHeaders(p.request.headers),
            body: kind === 'data' ? undefined : scrubText(p.request.postData),
            postNotInline: p.request.hasPostData && !p.request.postData ? true : undefined
          });
          if (p.request.hasPostData && !p.request.postData && kind !== 'data') {
            void dbg.sendCommand('Network.getRequestPostData', { requestId: p.requestId })
              .then((r: any) => log?.write('site-request-body', { id: p.requestId, kind, body: scrubText(r.postData) }))
              .catch(() => undefined);
          }
          return;
        }
        case 'Network.requestWillBeSentExtraInfo': {
          const req = requests.get(p.requestId);
          if (req && req.kind !== 'data') log?.write('site-request-final-headers', { id: p.requestId, kind: req.kind, headers: pickHeaders(p.headers) });
          return;
        }
        case 'Network.responseReceived': {
          const req = requests.get(p.requestId);
          if (req) log?.write('site-response', { id: p.requestId, kind: req.kind, status: p.response.status, headers: pickHeaders(p.response.headers) });
          return;
        }
        case 'Network.loadingFinished': {
          const req = requests.get(p.requestId);
          if (!req || req.kind === 'data') return;
          void dbg.sendCommand('Network.getResponseBody', { requestId: p.requestId }).then((r: any) => {
            const text = r.base64Encoded ? Buffer.from(r.body, 'base64').toString('utf8') : r.body;
            let body: unknown = scrubText(text);
            if (req.kind === 'fetch') {
              try { body = summarizeFetch(JSON.parse(text), fetchSamples++ < 4); } catch { /* keep scrubbed text */ }
            } else if (req.kind === 'search') {
              try { const json = JSON.parse(text); body = { id: json.id, total: json.total, resultCount: json.result?.length, keys: Object.keys(json) }; } catch { /* keep */ }
            }
            log?.write('site-response-body', { id: p.requestId, kind: req.kind, body });
          }).catch(error => log?.write('site-response-body-missing', { id: p.requestId, kind: req.kind, error: String(error) }));
          return;
        }
        case 'Network.loadingFailed': {
          const req = requests.get(p.requestId);
          if (req) log?.write('site-request-failed', { id: p.requestId, kind: req.kind, error: p.errorText, canceled: p.canceled });
          return;
        }
        case 'Network.webSocketCreated': {
          if (!isPoeHost(p.url.replace(/^wss:/, 'https:'))) return;
          sockets.add(p.requestId);
          log?.write('site-ws-created', { id: p.requestId, url: p.url, page: lastSiteUrl || undefined });
          const target = parseTradeTarget(p.url);
          if (target) {
            if (lastSiteUrl && isPoeHost(lastSiteUrl)) target.referer = lastSiteUrl;
            lastLive = target;
            sendState();
          }
          return;
        }
        case 'Network.webSocketWillSendHandshakeRequest':
          if (sockets.has(p.requestId)) log?.write('site-ws-handshake', { id: p.requestId, headers: pickHeaders(p.request.headers) });
          return;
        case 'Network.webSocketHandshakeResponseReceived':
          if (sockets.has(p.requestId)) log?.write('site-ws-handshake-response', { id: p.requestId, status: p.response.status, headers: pickHeaders(p.response.headers) });
          return;
        case 'Network.webSocketFrameReceived':
        case 'Network.webSocketFrameSent':
          if (!sockets.has(p.requestId)) return;
          frames++;
          if (frames <= 400) log?.write(method.endsWith('Received') ? 'site-ws-in' : 'site-ws-out', { id: p.requestId, opcode: p.response.opcode, payload: scrubText(p.response.payloadData) });
          return;
        case 'Network.webSocketFrameError':
          if (sockets.has(p.requestId)) log?.write('site-ws-error', { id: p.requestId, error: p.errorMessage });
          return;
        case 'Network.webSocketClosed':
          if (sockets.has(p.requestId)) log?.write('site-ws-closed', { id: p.requestId });
          return;
      }
    } catch (error) {
      log?.write('recorder-error', { method, error: String(error) });
    }
  });
}

function openSite(game: Game) {
  ensureLog(game);
  if (site && !site.isDestroyed()) { site.show(); site.focus(); return; }
  site = new BrowserWindow({
    width: 1280, height: 900, title: 'XileHUD live check: trade site (recording)', autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  site.on('page-title-updated', event => event.preventDefault());
  site.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\/(www\.)?pathofexile2?\.com\//i.test(url)) void site?.loadURL(url);
    else if (/^https:\/\//i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  attachRecorder(site.webContents);
  site.webContents.on('did-navigate', (_event, url) => { lastSiteUrl = url; log?.write('site-page', { url }); });
  site.webContents.on('did-navigate-in-page', (_event, url) => { lastSiteUrl = url; log?.write('site-page', { url, inPage: true }); });
  site.on('closed', () => { log?.write('site-window-closed'); site = undefined; });
  const start = game === 'poe2' ? `${POE2_TRADE_ORIGIN}/trade` : `${TRADE_ORIGIN}/trade`;
  log?.write('site-window-opened', { start });
  void site.loadURL(start);
}

// ---------- Part 2: XileHUD's own connection ----------

/** Called from the default session's single onBeforeSendHeaders listener. */
export function liveCheckRequestHeaders(details: Electron.OnBeforeSendHeadersListenerDetails): Record<string, string> | undefined {
  if (!own || !control || control.isDestroyed() || details.webContentsId !== control.webContents.id) return undefined;
  if (!/^wss:\/\/(?:[a-z0-9-]+\.)*pathofexile2?\.com\//i.test(details.url)) return undefined;
  const headers: Record<string, string> = { ...details.requestHeaders };
  setHeader(headers, 'Origin', own.target.origin);
  setHeader(headers, 'User-Agent', userAgent());
  if (own.attempt === 'cookie' && own.cookies?.length) {
    const cookieKey = Object.keys(headers).find(key => key.toLowerCase() === 'cookie');
    const merged = mergeCookieHeader(cookieKey ? headers[cookieKey] : undefined, own.cookies);
    if (merged) headers[cookieKey ?? 'Cookie'] = merged;
  }
  log?.write('own-ws-handshake-set', { attempt: own.attempt, headers: pickHeaders(headers) });
  return headers;
}

/** Called from the default session's shared onHeadersReceived listener. */
export function liveCheckResponseHeaders(details: Electron.OnHeadersReceivedListenerDetails): void {
  if (own && control && !control.isDestroyed() && details.webContentsId === control.webContents.id) {
    log?.write('own-ws-handshake-response', { attempt: own.attempt, status: details.statusCode, headers: pickHeaders(details.responseHeaders as any) });
  }
}

function registerSessionHooks() {
  if (registered) return;
  registered = true;
  const filter = { urls: ['wss://www.pathofexile.com/*', 'wss://pathofexile.com/*', 'wss://pathofexile2.com/*', 'wss://www.pathofexile2.com/*', 'wss://*.pathofexile2.com/*'] };
  session.defaultSession.webRequest.onSendHeaders(filter, details => {
    if (own && control && !control.isDestroyed() && details.webContentsId === control.webContents.id) {
      log?.write('own-ws-handshake-sent', { attempt: own.attempt, headers: pickHeaders(details.requestHeaders) });
    }
  });
}

async function tradeFetch(url: string, init: RequestInit & { headers: Record<string, string> }, referer?: string) {
  const send = (withHeader: boolean) => session.defaultSession.fetch(url, {
    ...init, credentials: 'include', ...(referer && { referrer: referer }),
    headers: { ...init.headers, 'User-Agent': userAgent(), ...(referer && withHeader && { Referer: referer }) }
  } as any);
  if (!referer) return send(false);
  try {
    return await send(true);
  } catch (error) {
    // Only a rejected header is safe to retry: nothing was sent.
    if (!/header|referer/i.test(String(error))) throw error;
    log?.write('referer-header-rejected', { error: String(error) });
    return send(false);
  }
}

function scheduleFetch() {
  if (ownTimer || ownStopped || !ownQueue.length) return;
  ownTimer = setTimeout(() => { ownTimer = undefined; void fetchNext(); }, FETCH_SPACING_MS);
}

async function fetchNext() {
  if (!own || ownStopped || !ownQueue.length) return;
  if (ownFetches >= MAX_FETCHES) { log?.write('own-fetch-limit', { skipped: ownQueue.length }); ownQueue = []; return; }
  const target = own.target;
  // Either a live result token (current site) or a comma list of item ids (older format).
  const part = ownQueue.shift()!;
  ownFetches++;
  // Like the site's own script: fetched from the page of the live search.
  const url = `${target.origin}/api/${target.apiRoot}/fetch/${part}?query=${target.searchId}`;
  try {
    const res = await tradeFetch(url, { cache: 'no-store', headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' } }, target.referer);
    const text = await res.text();
    const headers: Record<string, string> = {};
    res.headers.forEach((value, key) => { headers[key] = value; });
    log?.write('own-fetch-response', { status: res.status, url, headers: pickHeaders(headers) });
    if (res.status === 429) { log?.write('own-fetch-stopped-429'); ownQueue = []; sendOwn('note', 'The trade site asked to slow down. Lookups stopped.'); return; }
    let json: any;
    try { json = JSON.parse(text); } catch { log?.write('own-fetch-body', { body: scrubText(text) }); return; }
    log?.write('own-fetch-body', { body: summarizeFetch(json, ownFetches <= 2) });
    const rows: OwnRow[] = [];
    for (const result of Array.isArray(json?.result) ? json.result : []) {
      if (!result?.id) continue;
      const listing = result.listing ?? {};
      if (typeof listing.hideout_token === 'string') {
        ownTokens.set(result.id, { token: listing.hideout_token, referer: target.referer, origin: target.origin, apiRoot: target.apiRoot, game: target.game });
      }
      rows.push({
        id: result.id,
        name: [result.item?.name, result.item?.typeLine].filter(Boolean).join(' '),
        price: listing.price ? `${listing.price.amount} ${listing.price.currency}` : 'no price',
        seller: listing.account?.lastCharacterName || listing.account?.name || '',
        travel: typeof listing.hideout_token === 'string'
      });
    }
    sendOwn('rows', rows);
  } catch (error) {
    log?.write('own-fetch-error', { error: String(error) });
  } finally {
    scheduleFetch();
  }
}

async function ownStart(link: string | undefined, attempt: OwnRun['attempt']): Promise<{ ok: boolean; message?: string; wsUrl?: string; attempt?: string }> {
  const target = link?.trim() ? parseTradeTarget(link) : lastLive;
  if (!target) return { ok: false, message: link?.trim() ? 'That link is not a trade search link.' : 'Paste a trade search link, or run a live search in the trade site window first.' };
  ensureLog(target.game);
  registerSessionHooks();
  let cookies: Array<{ name: string; value: string }> | undefined;
  if (attempt === 'cookie') {
    cookies = await readTradeCookies(target.origin);
    const sessionCookie = cookies.find(c => c.name === 'POESESSID')?.value;
    log?.addSecret(sessionCookie);
    const siteHost = new URL(target.origin).hostname;
    if (!sessionCookie) return { ok: false, message: `Not signed in to ${siteHost} in XileHUD. Sign in using Step 1 first.` };
  }
  own = { attempt, cookies, target };
  ownStopped = false; ownQueue = []; ownFetches = 0;
  log?.write('own-start', { attempt, game: target.game, league: target.league, searchId: target.searchId, origin: target.origin, apiRoot: target.apiRoot, wsUrl: target.wsUrl });
  return { ok: true, wsUrl: target.wsUrl, attempt };
}

function ownEvent(payload: { type: string; data?: string; code?: number; reason?: string; attempt?: string }) {
  if (!own) return;
  const { type } = payload;
  const attempt = payload.attempt === 'cookie' || payload.attempt === 'plain' ? payload.attempt : own.attempt;
  if (type === 'message') {
    const parsed = scrubText(payload.data);
    log?.write('own-ws-in', { attempt, payload: parsed });
    let json: any;
    try { json = JSON.parse(payload.data ?? ''); } catch { return; }
    if (ownStopped) return;
    if (typeof json?.result === 'string') {
      // Result tokens expire quickly: keep only the newest, like Xiletrade does.
      if (ownQueue.length) log?.write('own-result-skipped', { dropped: ownQueue.length, reason: 'newer result arrived' });
      ownQueue = [json.result];
      scheduleFetch();
      return;
    }
    const ids: string[] = Array.isArray(json?.new) ? json.new.filter((id: unknown) => typeof id === 'string') : [];
    for (let i = 0; i < ids.length; i += 10) ownQueue.push(ids.slice(i, i + 10).join(','));
    if (ids.length) scheduleFetch();
    return;
  }
  log?.write('own-ws-' + type.replace(/[^a-z]/g, ''), { attempt, code: payload.code, reason: payload.reason, note: payload.data });
}

function ownStop(reason: string) {
  if (!own) return;
  ownStopped = true;
  ownQueue = [];
  if (ownTimer) { clearTimeout(ownTimer); ownTimer = undefined; }
  log?.write('own-stop', { reason, attempt: own.attempt });
  if (own.cookies) own.cookies = undefined;
}

async function ownTravel(id: string): Promise<{ status?: number; ok?: boolean; message: string }> {
  const entry = ownTokens.get(id);
  if (!entry) return { message: 'This listing has no Travel token.' };
  const body = JSON.stringify({ token: entry.token });
  const whisperUrl = `${entry.origin}/api/${entry.apiRoot}/whisper`;
  log?.write('own-travel-request', { id, url: whisperUrl, body: scrubText(body) });
  try {
    const res = await tradeFetch(whisperUrl, {
      method: 'POST', body, cache: 'no-store', redirect: 'error',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest', Origin: entry.origin }
    }, entry.referer);
    const text = await res.text();
    const headers: Record<string, string> = {};
    res.headers.forEach((value, key) => { headers[key] = value; });
    log?.write('own-travel-response', { id, status: res.status, headers: pickHeaders(headers), body: scrubText(text) });
    let json: any;
    try { json = JSON.parse(text); } catch { /* raw text */ }
    const ok = res.ok && !!json && typeof json === 'object' && json.success !== false && !json.error;
    const message = json?.error?.message ?? (ok ? 'Travel sent.' : json ? JSON.stringify(json).slice(0, 300) : `Non-JSON response (${res.status}).`);
    return { status: res.status, ok, message };
  } catch (error) {
    log?.write('own-travel-error', { id, error: String(error) });
    return { message: String(error) };
  }
}

// ---------- Window and IPC ----------

let ipcReady = false;
function registerIpc() {
  if (ipcReady) return;
  ipcReady = true;
  const fromControl = (event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) => !!control && !control.isDestroyed() && event.sender === control.webContents;
  ipcMain.handle('live-check:open-site', (event, game: Game) => { if (fromControl(event)) openSite(game === 'poe1' ? 'poe1' : 'poe2'); });
  ipcMain.handle('live-check:own-start', (event, link?: string, attempt?: string) =>
    fromControl(event) ? ownStart(typeof link === 'string' ? link : undefined, attempt === 'cookie' ? 'cookie' : 'plain') : { ok: false });
  ipcMain.on('live-check:own-event', (event, payload) => { if (fromControl(event) && payload && typeof payload.type === 'string') ownEvent(payload); });
  ipcMain.handle('live-check:own-stop', (event, reason?: string) => { if (fromControl(event)) ownStop(String(reason ?? 'user')); });
  ipcMain.handle('live-check:own-travel', (event, id: string) => fromControl(event) && typeof id === 'string' ? ownTravel(id) : { message: 'Not allowed' });
  ipcMain.handle('live-check:note', (event, text: string) => { if (fromControl(event)) log?.write('user-note', { text: String(text).slice(0, 500) }); });
  ipcMain.handle('live-check:open-folder', event => { if (fromControl(event) && log) shell.showItemInFolder(log.file); });
  ipcMain.handle('live-check:state', event => fromControl(event) ? {
    logFile: log?.file,
    lastLive: lastLive && { game: lastLive.game, league: lastLive.league, searchId: lastLive.searchId, link: lastLive.referer }
  } : undefined);
}

export function openLiveCheck(game: Game) {
  registerIpc();
  ensureLog(game);
  if (control && !control.isDestroyed()) { control.show(); control.focus(); return; }
  control = new BrowserWindow({
    width: 620, height: 820, title: 'XileHUD live search check (test build)', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'liveCheckPreload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  control.on('page-title-updated', event => event.preventDefault());
  control.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  control.on('closed', () => {
    ownStop('control window closed');
    own = undefined;
    log?.write('control-window-closed');
    control = undefined;
    if (site && !site.isDestroyed()) site.close();
    log = undefined;
  });
  void control.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(buildLiveCheckHtml(game)));
}
