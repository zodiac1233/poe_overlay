// Live search connections. Electron 28's main process has no WebSocket, so the
// sockets live in one hidden, sandboxed window that can only reach the trade
// site's live endpoint. Main tells it to open and close sockets; it reports
// back open, message and close. Handshake headers and HTTP status are handled
// in main so expired sessions (401/403) stop immediately without retrying.
import { app, BrowserWindow, ipcMain, session } from 'electron';
import * as path from 'path';
import type { Connect, SocketHandlers } from './liveSession.js';
import { liveStartWaitSeconds } from './liveMessages.js';
import { TRADE_ORIGIN } from './liveTarget.js';

const LIVE_URL = /^wss:\/\/(?:[a-z0-9-]+\.)*pathofexile2?\.com\/api\/trade2?\/live\//i;
const LIVE_CSP_CONNECT = 'wss://www.pathofexile.com wss://pathofexile.com wss://pathofexile2.com wss://www.pathofexile2.com wss://*.pathofexile.com wss://*.pathofexile2.com';

export const liveUserAgent = () => `XileHUD/${app.getVersion()} (+https://github.com/zodiac1233/poe_overlay)`;

/** Sets a header key case-insensitively without creating duplicate keys. */
export function setHeader(headers: Record<string, string>, name: string, value: string): void {
  const existing = Object.keys(headers).find(key => key.toLowerCase() === name.toLowerCase());
  headers[existing ?? name] = value;
}

/**
 * Merges cookies into an existing Cookie header without overwriting cookies
 * Chromium already attached (such as cf_clearance) or duplicating names.
 */
export function mergeCookieHeader(existing: string | undefined, pairs: ReadonlyArray<{ name: string; value: string }>): string | undefined {
  const present = new Set<string>();
  const parts: string[] = [];
  if (existing) {
    for (const part of existing.split(';')) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const eq = trimmed.indexOf('=');
      if (eq > 0) present.add(trimmed.slice(0, eq).trim());
      parts.push(trimmed);
    }
  }
  for (const { name, value } of pairs) {
    if (!name || !value || present.has(name)) continue;
    present.add(name);
    parts.push(`${name}=${value}`);
  }
  return parts.length ? parts.join('; ') : undefined;
}

export async function readSessionCookie(origin = TRADE_ORIGIN): Promise<string | undefined> {
  const cookies = await session.defaultSession.cookies.get({ url: origin, name: 'POESESSID' }).catch(() => []);
  return cookies[0]?.value || undefined;
}

export async function readTradeCookies(origin = TRADE_ORIGIN): Promise<Array<{ name: string; value: string }>> {
  const cookies = await session.defaultSession.cookies.get({ url: origin }).catch(() => []);
  return cookies.filter(c => c.name && c.value).map(c => ({ name: c.name, value: c.value }));
}

function originFromWsUrl(wsUrl: string): string {
  try {
    const parsed = new URL(wsUrl);
    if (/(^|\.)pathofexile2?\.com$/i.test(parsed.hostname)) return `https://${parsed.host}`;
  } catch {}
  return TRADE_ORIGIN;
}

