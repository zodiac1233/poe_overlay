import { keyStateDown } from '../ui/windowsOverlay.js';
import type { UiohookKeyboardEvent, UiohookMouseEvent } from 'uiohook-napi';

type Logger = (message: string, details?: unknown) => void;
type UiohookModule = typeof import('uiohook-napi');

type HoldDurations = {
    modifierDownDelay: number;
    keyHold: number;
    unwindDelay: number;
};

type TriggerCopyOptions = {
    focused?: () => boolean;
    /** Start waiting for the game's response while we finish releasing keys. */
    beforeKeyDown?: () => void;
    onCopySent?: () => void;
    logger?: Logger;
    hold?: Partial<HoldDurations>;
    onDebug?: (data: Record<string, unknown>) => void;
};

const DEFAULT_HOLD: HoldDurations = {
    modifierDownDelay: 18,
    keyHold: 36,
    unwindDelay: 20
};

let attemptedLoad = false;
let uiohookModule: UiohookModule | null = null;
let moduleLoadPromise: Promise<UiohookModule | null> | null = null;
let listenersAttached = false;
let hookStarted = false;
let overlayNeedsHook = false;
let activeCopies = 0;
let guideKeydown: ((event: UiohookKeyboardEvent) => void) | undefined;
let moduleLoadError: unknown = null;

const pressedPhysicalKeys = new Set<number>();

// Windows virtual-key codes for the copy chord.
const VK_CONTROL = 0x11;
const VK_C = 0x43;

// Windows can report the copy chord directly. Without that, the hook must run
// all the time to know which keys the player is holding. While it runs, every
// mouse move in the game is delivered to the main process.
function readsKeyState() {
    return keyStateDown(VK_CONTROL) !== undefined;
}

let keydownHandler: ((event: UiohookKeyboardEvent) => void) | null = null;
let keyupHandler: ((event: UiohookKeyboardEvent) => void) | null = null;
let mouseDownHandler: ((event: UiohookMouseEvent) => void) | null = null;

type MouseDownListener = (event: UiohookMouseEvent) => void;

const mouseDownListeners = new Set<MouseDownListener>();

function dispatchMouseDown(event: UiohookMouseEvent) {
    if (mouseDownListeners.size === 0) return;
    for (const listener of Array.from(mouseDownListeners)) {
        try {
            listener(event);
        } catch (err) {
            console.debug('[Hotkey] mouse-down listener threw', err);
        }
    }
}

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

async function loadModule(logger?: Logger): Promise<UiohookModule | null> {
    if (uiohookModule) return uiohookModule;
    if (attemptedLoad && moduleLoadError) {
        logger?.('[Hotkey] uIOhook previously failed to load', moduleLoadError);
        return null;
    }

    if (!moduleLoadPromise) {
        attemptedLoad = true;
        moduleLoadPromise = import('uiohook-napi')
            .then((mod) => {
                uiohookModule = mod;
                moduleLoadError = null;
                return mod;
            })
            .catch((err) => {
                moduleLoadError = err;
                logger?.('[Hotkey] Failed to import uiohook-napi', err);
                uiohookModule = null;
                return null;
            })
            .finally(() => {
                moduleLoadPromise = null;
            });
    }

    return moduleLoadPromise;
}

function ensureMouseDownListener(module: UiohookModule): void {
    if (mouseDownHandler || mouseDownListeners.size === 0) return;
    mouseDownHandler = (event: UiohookMouseEvent) => dispatchMouseDown(event);
    module.uIOhook.on('mousedown', mouseDownHandler);
}

function ensureListeners(module: UiohookModule): void {
    if (!listenersAttached) {
        keydownHandler = (event: UiohookKeyboardEvent) => {
            pressedPhysicalKeys.add(event.keycode);
            guideKeydown?.(event);
        };
        keyupHandler = (event: UiohookKeyboardEvent) => {
            pressedPhysicalKeys.delete(event.keycode);
        };

        module.uIOhook.on('keydown', keydownHandler);
        module.uIOhook.on('keyup', keyupHandler);
        listenersAttached = true;
    }

    ensureMouseDownListener(module);
}

