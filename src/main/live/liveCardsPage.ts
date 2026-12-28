// The in-game card stack page. Same design language as Price Check. The page
// only draws what main sends and reports clicks; Travel happens in main and
// only after a click on that card's button.
export function buildLiveCardsHtml(): string {
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>XileHUD live cards</title>
<style>
  :root { color-scheme: dark; --gold: #edc180; --dim: #a9abb3; --text: #e9e9ea; font: 13px/1.35 "Segoe UI", system-ui, sans-serif; color: var(--text); }
  * { box-sizing: border-box; }
  html, body { margin: 0; height: 100%; background: transparent; overflow: hidden; user-select: none; }
  body { display: flex; flex-direction: column; padding: 2px; }
  body.bottom { justify-content: flex-end; }
  body.left #stack { align-self: flex-start; }
  body.right #stack { align-self: flex-end; }
  #stack { width: 100%; display: flex; flex-direction: column; gap: 6px; }
  body.bottom #stack { flex-direction: column-reverse; }
  body.bottom .cards { flex-direction: column-reverse; }
  .cards { display: flex; flex-direction: column; gap: 6px; }
  .strip { display: flex; align-items: center; gap: 8px; padding: 5px 8px 5px 10px; font-size: 11.5px; color: #d0cbc1;
    background: linear-gradient(110deg, #302923f2, #1d1e24f2 60%); border: 1px solid #71604b; border-radius: 5px; box-shadow: 0 6px 18px #0008; }
  .strip .dot { width: 7px; height: 7px; border-radius: 50%; background: #66ed81; box-shadow: 0 0 0 3px #66ed8126; }
  .strip.paused .dot { background: #f0ad4e; box-shadow: none; }
  .strip.stopped .dot { background: #7d808a; box-shadow: none; }
  .strip .label { flex: 1; font-weight: 600; letter-spacing: .3px; }
  .card { position: relative; background: #17191ef5; border: 1px solid #4b423a; border-left: 3px solid #d7aa66; border-radius: 5px;
    padding: 7px 9px 8px 10px; box-shadow: 0 10px 28px #000a, inset 0 1px #c1a37630; }
  .card.new { animation: in 160ms ease-out; }
  @keyframes in { from { opacity: 0; transform: translateY(-6px); } }
  body.bottom .card.new { animation-name: up; }
  @keyframes up { from { opacity: 0; transform: translateY(6px); } }
  .card.sent { border-left-color: #66ed81; }
  .card.error { border-left-color: #f0ad4e; }
  .head { display: flex; align-items: center; gap: 6px; font-size: 10.5px; text-transform: uppercase; letter-spacing: 1px; font-weight: 650; color: var(--gold); }
  .head .search { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .head time { color: var(--dim); text-transform: none; letter-spacing: 0; font-weight: 500; font-size: 11px; }
  .x { width: 20px; height: 20px; padding: 0; border: 0; background: transparent; color: var(--dim); font-size: 15px; line-height: 1; cursor: pointer; border-radius: 3px; }
  .x:hover { color: #fff3d3; background: #343339; }
  .title { margin-top: 3px; font-weight: 600; font-size: 13.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #e2e4ed; }
  .title[data-rarity="Rare"] { color: #ffdf8b; }
  .title[data-rarity="Unique"], .title[data-rarity="Relic"] { color: #f2a369; }
  .title[data-rarity="Magic"] { color: #acbafa; }
  .title[data-rarity="Gem"] { color: #6dd4c3; }
  .mods { margin-top: 2px; color: #c3cbe0; font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .foot { display: flex; align-items: center; gap: 8px; margin-top: 7px; }
  .price { color: var(--gold); font-size: 15px; font-weight: 600; white-space: nowrap; }
  .price.none { color: var(--dim); font-size: 12px; font-weight: 500; }
  .seller { flex: 1; min-width: 0; color: var(--dim); font-size: 11.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  button { font: inherit; cursor: pointer; }
  .btn { height: 26px; padding: 0 9px; font-size: 12px; color: var(--text); background: #272a31; border: 1px solid #464a53; border-radius: 4px; white-space: nowrap; }
  .btn:hover:not(:disabled) { color: #fff3d3; border-color: #b5945f; background: #343339; }
  .travel { height: 30px; min-width: 84px; padding: 0 12px; font-size: 13px; font-weight: 650; color: #261c0d; border: 1px solid #f0c887; border-radius: 4px; background: linear-gradient(#f1ce96, #d7a862); }
  .travel:hover:not(:disabled) { background: #f6d8a3; border-color: #ffdc9f; }
  .travel:disabled { opacity: .65; cursor: default; }
  .travel.warn { color: #2a1a05; border-color: #ffb85c; background: linear-gradient(#ffc56e, #e08a2c); }
  .travel.warn:hover:not(:disabled) { background: #ffcf85; }
  .card.warn { border-left-color: #f0ad4e; }
  .done { color: #a3db8c; font-size: 12.5px; font-weight: 600; white-space: nowrap; }
  .msg { margin-top: 6px; padding-top: 5px; border-top: 1px solid #3d4149; color: #f0c887; font-size: 12px; }
  .more { align-self: stretch; height: 26px; color: var(--gold); background: #1f2229f0; border: 1px dashed #705939; border-radius: 5px; font-size: 12px; }
  .more:hover { background: #322a20f0; }
</style></head><body class="top right"><div id="stack"></div>
<script>
(() => {
  const api = window.liveCards;
  const stack = document.getElementById('stack');
  let view = null;
  // Only cards not drawn before slide in; existing card DOM nodes are reused
  // so updates never cancel an in-progress click on Travel or Dismiss.
  const shown = new Set();
  const cardNodes = new Map();
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const ago = at => { const s = Math.max(0, Math.round((Date.now() - at) / 1000)); return s < 60 ? s + 's' : Math.round(s / 60) + 'm'; };
  const price = row => {
    if (!row.price) return null;
    const a = row.price.amount; return +a.toFixed(a < 1 ? 4 : 2) + ' ' + row.price.currency;
  };

  // While the pointer is over the stack nothing moves or expires. Main lets
  // go on hide(), so reset our local flag too.
  let over = false;
  const setOver = next => { if (over !== next) { over = next; api.pointer(next); } };
  stack.addEventListener('mouseenter', () => setOver(true));
  stack.addEventListener('mousemove', () => { if (!over) setOver(true); });
  stack.addEventListener('mouseleave', () => setOver(false));
  document.addEventListener('visibilitychange', () => { if (document.hidden) over = false; });
  api.onResetPointer && api.onResetPointer(() => { over = false; });

  // When a card leaves, the next one takes its place. Ignore the rest of a
  // double-click so it never lands on a card the player did not aim at.
  let movedAt = -1000;
  stack.addEventListener('click', event => {
    if (event.target instanceof Element && event.target.closest('.card') && performance.now() - movedAt < 350) { event.stopPropagation(); event.preventDefault(); }
  }, true);

  const strip = el('div', 'strip');
  const stripDot = el('span', 'dot');
  const stripLabel = el('span', 'label');
  const pauseBtn = el('button', 'btn');
  pauseBtn.onclick = () => { if (view) api.pauseAll(!view.paused); };
  const openBtn = el('button', 'btn', 'Open Live');
  openBtn.onclick = () => api.openLive();
  strip.append(stripDot, stripLabel, pauseBtn, openBtn);

  const cardsBox = el('div', 'cards');
  const moreBtn = el('button', 'more');
  moreBtn.onclick = () => api.openLive();
  stack.append(strip, cardsBox, moreBtn);

  function createCard(c) {
    const box = el('div', 'card' + (shown.has(c.id) ? '' : ' new'));
    shown.add(c.id);
    const head = el('div', 'head');
    const search = el('span', 'search', c.searchName);
    const time = el('time', '', ago(c.at)); time.dataset.at = String(c.at);
    const x = el('button', 'x', '×'); x.title = 'Dismiss'; x.onclick = () => api.dismiss(c.id);
    head.append(search, time, x);
    const title = el('div', 'title', [c.row.name, c.row.baseType].filter(Boolean).join(' · ') || 'Item');
    title.dataset.rarity = c.row.rarity || 'Normal';
    box.append(head, title);
    if (c.row.mods && c.row.mods.length) {
      const m = el('div', 'mods', c.row.mods.join(' · '));
      m.title = c.row.mods.join('\\n');
      box.append(m);
    }
    const foot = el('div', 'foot');
    const cost = el('span');
    const act = el('span');
    foot.append(cost, el('span', 'seller', c.row.seller || ''), act);
    const msg = el('div', 'msg');
    msg.hidden = true;
    box.append(foot, msg);
    return { box, search, time, cost, act, msg, stateKey: '' };
  }

  function syncCard(node, c) {
    const travel = c.travel;
    const key = JSON.stringify(travel);
    node.search.textContent = c.searchName;
    const p = price(c.row);
    node.cost.className = p ? 'price' : 'price none';
    node.cost.textContent = p || 'no price';
    if (node.time.dataset.at !== String(c.at)) { node.time.dataset.at = String(c.at); node.time.textContent = ago(c.at); }
    if (node.stateKey === key) return;
    node.stateKey = key;
    const confirm = travel && typeof travel === 'object' && 'confirm' in travel;
    const isErr = travel && typeof travel === 'object' && 'error' in travel;
    node.box.classList.toggle('sent', travel === 'sent');
    node.box.classList.toggle('warn', !!confirm);
    node.box.classList.toggle('error', !!isErr);
    if (travel === 'sent') {
      node.act.replaceChildren(el('span', 'done', 'Travel sent'));
    } else {
      const b = el('button', confirm ? 'travel warn' : 'travel', travel === 'sending' ? 'Sending...' : confirm ? 'Travel anyway?' : 'Travel');
      b.disabled = travel === 'sending';
      b.onclick = () => { node.stateKey = ''; b.disabled = true; b.textContent = 'Sending...'; api.travel(c.id, !!confirm); };
      node.act.replaceChildren(b);
    }
    if (confirm) { node.msg.textContent = travel.confirm; node.msg.hidden = false; }
    else if (isErr) { node.msg.textContent = 'Site answered: ' + travel.error; node.msg.hidden = false; }
    else { node.msg.textContent = ''; node.msg.hidden = true; }
  }

  function updateStrip() {
    const stopped = !view.running;
    const limited = view.paused && view.startBlockedUntil > Date.now();
    strip.className = 'strip' + (stopped ? ' stopped' : view.paused || view.waiting ? ' paused' : '');
    stripLabel.textContent = stopped ? 'Live stopped' : limited ? 'Starts limited' : view.paused ? 'Live paused'
      : view.waiting ? view.waiting + ' awaiting retry' : view.running + ' live';
    pauseBtn.hidden = stopped;
    pauseBtn.disabled = limited;
    pauseBtn.textContent = view.paused ? 'Resume all' : 'Pause all';
  }

  function render() {
    if (!view) return;
    document.body.className = view.corner.split('-').join(' ');
    updateStrip();

    const keep = new Set(view.cards.map(c => c.id));
    const before = [...cardNodes.values()].map(n => n.box);
    for (const [id, node] of cardNodes) {
      if (!keep.has(id)) { node.box.remove(); cardNodes.delete(id); }
    }
    view.cards.forEach((c, idx) => {
      let node = cardNodes.get(c.id);
      if (!node) { node = createCard(c); cardNodes.set(c.id, node); }
      syncCard(node, c);
      const current = cardsBox.children[idx];
      if (current !== node.box) cardsBox.insertBefore(node.box, current || null);
    });
    if (before.some((box, idx) => cardsBox.children[idx] !== box)) movedAt = performance.now();
    if (shown.size > 500) { for (const id of shown) if (!keep.has(id)) shown.delete(id); }
    moreBtn.hidden = !(view.more > 0);
    if (view.more > 0) moreBtn.textContent = '+' + view.more + ' more in Live';
    api.size(Math.ceil(stack.getBoundingClientRect().height) + 4);
  }

  api.onView(next => { view = next; render(); });
  setInterval(() => {
    if (view && pauseBtn.disabled) updateStrip();
    for (const t of document.querySelectorAll('time[data-at]')) t.textContent = ago(Number(t.dataset.at));
  }, 5000);
  api.ready();
})();
</script></body></html>`;
}
