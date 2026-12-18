import type { BrowserWindow, Rectangle } from 'electron';
import type { OverlayVersion } from '../../types/overlayVersion.js';

// Keep the bindings in the main process. The overlay must still work if a
// Windows API is unavailable, and other platforms never load the native module.
function loadWindowApi() {
  if (process.platform !== 'win32') return;
  try {
    const koffi: typeof import('koffi') = require('koffi');
    const user = koffi.load('user32.dll');
    const dwm = koffi.load('dwmapi.dll');
    return {
      setAttribute: dwm.func('int __stdcall DwmSetWindowAttribute(uintptr_t, uint32_t, const void *, uint32_t)'),
      doubleClickTime: user.func('uint32_t __stdcall GetDoubleClickTime()'),
      foreground: user.func('uintptr_t __stdcall GetForegroundWindow()'),
      isMinimized: user.func('int __stdcall IsIconic(uintptr_t)'),
      visible: user.func('int __stdcall IsWindowVisible(uintptr_t)'),
      className: user.func('int __stdcall GetClassNameW(uintptr_t, void *, int)'),
      getClientRect: user.func('int __stdcall GetClientRect(uintptr_t, void *)'),
      clientToScreen: user.func('int __stdcall ClientToScreen(uintptr_t, void *)'),
      processId: user.func('uint32_t __stdcall GetWindowThreadProcessId(uintptr_t, void *)'),
      asyncKeyState: user.func('int16_t __stdcall GetAsyncKeyState(int)'),
      sequence: user.func('uint32_t __stdcall GetClipboardSequenceNumber()'),
      find: user.func('uintptr_t __stdcall FindWindowW(const char16_t *, const char16_t *)'),
      koffi, user,
      focus: user.func('int __stdcall SetForegroundWindow(uintptr_t)')
    };
  } catch (error) {
    console.warn('[Overlay] Windows window controls unavailable', error);
  }
}

const api = loadWindowApi();

// Let Windows decide whether the second press belongs to a double-click.
// A short grace period covers delivery of the native event to Electron.
export function trayMenuDelay(): number {
  if (process.platform !== 'win32') return 300;
  try {
    return (api?.doubleClickTime() || 500) + 25;
  } catch {
    return 525;
  }
}

function handle(win: BrowserWindow): bigint {
  const bytes = win.getNativeWindowHandle();
  return bytes.length === 8 ? bytes.readBigUInt64LE() : BigInt(bytes.readUInt32LE());
}

export function disableWindowTransitions(win: BrowserWindow): void {
  if (!api) return;
  const DWMWA_TRANSITIONS_FORCEDISABLED = 3;
  const disabled = Int32Array.of(1);
  try {
    const result = api.setAttribute(handle(win), DWMWA_TRANSITIONS_FORCEDISABLED, disabled, disabled.byteLength);
    if (result < 0) console.warn('[Overlay] Could not disable DWM transitions', result);
  } catch (error) {
    console.warn('[Overlay] Could not disable DWM transitions', error);
  }
}

// Windows increments this even when copying the same item twice. Zero means
// the counter isn't available on this desktop.
export function clipboardSequence(): number {
  try { return api?.sequence() ?? 0; } catch { return 0; }
}

// Only sample keys during an explicit item lookup. Undefined means the
// Windows key state is unavailable and callers need the input hook instead.
export function keyStateDown(virtualKey: number): boolean | undefined {
  if (!api) return;
  try { return (api.asyncKeyState(virtualKey) & 0x8000) !== 0; }
  catch { return; }
}

export function copyControlDown(): boolean | undefined {
  return keyStateDown(0x11);
}

const GAME_CLASS = 'POEWindowClass';

function processId(hwnd: bigint): number {
  const pid = new Uint32Array(1);
  if (hwnd) api?.processId(hwnd, pid);
  return pid[0];
}

export type GameWindow = { hwnd: bigint; pid: number };

// Distinguish a confirmed non-game window (null) from an unavailable API
// (undefined). In the latter case the normal clipboard lookup still works.
export function foregroundGame(): GameWindow | null | undefined {
  if (!api) return;
  try {
    const hwnd = BigInt(api.foreground());
    if (!hwnd) return;
    const name = Buffer.alloc(512);
    const count = api.className(hwnd, name, name.length / 2);
    if (!count) return;
    if (name.toString('utf16le', 0, count * 2) !== GAME_CLASS) return null;
    const pid = processId(hwnd);
    if (pid) return { hwnd, pid };
  } catch { /* Cannot identify the active window. */ }
}

// Windows sends these notifications only when the foreground window changes.
// Listening requires neither a polling loop nor a hidden Electron window.
export function watchForeground(onChange: (next: bigint) => void): (() => void) | undefined {
  if (!api) return;
  const { koffi, user } = api;
  const EVENT_SYSTEM_FOREGROUND = 3;
  const WINEVENT_OUTOFCONTEXT = 0;
  try {
    const proc = koffi.proto('__stdcall', null, 'void',
      ['uintptr_t', 'uint32_t', 'uintptr_t', 'int', 'int', 'uint32_t', 'uint32_t']);
    const install = user.func('__stdcall', 'SetWinEventHook', 'uintptr_t',
      ['uint32_t', 'uint32_t', 'uintptr_t', koffi.pointer(proc), 'uint32_t', 'uint32_t', 'uint32_t']);
    const remove = user.func('int __stdcall UnhookWinEvent(uintptr_t)');
    const callback = koffi.register((_hook: number, _event: number, next: number | bigint) => {
      onChange(BigInt(next));
    }, koffi.pointer(proc));
    let hook = 0n;
    try {
      hook = BigInt(install(EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND, 0, callback, 0, 0, WINEVENT_OUTOFCONTEXT));
      if (!hook) return;
    } finally {
      if (!hook) koffi.unregister(callback);
    }
    return () => {
      if (!hook) return;
      if (remove(hook)) koffi.unregister(callback);
      hook = 0n;
    };
  } catch (error) {
    console.warn('[Overlay] Foreground notifications unavailable', error);
  }
}

