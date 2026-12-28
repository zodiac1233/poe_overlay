// Offline smoke test for the in-game card window: stack, fold, click-through,
// Travel, dismiss, hold, corners and the status strip. No network.
const { app, BrowserWindow, screen } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');
const dir = fs.mkdtempSync(join(tmpdir(), 'xilehud-cards-'));
app.setPath('userData', dir);
app.on('window-all-closed', () => {});
app.on('quit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });

async function until(fn, what, timeout = 5000) {
  const end = Date.now() + timeout;
  do { if (await fn()) return; await wait(20); } while (Date.now() < end);
  throw Error('Timed out waiting for ' + what);
}
const row = (id, name, base, price, seller, mods, rarity = 'Rare') => ({ id, name, baseType: base, rarity, price, seller, mods, travel: true });

app.whenReady().then(async () => {
  try {
    const root = join(__dirname, '..', 'dist/main/live');
    const { CardDeck } = require(join(root, 'liveCards.js'));
    const { LiveCardsWindow, cardBounds, CARD_WIDTH } = require(join(root, 'liveCardsWindow.js'));

    // Placement is pure.
    const area = { x: 0, y: 0, width: 1920, height: 1080 };
    assert.deepEqual(cardBounds(area, 'top-right', 300), { x: 1920 - CARD_WIDTH - 14, y: 64, width: CARD_WIDTH, height: 300 });
    assert.deepEqual(cardBounds(area, 'bottom-left', 300), { x: 14, y: 1080 - 300 - 14, width: CARD_WIDTH, height: 300 });
    assert.equal(cardBounds(area, 'top-left', 5000).height, 1080 - 28 - 64, 'never taller than the game');

    const calls = [];
    let corner = 'top-right';
    let status = { running: 2, paused: false };
    let deck;
    const cards = new LiveCardsWindow({
      travel: (id, confirm) => calls.push(['travel', id, confirm]),
      dismiss: id => { calls.push(['dismiss', id]); deck.dismiss(id); },
      pointer: over => { calls.push(['pointer', over]); deck.hold(over); },
      pauseAll: paused => calls.push(['pause', paused]),
      openLive: () => calls.push(['open']),
      status: () => status,
      corner: () => corner
    });
    deck = new CardDeck(view => cards.update(view));
    assert.equal(cards.window, undefined, 'no window before the first card');

    deck.add('a', 'Bow · +4 proj', [row('L1', 'Doom Song', 'Expert Dualstring Bow', { amount: 5, currency: 'exalted' }, 'kitavawasright', ['+4 to Level of all Projectile Skills', '152% increased Physical Damage'])], 30);
    deck.add('b', 'Ring · life + 2 res', [row('L2', 'Viper Loop', 'Prismatic Ring', { amount: 1, currency: 'exalted' }, 'saltmarsh', ['+88 to maximum Life', '+38% to Fire Resistance', '+41% to Cold Resistance'])], 30);
    deck.add('a', 'Bow · +4 proj', [row('L3', 'Storm Thread', 'Expert Dualstring Bow', { amount: 4, currency: 'exalted' }, 'rangerpaws', ['+4 to Level of all Projectile Skills', '168% increased Physical Damage', '+31% to Critical Damage Bonus']),
      row('L4', 'Grim Arc', 'Gemini Bow', { amount: 35, currency: 'chaos' }, 'emberwake', ['+4 to Level of all Projectile Skills'])], 30);
    const win = cards.window;
    assert.ok(win, 'window created');
    const js = code => win.webContents.executeJavaScript(code);
    await until(() => win.isVisible(), 'window shown');
    await until(() => js("document.querySelectorAll('.card').length === 3"), 'three cards');
    assert.equal(win.isFocusable(), false, 'never takes focus from the game');
    assert.equal(win.isAlwaysOnTop(), true);
    assert.equal(await js("document.querySelector('.more').textContent"), '+1 more in Live');
    assert.match(await js("document.querySelector('.strip').textContent"), /2 live/);
    assert.match(await js("document.querySelector('.card .title').textContent"), /Storm Thread/, 'newest first');

    // Placement: top right of the screen, sized to the stack.
    const work = screen.getPrimaryDisplay().workArea;
    await until(() => { const b = win.getBounds(); return b.height > 200 && b.height < 700; }, 'sized to content');
    const b = win.getBounds();
    assert.equal(b.x + b.width, work.x + work.width - 14);
    assert.equal(b.y, work.y + 64);
    if (process.env.CARDS_SHOT) {
      await wait(250);
      fs.writeFileSync(process.env.CARDS_SHOT, (await win.webContents.capturePage()).toPNG());
    }

    // Pointer over the stack: clicks go to the cards and nothing expires.
    await js("document.getElementById('stack').dispatchEvent(new MouseEvent('mouseenter'))");
    await until(() => calls.some(c => c[0] === 'pointer' && c[1] === true), 'pointer reported');
    assert.equal(deck.view().held, true);
    await js("document.getElementById('stack').dispatchEvent(new MouseEvent('mouseleave'))");
    await until(() => deck.view().held === false, 'released');

    // Travel is one click on one card, and only that.
    assert.equal(calls.filter(c => c[0] === 'travel').length, 0, 'nothing travels on arrival');
    await js("document.querySelectorAll('.card .travel')[1].click()");
    await until(() => calls.some(c => c[0] === 'travel'), 'travel click');
    assert.deepEqual(calls.filter(c => c[0] === 'travel'), [['travel', 'L4', false]]);
    assert.equal(await js("document.querySelectorAll('.card .travel')[1].disabled"), true, 'no double click');
    deck.setTravel('L4', 'sent');
    await until(() => js("document.body.textContent.includes('Travel sent')"), 'sent shown');
    deck.setTravel('L3', { error: 'Rate limited.' });
    await until(() => js("document.querySelector('.msg')?.textContent === 'Site answered: Rate limited.'"), 'site message shown');

    // The in-demand warning: the same button turns amber and asks; the second click confirms.
    deck.setTravel('L3', { confirm: 'Item is in demand. Others may be travelling to it too.' });
    await until(() => js("document.querySelector('.card .travel').textContent === 'Travel anyway?'"), 'travel anyway shown');
    assert.equal(await js("document.querySelector('.card').classList.contains('warn')"), true);
    assert.equal(await js("document.querySelector('.card .msg').textContent"), 'Item is in demand. Others may be travelling to it too.');
    if (process.env.CARDS_SHOT) fs.writeFileSync(process.env.CARDS_SHOT.replace('.png', '-confirm.png'), (await win.webContents.capturePage()).toPNG());
    await js("document.querySelector('.card .travel').click()");
    await until(() => calls.some(c => c[0] === 'travel' && c[1] === 'L3'), 'confirm click');
    assert.deepEqual(calls.filter(c => c[0] === 'travel' && c[1] === 'L3'), [['travel', 'L3', true]], 'one confirm, from the click');

    // Dismiss, Pause all, Open Live, +N more.
    await js("document.querySelectorAll('.card .x')[0].click()");
    await until(() => calls.some(c => c[0] === 'dismiss' && c[1] === 'L3'), 'dismissed');
    await js("[...document.querySelectorAll('.strip .btn')].find(b => b.textContent === 'Pause all').click()");
    await js("[...document.querySelectorAll('.strip .btn')].find(b => b.textContent === 'Open Live').click()");
    await until(() => calls.some(c => c[0] === 'pause') && calls.some(c => c[0] === 'open'), 'strip buttons');
    status = { running: 2, paused: false, waiting: 2 };
    cards.refresh();
    await until(() => js("document.querySelector('.strip').textContent.includes('2 awaiting retry')"), 'retry strip');
    status = { running: 2, paused: true, startBlockedUntil: Date.now() + 60_000 };
    cards.refresh();
    await until(() => js("document.querySelector('.strip .btn').disabled"), 'blocked Resume all');
    status = { running: 2, paused: true };
    cards.refresh();
    await until(() => js("document.querySelector('.strip').textContent.includes('Live paused')"), 'paused strip');
    assert.equal(await js("document.querySelector('.strip .btn').disabled"), false);

    // Real mouse: a used card stays under the pointer, and the rest of a
    // double-click on a card's × never reaches the card that moved up.
    deck.clear();
    deck.add('a', 'Bow', ['R1', 'R2', 'R3', 'R4'].map(id => row(id, id, 'Bow', { amount: 1, currency: 'divine' }, 's', [])), 0);
    await until(() => js("document.querySelectorAll('.card').length === 3"), 'fresh cards');
    await wait(500);
    const point = (id, cls) => js(`(() => { const r = [...document.querySelectorAll('.card')].find(c => c.textContent.includes('${id}')).querySelector('${cls}').getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
    const click = (p, clickCount = 1) => { for (const type of ['mouseDown', 'mouseUp']) win.webContents.sendInputEvent({ type, ...p, button: 'left', clickCount }); };
    const sentFor = () => calls.filter(c => c[0] === 'travel').map(c => c[1]);
    // Synthetic input does not move the system cursor, which main also checks.
    const cursor = screen.getCursorScreenPoint;
    screen.getCursorScreenPoint = () => { const b = win.getBounds(); return { x: b.x + 20, y: b.y + 20 }; };
    deck.hold(true);
    let p = await point('R1', '.travel');
    click(p);
    await until(() => sentFor().at(-1) === 'R1', 'travel R1');
    deck.setTravel('R1', 'sent');
    await wait(1_800);
    click(p); await wait(100);
    assert.equal(sentFor().at(-1), 'R1', 'no second Travel from the same spot');
    assert.equal(await js("document.querySelectorAll('.card')[0].textContent.includes('Travel sent')"), true);
    p = await point('R1', '.x');
    const dismissals = calls.filter(c => c[0] === 'dismiss').length;
    click(p); await wait(90); click(p, 2); await wait(150);
    assert.equal(calls.filter(c => c[0] === 'dismiss').length, dismissals + 1);
    // The same item at a new price keeps its card.
    deck.add('a', 'Bow', [row('R2', 'R2', 'Bow', { amount: 0.5, currency: 'divine' }, 's', [])], 0);
    await until(() => js("document.querySelectorAll('.card')[0].querySelector('.price').textContent === '0.5 divine'"), 'new price shown');
    // The stack shrinking away from a still pointer lets go of it.
    deck.hold(true);
    screen.getCursorScreenPoint = () => ({ x: 1, y: 1 });
    deck.dismiss('R4');
    await until(() => deck.view().held === false, 'released');
    screen.getCursorScreenPoint = cursor;

    // Another corner grows upward from the bottom.
    corner = 'bottom-left';
    cards.place(); cards.refresh();
    await until(() => js("document.body.className === 'bottom left'"), 'corner class');
    const c = win.getBounds();
    assert.equal(c.x, work.x + 14);
    assert.equal(c.y + c.height, work.y + work.height - 14);

    // Stopped status hides Pause all and shows "Live stopped".
    status = { running: 0, paused: false };
    cards.refresh();
    await until(() => js("document.querySelector('.strip').textContent.includes('Live stopped')"), 'stopped strip');
    assert.equal(await js("[...document.querySelectorAll('.strip .btn:not([hidden])')].some(b => b.textContent.includes('Pause'))"), false);

    // An empty stack hides the window and resets pointer state so a future hover still registers.
    await js("document.getElementById('stack').dispatchEvent(new MouseEvent('mouseenter'))");
    await until(() => deck.view().held === true, 'held before hide');
    deck.clear();
    await until(() => !win.isVisible(), 'hidden when empty');
    const pointerBefore = calls.filter(c => c[0] === 'pointer' && c[1] === true).length;
    status = { running: 1, paused: false };
    deck.add('a', 'Bow · +4 proj', [row('L5', 'New Bow', 'Gemini Bow', { amount: 2, currency: 'divine' }, 'buyer', ['+4'])], 30);
    await until(() => win.isVisible() && js("document.querySelectorAll('.card').length === 1"), 're-shown');
    await js("document.getElementById('stack').dispatchEvent(new MouseEvent('mouseenter'))");
    await until(() => calls.filter(c => c[0] === 'pointer' && c[1] === true).length > pointerBefore, 'mouseenter fires again after hide');

    // Clicks from the system, not injected into the page: the window itself
    // must take the mouse, and no more of the screen than the stack.
    if (process.platform === 'linux') {
      const koffi = require('koffi');
      const x11 = koffi.load('libX11.so.6'), xtst = koffi.load('libXtst.so.6');
      const display = x11.func('void *XOpenDisplay(const char *)')(null);
      const flush = x11.func('int XSync(void *, int)');
      const move = xtst.func('int XTestFakeMotionEvent(void *, int, int, int, unsigned long)');
      const press = xtst.func('int XTestFakeButtonEvent(void *, unsigned int, int, unsigned long)');
      const systemClick = async (id, cls) => {
        const at = await point(id, cls), b = win.getBounds();
        move(display, -1, b.x + at.x, b.y + at.y, 0); flush(display, 0); await wait(150);
        press(display, 1, 1, 0); flush(display, 0); await wait(40);
        press(display, 1, 0, 0); flush(display, 0);
      };
      move(display, -1, 5, 5, 0); flush(display, 0);
      await wait(400);
      const extra = win.getBounds().height - await js("document.getElementById('stack').getBoundingClientRect().height");
      assert.ok(extra <= 6, 'the window covers no more than the stack');
      await systemClick('New Bow', '.travel');
      await until(() => sentFor().at(-1) === 'L5', 'a system click on Travel', 2000);
      assert.equal(sentFor().filter(id => id === 'L5').length, 1, 'one click, one Travel');
      await systemClick('New Bow', '.x');
      await until(() => calls.some(c => c[0] === 'dismiss' && c[1] === 'L5'), 'a system click on x', 2000);
      await until(() => !win.isVisible(), 'hidden after the last card');
      // Still clickable after hiding and coming back.
      move(display, -1, 5, 5, 0); flush(display, 0);
      deck.add('a', 'Bow', [row('L6', 'Next Bow', 'Gemini Bow', { amount: 3, currency: 'divine' }, 's', [])], 30);
      await until(() => win.isVisible() && js("document.body.textContent.includes('Next Bow')"), 'shown again');
      await wait(400);
      await systemClick('Next Bow', '.travel');
      await until(() => sentFor().at(-1) === 'L6', 'a system click after coming back', 2000);
    }
    cards.destroy();
    console.log('live cards smoke: PASS');
    app.exit(0);
  } catch (error) {
    console.error('live cards smoke: FAIL', error);
    app.exit(1);
  }
});
