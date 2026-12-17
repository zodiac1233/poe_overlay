// Merchant History and Price Check have distinct budgets. Within History,
// pair each observed usage with its own rule and duration, never its position.
type Headers = Record<string, string | undefined>;
export function historyWindows(headers: Headers = {}) {
  const windows = [];
  for (const rule of ['account', 'ip']) {
    const key = 'x-rate-limit-' + rule;
    const states = String(headers[key + '-state'] ?? '').split(',').map(s => s.split(':').map(Number));
    for (const spec of String(headers[key] ?? '').split(',')) {
      const [limit, seconds] = spec.split(':').map(Number);
      if (!Number.isSafeInteger(limit) || limit < 1 || !Number.isSafeInteger(seconds) || seconds < 1) continue;
      const state = states.find(s => s[1] === seconds);
      if (!state || !Number.isSafeInteger(state[0]) || state[0] < 0) continue;
      windows.push({ rule, limit, seconds, used: state[0], penalty: Number.isSafeInteger(state[2]) && state[2] > 0 ? state[2] : 0 });
    }
  }
  return windows;
}

export function historyDeadline(headers: Headers = {}, status?: number, observedAt = Date.now()): number {
  const retry = headers['retry-after']?.trim() || '';
  const retryAt = /^\d+$/.test(retry) ? observedAt + Number(retry) * 1000 : Date.parse(retry);
  let until = Number.isSafeInteger(retryAt) && retryAt > observedAt ? retryAt :
    status === 429 ? observedAt + 3600_000 : 0;
  for (const { limit, used, seconds, penalty } of historyWindows(headers)) {
    // The third state field is a live penalty. A full window with no
    // penalty has no precise reset time, so wait at most one whole window.
    if (penalty || used >= limit) until = Math.max(until, observedAt + (penalty || seconds) * 1000);
  }
  return until;
}
