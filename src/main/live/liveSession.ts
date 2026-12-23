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
  onState?: (state: LiveState, detail?: { reason?: PauseReason; attempt?: number }) => void;
  onResult?: (message: Extract<LiveMessage, { kind: 'result' | 'ids' }>) => void;
  maxPerMinute?: number;
  reconnectDelays?: readonly number[];
  /** How long a socket must stay open before resetting retry backoff. */
  stableMs?: number;
}

/** WebSocket close code for a policy violation: the site refused us. */
const POLICY = 1008;

export class LiveSession {
  private _state: LiveState = 'stopped';
  private _reason?: PauseReason;
  private socket?: LiveSocket;
  private timer?: unknown;
  private stableTimer?: unknown;
  private attempt = 0;
  private recent: number[] = [];
  private generation = 0;
  results = 0;
  startedAt?: number;

  private readonly clock: Clock;
  private readonly maxPerMinute: number;
  private readonly delays: readonly number[];
  private readonly stableMs: number;

  constructor(private readonly options: SessionOptions) {
    this.clock = options.clock ?? realClock;
    this.maxPerMinute = options.maxPerMinute ?? 60;
    this.delays = options.reconnectDelays ?? [5_000, 15_000, 30_000];
    this.stableMs = options.stableMs ?? 15_000;
  }

  get state() { return this._state; }
  get pauseReason() { return this._state === 'paused' ? this._reason : undefined; }
  /** Running means it holds, or is trying to hold, a connection slot. */
  get running() { return this._state === 'connecting' || this._state === 'live' || this._state === 'paused'; }

  start() {
    if (this.running) return;
    this.attempt = 0;
    this.results = 0;
    this.recent = [];
    this.startedAt = this.clock.now();
    this.connect();
  }

  stop() {
    this.cancelTimers();
    this.drop();
    this._reason = undefined;
    this.set('stopped');
  }

  /** Marks this session as needing sign-in (e.g. after a 401 lookup) and stops retrying. */
  failSignin() {
    this.cancelTimers();
    this.drop();
    this._reason = undefined;
    this.set('signin');
  }

  pause(reason: PauseReason = 'user') {
    if (this._state !== 'live' && this._state !== 'connecting') return;
    this.cancelTimers();
    this.drop();
    this._reason = reason;
    this.set('paused', { reason });
  }

  resume() {
    if (this._state !== 'paused') return;
    this.recent = [];
    this._reason = undefined;
    this.attempt = 0;
    this.connect();
  }

  private set(state: LiveState, detail?: { reason?: PauseReason; attempt?: number }) {
    this._state = state;
    this.options.onState?.(state, detail);
  }

  private cancelTimers() {
    if (this.timer !== undefined) this.clock.clearTimeout(this.timer);
    if (this.stableTimer !== undefined) this.clock.clearTimeout(this.stableTimer);
    this.timer = undefined;
    this.stableTimer = undefined;
  }

  private drop() {
    this.generation++;
    const socket = this.socket;
    this.socket = undefined;
    try { socket?.close(); } catch { /* already closed */ }
  }

  private connect() {
    this.cancelTimers();
    this.drop();
    const generation = this.generation;
    this.set('connecting', { attempt: this.attempt });
    const current = () => generation === this.generation;
    this.socket = this.options.connect({
      open: () => {
        if (!current()) return;
        // Only reset retry count after auth succeeds or the connection holds,
        // so an immediate accept-then-drop cannot loop every 5s forever.
        if (this.stableTimer !== undefined) this.clock.clearTimeout(this.stableTimer);
        this.stableTimer = this.clock.setTimeout(() => {
          this.stableTimer = undefined;
          if (current() && this._state === 'live') this.attempt = 0;
        }, this.stableMs);
        if (this._state === 'connecting') this.set('live');
      },
      message: text => { if (current()) for (const message of parseLiveMessage(text)) this.handle(message); },
      close: info => { if (current()) this.closed(info); }
    });
  }

  private handle(message: LiveMessage) {
    if (message.kind === 'auth') {
      if (!message.ok) { this.failSignin(); return; }
      this.attempt = 0;
      if (this.stableTimer !== undefined) { this.clock.clearTimeout(this.stableTimer); this.stableTimer = undefined; }
      return;
    }
    if (this._state !== 'live') return;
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
    this.cancelTimers();
    this.socket = undefined;
    if (info.refused || info.code === POLICY) { this.set('signin'); return; }
    if (this.attempt >= this.delays.length) { this.set('disconnected'); return; }
    const delay = this.delays[this.attempt++];
    this.set('connecting', { attempt: this.attempt });
    this.timer = this.clock.setTimeout(() => { this.timer = undefined; this.connect(); }, delay);
  }
}
