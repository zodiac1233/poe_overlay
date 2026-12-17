import { estimatedTradeUsage, type TradeLimits } from '../../shared/price';
import { element } from './filters';

function age(ms: number) {
  if (ms < 1000) return 'Just now';
  const unit = ms >= 3600000 ? 3600 : ms >= 60000 ? 60 : 1;
  return Math.floor(ms / 1000 / unit) + (unit === 1 ? 's' : unit === 60 ? 'm' : 'h') + ' ago';
}

export function searchLimits(search: HTMLButtonElement, state: () => { busy: boolean; due: number; retryAt: number }) {
  // A disabled button doesn't reliably receive mouse events in Chromium.
  const control = document.getElementById('searchControl')!;
  const tip = document.getElementById('tradeLimits')!;
  const status = document.getElementById('limitStatus')!;
  const table = tip.querySelector('table')!;
  const empty = tip.querySelector('p')!;
  let limits: TradeLimits;
  let hovered = false;
  let timer: number | undefined;
  const ticks: Array<(now: number) => void> = [];

  function render(data: TradeLimits) {
    limits = data;
    const body = table.tBodies[0];
    body.replaceChildren();
    ticks.length = 0;
    table.hidden = !data.windows.length;
    empty.hidden = !table.hidden;
    for (const { endpoint, observedAt, rules } of data.windows) {
      for (const [index, budget] of rules.entries()) {
        const { rule, seconds, limit } = budget;
        const row = body.insertRow();
        if (!index) {
          row.className = 'limit-group';
          const name = row.insertCell();
          name.rowSpan = rules.length;
          const time = element('small');
          ticks.push(now => { time.textContent = age(now - observedAt); });
          name.append(endpoint === 'search' ? 'Search' : 'Fetch', time);
        }
        row.insertCell().textContent = rule === 'ip' ? 'IP' : rule;
        row.insertCell().textContent = seconds + 's';
        const usage = row.insertCell();
        const meter = element('div', '', 'limit-meter');
        const count = document.createTextNode('');
        usage.append(count, meter);
        const left = row.insertCell();
        let displayed: number | undefined;
        ticks.push(now => {
          const used = estimatedTradeUsage(budget, observedAt, now);
          if (used === displayed) return;
          displayed = used;
          const fraction = Math.min(1, used / limit);
          meter.style.setProperty('--usage', fraction * 100 + '%');
          row.dataset.level = fraction === 1 ? 'full' : fraction >= 0.75 ? 'high' : 'normal';
          count.data = used + ' / ' + limit;
          left.textContent = String(Math.max(0, limit - used));
        });
      }
    }
    update();
  }

  function show() {
    window.clearTimeout(timer);
    tip.hidden = false;
    search.setAttribute('aria-describedby', tip.id);
    const now = Date.now();
    const { busy, due, retryAt } = state();
    const wait = Math.max(retryAt, limits.readyAt);
    const remaining = (until: number) => Math.ceil((until - now) / 1000) + 's';
    const active = limits.pending;
    status.textContent = active ? (active.endpoint === 'search' ? 'Searching' : 'Fetching listings') +
      ' · ' + (Math.max(0, now - active.startedAt) / 1000).toFixed(1) + 's'
      : wait > now ? 'Cooldown · ' + remaining(wait)
      : due > now ? 'Queued · ' + remaining(due)
      : busy ? 'Searching…'
      : limits.autoAt > now ? 'Auto delay · ' + remaining(limits.autoAt)
      : 'Ready';
    status.classList.toggle('waiting', wait > now || due > now || limits.autoAt > now);
    for (const tick of ticks) tick(now);
    timer = window.setTimeout(show, 500);
  }

  function update() {
    if (!hovered || !limits) return;
    const { busy, due, retryAt } = state();
    if (!tip.hidden || busy || due || Math.max(retryAt, limits.readyAt) > Date.now()) show();
    else if (timer === undefined) timer = window.setTimeout(show, 450);
  }

  function hide() {
    hovered = false;
    window.clearTimeout(timer);
    timer = undefined;
    tip.hidden = true;
    search.removeAttribute('aria-describedby');
  }

  control.addEventListener('mouseenter', () => { hovered = true; update(); });
  control.addEventListener('mouseleave', hide);
  document.addEventListener('visibilitychange', () => { if (document.hidden) hide(); });
  return { render, update, hide };
}
