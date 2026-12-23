// Control window for the test-build live search check.
export function buildLiveCheckHtml(game: 'poe1' | 'poe2'): string {
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src wss://www.pathofexile.com wss://pathofexile.com wss://pathofexile2.com wss://www.pathofexile2.com wss://*.pathofexile.com wss://*.pathofexile2.com">
<title>XileHUD live search check</title>
<style>
  :root { color-scheme: dark; }
  body { margin: 0; background: #1a1a1a; color: #eee; font: 13px/1.5 "Segoe UI", system-ui, sans-serif; }
  main { padding: 14px 18px 24px; display: flex; flex-direction: column; gap: 14px; }
  h1 { font-size: 17px; margin: 0; }
  h2 { font-size: 14px; margin: 0 0 6px; color: #fff; }
  p, ol { margin: 0; color: #c9c9c9; }
  ol { padding-left: 18px; display: flex; flex-direction: column; gap: 3px; }
  section { background: #252525; border: 1px solid #404040; border-radius: 6px; padding: 12px 14px; display: flex; flex-direction: column; gap: 8px; }
  .row { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
  button { background: #3a3a3a; color: #fff; border: 1px solid #555; border-radius: 4px; padding: 5px 11px; font: inherit; cursor: pointer; }
  button.primary { background: #4a9eff; border-color: #4a9eff; }
  button:disabled { opacity: .45; cursor: default; }
  input, textarea { background: #151515; color: #eee; border: 1px solid #444; border-radius: 4px; padding: 5px 7px; font: inherit; width: 100%; box-sizing: border-box; }
  .muted { color: #8c8c8c; font-size: 12px; }
  .status { font-weight: 600; }
  .ok { color: #6fcf7f; } .warn { color: #f0ad4e; } .bad { color: #ef6b66; }
  .item { display: grid; grid-template-columns: 1fr auto; gap: 2px 10px; padding: 6px 0; border-top: 1px solid #333; }
  .item .msg { grid-column: 1 / -1; font-size: 12px; color: #f0ad4e; }
  .test { background: #3b2f12; border: 1px solid #6b5326; color: #ffe2b0; border-radius: 5px; padding: 6px 10px; font-size: 12px; }
  code { color: #9cc9ff; word-break: break-all; }
</style></head><body><main>
  <h1>Live search check</h1>
  <div class="test">Test build. This only records how live search and Travel work, so the real feature can copy the site exactly. Nothing travels unless you click a Travel button yourself.</div>

  <section>
    <h2>1. Record the trade site</h2>
    <ol>
      <li>Open the trade site below. It opens inside XileHUD and records what it sends. Sign in there if it asks.</li>
      <li>Open one of your searches and press <b>Activate Live Search</b>. Wait until a few items arrive.</li>
      <li>If you want, click <b>Travel to Hideout</b> on one. If the site asks <b>Travel anyway?</b>, confirm it there. These are real travels.</li>
      <li>Leave the trade window open for step 2.</li>
    </ol>
    <div class="row">
      <button class="primary" id="poe2">Open PoE 2 trade site</button>
      <button id="poe1">Open PoE 1 trade site</button>
    </div>
    <div class="muted" id="seen">No live search seen yet.</div>
  </section>

  <section>
    <h2>2. Test XileHUD's own connection</h2>
    <p>XileHUD connects to the same live search itself, first without help and then with the XileHUD sign-in if needed. It stops after 3 minutes. New items show below with their own Travel button.</p>
    <input id="link" placeholder="Optional: paste a trade search link. Empty uses the live search from step 1.">
    <div class="row">
      <button class="primary" id="ownStart">Start test</button>
      <button id="ownStop" disabled>Stop</button>
      <span class="status" id="ownStatus"></span>
    </div>
    <div id="rows"></div>
  </section>

  <section>
    <h2>3. Send me the log</h2>
    <p>Add a note if anything looked odd, for example what the site said when it warned about an item in demand.</p>
    <textarea id="note" rows="2"></textarea>
    <div class="row"><button id="saveNote">Add note to log</button><button id="folder">Open log folder</button></div>
    <div class="muted">Log: <code id="logFile">starting...</code></div>
    <div class="muted">The log never contains your session cookie, only cookie names. Token signatures are removed.</div>
  </section>
</main>
<script>
(() => {
  const api = window.liveCheck;
  const $ = id => document.getElementById(id);
  let ws = null; let stopTimer = null; let running = false; let items = 0;

  function showState(state) {
    if (!state) return;
    if (state.logFile) $('logFile').textContent = state.logFile;
    if (state.lastLive) $('seen').textContent = 'Live search seen: ' + (state.lastLive.game === 'poe2' ? 'PoE 2' : 'PoE 1') + ', ' + state.lastLive.league + ', search ' + state.lastLive.searchId;
  }
  api.state().then(showState);
  api.onState(showState);

  $('poe2').onclick = () => api.openSite('poe2');
  $('poe1').onclick = () => api.openSite('poe1');
  $('folder').onclick = () => api.openFolder();
  $('saveNote').onclick = async () => { const text = $('note').value.trim(); if (!text) return; await api.note(text); $('note').value = ''; $('saveNote').textContent = 'Note added'; setTimeout(() => $('saveNote').textContent = 'Add note to log', 1500); };

  function status(text, tone) { $('ownStatus').textContent = text; $('ownStatus').className = 'status ' + (tone || ''); }

  function attempt(kind) {
    return new Promise(async resolve => {
      const r = await api.ownStart($('link').value, kind);
      if (!r || !r.ok) { status(r && r.message ? r.message : 'Could not start.', 'bad'); resolve('blocked'); return; }
      status(kind === 'plain' ? 'Connecting...' : 'Connecting with the XileHUD sign-in...', 'warn');
      let opened = false; let messages = 0; let settled = false; let held = false;
      const send = payload => api.ownEvent(Object.assign({ attempt: kind }, payload));
      const settle = result => { if (!settled) { settled = true; held = result === 'ok'; resolve(result); } };
      try { ws = new WebSocket(r.wsUrl); } catch (e) { send({ type: 'error', data: String(e) }); settle('failed'); return; }
      const socket = ws;
      const judge = setTimeout(() => {
        // A connection that opens and stays open for 20 seconds counts as working.
        if (opened && socket.readyState === WebSocket.OPEN) { send({ type: 'held', data: '20s open, ' + messages + ' messages' }); settle('ok'); }
        else { try { socket.close(); } catch {} settle('failed'); }
      }, 20000);
      socket.onopen = () => { opened = true; send({ type: 'open' }); status('Connected. Checking it stays open...', 'ok'); };
      socket.onmessage = e => { messages++; send({ type: 'message', data: String(e.data) }); };
      socket.onerror = () => send({ type: 'error' });
      socket.onclose = e => {
        send({ type: 'close', code: e.code, reason: e.reason });
        clearTimeout(judge);
        if (!settled) settle('failed');
        else if (held && running) finish('Connection closed by the site (code ' + e.code + ').', 'warn');
      };
    });
  }

  async function finish(text, tone) {
    if (!running) return;
    running = false;
    clearTimeout(stopTimer);
    if (ws && ws.readyState <= 1) { try { ws.close(); } catch {} }
    ws = null;
    await api.ownStop(text);
    status(text, tone);
    $('ownStart').disabled = false; $('ownStop').disabled = true;
  }

  $('ownStart').onclick = async () => {
    running = true; items = 0; $('rows').innerHTML = '';
    $('ownStart').disabled = true; $('ownStop').disabled = false;
    let result = await attempt('plain');
    if (result === 'failed' && running) {
      await api.ownStop('plain attempt failed');
      result = await attempt('cookie');
    }
    if (!running) return;
    if (result !== 'ok') { await finish(result === 'blocked' ? $('ownStatus').textContent : 'Could not hold a live connection. The log has the details.', 'bad'); return; }
    status('Connected. Waiting for items... (stops after 3 minutes)', 'ok');
    stopTimer = setTimeout(() => finish('Done. 3 minutes passed.', 'ok'), 160000);
  };
  $('ownStop').onclick = () => finish('Stopped.', '');

  api.onOwn(message => {
    if (!message) return;
    if (message.event === 'note') { status(String(message.data), 'warn'); return; }
    if (message.event !== 'rows') return;
    for (const row of message.data || []) {
      items++;
      const div = document.createElement('div'); div.className = 'item';
      const label = document.createElement('div'); label.textContent = row.name + ' - ' + row.price + (row.seller ? ' - ' + row.seller : '');
      const button = document.createElement('button'); button.textContent = row.travel ? 'Travel' : 'No Travel'; button.disabled = !row.travel;
      const msg = document.createElement('div'); msg.className = 'msg';
      button.onclick = async () => {
        button.disabled = true; button.textContent = 'Sending...';
        const r = await api.ownTravel(row.id);
        button.textContent = r && r.ok ? 'Sent' : 'Travel';
        msg.textContent = 'Site answered' + (r && r.status ? ' (' + r.status + ')' : '') + ': ' + (r ? r.message : 'nothing');
        if (!r || !r.ok) button.disabled = false;
      };
      div.append(label, button, msg);
      $('rows').prepend(div);
    }
    status('Connected. ' + items + ' items so far.', 'ok');
  });
})();
</script></body></html>`;
}
