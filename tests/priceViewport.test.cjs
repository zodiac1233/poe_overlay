require('tsx/cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const { priceArea, fitPriceWindow, priceTarget, relocatePick } = require('../src/main/price/viewport.ts');

const monitor = { x: -2560, y: -240, width: 2560, height: 1600 };
const size = ({ width, height }) => ({ width, height });
const at = (r, dx, dy) => ({ x: r.x + dx, y: r.y + dy });

function overlay(initial) {
  let current = { ...initial };
  return {
    moves: 0,
    // On Windows the native placement check runs even in Node. Model
    // a live window with no native surface so the DIP fallback is tested.
    isDestroyed: () => false,
    getNativeWindowHandle: () => Buffer.alloc(8),
    getContentBounds: () => current,
    setContentBounds(next, animate) {
      assert.equal(animate, false);
      current = { ...next };
      this.moves++;
    }
  };
}

test('opening near a secondary display uses its full bounds regardless of taskbar position', () => {
  const anchor = at(monitor, 30, 1569);
  const display = { scaleFactor: 1, bounds: monitor, workArea: { ...monitor, height: 1538 } };
  const area = priceArea({
    getDisplayNearestPoint(p) { assert.deepEqual(p, anchor); return display; },
    dipToScreenRect: (_, r) => r
  }, anchor);
  assert.deepEqual(area.bounds, monitor);
  for (const clipped of [
    display.workArea, { ...monitor, y: monitor.y + 62, height: 1538 },
    { ...monitor, x: monitor.x + 62, width: 2498 }, { ...monitor, width: 2498 },
    { ...monitor, x: 0, y: 0 }
  ]) {
    const win = overlay(clipped);
    const view = fitPriceWindow(win, { ...area, monitor }, anchor);
    assert.deepEqual(win.getContentBounds(), monitor);
    assert.deepEqual(view.overlay, size(monitor));
    assert.deepEqual(view.display, size(monitor));
    assert.equal(view.gameArea, undefined);
    assert.deepEqual(view.target, { x: 30, y: 1569, edge: 'left', panelWidth: 986 });
    fitPriceWindow(win, { ...area, monitor }, anchor);
    assert.equal(win.moves, 1, 'leave a correctly sized window alone');
  }
});

test('a windowed game uses its own client, even at the taskbar edge or on a different DPI', () => {
  const game = { x: -2440, y: -120, width: 1800, height: 1200 };
  const bounds = { x: -1627, y: -80, width: 1200, height: 800 };
  const display = { scaleFactor: 1.5, bounds: { x: -1707, y: -160, width: 1707, height: 1067 } };
  const point = at(bounds, 1168, 774);
  const area = priceArea({
    getDisplayMatching(r) { assert.deepEqual(r, bounds); return display; },
    screenToDipRect(win, r) { assert.equal(win, null); assert.deepEqual(r, game); return bounds; },
    dipToScreenRect: () => monitor
  }, point, game);
  const win = overlay({ ...bounds, height: 758 });
  const view = fitPriceWindow(win, { ...area, monitor }, point);
  assert.deepEqual(win.getContentBounds(), bounds);
  assert.deepEqual(view.gameArea, size(game));
  assert.deepEqual(view.overlay, size(game));
  assert.deepEqual(view.display, size(monitor));
  assert.equal(view.scaleFactor, 1.5);
  assert.deepEqual(view.target, { x: 1168, y: 774, edge: 'right', panelWidth: 493 });
});

test('fallback uses actual content offsets, never an assumed widescreen height', () => {
  for (const [width, height] of [[1280, 1024], [1920, 1080], [2560, 1600], [3440, 1440], [1200, 1920]]) {
    const game = { x: 7, y: 17, width, height };
    const pane = { ...game, x: 11, y: 23, width: width - 4, height: height - 6 };
    const pick = priceTarget(at(game, 32, height - 10), game, pane);
    assert.equal(pick.y, height - 16);
    assert.equal(pick.x, 28);
    assert.equal(pick.panelWidth, Math.min(height * 986 / 1600, width / 2) - 4);
    assert.equal(priceTarget(at(game, 30, height), game, pane), undefined);
  }
});

test('the original inventory or stash pick stays on the same side after a DPI change', () => {
  const current = { x: 64, y: 50, width: 1720, height: 800 };
  for (const [before, after] of [[32, 16], [2528, 1704]]) {
    const point = at(monitor, before, 1570);
    assert.deepEqual(relocatePick(point, monitor, monitor), point);
    assert.deepEqual(relocatePick(point, monitor, current), at(current, after, 785));
  }
  assert.equal(relocatePick(at(monitor, -1, 100), monitor, current), undefined);
  assert.equal(relocatePick(at(monitor, 1200, 20), monitor, { ...current, width: 600 }), undefined);
});