async function ensureHookStarted(logger?: Logger): Promise<UiohookModule | null> {
    const module = await loadModule(logger);
    if (!module) return null;

    ensureListeners(module);

    if (!hookStarted) {
        try {
            module.uIOhook.start();
            hookStarted = true;
        } catch (err) {
            logger?.('[Hotkey] Failed to start uIOhook listener', err);
            return null;
        }
    }

    return module;
}

function modifierKeyCodes(module: UiohookModule) {
    const { UiohookKey } = module;
    const isMac = process.platform === 'darwin';

    const control = isMac ? UiohookKey.Meta : UiohookKey.Ctrl;
    const controlVariants = isMac
        ? [UiohookKey.Meta, UiohookKey.MetaRight ?? UiohookKey.Meta]
        : [UiohookKey.Ctrl, UiohookKey.CtrlRight ?? UiohookKey.Ctrl];

    return { control, controlVariants, c: UiohookKey.C };
}

export async function initializeUiohookTrigger(logger?: Logger): Promise<boolean> {
    if (readsKeyState()) return Boolean(await loadModule(logger));
    overlayNeedsHook = true;
    return Boolean(await ensureHookStarted(logger));
}

// The guide shares the existing listener. Reconfiguration replaces the callback
// synchronously even if the first native module import is still pending.
function releaseIdleHook() {
    if (!guideKeydown && !activeCopies && !overlayNeedsHook && !mouseDownListeners.size && hookStarted) {
        shutdownUiohookTrigger();
    }
}

export async function setGuideKeydown(handler?: (event: UiohookKeyboardEvent) => void): Promise<void> {
    guideKeydown = handler;
    if (handler && !await ensureHookStarted()) console.warn('[LevelingHotkeys] Unable to start keyboard hook');
    releaseIdleHook();
}

export function isUiohookActive(): boolean {
    return hookStarted;
}

export async function registerGlobalMouseDown(listener: MouseDownListener, logger?: Logger): Promise<() => void> {
    mouseDownListeners.add(listener);
    const module = await ensureHookStarted(logger);
    if (!module) {
        mouseDownListeners.delete(listener);
        return () => {};
    }

    ensureMouseDownListener(module);

    let disposed = false;
    return () => {
        if (disposed) return;
        disposed = true;
        mouseDownListeners.delete(listener);
        if (mouseDownListeners.size === 0 && mouseDownHandler && uiohookModule) {
            try {
                uiohookModule.uIOhook.removeListener('mousedown', mouseDownHandler);
            } catch (err) {
                logger?.('[Hotkey] Failed to detach mouse listener', err);
            }
            mouseDownHandler = null;
        }
        releaseIdleHook();
    };
}

export async function triggerCopyShortcut(options: TriggerCopyOptions = {}): Promise<boolean> {
    activeCopies++;
    try {
        return await sendCopy(options);
    } finally {
        activeCopies--;
        releaseIdleHook();
    }
}

