/**
 * Chat Command Utility
 * 
 * Sends chat commands to Path of Exile using clipboard and keyboard simulation.
 * Based on Awakened PoE Trade's approach for safe logout.
 */

import { clipboard } from 'electron';
import { UiohookKey, uIOhook } from 'uiohook-napi';
import { clipboardSequence, foregroundGame } from '../ui/windowsOverlay.js';

// A copy made after the shortcut belongs to the user. Never paste it
// into the game or replace it with the earlier clipboard contents.
function stageClipboard(text: string, restoreAfter: number): () => boolean {
  const previous = clipboard.readText();
  clipboard.writeText(text);
  const revision = clipboardSequence();
  const unchanged = () => revision ? clipboardSequence() === revision : clipboard.readText() === text;
  setTimeout(() => {
    try {
      if (unchanged()) clipboard.writeText(previous);
    } catch (err) {
      console.warn('[Chat Command] Failed to restore clipboard:', err);
    }
  }, restoreAfter);
  return unchanged;
}

/**
 * Type chat text into Path of Exile using clipboard + keyboard simulation
 * 
 * This is the safest method for automated logout (using /exit command)
 * as it doesn't rely on TCP socket manipulation which could violate ToS.
 * 
 * @param command - Chat command to type (e.g., "/exit" or regex pattern)
 * @param pressEnter - Whether to press Enter after pasting:
 *                     - true: Opens chat, pastes, and sends (for commands like /exit, /hideout)
 *                     - false: Just pastes into current field (for stash search regex, etc.)
 */
export async function typeInChat(command: string, pressEnter: boolean = true): Promise<void> {
  if (!foregroundGame()) {
    console.debug('[Chat Command] Skipping synthetic chat/paste input: Path of Exile is not foreground');
    return;
  }

  stageClipboard(command, 120);
  if (pressEnter) {
    uIOhook.keyTap(UiohookKey.Enter);
    uIOhook.keyTap(UiohookKey.A, [UiohookKey.Ctrl]);
  }
  uIOhook.keyTap(UiohookKey.V, [UiohookKey.Ctrl]);
  if (pressEnter) uIOhook.keyTap(UiohookKey.Enter);
}

/**
 * Execute /exit command for safe PoE logout
 */
export async function executeLogout(): Promise<void> {
  await typeInChat('/exit');
}

/**
 * Type a regex pattern into the PoE stash search box.
 *
 * Opens the search box with Ctrl+F, selects all existing text with Ctrl+A,
 * then pastes the provided pattern while the same game stays in front.
 * The previous clipboard content is restored after 1800 ms.
 *
 * @param regex - The regex pattern to paste into the stash search
 */
export function typeInStashSearch(regex: string): void {
  const game = foregroundGame();
  if (!game) {
    console.debug('[Chat Command] Skipping auto gem regex input: Path of Exile is not foreground');
    return;
  }

  const unchanged = stageClipboard(regex, 1800);
  uIOhook.keyTap(UiohookKey.F, [UiohookKey.Ctrl]);
  setTimeout(() => {
    if (foregroundGame()?.hwnd !== game.hwnd || !unchanged()) return;
    uIOhook.keyTap(UiohookKey.A, [UiohookKey.Ctrl]);
    setTimeout(() => {
      if (foregroundGame()?.hwnd !== game.hwnd || !unchanged()) return;
      uIOhook.keyTap(UiohookKey.V, [UiohookKey.Ctrl]);
    }, 50);
  }, 70);
}
