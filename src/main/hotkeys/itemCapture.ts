import type { Clipboard } from 'electron';
import { stripItemWarning } from '../../shared/gameText.js';

const ITEM_CLIPBOARD_PREFIXES = [
  'Item Class: ',
  'Класс предмета: ',
  'Classe d\'objet: ',
  'Gegenstandsklasse: ',
  'Classe do Item: ',
  'Clase de objeto: ',
  'ชนิดไอเทม: ',
  '아이템 종류: ',
  '物品種類: ',
  '物品类别: '
];

type CopySource = {
  clipboard: Pick<Clipboard, 'readText' | 'writeText' | 'availableFormats'>;
  sequence: () => number;
  sendCopy: (sent: () => void, beforeKeyDown: () => void) => Promise<boolean>;
  focused: () => boolean;
  extraDelay?: number | null;
};

function isItem(text: string) {
  const first = stripItemWarning(text).split(/\r?\n/, 1)[0];
  return text.length >= 15 && ITEM_CLIPBOARD_PREFIXES.some(prefix => first.startsWith(prefix));
}

// One Ctrl+Alt+C per manual press. Both tools start looking for the game
// response on C-down, even while the simulated keys are still unwinding.
export class ItemCapture extends AbortController {
  released = Promise.resolve(true);
  private keysUp = false;
  private waiting = false;

  static start(previous?: ItemCapture) {
    if (previous) {
      if (!previous.keysUp || !previous.waiting) return;
      previous.abort();
    }
    return new ItemCapture();
  }

  async read({ clipboard, sequence, sendCopy, focused, extraDelay }: CopySource) {
    if (this.signal.aborted || !focused()) return;
    let before = sequence();
    let previous = '';
    let cleared = false;
    const plain = () => clipboard.availableFormats().every(f => f.startsWith('text/plain'));
    try {
      if (!before) {
        // Keep Craft's fallback for desktops without a sequence counter.
        // Clearing only a plain-text item lets us recognize a second copy of it.
        try {
          previous = clipboard.readText();
          if (isItem(previous) && plain()) {
            clipboard.writeText('');
            cleared = true;
          }
        } catch { return; }
      }

      const sent = await new Promise<boolean>(resolve => {
        this.released = sendCopy(() => resolve(true), () => {
          // Ignore late writes during modifier setup, but catch even a
          // synchronous game response to the C-down that follows.
          if (before) before = sequence() || before;
        }).catch(() => false);
        this.released.then(ok => {
          this.keysUp = true;
          resolve(ok);
        });
      });
      if (!sent || this.signal.aborted) return;
      // Only a fresh press can replace a pending miss. Finish any temporary
      // clipboard restoration first on systems without a sequence counter.
      this.waiting = !!before;
      const start = Date.now();
      const deadline = start + 650 + (typeof extraDelay === 'number' && Number.isFinite(extraDelay) && extraDelay > 0 ? extraDelay : 0);
      let ignored = 0;
      while (!this.signal.aborted) {
        const current = before && sequence();
        if (!before || (current && current !== before && current !== ignored)) {
          if (!focused()) return;
          try {
            const text = clipboard.readText();
            if (text && (before || cleared || text !== previous) && isItem(text)) {
              cleared = false;
              return text;
            }
            if (text && current) ignored = current;
          } catch { /* The game may still have the clipboard open. */ }
        }
        const now = Date.now();
        if (now >= deadline) return;
        await new Promise<void>(resolve => setTimeout(resolve, Math.min(now - start < 100 ? 8 : 40, deadline - now)));
      }
    } finally {
      this.waiting = false;
      if (cleared) {
        await this.released;
        try {
          if (!clipboard.readText() && plain()) clipboard.writeText(previous);
        } catch { /* Never replace a later copy. */ }
      }
    }
  }
}
