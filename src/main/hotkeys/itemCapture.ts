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
  onDebug?: (data: Record<string, unknown>) => void;
};

function isItem(text: string) {
  const first = stripItemWarning(text).split(/\r?\n/, 1)[0];
  return text.length >= 15 && ITEM_CLIPBOARD_PREFIXES.some(prefix => first.startsWith(prefix));
}

// One Ctrl+C per manual press. Both tools start looking for the game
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

  async read({ clipboard, sequence, sendCopy, focused, extraDelay, onDebug }: CopySource) {
    const perfNow = () => typeof performance !== 'undefined' ? performance.now() : Date.now();
    const readStart = perfNow();
    const round = (n: number) => Math.round(n * 10) / 10;
    if (this.signal.aborted || !focused()) {
      onDebug?.({ ok: false, reason: this.signal.aborted ? 'aborted-pre' : 'unfocused-pre', elapsedMs: round(perfNow() - readStart) });
      return;
    }
    const seqStart = perfNow();
    let before = sequence();
    const seqReadMs = round(perfNow() - seqStart);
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
        } catch {
          onDebug?.({ ok: false, reason: 'clear-error', beforeSeq: before, seqReadMs, elapsedMs: round(perfNow() - readStart) });
          return;
        }
      }

      const sendWaitStart = perfNow();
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
      const sentWaitMs = round(perfNow() - sendWaitStart);
      if (!sent || this.signal.aborted) {
        onDebug?.({ ok: false, reason: this.signal.aborted ? 'aborted-send' : 'send-failed', beforeSeq: before, seqReadMs, sentWaitMs, elapsedMs: round(perfNow() - readStart) });
        return;
      }
      // Only a fresh press can replace a pending miss. Finish any temporary
      // clipboard restoration first on systems without a sequence counter.
      this.waiting = !!before;
      const start = Date.now();
      const pollStart = perfNow();
      const deadline = start + 650 + (typeof extraDelay === 'number' && Number.isFinite(extraDelay) && extraDelay > 0 ? extraDelay : 0);
      let ignored = 0;
      let polls = 0;
      let readAttempts = 0;
      let lastSeq = before;
      while (!this.signal.aborted) {
        polls++;
        const current = before && sequence();
        if (current) lastSeq = current;
        if (!before || (current && current !== before && current !== ignored)) {
          if (!focused()) {
            onDebug?.({ ok: false, reason: 'unfocused', beforeSeq: before, lastSeq, seqReadMs, sentWaitMs, polls, readAttempts, pollMs: round(perfNow() - pollStart), elapsedMs: round(perfNow() - readStart), extraDelay });
            return;
          }
          readAttempts++;
          try {
            const text = clipboard.readText();
            if (text && (before || cleared || text !== previous) && isItem(text)) {
              cleared = false;
              onDebug?.({ ok: true, reason: 'item', beforeSeq: before, lastSeq, seqChanged: lastSeq !== before, seqReadMs, sentWaitMs, polls, readAttempts, pollMs: round(perfNow() - pollStart), elapsedMs: round(perfNow() - readStart), textLen: text.length, extraDelay });
              return text;
            }
            if (text && current) ignored = current;
          } catch { /* The game may still have the clipboard open. */ }
        }
        const now = Date.now();
        if (now >= deadline) {
          onDebug?.({ ok: false, reason: 'timeout', beforeSeq: before, lastSeq, seqChanged: lastSeq !== before, seqReadMs, sentWaitMs, polls, readAttempts, pollMs: round(perfNow() - pollStart), elapsedMs: round(perfNow() - readStart), extraDelay });
          return;
        }
        await new Promise<void>(resolve => setTimeout(resolve, Math.min(now - start < 100 ? 8 : 40, deadline - now)));
      }
      onDebug?.({ ok: false, reason: 'aborted-poll', beforeSeq: before, lastSeq, seqReadMs, sentWaitMs, polls, readAttempts, pollMs: round(perfNow() - pollStart), elapsedMs: round(perfNow() - readStart), extraDelay });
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
