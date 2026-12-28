// One running live search: connection state, reconnects and the too-many-results
// pause. The socket itself is an adapter, so this logic does not depend on how
// the connection is made.
import { parseLiveMessage, type LiveMessage } from './liveMessages.js';

export type LiveState = 'stopped' | 'connecting' | 'live' | 'paused' | 'signin' | 'disconnected';
export type PauseReason = 'user' | 'too-many';

export interface LiveSocket { close(): void; }
export interface SocketHandlers {
  open(): void;
  message(text: string): void;
  /** refused: the site turned the connection down (sign-in, policy). */
  close(info: { code?: number; refused?: boolean }): void;
}
export type Connect = (handlers: SocketHandlers) => LiveSocket;

export interface Clock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}
export const realClock: Clock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: handle => clearTimeout(handle as NodeJS.Timeout)
};

export interface SessionOptions {
  connect: Connect;
  clock?: Clock;
  onState?: (state: LiveState, detail?: { reason?: PauseReason }) => void;
  onResult?: (message: Extract<LiveMessage, { kind: 'result' | 'ids' }>) => void;
  maxPerMinute?: number;
  startsBlocked?: () => boolean;
}

/** WebSocket close code for a policy violation: the site refused us. */
const POLICY = 1008;
const RETRY_MS = 60_000;
/** Trade can accept the request and never answer. Chromium alone would wait minutes. */
const ANSWER_MS = 30_000;

export class LiveSession {
  private _state: LiveState = 'stopped';
  private _reason?: PauseReason;
  private socket?: LiveSocket;
  private timer?: unknown;
  private confirmed = false;
  private retried = false;
  retryAt?: number;
  private recent: number[] = [];
  private generation = 0;
  results = 0;
  startedAt?: number;
  /** True once a connection opened since the last start or resume. */
  opened = false;
  /** True when Trade never answered the last connection attempt. */
  noAnswer = false;

  private readonly clock: Clock;
  private readonly maxPerMinute: number;

  constructor(private readonly options: SessionOptions) {
    this.clock = options.clock ?? realClock;
    this.maxPerMinute = options.maxPerMinute ?? 60;
  }

  get state() { return this._state; }
  get pauseReason() { return this._state === 'paused' ? this._reason : undefined; }
  /** Running means it holds, or is trying to hold, a connection slot. */
  get running() { return this._state === 'connecting' || this._state === 'live' || this._state === 'paused'; }

  start() {
    if (this.running) return;
    this.results = 0;
    this.recent = [];
    this.startedAt = this.clock.now();
    this.connect();
  }

  stop(state: 'stopped' | 'disconnected' | 'signin' = 'stopped') {
    this.drop();
    this._reason = undefined;
    this.set(state);
  }

  /** Marks this session as needing sign-in (e.g. after a 401 lookup) and stops retrying. */
  failSignin() {
    this.stop('signin');
  }

  pause(reason: PauseReason = 'user') {
    if (this._state !== 'live' && this._state !== 'connecting') return;
    this.drop();
    this._reason = reason;
    this.set('paused', { reason });
  }

  resume() {
    if (this._state !== 'paused' || this.options.startsBlocked?.()) return;
    this.recent = [];
    this._reason = undefined;
    this.connect();
  }

  private set(state: LiveState, detail?: { reason?: PauseReason }) {
    this._state = state;
    this.options.onState?.(state, detail);
  }

  private drop() {
    this.generation++;
    if (this.timer !== undefined) this.clock.clearTimeout(this.timer);
    this.timer = undefined;
    this.retryAt = undefined;
    const socket = this.socket;
    this.socket = undefined;
    try { socket?.close(); } catch { /* already closed */ }
  }

  private connect(retry = false) {
    this.drop();
    this.retried = retry;
    this.confirmed = false;
    this.noAnswer = false;
    if (!retry) this.opened = false;
    const generation = this.generation;
    this.set('connecting');
    const current = () => generation === this.generation;
    const waiting = this.timer = this.clock.setTimeout(() => {
      if (!current() || this._state !== 'connecting') return;
      this.noAnswer = true;
      const socket = this.socket;
      this.closed({});
      try { socket?.close(); } catch { /* already closed */ }
    }, ANSWER_MS);
    this.socket = this.options.connect({
      open: () => {
        if (!current()) return;
        this.clock.clearTimeout(waiting);
        this.opened = true;
        if (this._state === 'connecting') this.set('live');
      },
      message: text => { if (current()) for (const message of parseLiveMessage(text)) this.handle(message); },
      close: info => { if (current()) this.closed(info); }
    });
  }

  private handle(message: LiveMessage) {
    if (message.kind === 'auth') {
      if (!message.ok) this.failSignin();
      else if (this._state === 'live') this.confirmed = true;
      return;
    }
    if (this._state !== 'live') return;
    this.confirmed = true; // Older feeds can deliver results without an auth frame.
    const now = this.clock.now();
    this.recent = this.recent.filter(at => now - at < 60_000);
    this.recent.push(now);
    if (this.recent.length > this.maxPerMinute) {
      this.pause('too-many');
      return;
    }
    this.results++;
    this.options.onResult?.(message);
  }

  private closed(info: { code?: number; refused?: boolean }) {
    // Each new socket may spend another Live start. Only a confirmed search
    // gets one retry per manual start/resume, however long the retry lasts.
    const generation = ++this.generation;
    if (this.timer !== undefined) this.clock.clearTimeout(this.timer);
    this.timer = undefined;
    this.socket = undefined;
    if (info.refused || info.code === POLICY) { this.set('signin'); return; }
    if (!this.confirmed || this.retried || this.options.startsBlocked?.()) { this.set('disconnected'); return; }
    this.retryAt = this.clock.now() + RETRY_MS;
    this.timer = this.clock.setTimeout(() => {
      if (this.generation !== generation) return;
      if (this.options.startsBlocked?.()) this.stop('disconnected');
      else this.connect(true);
    }, RETRY_MS);
    this.set('connecting');
  }
}