// An inactive lookup can stay visible across Alt+Tab without ever receiving
// a blur. A third window permanently cancels the return for this opening.
export function trackGameReturn(win: BrowserWindow, game: GameWindow): (restore: boolean) => void {
  if (!api) return () => {};
  const { foreground, visible, isMinimized, focus } = api;
  const overlay = handle(win);
  const { hwnd, pid } = game;
  let eligible = true;
  const stop = watchForeground(next => {
    if (next !== hwnd && next !== overlay) eligible = false;
  });
  return restore => {
    if (!stop) return;
    try {
      if (restore && eligible && visible(hwnd) && !isMinimized(hwnd) &&
          processId(hwnd) === pid && BigInt(foreground()) === overlay) focus(hwnd);
    } catch (error) {
      console.warn('[Overlay] Could not return focus to the game', error);
    } finally {
      eligible = false;
      stop();
    }
  };
}

// Keep both the game and our window in physical screen pixels until the
// BrowserWindow boundary. Each monitor can have a different DPI and origin.
function clientPixels(hwnd: bigint): Rectangle | undefined {
  if (!api) return;
  const rect = new Int32Array(4);
  const origin = new Int32Array(2);
  if (!api.getClientRect(hwnd, rect) || !api.clientToScreen(hwnd, origin) || rect[2] <= 0 || rect[3] <= 0) return;
  return { x: origin[0], y: origin[1], width: rect[2], height: rect[3] };
}

export function gameClientRect(game: GameWindow) {
  try {
    if (api && processId(game.hwnd) === game.pid && !api.isMinimized(game.hwnd)) return clientPixels(game.hwnd);
  } catch { return; }
}

// rcMonitor covers the whole display. rcWork excludes the taskbar. Reading
// the pixel dimensions directly also avoids rounding twice at fractional DPI.
export function monitorPixels(near: Rectangle): Rectangle | undefined {
  if (!api) return;
  try {
    const fromRect = api.user.func('uintptr_t __stdcall MonitorFromRect(const void *, uint32_t)');
    const info = api.user.func('int __stdcall GetMonitorInfoW(uintptr_t, void *)');
    const { x, y, width, height } = near;
    const monitor = fromRect(Int32Array.of(x, y, x + width, y + height), 2 /* MONITOR_DEFAULTTONEAREST */);
    const data = new Int32Array(10); // MONITORINFO
    data[0] = data.byteLength;
    if (monitor && info(monitor, data) && data[3] > data[1] && data[4] > data[2]) {
      return { x: data[1], y: data[2], width: data[3] - data[1], height: data[4] - data[2] };
    }
  } catch { return; }
}

// Windows can move a newly shown frameless window inside the work area.
// Correct only our own HWND. Account for any non-client border and preserve
// the current foreground window and stacking order.
export function fitOverlayPixels(win: BrowserWindow, target: Rectangle): Rectangle | undefined {
  if (!api || win.isDestroyed()) return;
  try {
    const hwnd = handle(win);
    const actual = clientPixels(hwnd);
    if (!actual || (actual.x === target.x && actual.y === target.y &&
        actual.width === target.width && actual.height === target.height)) return actual;
    const outer = new Int32Array(4);
    const getOuter = api.user.func('int __stdcall GetWindowRect(uintptr_t, void *)');
    if (!getOuter(hwnd, outer)) return actual;
    const move = api.user.func('int __stdcall SetWindowPos(uintptr_t, uintptr_t, int, int, int, int, uint32_t)');
    const SWP_NOZORDER = 0x04, SWP_NOACTIVATE = 0x10, SWP_NOSENDCHANGING = 0x400;
    move(hwnd, 0, outer[0] + target.x - actual.x, outer[1] + target.y - actual.y,
      outer[2] - outer[0] + target.width - actual.width, outer[3] - outer[1] + target.height - actual.height,
      SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOSENDCHANGING);
    return clientPixels(hwnd);
  } catch { return; }
}

// A one-off, read-only query for the selected game's executable. Never scan
// the process list. Normal install locations and manual selection still work
// when the client is closed or Windows denies access.
export function runningGamePath(version: OverlayVersion): string | null {
  if (!api) return null;
  try {
    const titles = version === 'poe2' ? ['Path of Exile 2', 'Path of Exile II'] : ['Path of Exile'];
    for (const title of titles) {
      const pid = processId(BigInt(api.find(GAME_CLASS, title)));
      if (!pid) continue;
      const kernel = api.koffi.load('kernel32.dll');
      const open = kernel.func('uintptr_t __stdcall OpenProcess(uint32_t, int, uint32_t)');
      const query = kernel.func('int __stdcall QueryFullProcessImageNameW(uintptr_t, uint32_t, void *, void *)');
      const close = kernel.func('int __stdcall CloseHandle(uintptr_t)');
      const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
      const game = open(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
      if (!game) continue;
      try {
        const size = Uint32Array.of(32768);
        const path = Buffer.alloc(size[0] * 2);
        if (query(game, 0, path, size)) return path.toString('utf16le', 0, size[0] * 2);
      } finally {
        close(game);
      }
    }
  } catch (error) {
    console.warn('[Leveling] Could not locate the running game', error);
  }
  return null;
}
