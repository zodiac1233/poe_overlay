import type { GlobalShortcut } from 'electron';
import { foregroundGame, watchForeground } from '../ui/windowsOverlay.js';

// Electron accepts several spellings of Ctrl, and older settings can put
// the modifiers in a different order than the Controls screen does.
function bindingId(key: string) {
  return key.toLowerCase().split('+').map(part => {
    const name = part.trim();
    if (/^(?:control|cmdorctrl|commandorcontrol)$/.test(name)) return 'ctrl';
    if (name === 'option') return 'alt';
    return name;
  }).filter(Boolean).sort().join('+');
}

export interface PriceBindingOptions {
  reserved?: readonly (string | null | undefined)[];
  levelingOnly?: boolean;
}

export function priceBinding(stored: string | undefined, craft: string, options?: PriceBindingOptions) {
  if (typeof stored === 'string') return stored;
  if (options?.levelingOnly) return '';
  const taken = new Set<string>();
  const reserve = (key: string | null | undefined) => {
    if (typeof key !== 'string') return;
    const trimmed = key.trim();
    if (!trimmed || /^not set$/i.test(trimmed)) return;
    const id = bindingId(trimmed);
    if (id) taken.add(id);
  };
  reserve(craft);
  for (const key of options?.reserved ?? []) reserve(key);
  for (const candidate of ['Ctrl+D', 'Ctrl+Alt+D']) {
    if (!taken.has(bindingId(candidate))) return candidate;
  }
  return '';
}

export function bindingError(key: string, otherKey: string): string | undefined {
  if (typeof key !== 'string' || key.length > 48) return 'Choose a valid shortcut.';
  const id = bindingId(key);
  if (id && id === bindingId(otherKey)) return 'Craft and Price need different shortcuts.';
  if (/^(?:alt\+)?c\+ctrl$/.test(id)) return 'This shortcut is used to copy the item. Choose another key.';
}

// A global Ctrl+D would steal Bookmark in browsers. On Windows, reserve the
// binding only while the game or this panel is in front. No timer is needed.
export class PriceShortcut {
  private key = '';
  private registered = '';
  private stop?: () => void;
  private lastTrigger = 0;
  onGameActive?: (active: boolean) => void;
  constructor(
    private shortcuts: Pick<GlobalShortcut, 'register' | 'unregister'>,
    private panelFocused: () => boolean,
    private toggle: () => void,
    private gameActive = () => !!foregroundGame(),
    private observe = watchForeground
  ) {}

  private press = () => {
    // ItemCapture serializes presses in PoE. Only debounce closing the
    // focused panel, so the original key repeat cannot dismiss it.
    if (this.panelFocused()) {
      if (Date.now() - this.lastTrigger < 300) return;
    } else if (!this.gameActive()) return;
    this.lastTrigger = Date.now();
    this.toggle();
  };

  get enabledInGame() { return !!this.registered && this.gameActive(); }

  // Called on both foreground notifications and Electron focus events. The
  // native event can arrive before Electron knows the panel has focus.
  sync = () => {
    const wanted = this.key && (this.panelFocused() || this.gameActive()) ? this.key : '';
    if (this.registered === wanted) {
      this.onGameActive?.(this.enabledInGame);
      return;
    }
    if (this.registered) this.shortcuts.unregister(this.registered);
    this.registered = '';
    if (wanted) {
      try {
        if (this.shortcuts.register(wanted, this.press)) this.registered = wanted;
        else console.warn('[Price] Shortcut in use. Choose another key under Controls.');
      } catch { console.warn('[Price] Cannot register shortcut.'); }
    }
    this.onGameActive?.(this.enabledInGame);
  };

  set(key: string): boolean {
    if (bindingId(key) === bindingId(this.key)) return true;
    if (key) {
      // Preflight the new key before dropping the working one.
      try {
        if (!this.shortcuts.register(key, this.press)) return false;
        this.shortcuts.unregister(key);
      } catch { return false; }
      this.stop ??= this.observe(() => setImmediate(this.sync));
      if (!this.stop) return false;
    }
    this.key = key;
    this.sync();
    if (!key) this.dispose();
    return true;
  }

  dispose() {
    this.key = '';
    this.sync();
    this.stop?.();
    this.stop = undefined;
  }
}
