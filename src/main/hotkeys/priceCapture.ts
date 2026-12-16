import type { Clipboard } from 'electron';

type ClipboardSource = Pick<Clipboard, 'availableFormats' | 'readText'>;

export class PriceCapture extends AbortController {
  private waiting = false;

  // A second deliberate press can replace a missed copy as soon as our
  // synthetic keys are up. Never interrupt Craft or interleave key presses.
  static start(previous?: AbortController) {
    if (previous) {
      if (!(previous instanceof PriceCapture && previous.waiting)) return;
      previous.abort();
    }
    return new PriceCapture();
  }

  async waitForText(before: number, sequence: () => number, clipboard: ClipboardSource,
                    gameFocused: () => boolean, timeout: number) {
    if (!before || this.signal.aborted) return;
    this.waiting = true;
    try {
      const start = Date.now();
      let candidate = 0;
      while (!this.signal.aborted) {
        // EmptyClipboard and a later write can both change the counter.
        // Wait for a stable new version with readable text before using
        // our one clipboard text read for this press.
        const current = sequence();
        if (current && current !== before && current === candidate) {
          if (!gameFocused()) return;
          let ready = false;
          try {
            ready = clipboard.availableFormats().some(f => f.startsWith('text/plain'));
          } catch { /* The writer can still have the clipboard locked. */ }
          if (ready && sequence() === current) {
            try { return clipboard.readText(); } catch { return; }
          }
        }
        candidate = current;
        const elapsed = Date.now() - start;
        if (elapsed >= timeout) return;
        await new Promise<void>(resolve => setTimeout(resolve,
          Math.min(current !== before || elapsed < 100 ? 8 : 40, timeout - elapsed)));
      }
    } finally {
      this.waiting = false;
    }
  }
}
