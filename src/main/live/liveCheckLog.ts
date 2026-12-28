// Opt-in test log for Travel answers. Everything passes through scrub()
// and guard() before it reaches disk: cookie values, session ids and token
// signatures never do. Cookie headers are reduced to cookie names.
import { app } from 'electron';
import * as fs from 'fs';
import * as path from 'path';

const JWT = /^[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}$/;
const SECRET_KEY = /token|sess|cookie|csrf|secret|password|authorization/i;
const JWT_ANYWHERE = /([A-Za-z0-9_-]{8,})\.([A-Za-z0-9_-]{8,})\.[A-Za-z0-9_-]{8,}/g;
const HEX32 = /(?<![0-9a-f])[0-9a-f]{32}(?![0-9a-f])/gi;
const HEADER_ALLOW = /^(origin|referer|user-agent|content-type|content-length|accept|x-requested-with|host|upgrade|connection|sec-websocket-(protocol|version|extensions)|retry-after|x-rate-limit-.*|date|server|cf-cache-status|cf-ray|location|cache-control|vary)$/i;

function shorten(value: string): string {
  return value.length <= 12 ? '[redacted]' : `${value.slice(0, 6)}...[${value.length} chars]`;
}

function decodeJwt(value: string, depth: number): unknown {
  const [head, body] = value.split('.');
  try {
    const json = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
    return { jwt: { header: scrub(json(head), depth + 1), payload: scrub(json(body), depth + 1), signature: 'removed', length: value.length } };
  } catch {
    return shorten(value);
  }
}

export function scrub(value: unknown, depth = 0): unknown {
  if (depth > 12) return '[deep]';
  if (typeof value === 'string') {
    if (JWT.test(value)) return decodeJwt(value, depth);
    return value.length > 600 ? `${value.slice(0, 600)}...[${value.length} chars]` : value;
  }
  if (Array.isArray(value)) {
    const out = value.slice(0, 25).map(item => scrub(item, depth + 1));
    if (value.length > 25) out.push(`...[${value.length - 25} more]`);
    return out;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_KEY.test(key) && typeof item === 'string') out[key] = JWT.test(item) ? decodeJwt(item, depth) : shorten(item);
      else out[key] = scrub(item, depth + 1);
    }
    return out;
  }
  return value;
}

/** Parse a text body or frame. JSON is scrubbed field by field. */
export function scrubText(text: string | undefined): unknown {
  if (text === undefined) return undefined;
  const trimmed = text.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try { return scrub(JSON.parse(trimmed)); } catch { /* not JSON */ }
  }
  if (JWT.test(trimmed)) return decodeJwt(trimmed, 0);
  return scrub(text);
}

function cookieNames(value: unknown): string[] {
  const parts = Array.isArray(value) ? value : String(value ?? '').split(/;|\n/);
  return parts.map(part => String(part).split('=')[0].trim()).filter(Boolean);
}

/** Allowlisted headers only. Cookie headers become a list of cookie names. */
export function pickHeaders(headers: Record<string, unknown> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(headers ?? {})) {
    if (/^cookie$/i.test(key)) out['cookie-names'] = cookieNames(value);
    else if (/^set-cookie$/i.test(key)) out['set-cookie-names'] = cookieNames((Array.isArray(value) ? value : String(value).split('\n')).map(line => String(line).split(';')[0]));
    else if (HEADER_ALLOW.test(key)) out[key] = (Array.isArray(value) ? value.join(', ') : String(value)).slice(0, 300);
  }
  return out;
}

/** Last line of defence on every written line. */
export function guard(line: string, secrets: Iterable<string> = []): string {
  let out = line;
  for (const secret of secrets) if (secret) out = out.split(secret).join('[redacted]');
  return out.replace(/POESESSID=[^;\s"',]*/gi, 'POESESSID=[redacted]').replace(HEX32, '[hex32]')
    // Tokens inside URLs or text keep their readable parts but never their signature.
    .replace(JWT_ANYWHERE, (_match, head: string, body: string) => `${head}.${body}.[signature removed]`);
}

/**
 * Test logs are off unless this folder already exists in the app's data
 * folder. XileHUD never creates it, so only someone asked to test has it.
 */
export function testLogDir(): string | undefined {
  const dir = path.join(app.getPath('userData'), 'live-check');
  try { return fs.statSync(dir).isDirectory() ? dir : undefined; } catch { return undefined; }
}

export class LiveCheckLog {
  readonly file: string;
  private readonly started = Date.now();
  private readonly secrets = new Set<string>();
  private bytes = 0;
  private full = false;

  constructor(dir: string) {
    fs.mkdirSync(dir, { recursive: true });
    this.file = path.join(dir, `live-check-${new Date().toISOString().replace(/[:.]/g, '-')}.log`);
  }

  /** Values that must never appear in the file, even by accident. */
  addSecret(value: string | undefined) {
    if (value && value.length >= 8) this.secrets.add(value);
  }

  write(tag: string, data?: unknown) {
    if (this.full) return;
    const elapsed = ((Date.now() - this.started) / 1000).toFixed(1);
    let body = '';
    if (data !== undefined) {
      try { body = ' ' + JSON.stringify(scrub(data)); } catch { body = ' [unserializable]'; }
    }
    const line = guard(`${new Date().toISOString()} +${elapsed}s ${tag}${body}`, this.secrets) + '\n';
    if (this.bytes + line.length > 5_000_000) {
      this.full = true;
      fs.appendFileSync(this.file, 'LOG FULL. Later events were not written.\n');
      return;
    }
    fs.appendFileSync(this.file, line);
    this.bytes += line.length;
  }
}
