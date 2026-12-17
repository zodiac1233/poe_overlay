/**
 * Leveling Hotkey Manager
 * 
 * Manages global hotkeys for the leveling overlay using UIOhook.
 * Integrates with existing uiohook-trigger singleton to avoid conflicts with main overlay.
 */

import type { UiohookKeyboardEvent } from 'uiohook-napi';
import { setGuideKeydown } from './uiohook-trigger.js';
import { stringToHotkey, hotkeyMatches, type ParsedHotkey } from '../utils/uiohookHotkeyUtils.js';

export type HotkeyCallback = () => void;

interface RegisteredHotkey {
  name: string;
  hotkey: ParsedHotkey;
  callback: HotkeyCallback;
}

class LevelingHotkeyManager {
  private registeredHotkeys: RegisteredHotkey[] = [];
  private readonly dispatch = (event: UiohookKeyboardEvent) => this.handleKeydown(event);

  // Build all valid bindings before deciding whether we need a native hook.
  syncListener(): Promise<void> {
    return setGuideKeydown(this.registeredHotkeys.length ? this.dispatch : undefined);
  }

  private handleKeydown(event: UiohookKeyboardEvent): void {
    for (const registered of this.registeredHotkeys) {
      if (hotkeyMatches(event, registered.hotkey)) {
        try {
          registered.callback();
        } catch (err) {
          console.error(`[LevelingHotkeys] Error in hotkey callback for ${registered.name}`, err);
        }
        break; // Only trigger first match
      }
    }
  }

  /**
   * Register a hotkey
   * 
   * @param name - Unique name for this hotkey
   * @param hotkeyString - Hotkey string like "Ctrl + F5" or "Numpad3"
   * @param callback - Function to call when hotkey is pressed
   * @returns True if successfully registered
   */
  register(name: string, hotkeyString: string, callback: HotkeyCallback): boolean {
    // Parse hotkey string
    const hotkey = stringToHotkey(hotkeyString);
    if (!hotkey) {
      return false;
    }

    // Check if name already registered
    const existingIndex = this.registeredHotkeys.findIndex(h => h.name === name);
    if (existingIndex !== -1) {
      // Update existing
      this.registeredHotkeys[existingIndex] = { name, hotkey, callback };
    } else {
      // Add new
      this.registeredHotkeys.push({ name, hotkey, callback });
    }

    return true;
  }

  beginRegistration(): void {
    this.registeredHotkeys = [];
  }
}

// Singleton instance
export const levelingHotkeyManager = new LevelingHotkeyManager();
