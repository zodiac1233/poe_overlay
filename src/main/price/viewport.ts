import type { BrowserWindow, Point, Rectangle, Screen } from 'electron';
import type { PricePanel, PriceViewport } from '../../shared/price.js';
import { fitOverlayPixels, monitorPixels } from '../ui/windowsOverlay.js';

// Never infer a monitor's height from its width or use workArea as its size.
// The game can be windowed, on a secondary monitor, or behind a hidden taskbar.
export function priceArea(screen: Screen, anchor: Point, game?: Rectangle) {
  const client = game && screen.screenToDipRect(null, game);
  const display = client ? screen.getDisplayMatching(client) : screen.getDisplayNearestPoint(anchor);
  const bounds = client ?? display.bounds;
  const scaleFactor = display.scaleFactor;
  const { x, y, width, height } = display.bounds;
  const estimate = process.platform === 'win32' ? screen.dipToScreenRect(null, display.bounds) :
    { x, y, width: Math.round(width * scaleFactor), height: Math.round(height * scaleFactor) };
  const monitor = monitorPixels(game ?? estimate) ?? estimate;
  return { bounds, scaleFactor, monitor, game };
}

// The stash and inventory scale with the game height (986 px at 1600p).
// Keep the original DIP offsets. Scaling them by a rounded CSS viewport
// shifts the marker on screens with fractional display scaling.
export function priceTarget(point: Point, game: Rectangle, overlay: Rectangle): PriceViewport['target'] {
  const x = point.x - overlay.x;
  const y = point.y - overlay.y;
  const dx = point.x - game.x;
  const dy = point.y - game.y;
  if (!(x >= 0 && x < overlay.width && y >= 0 && y < overlay.height && dx >= 0 && dx < game.width && dy >= 0 && dy < game.height)) return;
  const edge = dx < game.width / 2 ? 'left' : 'right';
  const offset = edge === 'left' ? game.x - overlay.x : overlay.x + overlay.width - game.x - game.width;
  const sidebar = Math.min(game.height * 986 / 1600, game.width / 2);
  return { x, y, edge, panelWidth: Math.max(0, sidebar + offset) };
}

// A hotkey captures one screen point. After a DPI or monitor change, keep
// its distance from the selected game edge in the same units as the HUD.
export function relocatePick(point: Point, original: Rectangle, current: Rectangle): Point | undefined {
  const x = point.x - original.x;
  const y = point.y - original.y;
  if (x < 0 || x >= original.width || y < 0 || y >= original.height) return;
  const scale = current.height / original.height;
  const left = x < original.width / 2;
  const offset = (left ? x : original.width - x) * scale;
  if (offset > current.width / 2) return;
  return { x: current.x + (left ? offset : current.width - offset), y: current.y + y * scale };
}

// Mirror the ordinary panel's docking and responsive widths in game DIPs.
// Never let a short currency quote change the reference height for the next item.
function panelBounds(bounds: Rectangle, panel: PricePanel, target?: PriceViewport['target']): Rectangle {
  const { width: w, height: h } = bounds;
  const inventory = w <= 940 ? Math.max(0, w - 670) : w <= 1160 ? w * 0.3 : Math.min(w / 2, h * 0.61625);
  const reserved = Math.min(w - 1, Math.ceil(target ? Math.max(target.panelWidth,
    (target.edge === 'left' ? target.x : w - target.x) + 20) : inventory));
  const preferred = panel.welcome ? 470 : h < 680 ? 828 : Math.min(560, Math.max(524, Math.round(h * 0.52)));
  const width = Math.max(1, Math.min(preferred, w - reserved));
  const height = panel.currencyHeight ? Math.min(h, panel.currencyHeight) : h;
  const offset = panel.side === (target?.edge ?? 'right') ? reserved : 0;
  return { x: bounds.x + (panel.side === 'left' ? offset : w - width - offset), y: bounds.y, width, height };
}

// The constructor bounds are a request. Correct the actual content area
// before placing the marker, then check again when the OS shows the window.
export function fitPriceWindow(win: BrowserWindow, area: ReturnType<typeof priceArea>, point?: Point, panel?: PricePanel): PriceViewport {
  const { monitor, scaleFactor, game } = area;
  const target = point && priceTarget(point, area.bounds, area.bounds);
  const bounds = panel ? panelBounds(area.bounds, panel, target) : area.bounds;
  const before = win.getContentBounds();
  if (before.x !== bounds.x || before.y !== bounds.y ||
      before.width !== bounds.width || before.height !== bounds.height) {
    win.setContentBounds(bounds, false);
  }
  const actual = panel ? undefined : fitOverlayPixels(win, game ?? monitor);
  const view = win.getContentBounds();
  const size = ({ width, height }: Rectangle) => ({ width, height });
  return {
    display: size(monitor), gameArea: game && size(game), scaleFactor,
    overlay: actual ? size(actual) : {
      width: Math.round(view.width * scaleFactor), height: Math.round(view.height * scaleFactor)
    },
    target: panel ? target : point && priceTarget(point, bounds, view)
  };
}