function buildSocketPage(connectSrc: string): string {
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; connect-src ${connectSrc}">
</head><body><script>
(() => {
  const sockets = new Map();
  window.liveSocket.onCommand(command => {
    if (command.op === 'close') { const s = sockets.get(command.key); sockets.delete(command.key); try { s && s.close(1000); } catch {} return; }
    if (command.op !== 'open') return;
    let socket;
    try { socket = new WebSocket(command.url); } catch (e) { window.liveSocket.send({ key: command.key, type: 'close', code: 0 }); return; }
    sockets.set(command.key, socket);
    socket.onopen = () => window.liveSocket.send({ key: command.key, type: 'open' });
    socket.onmessage = e => { if (typeof e.data === 'string') window.liveSocket.send({ key: command.key, type: 'message', data: e.data }); };
    socket.onclose = e => { sockets.delete(command.key); window.liveSocket.send({ key: command.key, type: 'close', code: e.code }); };
  });
  window.liveSocket.send({ type: 'ready' });
})();
</script></body></html>`;
}

export interface LiveTransportOptions {
  urlPattern?: RegExp;
  connectSrc?: string;
  readCookies?: (origin: string) => Promise<Array<{ name: string; value: string }>>;
}

export interface LiveTransport {
  connect(wsUrl: string): Connect;
  requestHeaders(details: Electron.OnBeforeSendHeadersListenerDetails): Record<string, string> | undefined;
  /** Seconds to hold new Live starts, even for other saved searches. */
  responseHeaders(details: Electron.OnHeadersReceivedListenerDetails): number;
  close(): void;
}

export function createLiveTransport(options: LiveTransportOptions = {}): LiveTransport {
  const urlPattern = options.urlPattern ?? LIVE_URL;
  const pageHtml = buildSocketPage(options.connectSrc ?? LIVE_CSP_CONNECT);
  const readCookies = options.readCookies ?? readTradeCookies;

  let host: BrowserWindow | undefined;
  let ready: Promise<void> | undefined;
  let seq = 0;
  const handlers = new Map<number, { h: SocketHandlers; url: string }>();
  /** Latest HTTP handshake status seen per socket URL for this host window. */
  const handshakeStatus = new Map<string, number>();
  /** Trade cookies (POESESSID, cf_clearance, etc.) per target origin, read fresh before each connect. */
  const cookiesByOrigin = new Map<string, Array<{ name: string; value: string }>>();

  function ensureHost(): Promise<void> {
    if (host && !host.isDestroyed() && ready) return ready;
    const window = host = new BrowserWindow({
      show: false, width: 200, height: 100, skipTaskbar: true, focusable: false,
      webPreferences: {
        preload: path.join(__dirname, 'liveSocketPreload.js'),
        contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false
      }
    });
    const ipc = window.webContents.ipc;
    ready = new Promise<void>((resolve, reject) => {
      let settled = false;
      const done = (error?: Error) => {
        if (settled) return;
        settled = true;
        if (error) reject(error);
        else resolve();
      };
      ipc.on('live-socket:event', (_event, message: any) => {
        if (window.isDestroyed()) return;
        if (message?.type === 'ready') { done(); return; }
        if (!message || typeof message.key !== 'number') return;
        const entry = handlers.get(message.key);
        if (!entry) return;
        if (message.type === 'open') {
          handshakeStatus.delete(entry.url);
          entry.h.open();
        } else if (message.type === 'message' && typeof message.data === 'string') {
          entry.h.message(message.data);
        } else if (message.type === 'close') {
          handlers.delete(message.key);
          const status = handshakeStatus.get(entry.url);
          handshakeStatus.delete(entry.url);
          const refused = status === 401 || status === 403;
          entry.h.close({ code: Number(message.code) || undefined, ...(refused && { refused: true }) });
        }
      });
      const fail = () => {
        done(new Error('Live socket host failed to start.'));
        if (!window.isDestroyed()) window.destroy();
      };
      window.webContents.once('did-fail-load', fail);
      window.webContents.once('preload-error', fail);
      window.webContents.once('render-process-gone', fail);
      window.on('closed', () => {
        done(new Error('Live socket host closed.'));
        if (host === window) { host = undefined; ready = undefined; }
        handshakeStatus.clear();
        for (const [key, entry] of [...handlers]) {
          handlers.delete(key);
          entry.h.close({ code: 1006 });
        }
      });
    });
    // Prevent unhandled rejection if caller doesn't await before close.
    ready.catch(() => {});
    void window.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(pageHtml)).catch(() => {
      if (!window.isDestroyed()) window.destroy();
    });
    return ready;
  }

  // Keep global ipcMain unused; each host window uses its own scoped webContents.ipc.
  void ipcMain;

  return {
    connect(wsUrl: string): Connect {
      return (h: SocketHandlers) => {
        const key = ++seq;
        let closed = false;
        handlers.set(key, { h, url: wsUrl });
        void (async () => {
          const origin = originFromWsUrl(wsUrl);
          cookiesByOrigin.set(origin, await readCookies(origin));
          await ensureHost();
          if (closed) return;
          if (!host || host.isDestroyed()) {
            if (handlers.delete(key)) h.close({ code: 1006 });
            return;
          }
          host.webContents.send('live-socket:command', { op: 'open', key, url: wsUrl });
        })().catch(() => { if (handlers.delete(key)) h.close({ code: 1006 }); });
        return {
          close() {
            closed = true;
            const entry = handlers.get(key);
            if (!entry) return;
            handlers.delete(key);
            handshakeStatus.delete(entry.url);
            if (host && !host.isDestroyed()) host.webContents.send('live-socket:command', { op: 'close', key });
          }
        };
      };
    },

    requestHeaders(details: Electron.OnBeforeSendHeadersListenerDetails): Record<string, string> | undefined {
      if (!host || host.isDestroyed() || details.webContentsId !== host.webContents.id) return undefined;
      if (!urlPattern.test(details.url)) return undefined;
      const origin = originFromWsUrl(details.url);
      const headers: Record<string, string> = { ...details.requestHeaders };
      setHeader(headers, 'Origin', origin);
      setHeader(headers, 'User-Agent', liveUserAgent());
      const cookieKey = Object.keys(headers).find(key => key.toLowerCase() === 'cookie');
      const merged = mergeCookieHeader(cookieKey ? headers[cookieKey] : undefined, cookiesByOrigin.get(origin) ?? []);
      if (merged) headers[cookieKey ?? 'Cookie'] = merged;
      return headers;
    },

    responseHeaders(details: Electron.OnHeadersReceivedListenerDetails): number {
      if (!host || host.isDestroyed() || details.webContentsId !== host.webContents.id) return 0;
      if (!urlPattern.test(details.url)) return 0;
      handshakeStatus.set(details.url, details.statusCode);
      const headers = new Map<string, string>();
      for (const [name, values] of Object.entries(details.responseHeaders ?? {})) {
        if (/^(retry-after$|x-rate-limit-)/i.test(name)) headers.set(name.toLowerCase(), values.join(','));
      }
      return liveStartWaitSeconds(details.statusCode, name => headers.get(name) ?? null);
    },

    close(): void {
      cookiesByOrigin.clear();
      handshakeStatus.clear();
      if (host && !host.isDestroyed()) host.destroy();
    }
  };
}

const defaultTransport = createLiveTransport();
export const socketConnect = (wsUrl: string): Connect => defaultTransport.connect(wsUrl);
export const liveRequestHeaders = (details: Electron.OnBeforeSendHeadersListenerDetails) => defaultTransport.requestHeaders(details);
export const liveResponseHeaders = (details: Electron.OnHeadersReceivedListenerDetails) => defaultTransport.responseHeaders(details);
export const closeLiveTransport = () => defaultTransport.close();