async function sendCopy(options: TriggerCopyOptions): Promise<boolean> {
    const now = () => typeof performance !== 'undefined' ? performance.now() : Date.now();
    const startAt = now();
    const ms = (from: number) => Math.round((now() - from) * 10) / 10;
    // Sending keys doesn't need the hook. Start it only to learn key state.
    const keyState = readsKeyState();
    const loadStart = now();
    const module = keyState ? await loadModule(options.logger) : await ensureHookStarted(options.logger);
    const loadMs = ms(loadStart);
    if (!module) {
        options.onDebug?.({ ok: false, stage: 'load', keyState, loadMs, uiohookActive: hookStarted });
        return false;
    }

    const timings: HoldDurations = {
        modifierDownDelay: options.hold?.modifierDownDelay ?? DEFAULT_HOLD.modifierDownDelay,
        keyHold: options.hold?.keyHold ?? DEFAULT_HOLD.keyHold,
        unwindDelay: options.hold?.unwindDelay ?? DEFAULT_HOLD.unwindDelay
    };

    const { uIOhook } = module;
    const { control, controlVariants, c } = modifierKeyCodes(module);
    // PoE2 0.5 and PoE1 3.29 always copy advanced descriptions. Pressing
    // Alt first can move the inspection tooltip over the hovered item.
    let injectedControl = false;
    let ctrlAlreadyDown: boolean | undefined;
    let ctrlSleepMs = 0;
    let cResetMs = 0;
    let keyToggleDownMs = 0;
    let sentMs = 0;
    let cPhysicallyDown = false;
    const ensureControl = () => {
        const down = keyStateDown(VK_CONTROL) ?? controlVariants.some(code => pressedPhysicalKeys.has(code));
        if (ctrlAlreadyDown === undefined) ctrlAlreadyDown = down;
        if (injectedControl || down) return false;
        uIOhook.keyToggle(control, 'down');
        injectedControl = true;
        return true;
    };

    try {
        if (options.focused && !options.focused()) {
            options.onDebug?.({ ok: false, stage: 'unfocused-pre', keyState, loadMs, uiohookActive: hookStarted });
            return false;
        }
        if (ensureControl()) {
            const s = now();
            await sleep(timings.modifierDownDelay);
            ctrlSleepMs = ms(s);
        }

        cPhysicallyDown = (keyState ? keyStateDown(VK_C) : undefined) ?? pressedPhysicalKeys.has(c);
        if (cPhysicallyDown) {
            const s = now();
            uIOhook.keyToggle(c, 'up');
            await sleep(timings.modifierDownDelay);
            cResetMs = ms(s);
        }
        // A quick tap can release Ctrl while resetting C. Recheck just
        // before C without another await or a second copy attempt.
        if (options.focused && !options.focused()) {
            options.onDebug?.({ ok: false, stage: 'unfocused-before-c', keyState, loadMs, ctrlAlreadyDown, ctrlSleepMs, cPhysicallyDown, cResetMs, uiohookActive: hookStarted });
            return false;
        }
        ensureControl();
        options.beforeKeyDown?.();
        const kt = now();
        uIOhook.keyToggle(c, 'down');
        keyToggleDownMs = ms(kt);
        try {
            sentMs = ms(startAt);
            options.onCopySent?.();
            await sleep(cPhysicallyDown ? timings.modifierDownDelay : timings.keyHold);
        } finally {
            if (!cPhysicallyDown) uIOhook.keyToggle(c, 'up');
        }

        await sleep(timings.unwindDelay);

        options.onDebug?.({
            ok: true, keyState, loadMs, ctrlAlreadyDown, injectedControl, ctrlSleepMs,
            cPhysicallyDown, cResetMs, keyToggleDownMs, sentMs, totalMs: ms(startAt), uiohookActive: hookStarted
        });
        return true;
    } catch (err) {
        options.logger?.('[Hotkey] uIOhook trigger failed', err);
        options.onDebug?.({ ok: false, stage: 'error', error: String(err), keyState, loadMs, totalMs: ms(startAt), uiohookActive: hookStarted });
        return false;
    } finally {
        if (injectedControl) {
            try { uIOhook.keyToggle(control, 'up'); }
            catch (err) { options.logger?.('[Hotkey] Could not release copy modifier', err); }
        }
    }
}

export function shutdownUiohookTrigger(logger?: Logger): void {
    guideKeydown = undefined;
    overlayNeedsHook = false;
    if (!uiohookModule) return;

    if (listenersAttached) {
        if (keydownHandler) {
            uiohookModule.uIOhook.removeListener('keydown', keydownHandler);
            keydownHandler = null;
        }
        if (keyupHandler) {
            uiohookModule.uIOhook.removeListener('keyup', keyupHandler);
            keyupHandler = null;
        }
        listenersAttached = false;
    }

    if (mouseDownHandler) {
        try {
            uiohookModule.uIOhook.removeListener('mousedown', mouseDownHandler);
        } catch (err) {
            logger?.('[Hotkey] Failed to detach mouse listener during shutdown', err);
        }
        mouseDownHandler = null;
    }
    mouseDownListeners.clear();

    if (hookStarted) {
        try {
            uiohookModule.uIOhook.stop();
        } catch (err) {
            logger?.('[Hotkey] Failed to stop uIOhook listener', err);
        }
        hookStarted = false;
    }

    pressedPhysicalKeys.clear();
}
