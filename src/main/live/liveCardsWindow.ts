// The in-game card window: transparent, always on top and never takes focus
// from the game. It sits in the chosen corner of the game (or of the screen
// when the game is unknown) and hides while another program is in front.
// It is only as big as the stack, so it always takes the mouse. Do not make it
// click-through until hovered: that needs Windows to forward mouse moves, and
// when it does not, every button on the cards is dead.
import { BrowserWindow, screen, type Rectangle } from 'electron';
import * as path from 'path';
import type { CardCorner } from '../../shared/liveSearch.js';
import type { DeckView } from './liveCards.js';
import { buildLiveCardsHtml } from './liveCardsPage.js';
import { disableWindowTransitions, foregroundGame, gameClientRect, watchForeground, type GameWindow } from '../ui/windowsOverlay.js';

export const CARD_WIDTH = 340;
const MARGIN = 14;
/** Top corners leave room for the game's own top bar and buffs. */
const TOP_OFFSET = 64;
const TOP_LEVEL = process.platform === 'win32' ? 'screen-saver' : 'pop-up-menu';

export interface CardsStatus { running: number; paused: boolean; waiting?: number; startBlockedUntil?: number; }

export interface LiveCardsWindowOptions {
  travel(id: string, confirm: boolean): void;
  dismiss(id: string): void;
  pointer(over: boolean): void;
  pauseAll(paused: boolean): void;
  openLive(): void;
  status(): CardsStatus;
  corner(): CardCorner;
}

/** Where the stack goes inside an area, in DIP. Pure, for tests. */
export function cardBounds(area: Rectangle, corner: CardCorner, height: number): Rectangle {
  const width = Math.min(CARD_WIDTH, Math.max(200, area.width - MARGIN * 2));
  const h = Math.max(60, Math.min(height, area.height - MARGIN * 2 - TOP_OFFSET));
  const x = corner.endsWith('left') ? area.x + MARGIN : area.x + area.width - width - MARGIN;
  const y = corner.startsWith('top') ? area.y + TOP_OFFSET : area.y + area.height - h - MARGIN;
  return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(h) };
}

export class LiveCardsWindow {
  private win?: BrowserWindow;
  private ready = false;
  private view?: DeckView;
  private height = 200;
  private game?: GameWindow;
  /** False while a program other than the game or XileHUD is in front. */
  private allowed = true;
  private stopWatch?: () => void;
  private watchTimer?: NodeJS.Timeout;

  constructor(private readonly options: LiveCardsWindowOptions) {}

  get window() { return this.win; }

  /** Draw the stack; an empty stack hides the window. */
  update(view: DeckView) {
    this.view = view;
    if (!view.cards.length) { this.hide(); return; }
    this.ensure();
    this.checkForeground();
    this.send();
    this.place();
    this.showIfAllowed();
  }

  /** Status strip only changed (running count, paused). */
  refresh() { if (this.view?.cards.length) this.send(); }

  hide() {
    if (this.win && !this.win.isDestroyed()) {
      if (this.win.isVisible()) this.win.hide();
      if (this.ready) this.win.webContents.send('live-cards:reset-pointer');
    }
    this.options.pointer(false);
  }

  destroy() {
    clearTimeout(this.watchTimer);
    this.watchTimer = undefined;
    this.stopWatch?.();
    this.stopWatch = undefined;
    if (this.win && !this.win.isDestroyed()) this.win.destroy();
    this.win = undefined;
    this.ready = false;
  }

  private send() {
    if (!this.ready || !this.win || this.win.isDestroyed() || !this.view) return;
    const status = this.options.status();
    this.win.webContents.send('live-cards:view', { ...this.view, ...status, corner: this.options.corner() });
  }

  private showIfAllowed() {
    if (!this.win || this.win.isDestroyed() || !this.ready || !this.view?.cards.length) return;
    if (!this.allowed) { this.hide(); return; }
    if (!this.win.isVisible()) this.win.showInactive();
    if (!this.win.isAlwaysOnTop()) this.win.setAlwaysOnTop(true, TOP_LEVEL);
    this.win.moveTop();
  }

