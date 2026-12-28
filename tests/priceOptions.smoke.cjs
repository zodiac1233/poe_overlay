// Offline integration of Price settings, projections, the automatic scheduler,
// converted listings and item hover. Nothing is read from an installed profile.
const { app, BrowserWindow, screen, session, protocol } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const batchLimits = require('./priceLimitFixture.cjs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { setTimeout: wait } = require('node:timers/promises');
const dir = fs.mkdtempSync(join(tmpdir(), 'xilehud-options-'));
const resources = process.env.XILEHUD_TEST_RESOURCES;
if (resources) {
  Object.defineProperty(process, 'resourcesPath', { value: resources });
  Object.defineProperty(app, 'isPackaged', { value: true });
}
app.setPath('userData', dir);
app.on('window-all-closed', () => {});
app.on('quit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });

const bow = `Item Class: Bows
Rarity: Rare
Dusk Flight
Warmonger Bow
--------
Physical Damage: 150-330 (augmented)
Critical Hit Chance: 7.50% (augmented)
Attacks per Second: 1.40 (augmented)
--------
Requires: Level 78, 163 Dex
--------
Sockets: S
--------
Item Level: 83
--------
{ Prefix Modifier "Vicious" (Tier: 5) }
100(95-109)% increased Physical Damage
{ Suffix Modifier "of the Sniper" (Tier: 1) }
+4(4-4) to Level of all Projectile Skills
{ Prefix Modifier "Flaring" (Tier: 1) }
Adds 19(18-26) to 81(75-82) Physical Damage
{ Suffix Modifier "of Ruin" (Tier: 2) }
50(49-56)% increased Critical Hit Chance
{ Suffix Modifier "of Skill" (Tier: 2) }
17(15-17)% increased Attack Speed`;
const cuirass = `Item Class: Body Armours
Rarity: Rare
Havoc Mantle
Saintly Chainmail
--------
Quality: +10% (augmented)
Armour: 550 (augmented)
Energy Shield: 220 (augmented)
--------
Sockets: B-B-R-R-B-R
--------
Item Level: 85
--------
{ Prefix Modifier "Vigorous" (Tier: 2) }
+122(120-129) to maximum Life
{ Suffix Modifier "of the Volcano" (Tier: 2) }
+43(42-45)% to Fire Resistance
{ Suffix Modifier "of the Ice" (Tier: 3) }
+39(36-41)% to Cold Resistance
{ Suffix Modifier "of the Cloud" (Tier: 1) }
+47(46-48)% to Lightning Resistance`;

const prop = (name, value) => ({ name, values: [[String(value), 1]] });
const mod = (description, tier) => ({ description, mods: [{tier}] });
const sale = (i, game) => {
  const prices = [['divine', 3], ['exalted', 70], ['chaos', 245], ['regal', 900], ['divine', 4], ['chaos', 320]];
  const [currency, amount] = prices[i];
  return { listing: {
    indexed: new Date(Date.now() - (7 + i * 31) * 60e3).toISOString(), price: { currency, amount },
    account: { name: ['Firefly', 'Tempest', 'Hollow', 'Evermore', 'Dewfall', 'Tundra'][i] }
  }, item: game === 'poe2' ? {
    name: ['Doom Flight', 'Storm String', 'Dread Branch', 'Fate Shot', 'Gale Wing', 'Viper Reach'][i],
    baseType: 'Warmonger Bow', rarity: 'Rare', ilvl: 82 + i % 4, sockets: [{group:0},{group:0}],
    requirements: [prop('Level', 78), prop('Dex', 163)],
    properties: [prop('Quality','+20%'), prop('Physical Damage', (178 + i * 6) + '-' + (456 + i * 9)),
      prop('Critical Hit Chance', '8.10%'), prop('Attacks per Second','1.44')],
    socketedItems: [{socket:0, typeLine:'Greater Iron Rune'}, {socket:1, baseType:'Greater Iron Rune'}],
    runeMods: ['36% increased Physical Damage'],
    explicitMods: [mod('Adds 24 to 74 Physical Damage', 'P2'), mod('+4 to Level of all Projectile Skills', 'S1'),
      mod('122% increased Physical Damage', 'P4'), mod('62% increased Critical Hit Chance', 'S1'),
      mod('20% increased Attack Speed', 'S1')]
  } : {
    name: ['Havoc Carapace', 'Rune Coat', 'Grim Shell', 'Dusk Shelter', 'Storm Suit', 'Loath Mantle'][i],
    baseType: 'Saintly Chainmail', rarity: 'Rare', ilvl: 84, sockets: Array(6).fill({group:0}),
    properties: [prop('Quality', '+20%'),prop('Armour', 734 + i * 17), prop('Energy Shield', 214 + i * 5)],
    requirements: [prop('Level', 70), prop('Str', 99), prop('Int', 115)],
    explicitMods: [mod('+42% to Fire Resistance','S2'), mod('+131 to maximum Life','P1'),
      mod('+41% to Cold Resistance','S3'),mod('87% increased Armour and Energy Shield','P3'),mod('+47% to Lightning Resistance','S1')]
  }};
};

async function until(fn, what, timeout = 6000) {
  const finish = Date.now() + timeout;
  do {
    if (await fn()) return;
    await wait(20);
  } while (Date.now() < finish);
  throw Error('Timed out waiting for ' + what);
}
async function main() {
  const root = resources ? join(process.resourcesPath, 'app.asar') : join(__dirname, '..');
  const { PriceWindow } = require(join(root, 'dist/main/price/priceWindow.js'));
  const { createBundledImageResolver } = require(join(root, 'dist/main/services/imageResolver.js'));
  const resolveImage = createBundledImageResolver(() => '', () => 'poe2');
  const localFetch = session.defaultSession.fetch.bind(session.defaultSession);
  protocol.handle('local-image', request => {
    const path = new URL(request.url).pathname;
    assert.match(path, /^\/(?:augments|catalysts|(?:poe1\/)?currency)\/[a-z0-9_-]+\.webp$/);
    const url = resolveImage(path);
    assert.ok(url?.startsWith('file:'));
    return localFetch(url);
  });
  let calls = [], traffic = 0, reads = [], mode = 'ok', game;
  const errors = [];
  app.on('browser-window-created', (_, w) => {
    w.webContents.on('console-message', (_, level, message) => {
      if (level >= 3) errors.push(message);
    });
    w.webContents.on('render-process-gone', (_, details) => {
      console.error('Price renderer exited unexpectedly', details);
      app.exit(1);
    });
  });
  for (const client of [session.defaultSession, session.fromPartition('xilehud-price-guest')]) {
    client.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']}, (_,cb) => { traffic++; cb({ cancel: true }); });
    client.fetch = async (url, opts) => {
      calls.push({url, time: Date.now(), body: opts.body && JSON.parse(opts.body), signal: opts.signal});
      if (mode === 'jewel' && opts.method === 'GET') {
        mode = 'blocked';
        const line = (description, hash, tier) => ({...mod(description,tier), hash});
        return Response.json({result:[{ id:'ruby', listing:{price:{amount:1,currency:'exalted'}},
          item:{name:'Chimeric Glisten', baseType:'Ruby', ilvl:34, rarity:'Rare', explicitMods:[
            line('10% increased Damage with Swords','83050999','P1'),
            line('12% increased Thorns damage','other','P1'),
            line('17% increased Flammability Magnitude','explicit.stat_2968503605|0','S1'),
            line('22% increased Stun Buildup with Maces','stun','S1')
          ]}}]});
      }
      if (mode === 'cheap') {
        const post = opts.method === 'POST';
        const asked = (post ? calls.at(-1) : calls.at(-2)).body.query.filters.trade_filters?.filters.price?.option;
        const ids = asked ? ['divine'] : Array.from({length:10},(_,i)=>'offer'+i);
        if (post) return Response.json({id:'cheap',total:asked ? 1 : 500,result:ids},{headers:batchLimits.search});
        const result = ids.map((id,i) => {
          const hit = sale(1,game);
          hit.id = id;
          hit.listing.price = {amount:1,currency:asked || (i===0?'chaos':'exalted')};
          hit.item.explicitMods.push(...Array.from({length:24},(_,j)=>mod('Extra modifier '+j,'S2')));
          return hit;
        });
        return Response.json({result},{headers:batchLimits.fetch});
      }
      if (mode === 'batch' && opts.method === 'GET') {
        const result = ['divine','exalted','chaos','regal'].map((id,i) => ({ ...sale(i, game), id }));
        result[2].item.corrupted = true;
        return Response.json({result},{headers:batchLimits.fetch});
      }
      if (mode === 'blocked') return new Response('', {status: 429, headers: {'Retry-After':'2'}});
      if (mode === 'slow') return new Promise((resolve, reject) => opts.signal.addEventListener('abort', () => reject(Error())));
      const post = opts.method === 'POST';
      const headers = mode === 'batch' ? batchLimits.search : mode === 'paced' ? {
        'X-Rate-Limit-Rules':'ip,account',
        'X-Rate-Limit-IP':post ? '8:10:15,30:60:90' : '12:10:15',
        'X-Rate-Limit-IP-State':post ? '9:60:0,6:10:0' : '4:10:0',
        'X-Rate-Limit-Account':post ? '6:10:30' : '2:3:7',
        'X-Rate-Limit-Account-State':post ? '3:10:0' : '2:3:0'
      } : {};
      if (mode === 'batch' && post) return Response.json({id:'mockBatch', total:4, result:['divine','exalted','chaos','regal']},{headers});
      if (post) return Response.json({id:'mock1', total: 6, result: ['a','b','c','d','e','f']},{headers});
      return Response.json({result: Array.from({length:6}, (_,i) => {
        const entry = sale(i,game);
        if (i === 0 || i === 2) entry.item.explicitMods[0].flags = {fractured:true};
        if (i === 2 || i === 4) entry.item.corrupted = true;
        if (game === 'poe2') {
          if (i === 0 || i === 1 || i === 2) entry.item.explicitMods[4] = {
            description: 'Always Poison on Hit with Attacks', mods: [{tier:'S1', name:'of Blood'}]
          };
          if (i === 3 || i === 5) entry.item.explicitMods[1].flags = ['desecrated'];
        }
        if (mode === 'taming') entry.item = {
          name:'The Taming', baseType:'Prismatic Ring', rarity:'Unique', ilvl:78,
          implicitMods:['+8% to all Elemental Resistances'], explicitMods:['+17% to all Elemental Resistances']
        };
        if (mode === 'boots') entry.item = {
          name:'Wake of Destruction', baseType:'Secured Leggings', rarity:'Unique', ilvl:79,
          properties:[prop('Armour',69),prop('Energy Shield',25)],
          explicitMods:['10% increased Movement Speed','40% increased Armour and Energy Shield',
            'Adds 1 to 49 Lightning damage to Attacks','Drop Shocked Ground while moving, lasting 8 seconds']
        };
        return entry;
      })}, {headers});
    };
  }
  const settings = new Map([['priceCheck', {poe1:{currencies:[]},poe2:{currencies:[],tradeOrder:true}}]]);
  let resumeQuote;
  const prices = { read: async (g, league, query, online) => {
    reads.push({g,league,online});
    const h = query[0][1][0];
    if (league === 'Hardcore') {
      await new Promise(resolve => { resumeQuote = resolve; });
      return { prices:{chaos:{[h]:1/120},exalted:{[h]:1/24}} };
    }
    return { prices:{chaos:{[h]:1/80},exalted:{[h]:1/32},'uruks-smelting':{[h]:0.25},'omen-of-whittling':{[h]:2}} };
  }};
  const pw = new PriceWindow();
  const win = () => BrowserWindow.getAllWindows()[0];
  const js = code => win().webContents.executeJavaScript(code).catch(err => { console.error('Failed',code); throw err; });
  const click = sel => js(`document.querySelector(${JSON.stringify(sel)}).click()`);
  const change = (sel, value) => js(`(() => { const ctrl = document.querySelector(${JSON.stringify(sel)});
    ctrl.value = ${JSON.stringify(value)}; ctrl.dispatchEvent(new Event('change')); })()`);
  const see = (code, desc) => until(() => js(code), desc || code);
  const shot = async (name, width = 1280, height = 720) => {
    if (!process.env.PRICE_CAPTURE) return;
    win().setResizable(true);
    if (win().getSize().join() !== [width,height].join()) win().setSize(width,height);
    await wait(110);
    const {rect,wide} = await js(`(() => {
      const panel = document.querySelector('dialog.linked-picker[open]') ?? document.getElementById('panel');
      const { x,y,width,height } = panel.getBoundingClientRect();
      const wide = Array.from(document.querySelectorAll('button,.row,#panel,#scope,.gear-line,#columns,.offer,.socket,.price-line,.stat-table,footer'))
        .filter(e => e.clientWidth && e.scrollWidth > e.clientWidth + 1).map(e => e.className || e.id);
      return {rect: { x: Math.floor(x), y: Math.floor(y), width: Math.ceil(width), height: Math.ceil(height) }, wide};
    })()`);
    const view = await win().capturePage();
    fs.writeFileSync(join(process.env.PRICE_CAPTURE,name+'.png'),view.toPNG());
    const crop = await win().capturePage(rect);
    fs.writeFileSync(join(process.env.PRICE_CAPTURE,name+'-panel.png'),crop.toPNG());
    console.log('screen', name, width,height, 'wide', JSON.stringify(wide));
  };
  async function show(version, text, cursor) {
    game = version;
    pw.show({game,text,cursor,settings,prices,league:'Standard',readTiers:async category=>{
      if (!['Bows','Boots_str_int','Body_Armours_str_dex_int'].includes(category)) return [];
      const data = require('../data/poe2/Rise of the Abyssal/'+category+'.json');
      return ['prefix','suffix'].map(side => ({domain:'normal', side,
        mods:data.filter(m=>m.domain==='normal' && m.side===side)}));
    },hasSession:async()=>false,login:async()=>{}});
    await until(() => pw.open && win().isVisible(), 'panel shown');
    if (text.includes('Rarity: Currency') || (version === 'poe2' && /\bLineage\b/.test(text))) await see("document.querySelectorAll('.exchange td').length === 6");
    else await see("document.querySelectorAll('.row').length > 0");
  }
  async function close() {
    pw.close();
    await until(() => !pw.open && BrowserWindow.getAllWindows().length === 0,'destroy');
  }
  const limitHover = (enter = true) => js(`(() => {
    document.querySelector('#searchControl').dispatchEvent(new MouseEvent('${enter ? 'mouseenter' : 'mouseleave'}'));
    return !document.querySelector('#tradeLimits').hidden;
  })()`);
  const n = async () => js("document.querySelectorAll('.offer').length");
  const offered = () => until(async () => await n() === 6,'six offers');
  const linkedCurrencies = () => js("Array.from(document.querySelectorAll('#currencyPair button'), b => b.dataset.currency)");
  const hover = async () => {
    await js("document.querySelector('.offer summary').dispatchEvent(new MouseEvent('mouseenter'))");
    await see("!document.querySelector('#tooltip').hidden");
  };
  async function checkGroups(root, expected) {
    const sequence = await js('Array.from(document.querySelector(' + JSON.stringify(root) +
      ').querySelectorAll(".tier:not(.with-tiers .tier), .affix-divider"), el => el.tagName === "HR" ? el.offsetHeight : el.textContent)');
    assert.deepEqual(sequence, expected, root + ' should have a single 1px line between affix groups');
  }
  async function checkArt(root, names) {
    const query = JSON.stringify(root + ' .rune-icon img');
    await see('Array.from(document.querySelectorAll(' + query + ')).filter(img => img.naturalWidth > 0).length === ' +
      names.length, 'bundled rune images in ' + root);
    assert.deepEqual(await js('Array.from(document.querySelectorAll(' + query +
      '), img => img.parentNode.title)'), names);
  }
  const pdps = "[data-key=p-pdps] input[type=number]";
  const number = () => js(`Number(document.querySelector('${pdps}').value)`);
  const untilMin = min => until(async () => await number() === min,'physical DPS min ' + min);
  const bounds = screen.getPrimaryDisplay().bounds;
  const itemPoint = { x: bounds.x + bounds.width - 80, y: bounds.y + 150 };
  const twoLines = () => js(`(() => {
    const text = Array.from(document.querySelectorAll('#rows .text[data-source]')).find(t=>t.offsetHeight && t.querySelector('.tier'));
    const label = text.querySelector('.mod-label').getBoundingClientRect();
    const badge = text.querySelector('.tier').getBoundingClientRect();
    return badge.top >= label.bottom;
  })()`);
  const elemental = bow.split('{ Prefix Modifier')[0].replace('Physical Damage: 150-330 (augmented)',
    'Physical Damage: 56-84\nElemental Damage: 16-23, 40-50, 1-80 (augmented)') + [
      '{ Fractured Prefix Modifier "Smoking" (Tier: 8) }','Adds 16 to 23 Fire Damage (fractured)',
      '{ Prefix Modifier "Frozen" (Tier: 5) }','Adds 40 to 50 Cold Damage',
      '{ Prefix Modifier "Sparking" (Tier: 4) }','Adds 1 to 80 Lightning Damage',
      '{ Suffix Modifier "of Skill" (Tier: 2) }','17% increased Attack Speed'].join('\n');
  await show('poe2',elemental,itemPoint);
  assert.deepEqual(await js("Array.from(document.querySelectorAll('[data-key=p-edps] .tier'),t=>[t.textContent,t.dataset.element,t.title.split(' · ')[0]])"),
    [['P8','fire','Adds 16 to 23 Fire Damage'],['P5','cold','Adds 40 to 50 Cold Damage'],['P4','lightning','Adds 1 to 80 Lightning Damage']]);
  assert.equal(await js("new Set(Array.from(document.querySelectorAll('[data-key=p-edps] .tier'),t=>getComputedStyle(t).color)).size"),3);
  assert.equal(await js("document.querySelectorAll('.modifier .tier[data-element]').length"),0, 'individual damage rolls keep their tier colors');
  await shot('price-elements',1536,960);
  await click('#baseItem');
  assert.ok(await js("document.querySelector('.modifier.secondary.on [data-source=fractured]').offsetHeight"));
  await close();
  const evasion = cuirass.replace('Saintly Chainmail','Waxed Jacket').replace('Armour: 550','Evasion Rating: 550')
    .replace('B-B-R-R-B-R','S S').replace('{ Prefix Modifier "Vigorous" (Tier: 2) }\n+122(120-129) to maximum Life',[
      '{ Prefix Modifier "Agile" (Tier: 9) }','+56 to Evasion Rating',
      '{ Prefix Modifier "Sturdy" (Tier: 4) }','+36 to Evasion Rating','+20 to maximum Energy Shield',
      '{ Prefix Modifier "Light" (Tier: 4) }','24% increased Evasion Rating'].join('\n'));
  await show('poe2',evasion,itemPoint);
  const contributors = "[data-key=p-ev] .tier";
  assert.deepEqual(await js("Array.from(document.querySelectorAll('"+contributors+"'),t=>t.textContent)"),['P9','P4','P4']);
  assert.equal(await js("document.querySelectorAll('.modifier.secondary').length"),3);
  assert.equal(await js("document.querySelector('.modifier.secondary').offsetHeight"),0);
  await shot('price-evasion',1536,960);
  await click('.more-toggle[data-group=Modifiers]');
  await click('.modifier.secondary input');
  await click('.more-toggle[data-group=Modifiers]');
  assert.ok(await js("document.querySelector('.modifier.secondary.on').offsetHeight"));
  assert.equal(await js("document.querySelector('.modifier.secondary:not(.on)').offsetHeight"),0);
  await close();
  await show('poe2', bow.split('{ Prefix Modifier')[0] + `{ Fractured Prefix Modifier "Smoking" (Tier: 8) }
Adds 16 to 23 Fire Damage (fractured)
{ Crafted Suffix Modifier "of Speed" (Tier: 2) }
15% increased Attack Speed (crafted)`, itemPoint);
  const modToggle = '.more-toggle[data-group=Modifiers]';
  await click(modToggle);
  await checkGroups('#rows', ['P8',1,'S2']);
  assert.equal(await twoLines(), false);
  assert.doesNotMatch(await js("document.querySelector('#rows').textContent"), /Smoking|of Speed|Prefix|Suffix/);
  assert.equal(await js("document.querySelectorAll('#rows .source').length"),0);
  assert.equal(await js("document.querySelectorAll('#rows [data-source=fractured], #rows [data-source=crafted]').length"),2);
  await shot('price-compact',1536,960);
  const layout = () => js(`(() => {
    const rect = selector => document.querySelector(selector).getBoundingClientRect();
    return { padding: rect('#results').bottom - rect('.search-preview > :last-child').bottom,
      editor: rect('#rows').height, stacked: innerHeight >= 680 };
  })()`);
  await js(`(() => {
    const total = document.querySelector('[data-key=p-dps] input[type=number]');
    total.value = '299';
    total.dispatchEvent(new Event('input'));
  })()`);
  // Every pixel beside the text must toggle its own row, at each panel layout.
  const normalSize = win().getSize();
  for (const [width, height] of [normalSize, [1920,1080], [1536,860], [1280,720], [1024,768]]) {
    win().setSize(width, height);
    await wait(120);
    const audit = await js(`(() => {
      const dead = [], heights = [];
      const scroller = document.querySelector('#rows');
      for (const row of document.querySelectorAll('#rows .row:not(.unmatched)')) {
        if (!row.getClientRects().length) continue;
        row.scrollIntoView({ block: 'center' });
        const r = row.getBoundingClientRect(), bound = row.querySelector('input[type=number]').getBoundingClientRect();
        heights.push(Math.round(r.height * 10) / 10);
        for (let y = r.top + 1; y < r.bottom - 1; y += 1) for (const x of [r.left + 1, r.left + 12, (r.left + bound.left) / 2, bound.left - 8]) {
          if (y < 0 || y > innerHeight) continue;
          const hit = document.elementFromPoint(x, y);
          if (hit?.closest('label')?.control !== row.querySelector('input[type=checkbox]')) dead.push([row.dataset.key, Math.round(x - r.left), Math.round(y - r.top)]);
        }
      }
      scroller.scrollTop = 0;
      return { dead, heights };
    })()`);
    if (process.env.ROW_AUDIT) console.log('ROWS', width, height, JSON.stringify(audit.heights), audit.dead.length);
    else assert.deepEqual(audit.dead, [], 'dead space at ' + width + 'x' + height);
  }
  win().setSize(...normalSize);
  await wait(120);
  const beforePreset = await js("Array.from(document.querySelectorAll('.conditions li'),e=>e.textContent)");
  const scopeText = () => js("document.querySelector('.search-preview > p').textContent");
  const baseColor = () => js("getComputedStyle(document.querySelector('#base')).color");
  const offColor = await baseColor();
  assert.equal(await js("document.querySelector('#base').textContent"), 'Warmonger Bow');
  assert.match(await scopeText(), /^Bows ·/);
  const rarityOn = () => js("document.querySelector('#rarity').getAttribute('aria-pressed')");
  assert.equal(await rarityOn(),'false');
  await click('#rarity');
  assert.equal(await rarityOn(),'true');
  assert.match(await scopeText(), /^Bows · Rare ·/);
  assert.deepEqual(await js("Array.from(document.querySelectorAll('.conditions li'),e=>e.textContent)"), beforePreset);
  await click('#rarity');
  assert.equal(await rarityOn(),'false');
  await click('#base');
  assert.notEqual(await baseColor(), offColor);
  assert.match(await scopeText(), /^Warmonger Bow ·/);
  await shot('price-base-on',1536,960);
  await click('#base');
  assert.equal(await baseColor(), offColor);
  assert.match(await scopeText(), /^Bows ·/);
  assert.equal(await js("document.querySelector('#base').textContent"), 'Warmonger Bow');
  assert.deepEqual(await js("Array.from(document.querySelectorAll('.conditions li'),e=>e.textContent)"), beforePreset);
  const original = await layout();
  await click('#baseItem');
  assert.equal(await js("document.querySelector('#range').value"), '2');
  assert.equal(await js("document.querySelector('#base').getAttribute('aria-pressed')"), 'true');
  assert.equal(await js("document.querySelector('#baseItem').getAttribute('aria-pressed')"), 'true');
  assert.equal(await rarityOn(),'true');
  await click('#rarity');
  assert.match(await scopeText(), /^Warmonger Bow · (?!Rare)/);
  await click('#rarity');
  assert.equal(await js("document.querySelectorAll('.conditions li').length"), 2);
  assert.match(await js("document.querySelector('.conditions').textContent"), /Item level.*82/);
  assert.match(await js("document.querySelector('.conditions').textContent"), /Adds 16 to 23 Fire Damage/);
  if (original.stacked) {
    const compact = await layout();
    assert.ok(compact.padding >= 6 && compact.padding < 20, JSON.stringify(compact));
    assert.ok(compact.editor > original.editor, 'removing a condition gives its space to the filters');
  }
  await click('#base');
  assert.equal(await js("document.querySelector('#base').getAttribute('aria-pressed')"), 'false');
  assert.equal(await js("document.querySelector('#baseItem').getAttribute('aria-pressed')"), 'true');
  await click('#baseItem');
  assert.equal(await rarityOn(),'false');
  assert.equal(await js("document.querySelector('#range').value"), '10');
  assert.equal(await js("document.querySelector('#base').getAttribute('aria-pressed')"), 'false');
  assert.equal(await js("document.querySelector('[data-key=p-dps] input[type=number]').value"), '299');
  assert.deepEqual(await js("Array.from(document.querySelectorAll('.conditions li'),e=>e.textContent)"), beforePreset);
  await click('.more-toggle');
  assert.deepEqual(await js("Array.from(document.querySelectorAll('#rows [data-key^=p-open] b'), b=>b.textContent)"), ['2','2']);
  await click('[data-key=p-open-prefix] input');
  await click('.more-toggle');
  assert.match(await js("document.querySelector('.conditions').textContent"), /Open prefixes≥ 2/);
  await close();
  await show('poe2',bow.replace('Sockets: S','Sockets: S S')
    .replace('{ Prefix Modifier', 'Adds 2 to 60 Lightning Damage (rune)\n--------\n{ Prefix Modifier'), itemPoint);
  await click('#runes');
  await checkArt('#slots', ['Greater Storm Rune (estimated)', 'Greater Storm Rune (estimated)']);
  await checkArt('#runes', ['2× Greater Storm Rune (estimated)']);
  assert.equal(await js(`document.querySelectorAll('#slots .estimated img[src$="greater_storm_rune.webp"]').length`),2);
  await shot('price-storm',1536,960);
  await close();
  await show('poe2',bow,itemPoint);
  const visible = key => js("!!document.querySelector('[data-key=p-" + key + "]')?.offsetHeight");
  assert.equal(await visible('ilvl'), true);
  assert.equal(await visible('rune_sockets'), false);
  assert.equal(await js("document.querySelector('#rows [data-key=p-ilvl]')"), null);
  const levels = () => js("Array.from(document.querySelectorAll('#levelFilter input[type=number]'), e=>e.value)");
  const fillLevel = selector => js("document.querySelector('#levelFilter " + selector + "').dispatchEvent(new MouseEvent('contextmenu', { bubbles:true, cancelable:true }))");
  assert.deepEqual(await levels(), ['82', '']);
  assert.equal(await js("document.querySelector('#levelFilter input').checked"), false);
  assert.equal(await fillLevel('input[type=number]'), false);
  assert.deepEqual(await levels(), ['83', '']);
  assert.equal(await js("document.querySelector('#levelFilter input').checked"), true);
  assert.match(await js("document.querySelector('.conditions').textContent"), /Item level.*83/);
  assert.equal(await js("document.querySelector('#state').checked"),true);
  await js("document.querySelectorAll('#levelFilter input[type=number]').forEach((el,i)=>{ el.value=i?'85':'76';el.dispatchEvent(new Event('input')) })");
  assert.match(await js("document.querySelector('.conditions').textContent"), /Item level.*76.*85/);
  await click('#baseItem');
  assert.deepEqual(await levels(), ['82', '']);
  await click('#baseItem');
  assert.deepEqual(await levels(), ['76', '85']);
  await fillLevel('input:last-child');
  assert.deepEqual(await levels(), ['76', '83']);
  await js("document.querySelectorAll('#levelFilter input[type=number]').forEach(el=>{el.value='';el.dispatchEvent(new Event('input'))})");
  assert.equal(await js("document.querySelector('#levelFilter input').checked"),false);
  await click('[data-key=p-ilvl] input');
  assert.equal(await visible('ilvl'), true);
  await click('[data-key=p-ilvl] input');
  await click('#pick');
  assert.equal(await twoLines(), false);
  assert.match(await js("document.querySelector('#rows .text[data-source]').title"), /Vicious/);
  assert.deepEqual(await js("Array.from(document.querySelectorAll('[data-key=p-pdps] .tier'), t=>t.textContent)"),['P5','P1']);
  assert.equal(await js("document.querySelector('#rows .affix-divider').offsetHeight"),0);
  await click(modToggle);
  await checkGroups('#rows', ['P5','P1',1,'S1','S2','S2']);
  await click(modToggle);
  assert.match(await js("document.querySelector('#rows .affix-divider + .row .text').title"), /of the Sniper/);
  const placement = () => js("[document.body.dataset.source, document.body.style.getPropertyValue('--reserved')]");
  // Let the one-time 100ms window manager bounds correction finish first.
  await wait(130);
  const initialPlacement = await placement();
  assert.ok(initialPlacement.every(Boolean));
  assert.equal(await limitHover(),false, 'idle search waits before showing the tooltip');
  await see("!document.querySelector('#tradeLimits').hidden");
  assert.equal(await js("document.querySelector('#tradeLimits table').hidden"),true);
  assert.equal(await limitHover(false),false);
  await shot('price-basic');
  assert.equal(await number(),362);
  await click('#preferences');
  await click('#detailedMods');
  await click('#onOpen');
  assert.equal(await js("!!document.querySelector('#defaultQuality, #quality20')"),false);
  await change('#defaultWeapon','Greater Iron Rune');
  await change('#defaultArmour','Greater Iron Rune');
  await click('#savePrefs');
  await untilMin(427);
  assert.equal(await twoLines(), true);
  assert.doesNotMatch(await js("document.querySelector('#rows').textContent"), /of the Sniper|Prefix|Suffix/);
  assert.equal(await visible('quality'), false);
  assert.deepEqual(await placement(), initialPlacement, 'saving rune defaults moved the panel anchor');
  assert.equal(calls.length,0);
  await click('#runes');
  await see("document.querySelectorAll('.socket').length===2");
  assert.equal(await js("document.querySelector('#slots select').value"),'Greater Iron Rune');
  await checkArt('#slots', ['Greater Iron Rune','Greater Iron Rune']);
  await checkArt('#runes', ['2× Greater Iron Rune']);
  assert.equal(await js("document.querySelectorAll('#rows [data-source=rune]').length"), 0);
  await shot('price-runes');
  await change('[data-slot="1"]','Greater Desert Rune');
  await see("!!document.querySelector('[data-key=p-edps]')");
  assert.equal(await visible('edps'), false);
  assert.equal(await js("document.querySelectorAll('#rows .rune-art').length"), 0);
  await checkArt('#runes', ['Greater Iron Rune', 'Greater Desert Rune']);
  assert.equal(await js("document.querySelectorAll('#rows .source.rune').length"),0);
  assert.deepEqual(await placement(), initialPlacement, 'changing a rune moved the panel anchor');
  await js(`document.querySelector('${pdps}').dispatchEvent(new WheelEvent('wheel',{deltaY:-1}))`);
  const tuned = await number();
  await change('[data-slot="1"]','Perfect Iron Rune');
  await see("!document.querySelector('[data-key=p-edps]')");
  await checkArt('#runes', ['Greater Iron Rune','Perfect Iron Rune']);
  assert.equal(await number(),tuned);
  await click('#asCopied');
  await see("document.querySelector('#asCopied').hidden");
  assert.equal(await js("document.querySelectorAll('#equipment img, #rows img:not(.quality-mark)').length"),0);
  await click('#pick');
  await untilMin(362);
  assert.equal(calls.length,0);
  await close();

  mode = 'paced';
  await show('poe2',bow);
  await untilMin(427);
  assert.equal(await twoLines(), true, 'layout preference survives reopening');
  await offered();
  assert.equal(calls.length,2);
  assert.equal(calls[0].body.query.filters.equipment_filters.filters.pdps.min,427);
  assert.equal(await limitHover(),true,'cooldown opens immediately');
  assert.deepEqual(await js("Array.from(document.querySelectorAll('#tradeLimits tbody td:last-child'),td=>td.textContent)"),['2','21','3','8','0']);
  assert.match(await js("document.querySelector('#limitStatus').textContent"),/Cooldown/);
  if (process.env.PRICE_CAPTURE) {
    await wait(100);
    const rect = await js(`(() => {
      const tip = document.querySelector('#tradeLimits').getBoundingClientRect();
      const panel = document.querySelector('#panel').getBoundingClientRect();
      return {x:Math.floor(panel.left), y:Math.floor(tip.top-16), width:Math.ceil(panel.width),height:Math.ceil(panel.bottom-tip.top+16)};
    })()`);
    fs.writeFileSync(join(process.env.PRICE_CAPTURE,'price-limits.png'),(await win().capturePage(rect)).toPNG());
  }
  assert.equal(await limitHover(false),false);
  await see("document.querySelector('.equivalents')?.textContent.includes('96 Ex')");
  assert.equal(reads.length,1);
  await change('#compare','chaos');
  await see("document.querySelector('.equivalent')?.textContent.includes('175 C')");
  assert.equal(await js("document.querySelector('.listing-title').textContent"),'Storm String');
  assert.equal(await js("Array.from(document.querySelectorAll('.listing-title')).at(-1).textContent"),'Fate Shot');
  assert.match(await js("document.querySelector('.offer').textContent"),/70 Exalted/);
  assert.deepEqual(reads,[{g:'poe2',league:'Standard',online:'snapshot'}]);
  assert.match(await js("document.querySelector('.offer .equivalents').textContent"),/175 C.*2\.188 Div/);
  await see("document.querySelectorAll('.listing-states img').length===9 && Array.from(document.querySelectorAll('.listing-states img')).every(img=>img.naturalWidth>0)");
  assert.deepEqual(await js("Array.from(document.querySelectorAll('.offer.corrupted.fractured .listing-states img'),img=>img.alt)"),
    ['Corrupted','Fractured','Bloodforged (CoW)']);
  assert.ok(await js(`(() => {
    return [2,3].every(count => {
      const card = Array.from(document.querySelectorAll('.offer')).find(el=>el.querySelectorAll('.state-stripe > span').length===count);
      const bars = Array.from(card.querySelectorAll('.state-stripe > span'), el=>el.getBoundingClientRect());
      const colors = Array.from(card.querySelectorAll('.state-stripe > span'), el=>getComputedStyle(el).backgroundColor);
      return new Set(colors).size === count && bars.every((bar,i)=>bar.width === 6 && bar.left === bars[0].left &&
        bar.height >= (card.getBoundingClientRect().height - count - 2) / count &&
        (!i || bar.top >= bars[i-1].bottom)) && bars.at(-1).right < card.querySelector('.price-line').getBoundingClientRect().left;
    });
  })()`), 'one fixed-width stripe stacks distinct status colors clear of the listing');
  await shot('price-offers');
  await hover();
  await see("document.querySelector('#tooltip .details .listing-state.bloodforged:last-child img')?.naturalWidth>0");
  assert.ok(await js("document.querySelector('#tooltip .details .listing-state.bloodforged').previousSibling.textContent.trim().length > 0"));
  assert.match(await js("document.querySelector('#tooltip .details .bloodforged img').src"), /bloodvial_of_komaki/);
  const bowGroups = ['P2','P4',1,'S1','S1','S1'];
  await checkGroups('#tooltip .details', bowGroups);
  await checkArt('#tooltip .details', ['2× Greater Iron Rune']);
  assert.doesNotMatch(await js("document.querySelector('#tooltip .details').textContent"), /Rune ·/);
  assert.ok(await js(`(() => {
    const box = s => document.querySelector(s).getBoundingClientRect();
    const tip = document.querySelector('#tooltip');
    return box('#tooltip').bottom <= innerHeight && box('#tooltip').top >= 0 &&
      box('#tooltip .details').bottom <= box('#tooltip .tip-foot').top + 1 &&
      (tip.clientHeight >= innerHeight - 20 || tip.scrollHeight <= tip.clientHeight + 1);
  })()`), 'preview uses available screen height and keeps the full modifier list');
  assert.match(await js("document.querySelector('#tooltip').textContent"),/Physical DPS.*467/);
  assert.match(await js("document.querySelector('#tooltip').textContent"),/175 C.*2\.188 Div/);
  assert.doesNotMatch(await js("document.querySelector('#tooltip').textContent"),/linked/i);
  await shot('price-hover');
  await click('.offer summary');
  await see("document.querySelector('#tooltip').hidden && document.querySelector('.offer').open");
  await checkGroups('.offer[open] .details', bowGroups);
  assert.ok(await js("document.querySelector('.offer[open] .details .bloodforged img').naturalWidth"));
  assert.ok(await js("document.querySelector('.offer.fractured .details .listing-state.fractured:last-child img').src.endsWith('/fracturing_orb.webp')"));
  assert.doesNotMatch(await js("document.querySelector('.offer.fractured .details').textContent"), /Fractured/);
  assert.ok(await js("document.querySelector('.offer.desecrated .details .desecrated img').src.endsWith('/preserved_jawbone.webp')"));
  await checkArt('.offer[open] .details', ['2× Greater Iron Rune']);
  await change('#compare','divine');
  await change('#compare','chaos');
  assert.equal(await js("document.querySelector('.offer[open] .listing-title')?.textContent"),'Storm String');
  assert.equal(calls.length,2);
  assert.equal(reads.length,1);
  await click('#preferences');
  await change('#delay','400');
  await shot('price-settings');
  await click('#savePrefs');
  await click('[data-currency=divine]');
  await click('[data-currency=divine]');
  await click('[data-currency=chaos]');
  assert.equal(await limitHover(),true,'pending auto-search opens immediately');
  assert.match(await js("document.querySelector('#limitStatus').textContent"),/Cooldown/, 'the actual fetch limit takes precedence over a queued edit');
  await limitHover(false);
  await click('#preferences');
  // The previous Save can dispatch its close event after this dialog reopens.
  // The current edit must remain paused until the actual dismissal.
  await js("document.getElementById('settings').dispatchEvent(new Event('close'))");
  await wait(150);
  assert.equal(calls.length,2);
  await click('#cancelPrefs');
  mode = 'ok';
  await until(() => calls.length===4,'queued edit');
  assert.ok(calls[2].time >= calls[1].time + 2950);
  assert.equal(calls[2].body.query.filters.trade_filters.filters.price.option,'chaos');
  await offered();

  // A failed HTTP search must wait for a user change, never loop.
  mode = 'blocked';
  await click('[data-currency=""]');
  await click('#state');
  await click('[data-currency=exalted]');
  await see("document.getElementById('results').textContent.includes('limited searches')");
  assert.equal(calls.length,5);
  await wait(2150);
  assert.equal(calls.length,5);
  mode = 'slow';
  await click('[data-currency=""]');
  await click('[data-currency=divine]');
  await until(() => calls.length===6,'slow search');
  const searchPoint = await js(`(() => {
    const b = document.querySelector('#search').getBoundingClientRect();
    return { x: Math.round(b.x+b.width/2), y: Math.round(b.y+b.height/2) };
  })()`);
  win().webContents.sendInputEvent({ type:'mouseMove', ...searchPoint });
  await see("!document.querySelector('#tradeLimits').hidden");
  assert.match(await js("document.querySelector('#limitStatus').textContent"),/Searching/);
  win().webContents.sendInputEvent({ type:'mouseMove', x: 1, y: 1 });
  await see("document.querySelector('#tradeLimits').hidden");
  mode = 'ok';
  await click('[data-currency=""]');
  await click('[data-currency=exalted]');
  await until(() => calls[5].signal.aborted,'aborted stale search');
  await offered();
  assert.equal(calls.length,8);
  const filter = calls[6].body.query.filters.trade_filters.filters.price;
  assert.equal(filter.option,'exalted');
  await click('#clear');
  await close();
  await wait(520);
  assert.equal(calls.length,8);

  await show('poe1',cuirass);
  assert.deepEqual(await linkedCurrencies(), ['chaos', 'divine']);
  assert.deepEqual(await js("Array.from(document.querySelectorAll('[data-key=total-res] .tier'), t=>[t.textContent,t.dataset.element])"),
    [['S2','fire'],['S3','cold'],['S1','lightning']]);
  assert.deepEqual(await js("Array.from(document.querySelectorAll('.modifier .tier'), t=>[t.textContent,t.hasAttribute('data-element')])"),
    [['P2',false],['S2',false],['S3',false],['S1',false]], 'individual resistance rolls keep their tier colors');
  await fillLevel('.mod-label');
  assert.deepEqual(await levels(), ['85', '']);
  await click('#levelFilter input[type=checkbox]');
  assert.equal(await twoLines(), false, 'layout is stored per game');
  assert.equal(await visible('quality'), false);
  assert.equal(await js("document.getElementById('runes').hidden"),true);
  assert.equal(await js("!!document.querySelector('[data-key=p-ar] .quality-mark')"),true);
  assert.equal(await js("document.getElementById('compare').value"),'chaos');
  await click('#preferences');
  assert.equal(await js("document.getElementById('runeDefaults').hidden"),true);
  await change('#delay','400');
  await click('#savePrefs');
  await click('#state');
  await click('#cancelPending');
  await wait(480);
  assert.equal(calls.length,8);
  await click('#state');
  await see("document.querySelector('[data-key=p-ar] b').textContent==='600'");
  await offered();
  assert.equal(calls.length,10);
  assert.match(calls[8].url,/\/api\/trade\/search\/Standard$/);
  await see("Array.from(document.querySelectorAll('.listing-states img')).filter(img=>img.naturalWidth && img.src.includes('/poe1/currency/')).length===4");
  await shot('price-armour',1280,720);
  await hover();
  await checkGroups('#tooltip .details', ['P1','P3',1,'S2','S3','S1']);
  assert.match(await js("document.getElementById('tooltip').textContent"),/6 linked/);
  await shot('price-armour-tip',1280,720);
  await shot('price-armour-narrow',1024,600);
  await close();

  // Trade has a cached result from the first bow. Reopening that item
  // must not wait for the previous game's request budget or contact Trade.
  settings.get('priceCheck').poe2.currencies = [];
  await show('poe2',bow);
  assert.equal(await js("document.getElementById('compare').value"),'chaos','a sort the player picked is kept');
  await offered();
  assert.match(await js("document.getElementById('resultInfo').textContent"),/Cached/);
  assert.equal(calls.length,10);
  await close();

  // Currency stacks use the exchange even when automatic equipment searches are enabled.
  settings.set('priceCheck',{poe2:{searchOnOpen:true,editDelay:400}});
  const beforeStack = calls.length;
  await show('poe2','Item Class: Stackable Currency\nRarity: Currency\nPreserved Rib\n--------\nStack Size: 1/10');
  await see("document.querySelectorAll('.exchange td').length===6");
  assert.equal(await js("document.querySelector('#mode').textContent"),'Manual');
  assert.equal(calls.length,beforeStack);
  await close();

  // Omens have their own class even though they are exchange currencies.
  await show('poe2', 'Item Class: Omen\nRarity: Currency\nOmen of Whittling\n--------\nStack Size: 3/10\n--------\nRight click this item in your inventory to set it to be active.');
  assert.deepEqual(await js("Array.from(document.querySelectorAll('.exchange td'),e=>e.textContent)"),
    ['64','192','160','480','2','6']);
  assert.ok(await js("['.offers','#search','#open','#addLive'].every(sel=>!document.querySelector(sel).getClientRects().length)"));
  await js("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}))");
  await wait(450);
  assert.equal(calls.length, beforeStack);
  await close();

  // PoE 2 Lineage Support Gems are exchange-traded and use the same compact exchange panel.
  await show('poe2', [
    'Item Class: Support Gems',
    'Rarity: Gem',
    "Uruk's Smelting",
    '--------',
    'Support, Lineage, Physical',
    'Category: Armour Demolisher',
    '--------',
    'Support Requirements: +5 Str',
  ].join('\n'));
  await see("document.querySelectorAll('.exchange td').length===6");
  assert.equal(await js("document.querySelector('#name').dataset.rarity"), 'Gem');
  assert.deepEqual(
    await js("Array.from(document.querySelectorAll('.exchange td'),e=>e.textContent)"),
    ['8', '8', '20', '20', '0.25', '0.25'],
  );
  assert.ok(await js(`['.offers','#stateBox','#status','footer','#search','#open','#currency'].every(sel=>!document.querySelector(sel).getClientRects().length)`));
  assert.equal(calls.length, beforeStack);
  await close();

  // Stacks end at the exchange rate and never trigger seller searches.
  settings.clear();
  for (const g of ['poe1', 'poe2']) {
    const start = calls.length;
    await show(g, 'Item Class: Stackable Currency\nRarity: Currency\nExalted Orb\n--------\nStack Size: 6/20\n--------\nAugments a rare item with a new random modifier');
    const totals = () => js("Array.from(document.querySelectorAll('.exchange td'),e=>e.textContent)");
    assert.deepEqual(await totals(),['1','6','2.5','15','0.0313','0.1875']);
    assert.equal(reads.at(-1).g,g);
    const count = reads.length;
    await js("document.querySelector('#quantity').dispatchEvent(new WheelEvent('wheel',{deltaY:-1}))");
    assert.deepEqual(await totals(),['1','7','2.5','17.5','0.0313','0.2188']);
    await click('.quantity button');
    assert.equal(reads.length,count);
    assert.equal(calls.length,start);
    await shot('price-currency-' + g);
    assert.ok(await js(`(() => {
      const panel = document.querySelector('#panel').getBoundingClientRect();
      const note = document.querySelector('.exchange p').getBoundingClientRect();
      return panel.bottom < innerHeight && panel.bottom >= note.bottom && panel.bottom - note.bottom < 20 &&
        ['.offers','#status','footer','#search','#open','#currency'].every(sel=>!document.querySelector(sel).getClientRects().length);
    })()`), 'the panel ends at the rate with no seller controls or empty lower area');
    await js("document.querySelector('#quantity').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))");
    // A league switch must clear the old prices even if the new quote is
    // slow. A late reply must never overwrite the current price or quantity.
    await js("document.querySelector('#quantity').dispatchEvent(new WheelEvent('wheel',{deltaY:-1}))");
    await click('#preferences'); await change('#league','Hardcore'); await click('#savePrefs');
    await until(() => !!resumeQuote, 'delayed exchange lookup');
    assert.deepEqual(await totals(), [], 'the previous league price is hidden while loading');
    await click('#preferences'); await change('#league','Standard'); await click('#savePrefs');
    await see("document.querySelectorAll('.exchange td').length === 6");
    resumeQuote();
    resumeQuote = undefined;
    await wait(60);
    assert.deepEqual(await totals(), ['1','7','2.5','17.5','0.0313','0.2188']);
    await click('#preferences'); await change('#league','Hardcore'); await click('#savePrefs');
    await until(() => !!resumeQuote, 'second exchange lookup');
    resumeQuote();
    resumeQuote = undefined;
    await see("document.querySelectorAll('.exchange td').length === 6");
    assert.deepEqual(await totals(), ['1','7','5','35','0.0417','0.2917']);
    await click('#preferences'); await change('#league','Standard'); await click('#savePrefs');
    await see("document.querySelectorAll('.exchange td').length === 6");
    assert.equal(calls.length, start, 'league and quantity edits never initiate an unsolicited search');
    // Pasting equipment restores the whole workbench and manual currency buttons.
    await js(`(() => {
      const data = new DataTransfer();
      data.setData('text/plain', ${JSON.stringify('Item Class: Rings\nRarity: Rare\nMind Eye\nIron Ring\n--------\nItem Level: 80\n--------\n+76 to maximum Life')});
      document.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data}));
    })()`);
    await see("document.querySelector('#search').offsetHeight && !document.querySelector('.exchange') && document.querySelector('.offers').offsetHeight");
    assert.deepEqual(await js("Array.from(document.querySelectorAll('#currency [aria-pressed=true]'), b=>b.textContent)"), ['All currencies']);
    await click('[data-currency=exalted]');
    await see("document.querySelector('#unitQuote').textContent.includes('2.5 C')");
    assert.match(await js("document.querySelector('#unitQuote').textContent"),/1 Ex.*0\.0313 Div/);
    await offered();
    assert.equal(calls.length,start+2);
    assert.equal(calls[start].body.query.filters.trade_filters.filters.price.option,'exalted');
    await click('[data-currency=exalted]');
    await click('[data-currency=exalted]');
    await wait(200);
    assert.equal(calls.length,start+2);
    await close();
  }
  settings.clear();
  settings.set('priceCheck',{poe2:{currencies:[]}});
  mode = 'boots';
  await show('poe2', ['Item Class: Tablet','Rarity: Rare','Otherworldly Judgment','Temple Tablet','--------',
    'Item Level: 80','--------','{ Implicit Modifier }','Adds Vaal Beacons to a Map','10 uses remaining'].join('\n'));
  const usesRow = () => js("Array.from(document.querySelector('.source.implicit').closest('.row').querySelectorAll('input'),i=>i.type==='checkbox'?i.checked:i.value)");
  assert.deepEqual(await usesRow(),[true,'10','10']);
  await click('#clear');
  assert.equal((await usesRow())[0],false);
  await click('#pick');
  assert.deepEqual(await usesRow(),[true,'10','10']);
  await close();
  await show('poe2', ['Item Class: Rings','Rarity: Unique','Death Rush','Emerald Ring','--------','Item Level: 67',
    '--------','{ Corruption Enhancement — Mana }','20(20-30)% increased Mana Regeneration Rate',
    '--------','{ Implicit Modifier — Attack }','+159(120-160) to Accuracy Rating',
    '--------','{ Unique Modifier — Attack }','+80(75-125) to Accuracy Rating','--------','Corrupted'].join('\n'));
  assert.deepEqual(await js("Array.from(document.querySelectorAll('#rows .modifier .source'),el=>el.textContent)"),['Vaal','IMP']);
  assert.ok(await js("document.querySelector('.corrupted-enchant').closest('.row').nextElementSibling.matches('hr.affix-divider')"));
  await close();
  await show('poe2', ['Item Class: Boots','Rarity: Unique','Wake of Destruction','Secured Leggings','--------',
    'Armour: 54','Energy Shield: 20','--------','Item Level: 78','--------','10% increased Movement Speed',
    '31% increased Armour and Energy Shield','Adds 1 to 43(30-50) Lightning damage to Attacks',
    'Drop Shocked Ground while moving, lasting 8 seconds'].join('\n'));
  await click('#clear');
  await js("Array.from(document.querySelectorAll('.row')).find(e => e.textContent.includes('Lightning damage')).querySelector('input').click()");
  await click('#search');
  // The previous ring search may still be consuming the local request budget.
  await see("!!document.querySelector('.offer') || document.querySelector('#results').textContent.includes('cooling down')");
  if (!await n()) {
    await see("!document.querySelector('#search').disabled");
    await click('#search');
  }
  await offered();
  assert.equal(await js("document.querySelector('.offer summary .checked-stat').textContent"),'1–49 Lightning damage to Attacks');
  await hover();
  const table = root => js("Array.from(document.querySelector('" + root + " .stat-table').children, c=>c.textContent).slice(3)");
  const cells = ['Lightning damage to Attacks','1–43','1–49','Armour','65','69','Energy Shield','24','25'];
  assert.deepEqual(await table('#tooltip'),cells);
  assert.equal(await js("document.querySelector('#tooltip .higher').textContent"),'1–49');
  assert.match(await js("document.querySelector('#tooltip .matched').textContent"),/Adds 1 to 49/);
  await shot('price-lightning', ...win().getSize());
  await click('.offer summary');
  assert.deepEqual(await table('.offer[open]'),cells);
  await close();
  settings.clear();
  settings.set('priceCheck', {poe2:{currencies:['divine','exalted','chaos','regal']}});
  mode = 'batch';
  const start = calls.length;
  await show('poe2',bow,itemPoint);
  assert.deepEqual(await linkedCurrencies(), ['exalted', 'divine']);
  assert.equal(await js("document.querySelectorAll('#currency [aria-pressed=true]').length"),3);
  assert.equal(await js("document.querySelector('[data-currency=regal]')"),null);
  // Older saves always stored Chaos, so PoE 2 moves to its own default.
  assert.equal(await js("document.querySelector('#compare').value"),'exalted');
  const ctrl = down => js(`window.dispatchEvent(new KeyboardEvent('${down ? 'keydown' : 'keyup'}', {key:'Control', ctrlKey:${down}}))`);
  const picker = '.tier-picker[open]';
  const applyTier = async () => {
    await click(picker+' .primary');
    await see("!document.querySelector('.tier-picker')");
  };
  const boundsOf = key => js(`Array.from(document.querySelectorAll('[data-key="${key}"] input[type=number]'), el=>el.value)`);
  const rightClick = async (key, max, held) => {
    await js(`document.querySelectorAll('[data-key="${key}"] input[type=number]')[${max ? 1 : 0}].dispatchEvent(new MouseEvent('contextmenu',{ctrlKey:${held}}))`);
    await see("!!document.querySelector('.tier-picker[open]')");
  };
  await rightClick('p-dps',false,false);
  await see("document.querySelectorAll('.roll-choice select').length > 4");
  await js("document.querySelectorAll('.roll-choice.selected select').forEach(s=>{s.value='0';s.dispatchEvent(new Event('change'))})");
  const checkTotal = () => js("document.querySelector('.tier-picker[open] .primary').textContent");
  // The dropdown layout has a roll button beside each tier.
  const stepRoll = picker+' .roll-choice.selected .roll-step:not(:disabled)';
  const lowTotal = await checkTotal();
  assert.equal(await js(`document.querySelector('${stepRoll}').textContent`),'Low');
  await click(stepRoll);
  assert.equal(await js(`document.querySelector('${stepRoll}').textContent`),'Mid');
  assert.notEqual(await checkTotal(),lowTotal);
  if (process.env.ROLL_CAPTURE) {
    await wait(200);
    const r = await js("document.querySelector('.tier-picker').getBoundingClientRect().toJSON()");
    const image = await win().capturePage({x:Math.floor(r.x),y:Math.floor(r.y),width:Math.ceil(r.width),height:Math.ceil(r.height)});
    fs.writeFileSync(process.env.ROLL_CAPTURE+'.list.png',image.toPNG());
  }
  await click(stepRoll);
  await click(stepRoll);
  assert.equal(await checkTotal(),lowTotal);
  await ctrl(true);
  assert.equal(await checkTotal(),'Apply 477 – 582');
  await applyTier();
  assert.deepEqual(await boundsOf('p-dps'),['477','582']);
  await ctrl(false);
  await rightClick('p-pdps',false,false);
  await see("document.querySelectorAll('.property-picker .tier-columns > div').length === 4");
  assert.equal(await js("document.querySelectorAll('.property-picker select').length"),0);
  const firstRoll = picker+' .tier-columns > div:first-child button:has([data-tier="1"])';
  await js(`document.querySelectorAll('.property-picker .tier-columns > div').forEach(col=>{
    if(!col.querySelector('.copied-roll, .speed-roll, .roll-tag:not(:empty)')) return;
    const t1=col.querySelector('button:has([data-tier="1"])');
    for(let i=0;i<5 && t1.querySelector('.roll-tag').textContent!=='Low';i++) t1.click();
  })`);
  const preview = () => js("document.querySelector('.tier-picker[open] .primary').textContent");
  assert.equal(await preview(), 'Apply 477');
  // Clicking a picked tier again: mid roll, high roll, off, then low again.
  const tag = () => js(`document.querySelector('${firstRoll} .roll-tag').textContent`);
  const stepped = [];
  for (const expected of ['Mid', 'High', '', 'Low']) {
    await click(firstRoll);
    assert.equal(await tag(), expected);
    stepped.push(Number((await preview()).replace('Apply ', '')));
    if (expected === 'Mid' && process.env.ROLL_CAPTURE) {
      await wait(200);
      const r = await js("document.querySelector('.tier-picker').getBoundingClientRect().toJSON()");
      const image = await win().capturePage({x:Math.floor(r.x),y:Math.floor(r.y),width:Math.ceil(r.width),height:Math.ceil(r.height)});
      fs.writeFileSync(process.env.ROLL_CAPTURE,image.toPNG());
    }
  }
  assert(stepped[0] > 477 && stepped[1] > stepped[0] && stepped[1] < 582 && stepped[2] < 477, stepped.join());
  assert.equal(stepped[3], 477);
  // A fixed roll is remembered, and Ctrl still fills the whole range.
  await click(firstRoll);
  await applyTier();
  assert.deepEqual(await boundsOf('p-pdps'),[String(stepped[0]),'']);
  await rightClick('p-pdps',false,false);
  assert.equal(await tag(), 'Mid');
  assert.equal(await preview(), 'Apply ' + stepped[0]);
  await ctrl(true);
  assert.equal(await preview(), 'Apply 477 – 582');
  if (process.env.TIER_CAPTURE) {
    await wait(200);
    const rect = await js("document.querySelector('.tier-picker').getBoundingClientRect().toJSON()");
    const image = await win().capturePage({x:Math.floor(rect.x),y:Math.floor(rect.y),width:Math.ceil(rect.width),height:Math.ceil(rect.height)});
    fs.writeFileSync(process.env.TIER_CAPTURE,image.toPNG());
  }
  await applyTier();
  assert.deepEqual(await boundsOf('p-pdps'),['477','582']);
  await ctrl(false);
  await rightClick('p-pdps',true,true);
  assert.equal(await preview(),'Apply 477 – 582');
  await ctrl(false);
  assert.equal(await preview(),'Apply 582');
  await click(picker+' .dialog-footer button');
  await see("!document.querySelector('.tier-picker')");
  assert.deepEqual(await boundsOf('p-pdps'),['477','']);
  await rightClick('p-aps',true,true);
  assert.equal(await js(`document.querySelector('${firstRoll} strong').textContent`),'1.4 – 1.42');
  await click(firstRoll);
  await see("!document.querySelector('.tier-picker')");
  assert.deepEqual(await boundsOf('p-aps'),['1.4','1.42']);
  // One effect: right-click steps through the rolls, click applies.
  await rightClick('p-crit',false,false);
  const step = () => js(`document.querySelector('${firstRoll}').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}))`);
  const crit = () => js(`document.querySelector('${firstRoll} strong').textContent`);
  assert.equal(await crit(),'7.85');
  await step();
  const midCrit = await crit();
  assert(Number(midCrit) > 7.85 && Number(midCrit) < 8.3, midCrit);
  await step();
  assert.equal(await crit(),'8.3');
  await click(firstRoll);
  await see("!document.querySelector('.tier-picker')");
  assert.equal((await boundsOf('p-crit'))[0],'8.3');
  await rightClick('p-crit',false,true);
  await click(firstRoll);
  await see("!document.querySelector('.tier-picker')");
  assert.deepEqual(await boundsOf('p-crit'),['7.85','8.3']);
  await click('#pick');
  await click('#pickSettings');
  await see("!!document.querySelector('.pick-config[open]')");
  await js("const q=document.querySelector('.pick-config input[type=search]');q.value='increased physical';q.dispatchEvent(new Event('input'))");
  await shot('price-pick-rules',1536,960);
  await change('.rule:not([hidden]) select','5');
  await click('.pick-config .primary');
  await see("document.querySelector('#pickSettings').classList.contains('custom')");
  const cell = "document.querySelector('#rows .text[data-source]').closest('.row')";
  await js(cell + ".querySelector('input[type=number]').dispatchEvent(new MouseEvent('contextmenu'))");
  await see("document.querySelectorAll('.tier-columns > div').length === 2");
  await js("new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true))))");
  await click('.tier-picker[open] .tier-columns > div:first-child button');
  await click('.tier-picker[open] .tier-columns > div:nth-child(2) button');
  await shot('price-tier-choice',1536,960);
  await click('.tier-picker[open] .primary');
  await see("!document.querySelector('.tier-picker')");
  assert.equal(await js(cell + ".querySelector('input[type=number]').value"), '245');
  await js(cell + ".querySelector('input:last-child').dispatchEvent(new MouseEvent('contextmenu'))");
  await js("new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true))))");
  await click('.tier-picker[open] .tier-columns > div:first-child button');
  await click('.tier-picker[open] .tier-columns > div:nth-child(2) button');
  await click('.tier-picker[open] .primary');
  await see("!document.querySelector('.tier-picker')");
  assert.equal(await js(cell + ".querySelector('input:last-child').value"), '258');
  await js(cell + ".querySelector('input:last-child').dispatchEvent(new MouseEvent('contextmenu',{ctrlKey:true}))");
  await click(picker+' .tier-columns > div:first-child button');
  await click(picker+' .tier-columns > div:nth-child(2) button');
  assert.equal(await preview(),'Apply 245 – 258');
  await ctrl(false);
  assert.equal(await preview(),'Apply 258');
  await ctrl(true);
  await applyTier();
  assert.deepEqual(await js(cell + ".querySelectorAll('input[type=number]')[0].value"),'245');
  assert.equal(calls.length,start, 'tier calculations are local');
  await click('#search');
  // The previous fixture has no headers. A manual batch must not silently
  // replay when its first request was blocked by that temporary guard.
  await see("!!document.querySelector('.offer') || document.querySelector('#results').textContent.includes('cooling down')");
  if (calls.length === start) {
    await see("!document.querySelector('#search').disabled");
    await click('#search');
  }
  await until(() => calls.length === start+2, 'one search and fetch for three currencies', 12000);
  await see("document.querySelectorAll('.offer').length===3");
  await see("document.querySelector('.offer.corrupted .listing-state img')?.alt==='Corrupted'");
  assert.equal(calls[start].body.query.filters.trade_filters?.filters.price, undefined);
  assert.ok(!calls[start].body.query.filters.misc_filters?.filters.corrupted);
  assert.equal(calls.length,start+2);
  assert.match(await js("document.querySelector('#resultInfo').textContent"), /3 of 3/);
  await see("document.querySelector('.offer').textContent.includes('70 Exalted')");
  await shot('price-multi',1536,960);
  await close();
  await show('poe2',bow,itemPoint);
  assert.ok(await js(cell + ".classList.contains('on')"));
  await click('#pickSettings');
  await click('.pick-config .dialog-footer button');
  assert.equal(await js(cell + ".classList.contains('on')"),false);
  await close();
  // Toggle off one of three currencies. The second request hits a
  // rate limit, leaving the first page usable without a third request.
  mode = 'jewel';
  const beforeJewel = calls.length;
  await show('poe2',['Item Class: Jewels','Rarity: Rare','Honour Spark','Ruby','--------','Item Level: 47','--------',
    '12% increased Damage with Swords','18% increased Flammability Magnitude'].join('\n'), itemPoint);
  await click('#clear');
  await js("document.querySelectorAll('#rows .text[data-source]').forEach(e=>e.closest('.row').querySelector('input').click())");
  await click('[data-currency=divine]');
  assert.deepEqual(await js("Array.from(document.querySelectorAll('#currencyPair [aria-pressed=true]'), b => b.dataset.currency)"), ['exalted']);
  await see("document.querySelector('.trade-note')?.textContent.includes('Partial results')");
  assert.equal(calls[beforeJewel].body.query.filters.trade_filters?.filters.price,undefined);
  await hover();
  assert.deepEqual((await table('#tooltip')).slice(0,6),
    ['Increased Damage with Swords','12%','10%','Increased Flammability Magnitude','18%','17%']);
  await see("document.querySelector('#tooltip .details').scrollHeight<=document.querySelector('#tooltip .details').clientHeight+1");
  await shot('price-jewel', ...win().getSize());
  const hoverCells = await table('#tooltip');
  await click('.offer summary');
  assert.deepEqual(await table('.offer[open]'),hoverCells);
  await wait(2150);
  assert.equal(calls.length,beforeJewel+3);
  await close();
  assert.deepEqual(settings.get('priceCheck').poe2.currencies,['exalted','chaos']);
  settings.set('priceCheck', {poe2:{currencies:[]}});
  mode = 'taming';
  await show('poe2', ['Item Class: Rings','Rarity: Unique','The Taming','Prismatic Ring','--------',
    'Requires: Level 42','--------','Item Level: 80','--------',
    '{ Implicit Modifier — Elemental, Fire, Cold, Lightning, Resistance }','+10(7-10)% to all Elemental Resistances',
    '--------','{ Unique Modifier — Elemental, Fire, Cold, Lightning, Resistance }',
    '+19(10-20)% to all Elemental Resistances'].join('\n'));
  assert.equal(await js("document.querySelector('#rows [data-key=p-lvl]')"), null);
  await checkGroups('#rows', [1]);
  assert.equal(await js("document.querySelector('#rows .source.implicit').textContent"), 'IMP');
  assert.match(await js("document.querySelector('#rows .affix-divider + .row').textContent"), /19% to all/);
  await js("document.querySelectorAll('#rows .text[data-source]').forEach(e=>e.closest('.row').querySelector('input').click())");
  assert.equal(await js("document.querySelectorAll('.conditions .source.implicit').length"), 1);
  await click('#search');
  await offered();
  assert.deepEqual(calls.at(-2).body.query.stats[0].filters.map(f=>f.id.split('.')[0]), ['implicit','explicit']);
  // Wait for the final listing order before measuring the tooltip's divider.
  await see("document.querySelector('.trade-note') && !document.querySelector('.trade-note').textContent.includes('Checking exchange rates')");
  await hover();
  const ringStats = await table('#tooltip');
  assert.match(ringStats[0], /^IMP · /);
  assert.deepEqual([ringStats[1],ringStats[2],ringStats[4],ringStats[5]], ['10%','8%','19%','17%']);
  await checkGroups('#tooltip .details', [1]);
  await click('.offer summary');
  await checkGroups('.offer[open] .details', [1]);
  assert.deepEqual(await table('.offer[open]'),ringStats);
  await close();
  mode = 'cheap';
  settings.set('priceCheck', {poe2:{currencies:['exalted','chaos','divine']}});
  const begin = calls.length;
  await show('poe2',bow,itemPoint);
  await click('#clear');
  await click('#search');
  await see("!!document.querySelector('.offer') || document.querySelector('#results').textContent.includes('cooling down')");
  if (calls.length === begin) {
    await see("!document.querySelector('#search').disabled");
    await click('#search');
  }
  await see("!document.querySelector('#skippedSearch').hidden");
  assert.match(await js("document.querySelector('#skippedReason').textContent"),/0.1 Div/);
  assert.equal(calls.length,begin+2);
  await shot('price-continue',1280,720);
  // At 1080p the full listing fits. Cap the comparison at the space it
  // would have on a 720p screen so this exercises wheel scrolling too.
  await js("document.querySelector('#tooltip').style.maxHeight = 'min(704px, 100vh - 16px)'");
  await hover();
  assert.ok(await js(`(() => {
    const tip = document.querySelector('#tooltip');
    document.querySelector('.offer summary').dispatchEvent(new WheelEvent('wheel',{deltaY:3000,bubbles:true,cancelable:true}));
    const last = tip.querySelector('.details > div:last-child');
    return tip.scrollTop > 0 && last.textContent.includes('Extra modifier 23') && last.getBoundingClientRect().bottom <= tip.getBoundingClientRect().bottom;
  })()`), 'all modifiers reachable from hover, including on unusually long items');
  await js("document.querySelector('#tooltip').style.removeProperty('max-height')");
  await click('#continueSearch');
  await see("document.querySelectorAll('.offer').length===11");
  assert.equal(calls.length,begin+4);
  assert.equal(calls[begin+2].body.query.filters.trade_filters.filters.price.option,'divine');
  assert.ok(await js("document.querySelector('#skippedSearch').hidden"));
  assert.equal(await js("document.querySelectorAll('#currency [aria-pressed=true]').length"),3);
  // A single snapshot should decay in place while the pointer stays put.
  win().webContents.send('price-limits', {readyAt:0,autoAt:0,windows:[{
    endpoint:'search',observedAt:Date.now()-3400,rules:[
      {rule:'account',seconds:5,used:3,limit:3},{rule:'ip',seconds:60,used:5,limit:15}
    ]
  }]});
  await limitHover();
  await see("!document.querySelector('#tradeLimits').hidden && !!document.querySelector('#tradeLimits tr[data-level=full]')");
  await see("document.querySelector('#tradeLimits tbody td:last-child').textContent==='3'");
  assert.deepEqual(await js("Array.from(document.querySelectorAll('#tradeLimits tbody td:last-child'),td=>td.textContent)"),['3','10']);
  assert.equal(await js("document.querySelector('#tradeLimits .limit-meter').style.getPropertyValue('--usage')"),'0%');
  assert.equal(calls.length,begin+4);
  await close();
  settings.clear();
  const boots = 'Item Class: Boots\nRarity: Rare\nGrim Step\nApostle Leggings\n--------\nArmour: 182\nEnergy Shield: 50\n--------\nItem Level: 50\n--------\n36% increased Armour and Energy Shield';
  await show('poe2',boots,itemPoint);
  await rightClick('p-ar',false,true);
  const over = picker+' button.over-level';
  assert.match(await js("document.querySelector('button.over-level').title"),/Requires iLvl \d+.*item is iLvl 50/);
  assert.equal(await js("Array.from(document.querySelectorAll('.hybrid-roll')).find(b=>b.textContent.includes('Sanctified')).title"),
    'Sanctified\n+47 - 71 to Armour\n+16 - 21 to maximum Energy Shield');
  const sanctified = () => js("Array.from(document.querySelectorAll('.hybrid-roll')).find(b=>b.textContent.includes('Sanctified')).querySelector('strong').textContent");
  assert.equal(await sanctified(), '+47-71 / 16-21');
  await click(over);
  const totals = () => js("Array.from(document.querySelectorAll('.linked-totals strong'), e=>e.textContent.split(' – '))");
  const linked = await totals();
  assert.equal(linked.length,2);
  const checkTierGrid = async height => {
    const grid = await js(`Array.from(document.querySelectorAll('.property-picker .tier-columns > div'), column => {
      const heading = column.querySelector('h3');
      const buttons = Array.from(column.querySelectorAll('button:has(.tier)'), b => {
        const {top,height} = b.getBoundingClientRect();
        return {top,height, fits:b.scrollWidth<=b.clientWidth+1};
      });
      return {name:heading.textContent, full:heading.title, buttons};
    })`);
    assert.deepEqual(grid.map(c=>c.name).sort(), ['% AR/ES','% AR/ES + Stun Threshold','Flat AR/ES']);
    for (const column of grid) {
      assert.ok(column.full.includes('Energy Shield'));
      column.buttons.forEach((button,i) => {
        assert.equal(button.height,height);
        const peer = grid.find(c=>c.buttons[i]).buttons[i];
        assert.equal(button.top,peer.top,column.name + ' tier ' + (i+1));
        assert.ok(button.fits,column.name);
      });
    }
  };
  const checkHybridLine = async () => assert.ok(await js(`Array.from(document.querySelectorAll('.hybrid-roll strong')).every(line => {
    const cells = Array.from(line.children, el => el.getBoundingClientRect());
    return cells.length === 2 && cells[0].top === cells[1].top && cells[0].right < cells[1].left &&
      line.scrollWidth <= line.clientWidth + 1 && cells[1].right <= line.closest('button').getBoundingClientRect().right;
  })`), 'both colored values must fit on one line');
  await checkHybridLine();
  await js("window.dispatchEvent(new KeyboardEvent('keyup',{key:'Control'}))");
  await checkHybridLine();
  assert.equal(await sanctified(), '+47 / 16');
  await checkTierGrid(30);
  await shot('dual-single');
  await js("window.dispatchEvent(new KeyboardEvent('keydown',{key:'Control'}))");
  await checkHybridLine();
  await checkTierGrid(40);
  await shot('dual-picker');
  await checkTierGrid(40);
  await applyTier();
  assert.deepEqual(await boundsOf('p-ar'),linked[0]);
  assert.deepEqual(await boundsOf('p-es'),linked[1]);
  await rightClick('p-es',true,true);
  assert.deepEqual(await totals(),linked);
  await applyTier();
  await close();
  // DPS totals start from the item's attack speed, or the filled APS.
  await show('poe2',bow,itemPoint);
  const speedRow = picker+' .speed-roll';
  const speedText = () => js(`document.querySelector('${speedRow}').textContent`);
  const speedOn = () => js(`document.querySelector('${speedRow}').getAttribute('aria-pressed')`);
  const fillAps = value => js(`(()=>{const i=document.querySelector('[data-key="p-aps"] input[type=number]');i.value='${value}';i.dispatchEvent(new Event('input'))})()`);
  const cancelPicker = async () => {
    await click(picker+' .dialog-footer button:not(:first-child)');
    await see("!document.querySelector('.tier-picker')");
  };
  const amountOf = text => Number(text.replace('Apply ',''));
  await rightClick('p-pdps',false,false);
  assert.equal(await speedText(),'Item APS1.4');
  assert.equal(await speedOn(),'true');
  const itemDps = amountOf(await preview());
  await cancelPicker();
  await fillAps('2.8');
  await rightClick('p-pdps',false,false);
  assert.equal(await speedText(),'APS filter2.8');
  assert(Math.abs(amountOf(await preview()) - itemDps * 2) <= 1, await preview());
  if (process.env.ROLL_CAPTURE) {
    await wait(200);
    const r = await js("document.querySelector('.tier-picker').getBoundingClientRect().toJSON()");
    const image = await win().capturePage({x:Math.floor(r.x),y:Math.floor(r.y),width:Math.ceil(r.width),height:Math.ceil(r.height)});
    fs.writeFileSync(process.env.ROLL_CAPTURE+'.aps.png',image.toPNG());
  }
  // The APS box in the picker changes only this calculation.
  const box = picker+' .picker-aps input';
  const boxValue = () => js(`document.querySelector('${box}').value`);
  const typeBox = value => js(`(()=>{const i=document.querySelector('${box}');i.focus();i.value='${value}';i.dispatchEvent(new Event('input'));i.blur()})()`);
  assert.equal(await boxValue(),'2.8');
  await typeBox('4.2');
  assert.equal(await speedText(),'Typed APS4.2');
  assert(Math.abs(amountOf(await preview()) - itemDps * 3) <= 2, await preview());
  await applyTier();
  assert.equal((await boundsOf('p-aps'))[0],'2.8');
  await rightClick('p-pdps',false,false);
  assert.equal(await boxValue(),'4.2');
  if (process.env.ROLL_CAPTURE) {
    await wait(200);
    const r = await js("document.querySelector('.tier-picker').getBoundingClientRect().toJSON()");
    const image = await win().capturePage({x:Math.floor(r.x),y:Math.floor(r.y),width:Math.ceil(r.width),height:Math.ceil(r.height)});
    fs.writeFileSync(process.env.ROLL_CAPTURE+'.typed.png',image.toPNG());
  }
  await typeBox('');
  assert.equal(await boxValue(),'2.8');
  // A tier picked here wins; the APS row goes back to the filled value.
  await js(`document.querySelector('${speedRow}').parentElement.querySelector('button:has([data-tier="1"])').click()`);
  assert.equal(await speedOn(),'false');
  assert(Number(await boxValue()) < 2, await boxValue());
  assert(amountOf(await preview()) < itemDps * 1.5);
  await click(speedRow);
  assert.equal(await speedOn(),'true');
  const fast = amountOf(await preview());
  await applyTier();
  assert.equal(Number((await boundsOf('p-pdps'))[0]),fast);
  // Reopening follows a changed APS.
  await fillAps('1.4');
  await rightClick('p-pdps',false,false);
  assert.equal(amountOf(await preview()),itemDps);
  await cancelPicker();
  await fillAps('2.8');
  await rightClick('p-dps',false,false);
  assert.equal(await js("Array.from(document.querySelectorAll('.tier-picker select'),s=>s.selectedOptions[0].text).filter(t=>t.startsWith('APS filter')).join()"),'APS filter · 2.8');
  await cancelPicker();
  await close();
  // The item's own tier starts at its exact roll, then low, mid, high and off.
  await show('poe2',`Item Class: Quarterstaves
Rarity: Rare
Dusk Spire
Pious Quarterstaff
--------
Physical Damage: 200-400 (augmented)
Critical Hit Chance: 10.00%
Attacks per Second: 1.40
--------
Item Level: 81
--------
{ Prefix Modifier "Tyrannical" (Tier: 2) — Damage, Physical, Attack }
164(155-169)% increased Physical Damage
{ Prefix Modifier "Mercenary's" (Tier: 5) — Damage, Physical, Attack }
40(35-44)% increased Physical Damage
+100(98-129) to Accuracy Rating`,itemPoint);
  await rightClick('p-pdps',false,false);
  const own = picker+' .tier-columns > div:first-child button:has([data-tier="2"])';
  const ownText = () => js(`(()=>{const b=document.querySelector('${own}');return [b.querySelector('.roll-tag').textContent,b.querySelector('strong').textContent]})()`);
  assert.equal(await js("document.querySelectorAll('.tier-picker .copied-roll').length"),0);
  assert.equal(await js("Array.from(document.querySelectorAll('.tier-picker .roll-tag'),e=>e.textContent).join('')"),'ItemItem');
  if (process.env.ROLL_CAPTURE) {
    await wait(200);
    const r = await js("document.querySelector('.tier-picker').getBoundingClientRect().toJSON()");
    const image = await win().capturePage({x:Math.floor(r.x),y:Math.floor(r.y),width:Math.ceil(r.width),height:Math.ceil(r.height)});
    fs.writeFileSync(process.env.ROLL_CAPTURE+'.own.png',image.toPNG());
  }
  const itemTotal = await preview();
  const seen = [await ownText()];
  for (let i=0;i<5;i++) { await click(own); seen.push(await ownText()); }
  assert.deepEqual(seen,[['Item','164%'],['Low','155%'],['Mid','162%'],['High','169%'],['','164%'],['Item','164%']]);
  assert.equal(await preview(),itemTotal);
  await applyTier();
  assert.equal('Apply ' + (await boundsOf('p-pdps'))[0],itemTotal);
  await rightClick('p-pdps',false,false);
  assert.deepEqual(await ownText(),['Item','164%']);
  await click(picker+' .dialog-footer button:not(:first-child)');
  await see("!document.querySelector('.tier-picker')");
  await close();
  await show('poe2',boots.replace('Boots','Body Armours').replace('Apostle Leggings','Grand Regalia')
    .replace('Energy Shield: 50','Evasion Rating: 120\nEnergy Shield: 50').replace('Armour and','Armour, Evasion and'),itemPoint);
  await rightClick('p-ev',false,true);
  assert.equal(await js("document.querySelectorAll('.roll-choice optgroup').length"),6);
  const godly = await js("Array.from(document.querySelectorAll('.roll-choice option')).find(o=>o.title.includes('Godly')).title");
  assert.match(godly, /^Requires iLvl 75\..*\nGodly\n\+150 - 170 to Armour\n\+43 - 48 to maximum Energy Shield$/);
  await js("(()=>{const opt=document.querySelector('optgroup option.over-level');opt.selected=true;opt.closest('select').dispatchEvent(new Event('change'))})()");
  const tri = await totals();
  await shot('tri-picker');
  await applyTier();
  assert.equal(tri.length,3);
  for (const [i,key] of ['p-ar','p-ev','p-es'].entries()) assert.deepEqual(await boundsOf(key),tri[i]);
  await close();
  await show('poe2','Item Class: Rings\nRarity: Rare\nHavoc Eye\nIron Ring\n--------\nItem Level: 70\n--------\n+50 to maximum Life\n+30% to Cold Resistance',itemPoint);
  await change('#catalyst','Life');
  await see("document.querySelector('#rows').textContent.includes('+60 to maximum Life')");
  await see("document.querySelector('.quality-mark').naturalWidth > 0");
  assert.equal(await js("document.querySelector('[data-key=total-res] input').checked"),true);
  assert.equal(await js("document.querySelector('[data-key=native-res] input').checked"),false);
  await click('[data-key=native-res] input');
  assert.equal(await js("document.querySelector('[data-key=native-res] input').checked"),true);
  await shot('catalyst-picker');
  await click('#asCopied');
  await see("document.querySelector('#rows').textContent.includes('+50 to maximum Life')");
  await close();
  settings.clear();
  await show('poe2',bow,itemPoint);
  await click('#pickSettings');
  await click('.pick-config .dialog-head label input');
  await js("const lookup=document.querySelector('.pick-config input[type=search]');lookup.value='pdps';lookup.dispatchEvent(new Event('input'))");
  assert.match(await js("document.querySelector('.rule:not([hidden])').textContent"), /Auto select: pDPS/);
  await click('.rule[data-property=p-pdps] input');
  await click('.pick-config .primary');
  const pickedKeys = () => js("Array.from(document.querySelectorAll('#rows .row.on'), r=>r.dataset.key)");
  assert.deepEqual(await pickedKeys(),['p-pdps']);
  await close();
  await show('poe2',bow,itemPoint);
  assert.deepEqual(await pickedKeys(),['p-pdps']);
  await close();
  await show('poe2','Item Class: Waystones\nRarity: Rare\nDelta\nWaystone (Tier 12)\n--------\nWaystone Tier: 12\nPack Size: +28%\nGold Found: +20%\n--------\nItem Level: 81',itemPoint);
  await click('#pickSettings');
  assert.equal(await js("document.querySelector('.rule[data-property=p-pdps]')"),null);
  await click('.rule[data-property=p-map_gold] input');
  await click('.pick-config .primary');
  assert.deepEqual(await pickedKeys(),['p-map_tier','p-map_packsize','p-map_gold']);
  await close();
  assert.equal(traffic,0);
  assert.deepEqual(errors,[]);
  console.log('PASS projection, defaults, search on open, coalesced edits, cooldowns, cancellation, sorting and hover in both games');
}
app.whenReady().then(main).then(() => app.quit()).catch(error => {console.error(error);app.exit(1);});
