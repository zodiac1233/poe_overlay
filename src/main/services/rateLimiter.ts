import { historyDeadline, historyWindows } from '../../shared/historyLimits.js';

export interface RateLimitBudget {
  canRequest: boolean;
  reason?: string;
  retryAfter?: number;
  nextSlot?: number;
}

type Save = (rules: string, state: string, until: number) => void;

export class RateLimiter {
  private headers: Record<string, string> = {};
  private until = 0;
  private errorUntil = 0;
  private consecutiveErrors = 0;
  private save?: Save;

  setSaveCallback(callback: Save) {
    this.save = callback;
  }

  loadFromStorage(rules: string, state: string, observedAt: number, savedUntil?: number) {
    this.headers = { 'x-rate-limit-account': rules, 'x-rate-limit-account-state': state };
    // Earlier installs saved the account snapshot without a deadline.
    this.until = Number.isSafeInteger(savedUntil) ? savedUntil! :
      historyDeadline(this.headers, undefined, Math.min(observedAt, Date.now()));
  }

  getCurrentHeaders() {
    return Object.keys(this.headers).length ? { ...this.headers } : null;
  }

  observe(headers: Record<string, string>, status: number) {
    const deadline = historyDeadline(headers, status);
    const snapshot: Record<string, string> = {};
    for (const rule of ['account', 'ip']) {
      const key = 'x-rate-limit-' + rule;
      if (headers[key] && headers[key + '-state']) {
        snapshot[key] = headers[key];
        snapshot[key + '-state'] = headers[key + '-state'];
      }
    }
    if (Object.keys(snapshot).length) this.headers = snapshot;
    else if (!deadline) return;
    this.until = Math.max(this.until, deadline);
    this.save?.(this.headers['x-rate-limit-account'] || '', this.headers['x-rate-limit-account-state'] || '', this.until);
  }

  recordRequest() {
    this.consecutiveErrors = this.errorUntil = 0;
  }

  recordError(status: number) {
    if (status >= 400 && status < 500 && status !== 429) {
      this.errorUntil = Date.now() + Math.min(2 ** ++this.consecutiveErrors, 300) * 1000;
    }
  }

  canRequest(): RateLimitBudget {
    const now = Date.now();
    const nextSlot = Math.max(this.until, this.errorUntil);
    if (nextSlot <= now) return { canRequest: true };
    const retryAfter = Math.ceil((nextSlot - now) / 1000);
    const reason = nextSlot === this.until ? 'Rate limited by server' : 'Too many errors';
    return { canRequest: false, nextSlot, retryAfter, reason: reason + '. Retry after ' + retryAfter + 's' };
  }

  getStatus() {
    return historyWindows(this.headers).map(w =>
      w.rule + ' ' + w.seconds + 's: ' + w.used + '/' + w.limit + ' used at last refresh'
    ).join('\n');
  }
}

export const rateLimiter = new RateLimiter();