  private checkForeground() {
    const game = foregroundGame();
    if (game) this.game = game;
    const ours = BrowserWindow.getFocusedWindow() !== null;
    // undefined: OS cannot report the foreground window, so keep showing.
    this.allowed = game !== null || ours;
  }

  /** The game's client area in DIP, or the work area of the main screen. */
  private area(): Rectangle {
    const pixels = this.game && gameClientRect(this.game);
    if (pixels && process.platform === 'win32') {
      try { return screen.screenToDipRect(null, pixels); } catch { /* fall through */ }
    }
    return screen.getPrimaryDisplay().workArea;
  }

  place() {
    if (!this.win || this.win.isDestroyed()) return;
    this.win.setBounds(cardBounds(this.area(), this.options.corner(), this.height));
  }

  /** The stack can shrink away from a still pointer, which reports no leave. */
  private releaseIfPointerLeft() {
    if (!this.win || this.win.isDestroyed() || !this.view?.held) return;
    const { x, y } = screen.getCursorScreenPoint();
    const area = this.win.getBounds();
    if (x >= area.x && x < area.x + area.width && y >= area.y && y < area.y + area.height) return;
    this.win.webContents.send('live-cards:reset-pointer');
    this.options.pointer(false);
  }

  private ensure() {
    if (this.win && !this.win.isDestroyed()) return;
    this.ready = false;
    this.checkForeground();
    const win = this.win = new BrowserWindow({
      ...cardBounds(this.area(), this.options.corner(), this.height),
      show: false, frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false,
      resizable: false, minimizable: false, maximizable: false, fullscreenable: false,
      skipTaskbar: true, focusable: false, alwaysOnTop: true, title: 'XileHUD live cards',
      webPreferences: {
        preload: path.join(__dirname, 'liveCardsPreload.js'),
        contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false
      }
    });
    disableWindowTransitions(win);
    win.setAlwaysOnTop(true, TOP_LEVEL);
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', event => event.preventDefault());
    win.on('closed', () => { if (this.win === win) { this.win = undefined; this.ready = false; } });
    this.bindIpc(win);
    void win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(buildLiveCardsHtml()));
    this.watch();
  }

  private watch() {
    if (this.stopWatch) return;
    this.stopWatch = watchForeground(() => {
      // Let Windows finish switching before asking who is in front.
      clearTimeout(this.watchTimer);
      this.watchTimer = setTimeout(() => {
        this.watchTimer = undefined;
        if (!this.win || this.win.isDestroyed()) return;
        this.checkForeground();
        if (this.allowed) { this.place(); this.showIfAllowed(); } else this.hide();
      }, 60);
    });
  }

  /** Scoped to this window's webContents so destroy() cleans every listener. */
  private bindIpc(win: BrowserWindow) {
    const ipc = win.webContents.ipc;
    ipc.on('live-cards:ready', () => {
      if (this.win !== win || win.isDestroyed()) return;
      this.ready = true;
      this.send();
      this.showIfAllowed();
    });
    ipc.on('live-cards:pointer', (_event, over) => {
      if (this.win === win) this.options.pointer(over === true);
    });
    ipc.on('live-cards:size', (_event, height) => {
      if (this.win !== win || win.isDestroyed() || !Number.isFinite(height)) return;
      const next = Math.max(60, Math.min(2000, Math.round(height)));
      if (next === this.height) return;
      this.height = next;
      this.place();
      this.releaseIfPointerLeft();
    });
    ipc.on('live-cards:travel', (_event, id, confirm) => { if (this.win === win && typeof id === 'string') this.options.travel(id, confirm === true); });
    ipc.on('live-cards:dismiss', (_event, id) => { if (this.win === win && typeof id === 'string') this.options.dismiss(id); });
    ipc.on('live-cards:pause-all', (_event, paused) => { if (this.win === win) this.options.pauseAll(paused === true); });
    ipc.on('live-cards:open-live', () => { if (this.win === win) this.options.openLive(); });
  }
}
