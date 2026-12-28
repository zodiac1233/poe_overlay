import { app, dialog, BrowserWindow, globalShortcut, ipcMain, screen, session, Tray, clipboard, shell, net, protocol } from 'electron';
// Optional updater (will be active in packaged builds)
let autoUpdater: any = null;
try { autoUpdater = require('electron-updater').autoUpdater; } catch {}
import { clipboardSequence, disableWindowTransitions, foregroundGame, lastInputAgeMs, trackGameReturn, watchMouseDown, windowApiStatus, type GameWindow } from './ui/windowsOverlay.js';
import { initHotkeyDebug, logHotkeyEvent, msSince, nextHotkeySeq, nowMs, sampleLoopDelay, stopHotkeyDebug } from './hotkeys/hotkeyDebug.js';
import { ItemCapture } from './hotkeys/itemCapture.js';
import { PriceShortcut, bindingError, priceBinding } from './hotkeys/priceShortcut.js';
import type { PriceWindow } from './price/priceWindow.js';
import * as path from 'path';
import * as fs from 'fs';
import { UpdateChecks, normalizeVersionString, RELEASES_URL } from './services/releases.js';
export type { OverlayUpdateCheckResult } from './services/releases.js';
import { isDeepStrictEqual } from 'util';
// Heavy modules will be lazy-imported after splash is visible
import type { ItemParser } from './item-parser';
import type { ModifierDatabase } from './modifier-database';
import { priceTierReader } from './price/tierReader.js';
import { buildModPopoutHtml } from './popouts/modPopoutTemplate';
// Use explicit .js extension for NodeNext module resolution compatibility
import { buildSplashHtml } from './ui/splashTemplate.js';
import { showUpdateNotice } from './ui/updateNotice.js';
import { createTray } from './ui/trayService.js';
import { LiveCheckLog, pickHeaders, scrubText, testLogDir } from './live/liveCheckLog.js';
import { LiveFeature, type SharedRateGate } from './live/liveFeature.js';
import { POE2_TRADE_ORIGIN } from './live/liveTarget.js';
import { closeLiveTransport, liveRequestHeaders, liveResponseHeaders, readSessionCookie } from './live/liveTransport.js';
import { initializeUiohookTrigger, isUiohookActive, registerGlobalMouseDown, shutdownUiohookTrigger, triggerCopyShortcut } from './hotkeys/uiohook-trigger.js';
// NodeNext sometimes fails transiently on newly added files with explicit .js; use extensionless for TS while runtime still resolves .js after build
import { fitToWorkArea, popoutBounds, rememberWindowBounds } from './ui/windowBounds.js';
import { bringToFront, hasOpenOverlayDialog, showOverlayMessageBox, trackOverlayWindow } from './ui/windowZManager.js';
import { FloatingButton } from './ui/floatingButton';
import type { LevelingWindow } from './ui/levelingWindow';
import { HotkeyConfigurator } from './ui/hotkeyConfigurator';
import { MerchantHistoryStore } from './services/merchantHistoryStore.js';
import { SettingsService, type UserSettings } from './services/settingsService.js';
import { FeatureService } from './services/featureService.js';
import { FeatureLoader } from './features/featureLoader.js';
import type { FeatureConfig } from './features/featureTypes.js';
import { showFeatureSplash } from './ui/featureSplash.js';
import { showSettingsSplash, captureSettingsShortcut, syncSettingsHotkeys } from './ui/settingsSplash.js';
import { showOverlayVersionPrompt } from './ui/overlayVersionPrompt.js';
import { HistoryPrices } from './services/historyPrices.js';
import { readLocalRates } from './price/localRates.js';
import type { PriceQuery } from '../shared/historyPrices.js';
import { MerchantHistoryExportService } from './services/merchantHistoryExport.js';
import { MerchantHistoryCleanupService } from './services/merchantHistoryCleanup.js';
import { backupMerchantHistories } from './services/merchantHistoryBackup.js';
import { showRestartDialog, type RestartDialogOptions } from './ui/restartDialog.js';
import { showToast } from './utils/toastNotification.js';
import { registerDataIpc } from './ipc/dataHandlers.js';
import { registerHistoryPopoutIpc } from './ipc/historyPopoutHandlers.js';
import { PoeSessionHelper } from './network/poeSession.js';
import { ImageCacheService } from './services/imageCache.js';
import { createBundledImageResolver, resolveLocalImage, resolveByNameOrSlug, getImageIndexMeta } from './services/imageResolver.js';
import { rateLimiter } from './services/rateLimiter.js';
import { POE1_SOFTCORE_LEAGUE, resolvePoe1Preference } from '../shared/poe1Leagues.js';
import { POE2_SOFTCORE_LEAGUE, resolvePoe2Preference } from '../shared/poe2Leagues.js';
import { isOverlayVersion, type OverlayVersion } from '../types/overlayVersion.js';

const PRICE_PREWARM_GRACE_MS = 15_000;

const CATALOG_CATEGORIES = new Set([
    'Currency', 'Stackable_Currency', 'Essences', 'Catalysts', 'Augments', 'Liquid_Emotions',
    'Omens', 'Divination_Cards', 'Embers', 'Scarabs', 'Runegrafts', 'Fossils', 'Tattoos', 'Annoints', 'Horticrafting', 'Bestiary'
]);

type OverlaySnapshot =
    | { kind: 'item' | 'unique' | 'gems'; sourceText?: string | null; payload: { item: any; modifiers?: any[]; isUnique?: boolean } }
    | { kind: 'default'; sourceText?: string | null; payload?: Record<string, unknown> };

function getOverlayAppVersion(): string {
    try {
        const packagePath = path.join(__dirname, '../../package.json');
        if (fs.existsSync(packagePath)) {
            const packageJson = JSON.parse(fs.readFileSync(packagePath, 'utf-8'));
            if (packageJson?.version) return String(packageJson.version);
        }
    } catch {}
    try { return app.getVersion(); } catch { return '0.0.0'; }
}

// Chromium scales and fades translucent windows independently of Windows DWM.
// Disable Aura's visibility animation before creating any windows. Both show()
// and showInactive() can then present the existing frame at its actual size.
if (process.platform === 'win32') {
    app.commandLine.appendSwitch('wm-window-animations-disabled');
}

// Configure Electron userData and Chromium caches to a writable directory before app is ready
try {
    const userDataDir = path.join(app.getPath('appData'), 'XileHUD');
    try { if (!fs.existsSync(userDataDir)) fs.mkdirSync(userDataDir, { recursive: true }); } catch {}
    app.setPath('userData', userDataDir);
    const cacheDir = path.join(userDataDir, 'Cache');
    try { if (!fs.existsSync(cacheDir)) fs.mkdirSync(cacheDir, { recursive: true }); } catch {}
    app.setPath('cache', cacheDir);
    // Ensure Chromium points at our cache dir and avoids shader disk cache issues
    app.commandLine.appendSwitch('disk-cache-dir', cacheDir);
    app.commandLine.appendSwitch('media-cache-dir', cacheDir);
    app.commandLine.appendSwitch('shader-disk-cache-size', '0');
    app.commandLine.appendSwitch('disable-gpu-shader-disk-cache');
} catch {}

// Early minimal splash: show as soon as 'ready' fires so users get instant feedback even if
// Windows Defender / extraction delays block JS event loop for a while after.
// Launch arguments belong to this update only. Never change normal startup preferences.
const justUpdated = process.argv.includes('--updated');
const resumeInTray = process.argv.includes('--xilehud-update-tray');
let earlySplash: BrowserWindow | null = null;
app.once('ready', () => {
    try {
        if (resumeInTray || earlySplash) return;
        const { width, height } = screen.getPrimaryDisplay().workAreaSize;
        earlySplash = new BrowserWindow({
            width: 360,
            height: 200,
            x: Math.round(width/2 - 180),
            y: Math.round(height/2 - 100),
            frame: false,
            transparent: true,
            resizable: false,
            alwaysOnTop: true,
            skipTaskbar: true,
            show: true,
            webPreferences: { nodeIntegration: false, contextIsolation: true }
        });
        const minimalHtml = `<!DOCTYPE html><html><head><meta charset='utf-8'/><style>body{margin:0;font-family:Segoe UI,Roboto,Arial,sans-serif;background:rgba(10,12,18,.9);color:#ddd;display:flex;flex-direction:column;align-items:center;justify-content:center;height:100%;overflow:hidden;}h1{font-size:15px;margin:0 0 10px;color:#ffcc66;letter-spacing:.5px;text-shadow:0 0 4px #000}#msg{font-size:12px;opacity:.9;animation:pulse 2.6s ease-in-out infinite}@keyframes pulse{0%{opacity:.55}50%{opacity:1}100%{opacity:.55}}</style></head><body><h1>XileHUD Overlay</h1><div id="msg">Starting...</div></body></html>`;
        earlySplash.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(minimalHtml));
    } catch {}
});

class OverlayApp {
    private mainWindow: BrowserWindow | null = null;
    private overlayWindow: BrowserWindow | null = null;
    private splashWindow: BrowserWindow | null = null;
    private pendingSplashMessage?: string;
    private itemParser!: ItemParser;
    private modifierDatabase: ModifierDatabase | null = null;
    private poeAccountName: string | null = null;
    private historyWindow: BrowserWindow | null = null;
    private isOverlayVisible = false;
    private startupWindowChosen = false;
    private tray: Tray | null = null;
    private pinned = true; // Default to pinned
    private overlayLoaded = false;
    private readonly pendingOverlayMessages = new Map<string, any[]>();
    private dataDirCache: Partial<Record<OverlayVersion, string>> = {};
    private imageCache = new ImageCacheService();
    private readonly bundledImageUrl = createBundledImageResolver(
        () => this.getDataDir(), () => this.overlayVersion
    );
    private poeSession = new PoeSessionHelper(
        () => this.poeAccountName,
        (n) => { this.poeAccountName = n; },
        () => this.overlayVersion,
        () => this.overlayWindow
    );
    private activeCapture?: ItemCapture;
    private priceWindow?: PriceWindow;
    private priceGate?: SharedRateGate;
    /** A Live cooldown from before Price Check's market was loaded. */
    private tradeBlockedUntil = 0;
    private tierReader?: (category: string) => Promise<import('./modifier-database.js').ModifierData[]>;
    private historyPrices?: HistoryPrices;
    private priceReady = false;
    private quitting = false;
    private returningToGame = false;
    private priceShortcut = new PriceShortcut(globalShortcut, () => !!this.priceWindow?.focused, () => void this.handleItemHotkey('price'));
    private modPopoutWindows: Set<BrowserWindow> = new Set();
    private historyPopoutWindow: BrowserWindow | null = null;
    private lastProcessedItemText: string = ''; // track last processed item to avoid duplicate handling
    private lastOverlaySnapshot: OverlaySnapshot | null = null;
    private merchantHistoryLeague: string = ''; // Will be set during initialization based on version
    private merchantHistoryLeagueSource: 'auto' | 'manual' = 'auto';
    private floatingButton: FloatingButton | null = null;
    private levelingWindow: LevelingWindow | null = null;
    private settingsService: SettingsService | null = null;
    private live?: LiveFeature;
    private featureService: FeatureService | null = null;
    private hotkeyConfigurator: HotkeyConfigurator | null = null;
    private currentRegisteredHotkey: string | null = null; // Track currently registered hotkey to avoid re-registration
    private clickOutsideCheckInterval: NodeJS.Timeout | null = null; // Polling interval for click-outside detection
    private updateDownloaded?: string;
    private readonly updates = new UpdateChecks(getOverlayAppVersion(), app.isPackaged ? autoUpdater : null,
        () => this.updateDownloaded);
    private endGameReturn?: (restore: boolean) => void;
    private updateNotice?: BrowserWindow;
    private indicatorRevision = 0;
    private indicatorReady?: Promise<void>;
    private targetIndicatorWindow: BrowserWindow | null = null;
    private markerShown = false;
    private mouseHook?: Promise<() => void>;
    private mouseHookKind: 'none' | 'keystate' | 'uiohook' = 'none';
    private lastHotkeySeq = 0;
    private lastHotkeyAt = 0;
    private readonly hotkeyTrace = {
        nextSeq: nextHotkeySeq,
        now: nowMs,
        msSince,
        sampleLoop: sampleLoopDelay,
        inputAge: lastInputAgeMs,
        uiohookActive: isUiohookActive,
        log: logHotkeyEvent
    };
    private overlayVersion: OverlayVersion = 'poe2';
    private levelingOnlyMode = false;
    private readonly handleGlobalMouseDown = () => {
        logHotkeyEvent('mouse-down', {
            seq: this.lastHotkeySeq,
            afterMs: this.lastHotkeyAt ? msSince(this.lastHotkeyAt) : undefined,
            markerShown: this.markerShown,
            overlayVisible: this.isOverlayVisible,
            hookKind: this.mouseHookKind
        });
        this.hideTargetIndicator('mouse-down');
        // A passive lookup leaves focus in the game, so there's no blur event
        // when the user clicks outside. Ignore clicks on our own windows.
        if (this.pinned || !this.isOverlayVisible || this.activeCapture || hasOpenOverlayDialog()) return;
        const { x, y } = screen.getCursorScreenPoint();
        const inside = BrowserWindow.getAllWindows().some(win => {
            if (win.isDestroyed() || !win.isVisible() || win === this.targetIndicatorWindow || win === this.updateNotice) return false;
            const b = win.getBounds();
            return x >= b.x && x < b.x + b.width && y >= b.y && y < b.y + b.height;
        });
        if (!inside) this.hideOverlay(false);
    };

    // Clicks only matter while the marker is on screen or an unpinned overlay
    // should close when the player clicks into the game. On Windows, use a
    // lightweight GetAsyncKeyState watcher instead of starting/stopping uIOhook
    // on every hotkey press (which stalls the main thread and delays the ring).
    private syncMouseHook(): 'existing' | 'keystate' | 'uiohook' | 'none' {
        const wanted = !this.levelingOnlyMode && !this.quitting &&
            (this.markerShown || (this.isOverlayVisible && !this.pinned));
        if (wanted && !this.mouseHook) {
            const stopKeyWatch = watchMouseDown(() => this.handleGlobalMouseDown());
            if (stopKeyWatch) {
                this.mouseHookKind = 'keystate';
                this.mouseHook = Promise.resolve(stopKeyWatch);
                return 'keystate';
            } else {
                this.mouseHookKind = 'uiohook';
                this.mouseHook = registerGlobalMouseDown(() => this.handleGlobalMouseDown(), message => console.debug(message))
                    .catch(err => {
                        console.warn('[Overlay] Failed to attach uIOhook mouse listener', err);
                        return () => {};
                    });
                return 'uiohook';
            }
        } else if (!wanted && this.mouseHook) {
            const pending = this.mouseHook;
            this.mouseHook = undefined;
            this.mouseHookKind = 'none';
            void pending.then(dispose => dispose());
            return 'none';
        }
        return this.mouseHook ? 'existing' : 'none';
    }

    /**
     * Get version-specific league setting key
     */
    private getLeagueSettingKey(): 'merchantHistoryLeaguePoe1' | 'merchantHistoryLeaguePoe2' {
        return this.overlayVersion === 'poe1' ? 'merchantHistoryLeaguePoe1' : 'merchantHistoryLeaguePoe2';
    }
    
    /**
     * Get version-specific league source setting key
     */
    private getLeagueSourceSettingKey(): 'merchantHistoryLeagueSourcePoe1' | 'merchantHistoryLeagueSourcePoe2' {
        return this.overlayVersion === 'poe1' ? 'merchantHistoryLeagueSourcePoe1' : 'merchantHistoryLeagueSourcePoe2';
    }

    private getDefaultLeague(): string {
        return this.overlayVersion === 'poe1' ? POE1_SOFTCORE_LEAGUE : POE2_SOFTCORE_LEAGUE;
    }

    constructor() {
        // On a fresh profile, each setup prompt briefly owns the last window.
        // During that handoff only an explicit quit should end the application.
        let starting = true;
        app.on('window-all-closed', () => {
            if (!starting && !(this.levelingOnlyMode && this.tray)) app.quit();
        });
        app.whenReady().then(async () => {
            protocol.handle('local-image', async (request) => {
                try {
                    const url = this.bundledImageUrl(decodeURIComponent(new URL(request.url).pathname));
                    if (url) return await net.fetch(url);
                } catch (error) {
                    console.warn('[local-image] Could not load image', error);
                }
                return new Response('Not found', { status: 404 });
            });

            // Set app user model ID for Windows tray balloons
            try {
                if (process.platform === 'win32') {
                    app.setAppUserModelId('com.xilehud.overlay');
                }
            } catch {}

            // Register default-session header hooks once up front so live
            // searches and PoE CDN headers work even in leveling-only mode.
            session.defaultSession.webRequest.onBeforeSendHeaders((details, cb) => {
                const liveHeaders = liveRequestHeaders(details);
                if (liveHeaders) { cb({ cancel: false, requestHeaders: liveHeaders }); return; }
                if (/web\.poecdn\.com|cdn\.poecdn\.net/i.test(details.url)) {
                    const headers = { ...details.requestHeaders };
                    if (!headers['User-Agent']) headers['User-Agent'] = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) XileHUD/1.0 Chrome/118.0.0.0 Safari/537.36';
                    headers['Accept'] = headers['Accept'] || 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8';
                    cb({ cancel: false, requestHeaders: headers });
                    return;
                }
                cb({ cancel: false, requestHeaders: details.requestHeaders });
            });
            session.defaultSession.webRequest.onHeadersReceived({ urls: [
                'wss://www.pathofexile.com/*', 'wss://pathofexile.com/*',
                'wss://pathofexile2.com/*', 'wss://www.pathofexile2.com/*', 'wss://*.pathofexile2.com/*'
            ] }, (details, cb) => {
                const wait = liveResponseHeaders(details);
                if (wait > 0) this.live?.blockStartsFor(wait);
                cb({});
            });
            
            this.showSplash('Initializing application...');
            
            // Initialize settings first
            this.updateSplash('Loading settings');
            this.settingsService = new SettingsService(this.getUserConfigDir());
            this.settingsService.watchPersistence(warning => {
                if (!warning) return;
                void dialog.showMessageBox({ type: 'warning', title: 'XileHUD settings',
                    message: 'XileHUD could not save your settings', detail: warning, buttons: ['OK'] })
                    .catch(error => console.error('[Settings] Could not show warning', error));
            });
            this.featureService = new FeatureService(this.settingsService, () => this.overlayVersion);

            // Initialize rate limiter persistence
            rateLimiter.setSaveCallback((rules, state, until) => {
                try {
                    if (!this.settingsService) return;
                    this.settingsService.setMany({
                        rateLimitRules: rules, rateLimitState: state, rateLimitTimestamp: Date.now(), rateLimitUntil: until
                    });
                } catch (err) {
                    console.warn('[RateLimiter] Failed to save to settings:', err);
                }
            });

            // Load saved rate limit state if available
            const savedRules = this.settingsService.get('rateLimitRules');
            const savedState = this.settingsService.get('rateLimitState');
            const savedTimestamp = this.settingsService.get('rateLimitTimestamp');
            if (savedTimestamp && Number.isFinite(savedTimestamp)) {
                rateLimiter.loadFromStorage(savedRules || '', savedState || '', savedTimestamp,
                    this.settingsService.get('rateLimitUntil'));
            }

            let overlayVersionSetting = this.settingsService.get('overlayVersion');
            if (!isOverlayVersion(overlayVersionSetting)) {
                this.updateSplash('Awaiting overlay version selection...');
                this.closeSplash();
                const selected = await showOverlayVersionPrompt();
                overlayVersionSetting = selected;
                try {
                    this.settingsService.set('overlayVersion', selected);
                } catch (err) {
                    console.warn('[Init] Failed to persist overlay version selection:', err);
                }
                this.showSplash('Initializing application...');
                this.updateSplash('Loading settings');
            }
            const resolvedOverlayVersion: OverlayVersion = isOverlayVersion(overlayVersionSetting) ? overlayVersionSetting : 'poe2';
            this.overlayVersion = resolvedOverlayVersion;
            console.log('[Init] Overlay version set to', this.overlayVersion);

            this.migrateLegacyFeatureSplashFlag();

            this.migrateLevelingOverlayDefault();

            this.migrateClipboardDelaySetting();

            this.initializeFontSize();

            try {
                // Migrate legacy settings to version-specific ones
                await this.migrateMerchantHistorySettings();
                
                // Load version-specific league settings
                const leagueKey = this.getLeagueSettingKey();
                const sourceKey = this.getLeagueSourceSettingKey();
                const storedLeagueRaw = this.settingsService.get(leagueKey);
                const storedSource = this.settingsService.get(sourceKey);
                const trimmedLeague = typeof storedLeagueRaw === 'string' ? storedLeagueRaw.trim() : '';
                const hasManualPreference = storedSource === 'manual' && trimmedLeague.length > 0;

                const defaultLeague = this.getDefaultLeague();
                const resolved = this.overlayVersion === 'poe1'
                    ? resolvePoe1Preference(trimmedLeague)
                    : resolvePoe2Preference(trimmedLeague);

                if (hasManualPreference && resolved) {
                    if (resolved !== trimmedLeague) {
                        try { this.settingsService.set(leagueKey, resolved); } catch {}
                    }
                    this.merchantHistoryLeague = resolved;
                    this.merchantHistoryLeagueSource = 'manual';
                } else {
                    // Use default league for this version
                    this.merchantHistoryLeague = defaultLeague;
                    this.merchantHistoryLeagueSource = 'auto';
                    // Clear invalid stored preference
                    if (trimmedLeague && !resolved) {
                        console.log(`[Init] Cleared invalid league "${trimmedLeague}" for ${this.overlayVersion}, using default: ${defaultLeague}`);
                        try {
                            this.settingsService.clear(leagueKey);
                            this.settingsService.clear(sourceKey);
                        } catch {}
                    }
                }
            } catch {}
            
            // Run one-time legacy merchant history migration
            try {
                this.updateSplash('Checking merchant history migration...');
                await this.migrateLegacyMerchantHistory();
            } catch (err) {
                console.warn('[Init] Merchant history migration failed:', err);
            }
            
            // Backup merchant history files on startup
            try {
                this.updateSplash('Backing up merchant history...');
                const configDir = this.getUserConfigDir();
                const backupResult = await backupMerchantHistories(configDir, 10);
                if (backupResult.backedUpFiles.length > 0) {
                    console.log(`[Init] Backed up ${backupResult.backedUpFiles.length} merchant history file(s)`);
                    if (backupResult.cleanedOldBackups > 0) {
                        console.log(`[Init] Cleaned ${backupResult.cleanedOldBackups} old backup(s)`);
                    }
                }
                if (backupResult.errors.length > 0) {
                    console.warn('[Init] Backup errors:', backupResult.errors);
                }
            } catch (err) {
                console.warn('[Init] Merchant history backup failed:', err);
            }
            
            if (this.overlayVersion === 'poe1') {
                this.markFeatureSplashSeen('poe1');
                this.updateSplash('PoE1 mode detected');
            } else {
                let hasSeenSplash = this.hasSeenFeatureSplash('poe2');

                if (!hasSeenSplash) {
                    const existingFeatureConfig = this.settingsService.get('enabledFeatures');
                    if (existingFeatureConfig && typeof existingFeatureConfig === 'object') {
                        console.log('[Init] Feature config already present – skipping splash');
                        hasSeenSplash = true;
                        this.markFeatureSplashSeen('poe2');
                    }
                }

                if (!hasSeenSplash) {
                    this.updateSplash('Awaiting feature selection...');
                    this.closeSplash();
                    await this.showFeatureSelection();
                    this.markFeatureSplashSeen('poe2');
                    this.showSplash('Loading enabled features...');
                }
            }
            
            // First-run feature selection can change which window the shortcut opens.
            this.levelingOnlyMode = this.computeLevelingOnlyMode();

            // Lazy load heavy modules after splash is visible
            const [ { ModifierDatabase }, { ItemParser } ] = await Promise.all([
                import('./modifier-database.js'),
                import('./item-parser.js')
            ]);

            this.updateSplash('Resolving data path');
            const initialDataPath = this.getDataDir();

            if (this.overlayVersion === 'poe1') {
                const modifiersPath = this.getModifiersDir();
                this.modifierDatabase = new ModifierDatabase(modifiersPath, false, 'poe1');

                if (this.levelingOnlyMode) {
                    this.updateSplash('PoE1 leveling overlay mode - skipping modifier catalogs');
                } else {
                    this.updateSplash('PoE1 mode: loading PoE1 data');
                    await this.modifierDatabase.loadAsync((msg) => this.updateSplash(msg));
                }
            } else {
                this.updateSplash('Loading enabled features');
                const featureLoader = new FeatureLoader(
                    this.featureService,
                    initialDataPath,
                    (msg) => this.updateSplash(msg),
                    this.overlayVersion as 'poe1' | 'poe2'
                );

                const { modifierDatabase } = await featureLoader.loadAll();
                this.modifierDatabase = modifierDatabase;
            }

            if (this.modifierDatabase && !this.levelingOnlyMode) {
                this.updateSplash('Modifiers loaded');
                try {
                    const cats = await this.modifierDatabase.getAllCategories();
                    this.overlayWindow?.webContents.send('modifiers-loaded', cats);
                } catch {}
            }

            this.itemParser = new ItemParser(this.overlayVersion as 'poe1' | 'poe2');

            if (this.levelingOnlyMode) {
                this.updateSplash('Leveling overlay mode - skipping capture services');
            } else {
                this.updateSplash('Starting parsers');

                const hookLogger = (message: string, details?: unknown) => {
                    if (details) {
                        console.debug(message, details);
                    } else {
                        console.debug(message);
                    }
                };
                const hookReady = await initializeUiohookTrigger(hookLogger);
                if (!hookReady) {
                    console.warn('[Overlay] uIOhook trigger unavailable; global mouse-down listener disabled');
                }
            }

            if (!this.levelingOnlyMode) {
                this.updateSplash('Creating overlay window');
                this.createOverlayWindow();

                this.floatingButton = new FloatingButton({
                    settingsService: this.settingsService
                });
            } else {
                this.updateSplash('Leveling overlay mode - skipping main overlay window');
                this.floatingButton = null;
            }

            // Don't create leveling window here - create it lazily when user requests it
            // Exception: In leveling-only mode, we'll create and show it at the end of initialization
            console.log(`[Main] Leveling window will be created on-demand for ${this.overlayVersion.toUpperCase()}`);

            this.updateSplash('Creating tray');
            this.priceShortcut.onGameActive = active => this.prepareItemWindows(active);
            app.once('before-quit', () => {
                this.quitting = true;
                this.priceShortcut.dispose();
                this.priceWindow?.shutdown();
            });
            this.syncPriceShortcut(false);
            this.createAppTray();
            this.updateSplash('Registering shortcuts');
            this.registerShortcuts();
            if (testLogDir()) initHotkeyDebug({
                version: app.getVersion(),
                platform: process.platform,
                winApi: windowApiStatus(),
                craftHotkey: this.getHotkeyKey(),
                priceHotkey: this.getPriceHotkey(),
                clipboardDelay: this.settingsService.get('clipboardDelay') ?? null,
                overlayVersion: this.overlayVersion,
                levelingOnlyMode: this.levelingOnlyMode,
                uiohookActive: isUiohookActive(),
                priceEnabledInGame: this.priceShortcut.enabledInGame
            });
            this.updateSplash('Setting up services');
            this.setupIPC();
            this.imageCache.init();

            // Auto-update configuration
            try {
                if (autoUpdater) {
                    // Check user's auto-update preference from either PoE1 or PoE2 leveling settings
                    let autoUpdateEnabled = true; // Default to enabled
                    try {
                        const poe1Settings = this.settingsService.get('levelingWindowPoe1') || {};
                        const poe2Settings = this.settingsService.get('levelingWindowPoe2') || {};
                        // Use whichever setting is defined, prioritizing current overlay version
                        if (this.overlayVersion === 'poe1') {
                            autoUpdateEnabled = poe1Settings.autoUpdate ?? poe2Settings.autoUpdate ?? true;
                        } else {
                            autoUpdateEnabled = poe2Settings.autoUpdate ?? poe1Settings.autoUpdate ?? true;
                        }
                    } catch {}
                    
                    console.log('[AutoUpdater] Auto-update setting:', autoUpdateEnabled ? 'ENABLED' : 'DISABLED');
                    
                    // Configure updater
                    autoUpdater.autoDownload = autoUpdateEnabled; // Only auto-download if user enabled it
                    try { (autoUpdater as any).allowPrerelease = false; } catch {}
                    autoUpdater.autoInstallOnAppQuit = true;
                    autoUpdater.logger = console;
                    autoUpdater.on('checking-for-update', () => {
                        console.log('[AutoUpdater] Checking for updates...');
                    });
                    
                    autoUpdater.on('update-available', (info: any) => {
                        console.log('[AutoUpdater] Update available:', info.version);
                        
                        if (!autoUpdateEnabled) {
                            // User disabled auto-update, show notification instead
                            console.log('[AutoUpdater] Auto-update disabled - notifying user to download manually');
                            try {
                                this.tray?.displayBalloon?.({
                                    title: 'XileHUD Update Available',
                                    content: `Version ${info.version} is available!\n\nAuto-update is disabled. Click here to open GitHub Releases, or enable auto-update in settings.`
                                });
                                
                                // Set up one-time click handler to open GitHub releases
                                const balloonClickHandler = () => {
                                    shell.openExternal(RELEASES_URL).catch(err =>
                                        console.error('[AutoUpdater] Failed to open releases page:', err)
                                    );
                                    this.tray?.off('balloon-click', balloonClickHandler);
                                };
                                this.tray?.once('balloon-click', balloonClickHandler);
                            } catch {}
                            
                            // Send notification to windows
                            try {
                                const updateNotification = {
                                    available: true,
                                    version: info.version,
                                    autoUpdateDisabled: true,
                                    message: `Update ${info.version} available - Auto-update disabled`
                                };
                                this.overlayWindow?.webContents.send('auto-update-manual-required', updateNotification);
                                if (this.levelingWindow) {
                                    const levelingWin = (this.levelingWindow as any).window;
                                    if (levelingWin && !levelingWin.isDestroyed()) {
                                        levelingWin.webContents.send('auto-update-manual-required', updateNotification);
                                    }
                                }
                            } catch {}
                            return;
                        }
                        
                        // Send notification to overlay and leveling windows
                        try {
                            const updateAvailableInfo = {
                                available: true,
                                version: info.version,
                                message: `v${normalizeVersionString(info.version) ?? info.version}`
                            };
                            this.overlayWindow?.webContents.send('auto-update-downloading', updateAvailableInfo);
                            if (this.levelingWindow) {
                                const levelingWin = (this.levelingWindow as any).window;
                                if (levelingWin && !levelingWin.isDestroyed()) {
                                    levelingWin.webContents.send('auto-update-downloading', updateAvailableInfo);
                                }
                            }
                        } catch {}
                    });
                    
                    autoUpdater.on('update-not-available', () => {
                        console.log('[AutoUpdater] No updates available');
                    });
                    
                    autoUpdater.on('download-progress', (progress: any) => {
                        const percent = Math.round(progress.percent);
                        console.log(`[AutoUpdater] Download progress: ${percent}%`);
                        // Send progress to overlay and leveling windows
                        try {
                            const progressInfo = {
                                percent: percent,
                                message: `Downloading update: ${percent}%`
                            };
                            this.overlayWindow?.webContents.send('auto-update-progress', progressInfo);
                            if (this.levelingWindow) {
                                const levelingWin = (this.levelingWindow as any).window;
                                if (levelingWin && !levelingWin.isDestroyed()) {
                                    levelingWin.webContents.send('auto-update-progress', progressInfo);
                                }
                            }
                        } catch {}
                    });
                    
                    autoUpdater.on('update-downloaded', (info: any) => {
                        this.updateDownloaded = normalizeVersionString(info.version) ?? undefined;
                        console.log('[AutoUpdater] Update downloaded, will install on quit');
                        try { 
                            this.tray?.displayBalloon?.({ 
                                title: 'XileHUD Update Ready', 
                                content: 'Version ' + info.version + ' will install when you quit XileHUD.\n\nYour settings and history will be preserved.'
                            }); 
                        } catch {}
                        
                        // Send update notification to all windows
                        try {
                            const updateInfo = {
                                available: true,
                                version: info.version,
                                message: `Update downloaded! Version ${info.version} will install when you close XileHUD.`
                            };
                            
                            // Send to overlay window
                            this.overlayWindow?.webContents.send('auto-update-ready', updateInfo);
                            
                            // Send to leveling window
                            if (this.levelingWindow) {
                                const levelingWin = (this.levelingWindow as any).window;
                                if (levelingWin && !levelingWin.isDestroyed()) {
                                    levelingWin.webContents.send('auto-update-ready', updateInfo);
                                }
                            }
                            
                            // Send to all other windows (including settings)
                            BrowserWindow.getAllWindows().forEach(win => {
                                if (!win.isDestroyed()) {
                                    try {
                                        win.webContents.send('settings-update-downloaded', info);
                                    } catch {}
                                }
                            });
                        } catch (err) {
                            console.error('[AutoUpdater] Failed to send update notification:', err);
                        }
                    });
                    
                    autoUpdater.on('error', (err: any) => {
                        console.error('[AutoUpdater] Error:', err);
                    });
                    
                    if (app.isPackaged) void this.updates.check();
                }
            } catch (e) {
                console.error('[AutoUpdater] Setup failed:', e);
            }

            // Auto clean on quit
            app.on('will-quit', () => {
                this.quitting = true;
                this.activeCapture?.abort();
                this.priceShortcut.dispose();
                this.priceWindow?.shutdown();
                this.live?.shutdown();
                closeLiveTransport();
                try { globalShortcut.unregisterAll(); } catch {}
                this.syncMouseHook();
                try { shutdownUiohookTrigger((message, details) => {
                    if (details) {
                        console.debug(message, details);
                    } else {
                        console.debug(message);
                    }
                }); } catch {}
                stopHotkeyDebug();
            });

            const floatingButtonSettings = this.settingsService.get('floatingButton');
            if (floatingButtonSettings?.enabled) {
                this.floatingButton?.show();
            }

            // The renderer signals after installing its controls and applying feature settings.
            // Keep the previous deadline as a fallback if that signal never arrives.
            const readyEvents = this.overlayWindow?.webContents.ipc;
            let fallback: NodeJS.Timeout | undefined;
            const finishStartup = () => {
                clearTimeout(fallback);
                readyEvents?.removeListener('overlay-ready', finishStartup);
                const focused = BrowserWindow.getFocusedWindow();
                // A shortcut or tray action during startup may already have chosen a window.
                if (!(resumeInTray && this.tray) && !this.startupWindowChosen && !this.activeCapture && !this.levelingWindow && (!focused || focused === this.splashWindow)) {
                    if (this.levelingOnlyMode) {
                        this.ensureLevelingWindow().show();
                    } else {
                        this.showDefaultOverlay({ focus: true });
                    }
                }
                starting = false;
                this.closeSplash();
                if (resumeInTray && this.levelingOnlyMode) this.ensureLevelingWindow();
                this.registerSavedGuideHotkeys();
                if (justUpdated) {
                    try {
                        const inTray = resumeInTray && !!this.tray && !this.startupWindowChosen;
                        this.updateNotice = showUpdateNotice(getOverlayAppVersion(), inTray);
                        this.updateNotice.once('closed', () => { this.updateNotice = undefined; });
                    } catch (error) {
                        console.warn('[AutoUpdater] Could not show update notification', error);
                    }
                }
            };
            if (readyEvents && !this.overlayLoaded) {
                readyEvents.once('overlay-ready', finishStartup);
                fallback = setTimeout(finishStartup, 3000);
            } else {
                finishStartup();
            }
        }).catch(error => {
            console.error('[Startup] Initialization failed', error);
            dialog.showErrorBox('XileHUD could not start', 'Please restart XileHUD. If the problem continues, run full Setup to repair the installation.');
            app.quit();
        });
    }

    private showSplash(initial: string) {
        if (resumeInTray) return;
        try {
            if (this.splashWindow && !this.splashWindow.isDestroyed()) {
                this.updateSplash(initial);
                return;
            }
            // Reuse earlySplash if available
            if (earlySplash && !earlySplash.isDestroyed()) {
                this.splashWindow = earlySplash;
                earlySplash = null; // transfer ownership
                const isFirstLaunch = !fs.existsSync(this.getUserConfigDir());
                const html = buildSplashHtml(initial, isFirstLaunch);
                this.splashWindow.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
                return;
            }
            const { width, height } = screen.getPrimaryDisplay().workAreaSize;
            this.splashWindow = new BrowserWindow({
                width: 380,
                height: 220,
                x: Math.round(width/2 - 190),
                y: Math.round(height/2 - 110),
                frame: false,
                transparent: true,
                resizable: false,
                alwaysOnTop: true,
                skipTaskbar: true,
                show: true,
                webPreferences: { nodeIntegration: false, contextIsolation: true }
            });
            const isFirstLaunch = !fs.existsSync(this.getUserConfigDir());
            const html = buildSplashHtml(initial, isFirstLaunch);
            this.splashWindow.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
        } catch (e) { console.warn('splash create failed', e); }
    }

    private updateSplash(msg: string) {
        const win = this.splashWindow;
        if (!win || win.isDestroyed()) return;
        const contents = win.webContents;
        // Several steps can finish before the splash paints. Queue one
        // load listener and display the most recent status.
        if (!contents.getURL() || contents.isLoadingMainFrame()) {
            if (this.pendingSplashMessage === undefined) {
                contents.once('did-stop-loading', () => {
                    if (this.splashWindow === win && this.pendingSplashMessage !== undefined) {
                        const latest = this.pendingSplashMessage;
                        this.pendingSplashMessage = undefined;
                        this.updateSplash(latest);
                    }
                });
            }
            this.pendingSplashMessage = msg;
            return;
        }
        this.pendingSplashMessage = undefined;
        try {
            contents.executeJavaScript(`(function(){
                const st=document.getElementById('st'); 
                if(st) st.textContent=${JSON.stringify(msg)}; 
                const note=document.getElementById('note');
                if(note) note.style.opacity='0';
            })();`).catch(()=>{});
        } catch {}
    }

    private closeSplash() {
        this.pendingSplashMessage = undefined;
        const splash = this.splashWindow;
        this.splashWindow = null;
        if (!splash || splash.isDestroyed()) return;
        splash.hide();
        // Give a first-launch prompt a chance to create its window before closing the last one.
        setImmediate(() => { if (!splash.isDestroyed()) splash.close(); });
    }

    private validateDataDirCandidate(candidate: string | null | undefined, version: OverlayVersion): { valid: boolean; reason?: string } {
        if (typeof candidate !== 'string' || candidate.trim().length === 0) {
            return { valid: false, reason: 'invalid_path' };
        }
        try {
            const normalized = path.resolve(candidate);
            if (!fs.existsSync(normalized)) {
                return { valid: false, reason: 'missing' };
            }

            if (version === 'poe1') {
                const itemsDir = path.join(normalized, 'items');
                if (!fs.existsSync(itemsDir)) {
                    return { valid: false, reason: 'poe1_missing_items_dir' };
                }
                const expectedSubdirs = ['currency', 'essences', 'fossils', 'embers', 'scarabs', 'runegrafts'];
                const hasExpected = expectedSubdirs.some((dir) => fs.existsSync(path.join(itemsDir, dir)));
                if (!hasExpected) {
                    return { valid: false, reason: 'poe1_missing_expected_categories' };
                }
            } else {
                // PoE2: require presence of core modifier files to differentiate from leveling payloads
                try {
                    const files = fs.readdirSync(normalized);
                    const jsonFiles = files.map(file => file.replace(/\.br$/, ''))
                        .filter(file => file.toLowerCase().endsWith('.json'));
                    if (jsonFiles.length === 0) {
                        return { valid: false, reason: 'poe2_missing_json_files' };
                    }

                    const coreFiles = new Set(['uniques.json', 'liquid_emotions.json', 'essences.json', 'augments.json']);
                    const hasCoreFile = jsonFiles.some(f => coreFiles.has(f.toLowerCase()));
                    if (!hasCoreFile && jsonFiles.length < 10) {
                        return { valid: false, reason: 'poe2_missing_core_files' };
                    }
                } catch {
                    return { valid: false, reason: 'poe2_read_error' };
                }
            }

            return { valid: true };
        } catch (error) {
            console.warn('[DataPath] validation error for', candidate, error);
            return { valid: false, reason: 'validation_error' };
        }
    }

    private resolveInitialDataPath(): string {
        const version: OverlayVersion = this.overlayVersion === 'poe1' ? 'poe1' : 'poe2';

        try {
            // 1) Environment override (version specific first, then generic)
            const specificEnvKey = version === 'poe1' ? 'XILEHUD_POE1_DATA_DIR' : 'XILEHUD_POE2_DATA_DIR';
            const specificEnv = process.env[specificEnvKey];
            const specificValidation = this.validateDataDirCandidate(specificEnv, version);
            if (specificValidation.valid && specificEnv) {
                return path.resolve(specificEnv);
            }

            const genericEnv = process.env.XILEHUD_DATA_DIR;
            const genericValidation = this.validateDataDirCandidate(genericEnv, version);
            if (genericValidation.valid && genericEnv) {
                return path.resolve(genericEnv);
            }
        } catch {}

        try {
            // 2) Config file under userData (store per-version override)
            const cfgDir = this.getUserConfigDir();
            const cfgPath = path.join(cfgDir, 'overlay-config.json');
            if (fs.existsSync(cfgPath)) {
                const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
                const keyed = typeof cfg === 'object' && cfg ? cfg : {};
                const versionKey = version === 'poe1' ? 'poe1DataDir' : 'poe2DataDir';
                const maybeSpecific = keyed?.[versionKey];
                const specificValidation = this.validateDataDirCandidate(maybeSpecific, version);
                if (specificValidation.valid && typeof maybeSpecific === 'string') {
                    return path.resolve(maybeSpecific);
                }
                const legacyShared = keyed?.dataDir;
                const legacyValidation = this.validateDataDirCandidate(legacyShared, version);
                if (legacyValidation.valid && typeof legacyShared === 'string') {
                    return path.resolve(legacyShared);
                }
            }
        } catch {}

        try {
            // 3) Repo relative default (dev)
            const devRoot = path.join(__dirname, '../../data', version);
            if (fs.existsSync(devRoot)) {
                const entries = fs.readdirSync(devRoot)
                    .map((entry) => path.join(devRoot, entry))
                    .filter((fullPath) => {
                        try { return fs.statSync(fullPath).isDirectory(); } catch { return false; }
                    });
                if (entries.length > 0) {
                    if (version === 'poe2') {
                        const current = entries.find(entry => path.basename(entry) === POE2_SOFTCORE_LEAGUE);
                        if (current && this.validateDataDirCandidate(current, version).valid) return current;
                    } else if (version === 'poe1') {
                        // Look for PoE1Modules (items/gems/etc.)
                        const modules = entries.find((candidate) => /PoE1Modules/i.test(candidate));
                        if (modules) return modules;
                        // Legacy fallback: "Secret" or old league directories
                        const secret = entries.find((candidate) => /^Secret$/i.test(path.basename(candidate)));
                        if (secret && this.validateDataDirCandidate(secret, version).valid) return secret;
                    }
                    const firstValid = entries.find((entry) => this.validateDataDirCandidate(entry, version).valid);
                    if (firstValid) return firstValid;
                    return entries[0];
                }
                return devRoot;
            }
        } catch {}

        try {
            // 4) Packaged resources (electron-builder extraFiles)
            const base = path.join(process.resourcesPath || '', 'data', version);
            if (fs.existsSync(base)) {
                if (version === 'poe1') {
                    // PoE1: look for PoE1Modules subdirectory
                    const poe1Modules = path.join(base, 'PoE1Modules');
                    if (fs.existsSync(poe1Modules)) {
                        return poe1Modules;
                    }
                }
                // The packaged data folder may keep its legacy name for compatibility.
                const entries = fs.readdirSync(base)
                    .map((entry) => path.join(base, entry))
                    .filter((fullPath) => {
                        try { return fs.statSync(fullPath).isDirectory(); } catch { return false; }
                    });

                const validEntry = entries.find((entry) => this.validateDataDirCandidate(entry, version).valid);
                if (validEntry) {
                    return validEntry;
                }

                if (entries.length > 0) {
                    return entries[0];
                }
                return base;
            }
        } catch {}

        // 5) Fallback to userData/<version>
        const fallback = path.join(this.getUserConfigDir(), version);
        try { if (!fs.existsSync(fallback)) fs.mkdirSync(fallback, { recursive: true }); } catch {}
        return fallback;
    }

    // (Legacy image cache methods removed; handled by ImageCacheService)

    private getDataDir(): string {
        return this.dataDirCache[this.overlayVersion] ??= this.resolveInitialDataPath();
    }

    private getModifiersDir(): string {
        // For PoE1, modifiers are in a separate directory from items/gems
        const version: OverlayVersion = this.overlayVersion === 'poe1' ? 'poe1' : 'poe2';
        
        if (version === 'poe2') {
            // PoE2 modifiers and items are in the same directory
            return this.getDataDir();
        }
        
        // PoE1: modifiers are in PoE1Modifiers, items/gems are in PoE1Modules
        // 1) Try dev path
        try {
            const poe1Root = path.join(__dirname, '../../data/poe1');
            if (fs.existsSync(poe1Root)) {
                const entries = fs.readdirSync(poe1Root)
                    .map((entry) => path.join(poe1Root, entry))
                    .filter((fullPath) => {
                        try { return fs.statSync(fullPath).isDirectory(); } catch { return false; }
                    });
                
                // Look for PoE1Modifiers directory
                const modifiersDir = entries.find((candidate) => /PoE1Modifiers/i.test(candidate));
                if (modifiersDir) return modifiersDir;
                
                // Legacy fallback: SecretLeague
                const legacyDir = entries.find((candidate) => /SecretLeague/i.test(candidate));
                if (legacyDir) return legacyDir;
            }
        } catch {}
        
        // 2) Try packaged resources path
        try {
            const poe1Root = path.join(process.resourcesPath || '', 'data', 'poe1');
            if (fs.existsSync(poe1Root)) {
                const poe1Modifiers = path.join(poe1Root, 'PoE1Modifiers');
                if (fs.existsSync(poe1Modifiers)) {
                    return poe1Modifiers;
                }
            }
        } catch {}
        
        // Fallback to same as items dir
        return this.getDataDir();
    }

    /**
     * Lazy initialization of leveling window - only create when user requests it
     */
    private ensureLevelingWindow(): LevelingWindow {
        if (!this.levelingWindow) {
            if (!this.settingsService) {
                throw new Error('Cannot create leveling window: settingsService is not initialized');
            }
            console.log(`[Main] Creating LevelingWindow instance on-demand for ${this.overlayVersion.toUpperCase()}...`);
            const { LevelingWindow } = require('./ui/levelingWindow') as typeof import('./ui/levelingWindow');
            this.levelingWindow = new LevelingWindow({
                settingsService: this.settingsService,
                overlayVersion: this.overlayVersion
            });
        }
        return this.levelingWindow;
    }

    private getSavedGuideHotkeys(): string[] {
        const saved = this.settingsService?.get(this.overlayVersion === 'poe1' ? 'levelingWindowPoe1' : 'levelingWindowPoe2');
        if (!saved) return [];
        const bindings: unknown[] = Object.values(saved.hotkeys ?? {});
        if (Array.isArray(saved.customHotkeys)) bindings.push(...saved.customHotkeys.map(entry => entry?.hotkey));
        return bindings.filter((key): key is string => typeof key === 'string' && !!key.trim() && !/^not set$/i.test(key.trim()));
    }

    private registerSavedGuideHotkeys(): void {
        if (this.levelingOnlyMode || this.levelingWindow || !this.settingsService) return;
        try {
            const tools = this.featureService?.getConfig().tools;
            const poe1 = this.overlayVersion === 'poe1';
            if (!tools?.enabled || !(poe1 ? tools.subcategories.poe1Leveling : tools.subcategories.poe2Leveling)) return;
            if (!this.getSavedGuideHotkeys().length) return;
            // The controller registers shortcuts without opening the guide.
            this.ensureLevelingWindow();
        } catch (error) {
            console.warn('[Hotkey] Failed to register saved guide hotkeys on startup:', error);
        }
    }

    private migrateLegacyFeatureSplashFlag(): void {
        if (!this.settingsService) return;
        const legacySeen = this.settingsService.get('seenFeatureSplash') === true;
        if (!legacySeen) return;
        const perVersion = this.settingsService.get('featureSplashSeen');
        if (perVersion && typeof perVersion === 'object' && (perVersion as Record<string, unknown>).poe2 === true) {
            return;
        }
        const next: Partial<Record<OverlayVersion, boolean>> = { ...(perVersion && typeof perVersion === 'object' ? perVersion : {}) };
        next.poe2 = true;
        this.settingsService.set('featureSplashSeen', next);
    }

    /**
     * Enable leveling overlay by default for existing users upgrading from versions without it.
     * This ensures users don't have to manually enable it in settings after upgrading.
     */
    private migrateLevelingOverlayDefault(): void {
        if (!this.settingsService || !this.featureService) return;
        
        // Check if migration has already been done
        const migrationDone = this.settingsService.get('levelingOverlayMigrated') === true;
        if (migrationDone) return;
        
        // Get current config
        const config = this.featureService.getConfig();
        
        // Check if tools is enabled but leveling subcategories are missing
        // (indicating an upgrade from old version)
        if (config.tools?.enabled) {
            const subs = config.tools.subcategories || {};
            const needsPoe2Migration = this.overlayVersion === 'poe2' && subs.poe2Leveling === undefined;
            const needsPoe1Migration = this.overlayVersion === 'poe1' && subs.poe1Leveling === undefined;
            
            if (needsPoe2Migration || needsPoe1Migration) {
                console.log('[Migration] Enabling leveling overlay by default for existing user');
                
                // Enable the appropriate leveling subcategory
                if (needsPoe2Migration) {
                    config.tools.subcategories.poe2Leveling = true;
                }
                if (needsPoe1Migration) {
                    config.tools.subcategories.poe1Leveling = true;
                }
                
                // Save updated config
                try {
                    this.featureService.saveConfig(config);
                    console.log('[Migration] Leveling overlay enabled successfully');
                } catch (err) {
                    console.warn('[Migration] Failed to save leveling overlay config:', err);
                }
            }
        }
        
        // Mark migration as done
        this.settingsService.set('levelingOverlayMigrated', true);
    }

    private hasSeenFeatureSplash(version: OverlayVersion): boolean {
        if (!this.settingsService) return false;
        const perVersion = this.settingsService.get('featureSplashSeen');
        if (perVersion && typeof perVersion === 'object') {
            const value = (perVersion as Record<string, unknown>)[version];
            if (value === true) return true;
            if (value === false) return false;
        }
        if (version === 'poe2') {
            return this.settingsService.get('seenFeatureSplash') === true;
        }
        return false;
    }

    private markFeatureSplashSeen(version: OverlayVersion): void {
        if (!this.settingsService) return;
        const perVersion = this.settingsService.get('featureSplashSeen');
        const next: Partial<Record<OverlayVersion, boolean>> = { ...(perVersion && typeof perVersion === 'object' ? perVersion : {}) };
        if (next[version] === true) {
            return;
        }
        next[version] = true;
        this.settingsService.set('featureSplashSeen', next);
        if (version === 'poe2' && this.settingsService.get('seenFeatureSplash') !== true) {
            this.settingsService.set('seenFeatureSplash', true);
        }
    }

    /**
     * Show feature selection splash (first launch or manual config)
     */
    private async showFeatureSelection(): Promise<void> {
        try {
            const selectedConfig = await showFeatureSplash(undefined, this.overlayVersion);
            if (selectedConfig) {
                this.featureService!.saveConfig(selectedConfig);
                this.updateSplash('Feature configuration saved');
            }
        } catch (err) {
            console.error('[showFeatureSelection] Error:', err);
        }
    }

    /**
     * Open feature configuration window (triggered from tray menu)
     */
    private async openFeatureConfiguration(): Promise<void> {
        try {
            const currentConfig = this.featureService!.getConfig();
            const selectedConfig = await showFeatureSplash(currentConfig, this.overlayVersion);

            if (!selectedConfig) return;

            if (currentConfig && isDeepStrictEqual(currentConfig, selectedConfig)) {
                return;
            }

            this.featureService!.saveConfig(selectedConfig);

            await this.promptForRestart();
        } catch (err) {
            console.error('[openFeatureConfiguration] Error:', err);
        }
    }

    private async promptForRestart(options?: RestartDialogOptions): Promise<void> {
        const dialogOptions: RestartDialogOptions = {
            title: options?.title,
            message: options?.message ?? 'Feature settings updated',
            detail: options?.detail ?? 'The overlay will restart to apply your changes.\n\nYour game will NOT be affected.'
        };

        if (await showRestartDialog(dialogOptions)) {
            app.relaunch({ args: process.argv.slice(1).filter(arg => arg !== '--updated' && arg !== '--xilehud-update-tray') });
            app.quit();
        }
    }

    private buildDisabledFeatureConfig(): FeatureConfig {
        return {
            modifiers: false,
            poe1Modifiers: false,
            crafting: {
                enabled: false,
                subcategories: {
                    liquidEmotions: false,
                    essences: false,
                    omens: false,
                    currency: false,
                    catalysts: false,
                    augments: false
                }
            },
            poe1Crafting: {
                enabled: false,
                subcategories: {
                    runegrafts: false,
                    horticrafting: false,
                    bestiary: false,
                    scarabs: false,
                    currency: false,
                    essences: false,
                    fossils: false,
                    embers: false
                }
            },
            character: {
                enabled: false,
                subcategories: {
                    questPassives: false,
                    annoints: false,
                    keystones: false,
                    ascendancyPassives: false,
                    atlasNodes: false,
                    gems: false,
                    glossar: false
                }
            },
            poe1Character: {
                enabled: false,
                subcategories: {
                    ascendancyNotables: false,
                    divinationCards: false,
                    anointments: false,
                    tattoos: false,
                    gems: false
                }
            },
            items: {
                enabled: false,
                subcategories: {
                    uniques: false,
                    bases: false,
                    fate: false
                }
            },
            poe1Items: {
                enabled: false,
                subcategories: {
                    uniques: false,
                    bases: false,
                    keepers: false
                }
            },
            tools: {
                enabled: false,
                subcategories: {
                    regex: false,
                    poe2Leveling: false,
                    poe1Regex: false,
                    poe1Vorici: false,
                    poe1Leveling: false
                }
            },
            merchant: false
        };
    }

    /**
     * Open settings splash window
     */
    private async openSettings(): Promise<void> {
        this.startupWindowChosen = true;
        try {
            await showSettingsSplash({
                downloadedVersion: () => this.updateDownloaded,
                checkUpdates: () => this.updates.check(true),
                settingsService: this.settingsService!,
                featureService: this.featureService!,
                currentHotkey: this.getHotkeyKey(),
                priceHotkey: this.getPriceHotkey(),
                priceReady: this.priceReady,
                getConfigDir: () => this.getUserConfigDir(),
                reloadData: () => (this.modifierDatabase as any)?.reload?.(),
                onHotkeySave: (newKey, kind) => this.saveHotkey(newKey, kind),
                onLeagueSave: (league: string) => this.handleLeagueChange(league),
                onFeatureConfigOpen: () => this.openFeatureConfiguration(),
                onRequestOverlayRestart: (options?: { message?: string; detail?: string }) => {
                    void this.promptForRestart({
                        message: options?.message ?? 'Overlay version changed',
                        detail: options?.detail ?? 'The overlay can reload into the selected game mode once it restarts.'
                    });
                },
                onShowOverlay: () => this.showConfiguredOverlay(),
                overlayWindow: this.overlayWindow,
                overlayVersion: this.overlayVersion
            });
        } catch (err) {
            console.error('[openSettings] Error:', err);
        }
    }

    /**
     * Handle league change from settings UI
     */
    private handleLeagueChange(league: string): void {
        const trimmedLeague = league.trim();
        if (!trimmedLeague) return;

        console.log('[Main] League changed in settings:', trimmedLeague);

        // Update instance variables
        this.merchantHistoryLeague = trimmedLeague;
        this.merchantHistoryLeagueSource = 'manual';
        
        // Persist to version-specific settings
        if (this.settingsService) {
            const leagueKey = this.getLeagueSettingKey();
            const sourceKey = this.getLeagueSourceSettingKey();
            try {
                this.settingsService.setMany({ [leagueKey]: trimmedLeague, [sourceKey]: 'manual' });
            } catch (err) {
                console.error('[Main] Failed to persist league change:', err);
            }
        }

        // Notify overlay renderer of the league change
        if (this.overlayWindow && !this.overlayWindow.isDestroyed()) {
            try {
                this.overlayWindow.webContents.send('history-league-changed', {
                    league: trimmedLeague,
                    source: 'manual'
                });
                console.log('[Main] Sent league change notification to renderer:', trimmedLeague);
            } catch (err) {
                console.error('[Main] Failed to notify renderer of league change:', err);
            }
        }
    }

    private safeSendToOverlay(channel: string, ...args: any[]) {
        if (!this.overlayLoaded) {
            this.pendingOverlayMessages.set(channel, args);
            return;
        }
        const win = this.overlayWindow;
        if (win && !win.isDestroyed()) win.webContents.send(channel, ...args);
    }
    
    // Return directory used for persisting lightweight JSON configs
    private historyFile(league: string) {
        return path.join(this.getUserConfigDir(),
            `merchant-history-${this.overlayVersion}-${league.replace(/[^a-zA-Z0-9_-]/g, '_')}.json`);
    }

    private getUserConfigDir(): string {
        try {
            const dir = path.join(app.getPath('userData'), 'config');
            try { if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true }); } catch {}
            return dir;
        } catch {
            return app.getPath('userData');
        }
    }

    // Export merchant history to CSV
    private async exportMerchantHistoryToCsv(): Promise<void> {
        try {
            const configDir = this.getUserConfigDir();
            await MerchantHistoryExportService.exportToCsv(configDir, this.overlayWindow, this.merchantHistoryLeague);
        } catch (e) {
            console.error('[Main] Failed to export merchant history:', e);
        }
    }

    // Clean up merchant history duplicates (smart deduplication)
    private async cleanupMerchantHistory(): Promise<void> {
        try {
            const configDir = this.getUserConfigDir();
            const activeLeague = this.merchantHistoryLeague || this.getDefaultLeague();
            const safeLeagueName = activeLeague.replace(/[^a-zA-Z0-9_-]/g, '_');
            const cleanupKey = `${this.overlayVersion}-${safeLeagueName}`;

            const preview = await MerchantHistoryCleanupService.cleanupAllLeagues(configDir, true);
            if (!preview.success) {
                showToast(this.overlayWindow, 'Could not read every league history. No changes made.', 'error');
                return;
            }

            const count = preview.totalRemoved;
            if (!count) {
                await showOverlayMessageBox({
                    type: 'info',
                    title: 'Merchant History',
                    message: 'No duplicate sales found',
                    detail: 'Sales count as duplicates only when both the item ID and sale time match.',
                    buttons: ['OK']
                });
                return;
            }

            const duplicateLabel = (n: number) => n === 1 ? '1 duplicate' : `${n} duplicates`;
            const summary = preview.results.map(({file, result}) => {
                const league = file.replace(/^merchant-history-poe([12])-/, 'PoE $1 · ').replace(/\.json$/, '').replace(/_/g, ' ');
                return `${league}    ${duplicateLabel(result.removedCount)}`;
            });
            const current = preview.results.some(row => row.file === `merchant-history-${cleanupKey}.json`);
            const buttons = current && summary.length > 1
                ? ['Clean All Leagues', 'Clean Current League Only', 'Cancel']
                : [current ? 'Clean Current League' : 'Clean Listed Leagues', 'Cancel'];
            const cancelId = buttons.length - 1;
            const { response } = await showOverlayMessageBox({
                type: 'question',
                title: 'Merchant History',
                message: `Remove ${duplicateLabel(count)} from Merchant History?`,
                detail: summary.join('\n') + '\n\nXileHUD keeps one sale per item ID and sale time, preferring the copy with item details. Each file is backed up before it changes.',
                buttons, defaultId: cancelId, cancelId, noLink: true
            });
            if (response === cancelId) return;

            const onlyCurrent = current && (response === 1 || summary.length === 1);
            const result = onlyCurrent
                ? await MerchantHistoryCleanupService.cleanupHistory(configDir, cleanupKey)
                : await MerchantHistoryCleanupService.cleanupAllLeagues(configDir);
            const removed = 'totalRemoved' in result ? result.totalRemoved : result.removedCount;
            if (removed && this.overlayWindow && !this.overlayWindow.isDestroyed()) {
                this.overlayWindow.webContents.send('history-cleaned', result);
            }
            if (!result.success) {
                showToast(this.overlayWindow, 'Could not clean every history file. Check that XileHUD can write to its data folder.', 'error');
            } else {
                showToast(this.overlayWindow, removed ? `Removed ${duplicateLabel(removed)}. Backups saved.` : 'No duplicate sales found.', 'success');
            }
        } catch (e) {
            console.error('[Main] Failed to clean up merchant history:', e);
            showToast(this.overlayWindow, 'Could not clean up Merchant History. Please try again.', 'error');
        }
    }

    // Load previously saved overlay window bounds (position + size)
    private loadWindowBounds(): { x: number; y: number; width: number; height: number } | null {
        try {
            const configDir = this.getUserConfigDir();
            const configPath = path.join(configDir, 'window-bounds.json');
            if (fs.existsSync(configPath)) {
                const raw = fs.readFileSync(configPath, 'utf8');
                const json = JSON.parse(raw);
                if (json && typeof json === 'object') {
                    const { x, y, width, height } = json as any;
                    if ([x,y,width,height].every(v => typeof v === 'number' && isFinite(v))) {
                        return { x, y, width, height };
                    }
                }
            }
        } catch {}
        return null;
    }

    // Persist current overlay window bounds
    private saveWindowBounds(bounds: Electron.Rectangle): void {
        try {
            const configDir = this.getUserConfigDir();
            try { if (!fs.existsSync(configDir)) fs.mkdirSync(configDir, { recursive: true }); } catch {}
            const configPath = path.join(configDir, 'window-bounds.json');
            fs.writeFileSync(configPath, JSON.stringify(bounds, null, 2));
        } catch (error) {
            console.error('Error saving window bounds:', error);
        }
    }
    // Tray creation moved to trayService.ts

    private createOverlayWindow() {
        const primary = screen.getPrimaryDisplay().workArea;
        const bounds = fitToWorkArea(this.loadWindowBounds() ?? {
            width: 1050, height: 675,
            x: primary.x + 50, y: primary.y + primary.height - 675 - 100
        });

        // Resolve icon once
        const iconPathCandidates = [
            path.join(process.resourcesPath || '', 'xile512.ico'),
            path.join(__dirname, '..', '..', 'xile512.ico'),
            path.join(process.cwd(), 'packages', 'overlay', 'xile512.ico')
        ];
        let windowIcon: string | undefined = undefined;
        for (const p of iconPathCandidates) { try { if (fs.existsSync(p)) { windowIcon = p; break; } } catch {} }

        this.overlayWindow = new BrowserWindow({
            ...bounds,
            webPreferences: {
                nodeIntegration: false,
                contextIsolation: true,
                preload: path.join(__dirname, 'preload.js'),
                // Keep renderer timers running even when the overlay is not focused.
                // Without this, Chromium may heavily throttle setTimeout/setInterval in the overlay,
                // which breaks the merchant-history auto-refresh until the user interacts.
                backgroundThrottling: !this.featureService?.getConfig().merchant ||
                    this.settingsService?.get('merchantHistoryAutoFetch') === false
            },
            frame: false,
            alwaysOnTop: true,
            skipTaskbar: true,
            resizable: true, // allow height-only resize (width constrained below)
            transparent: true,
            show: false,
            icon: windowIcon,
            // Critical for windowed fullscreen games: ensure overlay stays above game
            type: process.platform === 'win32' ? 'toolbar' : undefined
        });

        disableWindowTransitions(this.overlayWindow);
        this.overlayWindow.setAlwaysOnTop(true, 'screen-saver');
        trackOverlayWindow('main', this.overlayWindow);

    // --- Image diagnostics instrumentation ---
        try {
            const diag: { url: string; status?: number; method: string; error?: string; mime?: string; t: number; phase: string; }[] = [];
            const MAX = 250;
            const ses = this.overlayWindow.webContents.session;
            
            // Image request interception: prefer locally bundled assets; restrict unknown external image hosts.
            ses.webRequest.onBeforeRequest({ urls: ['https://*/*', 'http://*/*'] }, (details, cb) => {
                if (!/\bimage\b/i.test(details.resourceType)) { cb({}); return; }
                const lower = details.url.toLowerCase();

                // Attempt local resolution first for ANY image so we short‑circuit quickly.
                try {
                    const local = resolveLocalImage(details.url);
                    if (local && fs.existsSync(local)) {
                        return cb({ redirectURL: 'file:///' + local.replace(/\\/g,'/') });
                    }
                } catch {}

                // Disallow certain disused third-party hosts (all such assets expected to be bundled). Cancel if not locally resolved.
                if (/poe2db|poedb\.tw/.test(lower)) { return cb({ cancel: true }); }

                // Allow official PoE CDN (we do not mirror these entirely: account / trade history avatars, etc.)
                if (lower.includes('web.poecdn.com') || lower.includes('cdn.poecdn.net')) { cb({}); return; }

                // All other hosts: just allow.
                cb({});
            });
            
            // Capture completed (success or failure) requests for images
            ses.webRequest.onCompleted((details) => {
                if (!/\bimage\b/i.test(details.resourceType)) return;
                diag.push({ url: details.url, status: details.statusCode, method: details.method, mime: (details as any).mimeType, t: Date.now(), phase: 'completed' });
                if (diag.length > MAX) diag.splice(0, diag.length - MAX);
            });
            ses.webRequest.onErrorOccurred((details) => {
                if (!/\bimage\b/i.test(details.resourceType)) return;
                diag.push({ url: details.url, error: details.error, method: details.method, t: Date.now(), phase: 'error' });
                if (diag.length > MAX) diag.splice(0, diag.length - MAX);
            });
            // Expose on IPC for renderer pull (no heavy push spam)
            ipcMain.handle('debug-get-image-log', () => {
                return diag.slice(-150); // last entries
            });
            
            // Leveling window toggle
            ipcMain.handle('toggle-leveling-window', () => {
                try {
                    this.ensureLevelingWindow().toggle();
                    return { success: true };
                } catch (error) {
                    const message = error instanceof Error ? error.message : String(error);
                    console.error('[IPC Handler] toggle-leveling-window error:', message);
                    return { success: false, error: message };
                }
            });
            
            // Image caching (renderer will explicitly invoke to cache successes)
            ipcMain.handle('cache-image', async (_e, url: string) => {
                try {
                    if (!url || typeof url !== 'string') return { ok: false, reason: 'bad_url' };
                    if (this.imageCache.state.map[url]) return { ok: true, cached: this.imageCache.state.map[url] };
                    const dest = await this.downloadImageToCache(url);
                    if (dest) { this.imageCache.state.map[url] = dest; this.persistImageCacheMap(); return { ok: true, cached: dest }; }
                    return { ok: false };
                } catch (e) { return { ok: false, error: (e as Error).message }; }
            });
            ipcMain.handle('get-cached-image', (_e, url: string) => {
                if (url && this.imageCache.state.map[url] && fs.existsSync(this.imageCache.state.map[url])) {
                    return { path: this.imageCache.state.map[url] };
                }
                return { path: null };
            });
            // Resolve a local bundled image path (prefer local over network)
            ipcMain.handle('resolve-image', (_e, original: string) => {
                try {
                    const local = resolveLocalImage(original);
                    return { local, original, index: getImageIndexMeta() };
                } catch (e:any) { return { local: null, error: e?.message||'resolve_failed' }; }
            });
            ipcMain.handle('resolve-image-by-name', (_e, nameOrSlug: string) => {
                try {
                    const local = resolveByNameOrSlug(nameOrSlug);
                    return { local, nameOrSlug, index: getImageIndexMeta() };
                } catch (e:any) { return { local: null, error: e?.message||'resolve_failed' }; }
            });
            
        } catch (e) {
            console.warn('Image diagnostics setup failed', e);
        }

        // A larger secondary monitor should not be constrained by the primary.
        const area = screen.getDisplayMatching(bounds).workArea;
        this.overlayWindow.setMinimumSize(Math.min(860, area.width), Math.min(480, area.height));

        // Additional Windows compatibility: ensure window is visible on all workspaces/desktops
        // This helps with Windows 10/11 virtual desktop issues
        try {
            if (process.platform === 'win32' && typeof this.overlayWindow.setVisibleOnAllWorkspaces === 'function') {
                this.overlayWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
            }
        } catch (e) {
            console.warn('[Overlay] setVisibleOnAllWorkspaces not supported or failed:', e);
        }

        // Load the overlay UI
        if (process.env.NODE_ENV === 'development') {
            this.overlayWindow.loadURL(`http://localhost:5173/overlay?version=${this.overlayVersion}`);
        } else {
            this.overlayWindow.loadFile(path.join(__dirname, '../renderer/src/renderer/overlay.html'), {
                query: { version: this.overlayVersion }
            });
        }
        
        // Enable F12 to open DevTools
        this.overlayWindow.webContents.on('before-input-event', (event, input) => {
            if (input.key === 'F12' && input.type === 'keyDown') {
                if (this.overlayWindow?.webContents.isDevToolsOpened()) {
                    this.overlayWindow.webContents.closeDevTools();
                } else {
                    this.overlayWindow?.webContents.openDevTools({ mode: 'detach' });
                }
            }
        });

        // The HTML can finish loading before the renderer has installed its
        // item handlers. Even if the splash times out, wait for those handlers.
        this.overlayWindow.webContents.on('did-start-navigation', (_e, _url, inPlace, mainFrame) => {
            if (mainFrame && !inPlace) this.overlayLoaded = false;
        });
        this.overlayWindow.webContents.ipc.on('overlay-ready', () => {
            this.overlayLoaded = true;
            win.webContents.send('history-window-visible', win.isVisible());
            this.safeSendToOverlay('pinned-changed', this.pinned);
            this.safeSendToOverlay('overlay-version-mode', this.overlayVersion);
            for (const [channel, args] of this.pendingOverlayMessages) {
                this.safeSendToOverlay(channel, ...args);
            }
            this.pendingOverlayMessages.clear();
        });

        const win = this.overlayWindow;
        let pendingBlur: NodeJS.Timeout | undefined;
        const cancelBlur = () => clearTimeout(pendingBlur);
        // A non-focusable guide can receive the native activation event
        // while BrowserWindow.getFocusedWindow() still returns null.
        app.on('browser-window-focus', cancelBlur);
        win.on('show', () => {
            cancelBlur();
            if (this.overlayLoaded) {
                win.webContents.send('history-window-visible', true);
                win.webContents.send('history-prices-visible');
            }
        });
        win.on('hide', () => {
            cancelBlur();
            if (this.overlayLoaded && !win.webContents.isDestroyed()) win.webContents.send('history-window-visible', false);
            this.finishGameReturn(false);
        });
        win.once('closed', () => {
            cancelBlur();
            this.finishGameReturn(false);
            app.removeListener('browser-window-focus', cancelBlur);
        });
        win.on('blur', () => {
            this.hideTargetIndicator();
            // A dialog closing can briefly leave no window focused while
            // native activation settles. Outside clicks still dismiss immediately.
            cancelBlur();
            if (hasOpenOverlayDialog()) return;
            pendingBlur = setTimeout(() => {
                if (this.pinned || !this.isOverlayVisible || this.activeCapture || hasOpenOverlayDialog()) return;
                if (!BrowserWindow.getFocusedWindow()) this.hideOverlay(false);
            }, 75);
        });

        rememberWindowBounds(win, bounds => this.saveWindowBounds(bounds));
        // Native close (Alt+F4) should behave like the overlay's X. Other
        // windows and shortcuts still refer to this renderer until app quit.
        const hideOnClose = (event: Electron.Event) => {
            event.preventDefault();
            this.hideOverlay();
        };
        win.on('close', hideOnClose);
        app.once('before-quit', () => win.removeListener('close', hideOnClose));
    }


    private persistImageCacheMap() { this.imageCache.persist(); }
    private async downloadImageToCache(url: string): Promise<string | null> { return this.imageCache.download(url); }

    private isSameGame(active: GameWindow | null | undefined, expected: GameWindow): active is GameWindow {
        return !!active && active.hwnd === expected.hwnd && active.pid === expected.pid;
    }

    // Prepare only empty UI while the game owns the shortcut. Item data,
    // sign-in checks and Trade stay behind an explicit lookup.
    private lastPrewarmActive?: boolean;
    private prepareItemWindows(active: boolean) {
        if (this.lastPrewarmActive !== active) {
            this.lastPrewarmActive = active;
            this.hotkeyTrace?.log('prewarm', {
                active,
                quitting: this.quitting,
                priceOpen: !!this.priceWindow?.open,
                hasIndicator: !!(this.targetIndicatorWindow && !this.targetIndicatorWindow.isDestroyed()),
                uiohookActive: this.hotkeyTrace.uiohookActive()
            });
        }
        if (this.quitting) {
            this.priceWindow?.shutdown();
            return;
        }
        if (!active) {
            this.priceWindow?.discardPrepared(PRICE_PREWARM_GRACE_MS);
            return;
        }
        if (this.priceWindow?.open) return;
        this.ensureTargetIndicatorWindow();
        if (this.priceWindow) {
            this.priceWindow.prepare();
            return;
        }
        void import('./price/priceWindow.js').then(({ PriceWindow }) => {
            if (this.quitting || !this.priceShortcut.enabledInGame || this.priceWindow?.open) return;
            (this.priceWindow ??= new PriceWindow()).prepare();
        }).catch(() => console.warn('[Price] Will load the price panel on demand'));
    }

    private async handleItemHotkey(action: 'craft' | 'price') {
        const trace = this.hotkeyTrace;
        const seq = trace ? trace.nextSeq() : 0;
        const t0 = trace ? trace.now() : 0;
        if (trace) {
            this.lastHotkeySeq = seq;
            this.lastHotkeyAt = t0;
        }
        const inputAgeMs = trace?.inputAge();
        const loop = trace ? trace.sampleLoop() : {};
        if (this.priceWindow?.open && !this.priceWindow.stayOpen) {
            trace?.log('hotkey-enter', {
                seq, action, earlyReturn: 'close-price', inputAgeMs, ...loop,
                priceVisible: this.priceWindow.visible, uiohookActive: trace.uiohookActive()
            });
            // A repeated key during first paint must not close an unseen panel.
            if (action !== 'price' || this.priceWindow.visible) this.priceWindow.close(true);
            return;
        }
        const fgStart = trace ? trace.now() : 0;
        let game = foregroundGame();
        const fgMs = trace ? trace.msSince(fgStart) : 0;
        trace?.log('hotkey-enter', {
            seq, action, inputAgeMs, ...loop, fgMs,
            gameFound: game === null ? 'other' : game ? 'poe' : 'unknown',
            priceOpen: !!this.priceWindow?.open,
            priceStayOpen: !!this.priceWindow?.stayOpen,
            priceFocused: !!this.priceWindow?.focused,
            overlayVisible: this.isOverlayVisible,
            pinned: this.pinned,
            hasActiveCapture: !!this.activeCapture,
            uiohookActive: trace.uiohookActive()
        });
        if (!game && this.priceWindow?.stayOpen && this.priceWindow.focused) {
            if (hasOpenOverlayDialog() || this.returningToGame || this.activeCapture) return;
            this.returningToGame = true;
            const retStart = trace ? trace.now() : 0;
            try {
                game = await this.priceWindow.returnToGame();
            } finally {
                this.returningToGame = false;
            }
            trace?.log('return-to-game', { seq, ms: trace.msSince(retStart), gameFound: !!game });
            if (!game) return;
        }
        if (action === 'price' && !game) return;
        const capture = ItemCapture.start(this.activeCapture);
        if (!capture) {
            trace?.log('capture-blocked', { seq, action, tMs: trace.msSince(t0) });
            return;
        }
        this.activeCapture = capture;
        let keepMarker = false;
        const dbg = trace ? { seq, t0 } : undefined;
        try {
            // Outside the game, Craft can still open the last saved view.
            if (game !== null) {
                const { text, cursor, dismissMarker } = await this.captureItem(capture, game, dbg);
                if (capture.signal.aborted || (game && !this.isSameGame(foregroundGame(), game))) {
                    trace?.log('capture-aborted', { seq, action, aborted: capture.signal.aborted, tMs: trace.msSince(t0) });
                    return;
                }
                if (action === 'price') {
                    if (text && game) keepMarker = await this.openPrice({ game, cursor, text, capture, dismissMarker, debug: dbg });
                    trace?.log('hotkey-done', { seq, action, hasText: !!text, keepMarker, totalMs: trace.msSince(t0) });
                    return;
                }
                if (game && !this.isOverlayVisible && this.overlayWindow) {
                    this.endGameReturn = trackGameReturn(this.overlayWindow, game);
                }
                if (text) {
                    const craftStart = trace ? trace.now() : 0;
                    const opened = await this.openCapturedCraft(text, capture.signal, dbg);
                    trace?.log('hotkey-done', { seq, action, opened, craftMs: trace.msSince(craftStart), totalMs: trace.msSince(t0) });
                    if (opened === 'disabled') return;
                    if (opened) {
                        keepMarker = true;
                        return;
                    }
                }
            }
            await capture.released;
            if (capture.signal.aborted || (game && !this.isSameGame(foregroundGame(), game))) return;
            if (!this.isOverlayVisible && !this.restoreLastOverlayView({ focus: true })) {
                this.showDefaultOverlay({ focus: true });
            }
            trace?.log('hotkey-done', { seq, action, fallbackOverlay: true, totalMs: trace.msSince(t0) });
        } finally {
            await capture.released;
            if (this.activeCapture === capture) {
                if (!keepMarker || capture.signal.aborted) this.hideTargetIndicator('capture-finally');
                if (!this.isOverlayVisible) this.finishGameReturn(false);
                this.activeCapture = undefined;
            }
        }
    }

    // Deliberately has no destination argument. Both shortcuts mark the same
    // point and deliver the first fresh item as soon as Ctrl+C produces it.
    private async captureItem(capture: ItemCapture, game?: GameWindow, debug?: { seq: number; t0: number }) {
        const trace = this.hotkeyTrace;
        const curStart = trace ? trace.now() : 0;
        let cursor: Electron.Point | undefined;
        try { cursor = screen.getCursorScreenPoint(); } catch {}
        const cursorMs = trace ? trace.msSince(curStart) : 0;
        if (debug && trace) trace.log('capture-start', { seq: debug.seq, tMs: trace.msSince(debug.t0), cursorMs, hasCursor: !!cursor });
        if (cursor) void this.showTargetIndicator(cursor, debug).catch(() => {});
        else this.hideTargetIndicator('no-cursor');
        const revision = this.indicatorRevision;
        const dismissMarker = () => {
            if (revision === this.indicatorRevision) this.hideTargetIndicator('dismiss-marker');
        };
        const focused = () => !capture.signal.aborted && (!game || this.isSameGame(foregroundGame(), game));
        const text = await capture.read({
            clipboard, sequence: clipboardSequence,
            sendCopy: (sent, beforeKeyDown) => this.trySimulateCopyShortcut(sent, focused, beforeKeyDown, debug),
            focused,
            extraDelay: this.settingsService?.get('clipboardDelay'),
            onDebug: debug && trace ? data => trace.log('clip-read', { seq: debug.seq, tMs: trace.msSince(debug.t0), ...data }) : undefined
        });
        return { text, cursor, dismissMarker };
    }

    private async openCapturedCraft(rawText: string, signal: AbortSignal, debug?: { seq: number; t0: number }): Promise<boolean | 'disabled'> {
        const startAt = nowMs();
        const trimmedText = rawText.trim();
        if (trimmedText === this.lastProcessedItemText) {
            console.log('[Hotkey] Clipboard text matches last processed item; reusing existing overlay state without stealing focus');
            if (!this.isOverlayVisible) {
                // Only restore if overlay is not visible - don't steal focus
                if (!this.restoreLastOverlayView({ focus: false })) {
                    this.showDefaultOverlay({ focus: false });
                }
            }
            if (debug) logHotkeyEvent('craft-open', { seq: debug.seq, tMs: msSince(debug.t0), reused: true, totalMs: msSince(startAt) });
            // A repeat over the same item still plays the shared marker.
            return true;
        }

        try {
            // Clipboard work is finished. Dismissing the lookup can now free
            // the hotkey immediately, even during a slow first catalog read.
            const cancelled = new Promise<null>(resolve => {
                signal.addEventListener('abort', () => resolve(null), { once: true });
            });
            const parseAt = nowMs();
            const parsed = await Promise.race([this.itemParser.parse(trimmedText), cancelled]);
            const parseMs = msSince(parseAt);
            if (signal.aborted) return false;

            if (parsed && parsed.category && parsed.category !== 'unknown') {
                console.log('[Hotkey] ✓ Parsed item. Category:', parsed.category, 'Rarity:', parsed.rarity);

                if (!this.isParsedItemAllowed(parsed)) {
                    console.log('[Hotkey] Feature disabled for parsed item.', { category: parsed.category, rarity: parsed.rarity });
                    return 'disabled';
                }

                // One message per lookup. The renderer routes gems, uniques
                // and crafting items directly to their own catalogs.
                const unique = (parsed.rarity || '').toLowerCase() === 'unique';
                const kind = unique ? 'unique' : parsed.category === 'Gems' ? 'gems' : 'item';
                const payload: { item: typeof parsed; isUnique?: boolean; modifiers?: any[] } = { item: parsed };
                let modsMs = 0;
                if (unique) payload.isUnique = true;
                else if (kind === 'item' && !CATALOG_CATEGORIES.has(parsed.category)) {
                    const modsAt = nowMs();
                    try {
                        payload.modifiers = await Promise.race([this.modifierDatabase?.getModifiersForCategory(parsed.category), cancelled]) ?? [];
                    } catch {
                        payload.modifiers = [];
                    }
                    modsMs = msSince(modsAt);
                }
                if (signal.aborted) return false;
                this.rememberOverlaySnapshot({ kind, sourceText: rawText, payload });
                const showAt = nowMs();
                this.showOverlay(payload, { focus: false });
                const showMs = msSince(showAt);
                if (debug) logHotkeyEvent('craft-open', { seq: debug.seq, tMs: msSince(debug.t0), reused: false, kind, parseMs, modsMs, showMs, totalMs: msSince(startAt) });
                return true;
            }

            if (parsed && parsed.category === 'unknown') {
                console.log('[Hotkey] Parsed but unknown category, skipping overlay');
                this.hideTargetIndicator();
                return false;
            }
        } catch (parseErr) {
            console.log('[Hotkey] Item parse failed', parseErr);
            this.hideTargetIndicator();
            return false;
        }

        console.log('[Hotkey] No valid item detected after clipboard update');
        this.hideTargetIndicator();
        return false;
    }

    // === Session / network (delegated to PoeSessionHelper) ===
    private async hasPoeSession(): Promise<boolean> { return this.poeSession.hasSession(); }
    private async openPoeLoginWindow(): Promise<{ loggedIn: boolean; accountName?: string | null }> {
        const result = await this.poeSession.openLoginWindow();
        if (this.overlayVersion === 'poe1') this.live?.onSessionChanged(result.loggedIn);
        // Merchant History uses the same sign-in, whichever window opened it.
        if (result.loggedIn) this.safeSendToOverlay('poe-signed-in');
        return result;
    }
    private openLiveLoginWindow(): Promise<{ loggedIn: boolean }> {
        if (this.overlayVersion === 'poe1') {
            return this.openPoeLoginWindow().then(r => ({ loggedIn: r.loggedIn }));
        }
        return new Promise(resolve => {
            const win = new BrowserWindow({
                width: 960, height: 900, title: 'Sign in to pathofexile2.com',
                webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true }
            });
            win.on('closed', async () => {
                const loggedIn = !!(await readSessionCookie(POE2_TRADE_ORIGIN));
                this.live?.onSessionChanged(loggedIn);
                resolve({ loggedIn });
            });
            void win.loadURL(`${POE2_TRADE_ORIGIN}/login`);
        });
    }
    private async fetchPoeHistory(league: string | null | undefined) {
        const targetLeague = (typeof league === 'string' && league.trim()) ? league.trim() : this.merchantHistoryLeague;
        return this.poeSession.fetchHistory(targetLeague);
    }


    // Best-effort copy trigger: send real Ctrl/Command+C sequence to force a copy in PoE
    private async trySimulateCopyShortcut(onCopySent: () => void, focused: () => boolean, beforeKeyDown: () => void, debug?: { seq: number; t0: number }): Promise<boolean> {
        const logger = (message: string, details?: unknown) => {
            if (details) {
                console.debug(message, details);
            } else {
                console.debug(message);
            }
        };

        const hookSuccess = await triggerCopyShortcut({
            logger, onCopySent, focused, beforeKeyDown,
            onDebug: debug ? data => logHotkeyEvent('copy-send', { seq: debug.seq, tMs: msSince(debug.t0), ...data }) : undefined
        });
        if (!hookSuccess) {
            console.warn('[Hotkey] uIOhook trigger failed to simulate copy');
        }
        return hookSuccess;
    }

    private showOverlay(data?: any, opts?: { silent?: boolean; focus?: boolean }) {
        if (!this.overlayWindow) return;
        if (data) {
            this.safeSendToOverlay('item-data', data);
        }
        this.bringOverlayToFront(opts);
        if (!data) this.safeSendToOverlay('show-default-view');

        try {
            if (this.overlayWindow && typeof this.overlayWindow.isFocused === 'function' && this.overlayWindow.isFocused()) {
                this.hideTargetIndicator();
            }
        } catch {}
    }

    private finishGameReturn(restore: boolean) {
        const end = this.endGameReturn;
        this.endGameReturn = undefined;
        end?.(restore);
    }

    private hideOverlay(restoreFocus = true) {
        const win = this.overlayWindow;
        if (!win || win.isDestroyed() || !this.isOverlayVisible) return;
        this.activeCapture?.abort();
        this.hideTargetIndicator();
        this.isOverlayVisible = false;
        this.syncMouseHook();
        // SetForegroundWindow is more reliable while XileHUD owns the foreground.
        this.finishGameReturn(restoreFocus);
        win.hide();
        this.lastProcessedItemText = '';
    }

    private rememberOverlaySnapshot(snapshot: OverlaySnapshot, manualSourceText?: string | null) {
        // A newer selection supersedes any navigation still waiting for startup.
        this.pendingOverlayMessages.clear();
        const manual = typeof manualSourceText === 'string' ? manualSourceText.trim() : '';
        const existing = typeof snapshot.sourceText === 'string' ? snapshot.sourceText.trim() : '';
        const normalized = manual.length > 0 ? manual : existing;

        this.lastOverlaySnapshot = {
            ...snapshot,
            sourceText: normalized.length > 0 ? normalized : snapshot.sourceText
        };

        if (normalized.length > 0) {
            this.lastProcessedItemText = normalized;
            this.lastOverlaySnapshot.sourceText = normalized;
        }
    }

    private bringOverlayToFront(opts: { focus?: boolean } = {}) {
        const win = this.overlayWindow;
        if (!win || win.isDestroyed()) return;
        this.startupWindowChosen = true;
        const focus = opts.focus !== false;
        const wasVisible = win.isVisible();
        if (!wasVisible) {
            // A passive lookup can take focus later when the player clicks X.
            // Do not re-arm a cancelled return while the overlay stays open.
            const game = !this.activeCapture && foregroundGame();
            if (game) this.endGameReturn = trackGameReturn(win, game);
            if (focus) win.show();
            else win.showInactive();
        }
        this.isOverlayVisible = true;
        this.syncMouseHook();
        // show() activates the window and the show listener handles stacking.
        // A visible overlay still needs an explicit raise above other panels.
        if (focus && !win.isFocused()) win.focus();
        if (wasVisible || win.isMinimized()) bringToFront('main');
    }

    private ensureTargetIndicatorWindow(): BrowserWindow | null {
        if (this.targetIndicatorWindow && !this.targetIndicatorWindow.isDestroyed()) {
            return this.targetIndicatorWindow;
        }

        try {
            const win = new BrowserWindow({
                width: 160,
                height: 160,
                frame: false,
                transparent: true,
                resizable: false,
                alwaysOnTop: true,
                skipTaskbar: true,
                focusable: false,
                show: false,
                hasShadow: false,
                backgroundColor: '#00000000',
                webPreferences: {
                    nodeIntegration: false,
                    contextIsolation: true,
                    backgroundThrottling: false
                }
            });

            disableWindowTransitions(win);
            win.setIgnoreMouseEvents(true);
            win.on('closed', () => {
                if (this.targetIndicatorWindow === win) this.targetIndicatorWindow = null;
            });
            this.targetIndicatorWindow = win;
            this.indicatorReady = (process.env.NODE_ENV === 'development'
                ? win.loadURL('http://localhost:5173/src/renderer/itemMarker.html')
                : win.loadFile(path.join(__dirname, '../renderer/src/renderer/itemMarker.html')))
                .catch(() => { if (!win.isDestroyed()) win.destroy(); });
            return win;
        } catch (error) {
            console.warn('[Indicator] Failed to create indicator window', error);
            this.targetIndicatorWindow = null;
            return null;
        }
    }

    private hideTargetIndicator(reason = 'other') {
        this.indicatorRevision++;
        const wasShown = this.markerShown;
        if (this.markerShown) {
            this.markerShown = false;
            this.syncMouseHook();
        }
        if (!this.targetIndicatorWindow || this.targetIndicatorWindow.isDestroyed()) return;
        let wasVisible = false;
        try {
            wasVisible = this.targetIndicatorWindow.isVisible();
            if (wasVisible) this.targetIndicatorWindow.hide();
        } catch {}
        if (wasShown || wasVisible) {
            logHotkeyEvent('ring-hide', {
                seq: this.lastHotkeySeq,
                afterMs: this.lastHotkeyAt ? msSince(this.lastHotkeyAt) : undefined,
                reason,
                wasVisible
            });
        }
    }

    private async showTargetIndicator(point: { x: number; y: number }, debug?: { seq: number; t0: number }) {
        const startAt = nowMs();
        const revision = ++this.indicatorRevision;
        const created = !(this.targetIndicatorWindow && !this.targetIndicatorWindow.isDestroyed());
        const ensureStart = nowMs();
        const win = this.ensureTargetIndicatorWindow();
        const ensureMs = msSince(ensureStart);
        const readyStart = nowMs();
        await this.indicatorReady;
        const readyMs = msSince(readyStart);
        if (!win || win.isDestroyed() || this.indicatorRevision !== revision) {
            if (debug) logHotkeyEvent('ring-aborted', { seq: debug.seq, tMs: msSince(debug.t0), created, ensureMs, readyMs });
            return;
        }

        const size = 160;
        const dispStart = nowMs();
        const display = screen.getDisplayNearestPoint(point);
        const displayMs = msSince(dispStart);
        const bounds = display?.bounds || { x: 0, y: 0, width: size, height: size };
        let targetX = Math.round(point.x - size / 2);
        let targetY = Math.round(point.y - size / 2);
        targetX = Math.max(bounds.x, Math.min(bounds.x + bounds.width - size, targetX));
        targetY = Math.max(bounds.y, Math.min(bounds.y + bounds.height - size, targetY));

        const boundsStart = nowMs();
        try { win.setBounds({ x: targetX, y: targetY, width: size, height: size }); } catch {}
        const boundsMs = msSince(boundsStart);

        const showStart = nowMs();
        try {
            if (typeof (win as any).showInactive === 'function') {
                (win as any).showInactive();
            } else {
                win.show();
            }
        } catch {}
        const showMs = msSince(showStart);

        const topStart = nowMs();
        try { win.setAlwaysOnTop(true, 'screen-saver'); } catch {}
        const topMs = msSince(topStart);

        const jsStart = nowMs();
        // Replay the same CSS animation when the lookup reuses this window.
        // Keep the marker on the cursor even when its window is clamped at an edge.
        win.webContents.executeJavaScript(`new Promise(resolve => {
            const tJs = performance.now();
            const marker = document.getElementById('item-marker');
            const wasHidden = marker.hidden;
            marker.style.left = '${point.x - targetX}px';
            marker.style.top = '${point.y - targetY}px';
            marker.hidden = true;
            void marker.offsetWidth;
            marker.hidden = false;
            const afterDom = performance.now();
            requestAnimationFrame(raf1 => {
                requestAnimationFrame(raf2 => {
                    resolve({
                        wasHidden,
                        domMs: Math.round((afterDom - tJs) * 10) / 10,
                        raf1DeltaMs: Math.round((raf1 - tJs) * 10) / 10,
                        raf2DeltaMs: Math.round((raf2 - tJs) * 10) / 10
                    });
                });
            });
        })`).then(paint => {
            if (debug) logHotkeyEvent('ring-paint', {
                seq: debug.seq,
                tFromHotkeyMs: msSince(debug.t0),
                jsToRaf2Ms: msSince(jsStart),
                ...(paint && typeof paint === 'object' ? paint : {})
            });
        }).catch(() => {});

        this.markerShown = true;
        const hookStart = nowMs();
        const hookKind = this.syncMouseHook();
        const hookMs = msSince(hookStart);
        if (debug) {
            logHotkeyEvent('ring-show', {
                seq: debug.seq,
                tStartMs: Math.round((startAt - debug.t0) * 10) / 10,
                tAfterMs: msSince(debug.t0),
                created, ensureMs, readyMs, displayMs, boundsMs, showMs, topMs, hookMs, hookKind,
                uiohookActive: isUiohookActive()
            });
        }
    }

    private restoreLastOverlayView(opts: { focus?: boolean } = {}): boolean {
        const snapshot = this.lastOverlaySnapshot;
        if (!snapshot) {
            console.log('[Overlay] restoreLastOverlayView -> no snapshot available');
            return false;
        }
        console.log('[Overlay] restoreLastOverlayView', { kind: snapshot.kind, focus: opts.focus, hasSource: Boolean(snapshot.sourceText) });

        this.rememberOverlaySnapshot(snapshot);
        if (snapshot.kind !== 'default') {
            this.safeSendToOverlay('item-data', snapshot.payload);
        }
        this.bringOverlayToFront(opts);
        return true;
    }

    private showDefaultOverlay(opts: { silent?: boolean; focus?: boolean } = {}) {
        this.rememberOverlaySnapshot({ kind: 'default' });
        this.showOverlay(undefined, opts);
    }

    private migrateClipboardDelaySetting(): void {
        if (!this.settingsService) return;

        const v2Done = this.settingsService.get('clipboardDelayMigratedV2');
        if (!v2Done) {
            this.settingsService.set('clipboardDelayMigratedV2', true);
        }

        const alreadyMigrated = this.settingsService.get('clipboardDelayMigratedV3');
        if (alreadyMigrated) return;

        const existingDelay = this.settingsService.get('clipboardDelay');
        if (existingDelay !== null && existingDelay !== undefined) {
            console.log('[Settings] Clearing clipboard delay override (previous value:', existingDelay, ') to enable Auto default');
            this.settingsService.set('clipboardDelay', null);
        }

        this.settingsService.set('clipboardDelayMigratedV3', true);
    }

    /**
     * Initialize font size to 115% on first install only.
     * Subsequent launches will respect the user's saved font size.
     */
    private initializeFontSize(): void {
        if (!this.settingsService) return;

        // Check if we've already initialized font size
        const fontSizeInitialized = this.settingsService.get('fontSizeInitialized');
        if (fontSizeInitialized) return;

        // Set default font size to 115 (115%)
        const currentFontSize = this.settingsService.get('fontSize');
        if (currentFontSize === null || currentFontSize === undefined) {
            console.log('[Settings] Setting default font size to 115% on first install');
            this.settingsService.set('fontSize', 115);
        }

        // Mark as initialized so we don't override user changes later
        this.settingsService.set('fontSizeInitialized', true);
    }

    private isParsedItemAllowed(parsed: any): boolean {
        if (!parsed) return false;
        if (!this.featureService) return true;

        const rarity = typeof parsed.rarity === 'string' ? parsed.rarity.toLowerCase() : '';
        if (rarity === 'unique') {
            return this.featureService.isCategoryEnabled(this.overlayVersion === 'poe1' ? 'Poe1_Uniques' : 'Uniques', this.overlayVersion);
        }

        const category = typeof parsed.category === 'string' ? parsed.category : '';
        if (!category || category === 'unknown') return false;
        if (this.overlayVersion === 'poe1' && category === 'Annoints') return this.featureService.isCategoryEnabled('Anointments', this.overlayVersion);
        if (category === 'Currency' || category === 'Stackable_Currency') {
            const config = this.featureService.getConfig();
            const crafting = this.overlayVersion === 'poe1' ? config.poe1Crafting : config.crafting;
            return !!(crafting?.enabled && crafting.subcategories?.currency);
        }

        return this.featureService.isCategoryEnabled(category, this.overlayVersion);
    }

    private toggleOverlayWithAllCategory() {
        if (this.levelingOnlyMode) {
            this.ensureLevelingWindow().toggle();
            return;
        }
        
        if (this.isOverlayVisible) {
            this.hideOverlay();
        } else {
            this.showDefaultOverlay();
        }
    }

    // Toggle overlay from floating button - enables pinned mode
    private toggleOverlayFromButton() {
        if (this.levelingOnlyMode) {
            this.ensureLevelingWindow().toggle();
            return;
        }
        
        if (this.isOverlayVisible) {
            this.hideOverlay();
        } else {
            // When opening from button, automatically enable pinned mode
            this.pinned = true;
            this.syncMouseHook();
            this.showDefaultOverlay();
            // Notify the overlay window that pinned mode is enabled
            if (this.overlayWindow && !this.overlayWindow.isDestroyed()) {
                this.overlayWindow.webContents.send('pinned-changed', true);
            }
        }
    }

    // Toggle floating button visibility
    private toggleFloatingButton() {
        if (!this.floatingButton) return;
        
        this.floatingButton.toggle();
        const isVisible = this.floatingButton.isVisible();
        this.settingsService?.set('floatingButton', {
            ...(this.settingsService.get('floatingButton') || {}),
            enabled: isVisible
        });
    }

    // Force leveling overlay to primary monitor (via tray menu)
    private forceLevelingToPrimaryMonitor() {
        try {
            const guide = this.ensureLevelingWindow();
            if (!guide.isVisible()) guide.show();
            guide.forceToPrimaryMonitor();
        } catch (error) {
            console.error('[forceLevelingToPrimaryMonitor] Error:', error);
        }
    }

    // Get current hotkey (default to "Ctrl+Q", with validation)
    private getHotkeyKey(): string {
        try {
            const hotkey = this.settingsService?.get('hotkey');
            if (!hotkey || typeof hotkey !== 'object') return 'Ctrl+Q';
            const { key } = hotkey as any;
            
            if (key && typeof key === 'string' && key.length > 0) {
                return key; // Return as-is (could be "Q", "Ctrl+Q", "Alt+F", etc.)
            }
            
            return 'Ctrl+Q';
        } catch (error) {
            console.error('[Hotkey] Error reading hotkey from settings:', error);
            return 'Ctrl+Q';
        }
    }

    // Open hotkey configurator
    private openHotkeyConfigurator() {
        if (!this.hotkeyConfigurator) {
            this.hotkeyConfigurator = new HotkeyConfigurator({
                currentKey: this.getHotkeyKey(),
                onSave: (newKey: string) => this.saveHotkey(newKey)
            });
        }
        this.hotkeyConfigurator.show();
    }

    private getPriceHotkey(): string {
        return priceBinding(this.settingsService?.get('priceHotkey'), this.getHotkeyKey(), {
            reserved: this.getSavedGuideHotkeys(),
            levelingOnly: this.levelingOnlyMode
        });
    }

    private syncPriceShortcut(refreshUi = true): void {
        if (this.quitting) return;
        const priceKey = this.getPriceHotkey();
        this.priceReady = !bindingError(priceKey, this.getHotkeyKey())
            && this.priceShortcut.set(priceKey);
        if (!this.priceReady) {
            this.priceShortcut.set('');
            this.priceWindow?.discardPrepared();
        } else if (!priceKey) {
            this.priceWindow?.discardPrepared();
        }
        if (refreshUi) {
            this.createAppTray();
            syncSettingsHotkeys({
                currentHotkey: this.getHotkeyKey(),
                priceHotkey: priceKey,
                priceReady: this.priceReady
            });
        }
    }

    private saveHotkey(newKey: string, kind: 'craft' | 'price' = 'craft'): string | undefined {
        const problem = bindingError(newKey, kind === 'price' ? this.getHotkeyKey() : this.getPriceHotkey());
        if (problem) return problem;
        const unavailable = 'Shortcut unavailable. Choose another key or free it in the other app.';
        if (kind === 'price') {
            if (!this.priceShortcut.set(newKey)) return unavailable;
            if (!newKey) this.priceWindow?.discardPrepared();
            this.priceReady = true;
            this.settingsService?.set('priceHotkey', newKey);
            this.createAppTray();
            syncSettingsHotkeys({
                currentHotkey: this.getHotkeyKey(),
                priceHotkey: this.getPriceHotkey(),
                priceReady: this.priceReady
            });
        } else {
            if (!newKey || !this.registerShortcuts(newKey)) return unavailable;
            this.settingsService?.set('hotkey', { key: newKey });
            this.syncPriceShortcut();
        }
    }

    // Only the tray opens an empty panel for an intentional paste.
    private async openPrice(item?: { game: GameWindow; cursor?: Electron.Point; text: string; capture: ItemCapture; dismissMarker: () => void; debug?: { seq: number; t0: number } }): Promise<boolean> {
        if (this.priceWindow?.open) {
            if (!this.priceWindow.stayOpen) { this.priceWindow.close(!!item); return false; }
            if (!item || (!item.capture.signal.aborted && this.isSameGame(foregroundGame(), item.game))) {
                return this.priceWindow.revisit(item?.text, item?.dismissMarker, item?.game);
            }
            return false;
        }
        if (!this.settingsService) return false;
        try {
            const impStart = nowMs();
            const { PriceWindow, priceMarketGate } = await import('./price/priceWindow.js');
            const importMs = msSince(impStart);
            this.priceGate = priceMarketGate;
            priceMarketGate.blockUntil(this.tradeBlockedUntil);
            if (item && (item.capture.signal.aborted || !this.isSameGame(foregroundGame(), item.game))) return false;
            this.startupWindowChosen = true;
            this.priceWindow ??= new PriceWindow();
            this.tierReader ??= priceTierReader(this.overlayVersion, () => this.getModifiersDir(),
                this.levelingOnlyMode ? null : this.modifierDatabase);
            const dbg = item?.debug;
            if (dbg) logHotkeyEvent('price-open', { seq: dbg.seq, tMs: msSince(dbg.t0), importMs });
            this.priceWindow.show({
                capture: item?.capture, dismissMarker: item?.dismissMarker,
                game: this.overlayVersion, source: item?.game, cursor: item?.cursor, text: item?.text,
                settings: this.settingsService, league: this.merchantHistoryLeague,
                prices: this.historyPrices, historyFile: league => this.historyFile(league),
                onFocusChange: this.priceShortcut.sync,
                readTiers: this.tierReader,
                dataDir: this.getDataDir(),
                hasSession: () => this.hasPoeSession(),
                login: () => this.openPoeLoginWindow(),
                addLive: entry => {
                    if (!this.live) return { ok: false, message: 'Live searches are unavailable.' };
                    const result = this.live.add({ ...entry, game: entry.game === 'poe1' ? 'poe1' : 'poe2', cards: true, sound: false, source: 'price-check' });
                    return result.ok ? { ok: true, name: result.search.name, duplicate: result.duplicate } : result;
                },
                travel: this.live && ((id, confirm, offer) => this.live!.travelClick(id, confirm, offer)),
                onDebug: dbg ? (event, data) => logHotkeyEvent(event, { seq: dbg.seq, tFromHotkeyMs: msSince(dbg.t0), ...data }) : undefined
            });
            return this.priceWindow.open;
        } catch {
            if (item?.capture.signal.aborted) return false;
            this.priceWindow?.close();
            console.warn('[Price] Could not open the price check');
            return false;
        }
    }

    private showConfiguredOverlay() {
        if (this.activeCapture) {
            this.activeCapture.abort();
            this.hideTargetIndicator();
            this.finishGameReturn(false);
        }
        if (this.levelingOnlyMode) this.ensureLevelingWindow().show();
        // Closing hides this renderer. A tray reopen can keep its selection,
        // filters and scroll position without replaying the original tab action.
        else if (this.isOverlayVisible || this.lastOverlaySnapshot) this.bringOverlayToFront();
        else this.showDefaultOverlay({ focus: true });
    }

    private openTrayTab(tab: 'modifiers' | 'history' | 'live') {
        if (this.levelingOnlyMode) return;
        if (this.activeCapture) {
            this.activeCapture.abort();
            this.hideTargetIndicator();
            this.finishGameReturn(false);
        }
        this.pendingOverlayMessages.clear();
        this.bringOverlayToFront();
        this.safeSendToOverlay('set-active-tab', tab);
    }

    private createAppTray() {
        this.tray?.destroy();
        this.tray = createTray({
            onToggleOverlay: () => this.toggleOverlayWithAllCategory(),
            onOpenModifiers: () => this.openTrayTab('modifiers'),
            onOpenPrice: () => { if (!this.activeCapture) void this.openPrice(); },
            priceHotkeyLabel: this.priceReady ? this.getPriceHotkey() : 'Set shortcut in Controls',
            onOpenHistory: () => this.openTrayTab('history'),
            onExportHistory: () => this.exportMerchantHistoryToCsv(),
            onCleanupHistory: () => this.cleanupMerchantHistory(),
            onQuit: () => app.quit(),
            onToggleFloatingButton: this.levelingOnlyMode ? undefined : () => this.toggleFloatingButton(),
            onOpenSettings: () => this.openSettings(),
            onShowOverlay: () => this.showConfiguredOverlay(),
            onForceLevelingToPrimary: () => this.forceLevelingToPrimaryMonitor(),
            currentHotkeyLabel: this.getHotkeyKey(),
            featureVisibility: {
                modifiers: !this.levelingOnlyMode && !!this.featureService?.isFeatureEnabled(
                    this.overlayVersion === 'poe1' ? 'poe1Modifiers' : 'modifiers'),
                merchantHistory: this.overlayVersion === 'poe2' && !!this.featureService?.isFeatureEnabled('merchant')
            }
        });
    }

    private computeLevelingOnlyMode(): boolean {
        if (!this.featureService) return false;

        try {
            const config = this.featureService.getConfig();
            console.log('[LevelingOnly] Evaluating with config.tools:', config.tools);
            
            // Check if leveling overlay is enabled for the current game mode
            const isLevelingEnabled = this.overlayVersion === 'poe1'
                ? config.tools?.enabled && config.tools.subcategories?.poe1Leveling
                : config.tools?.enabled && config.tools.subcategories?.poe2Leveling;
            
            if (!isLevelingEnabled) {
                return false;
            }

            // Check game-specific features based on overlay version
            const otherFlags = this.overlayVersion === 'poe1'
                ? [
                    config.poe1Modifiers,
                    config.poe1Crafting?.enabled,
                    config.poe1Character?.enabled,
                    config.poe1Items?.enabled,
                    config.merchant,
                    config.tools.subcategories.poe1Regex,
                    config.tools.subcategories.poe1Vorici
                  ]
                : [
                    config.modifiers,
                    config.crafting?.enabled,
                    config.character?.enabled,
                    config.items?.enabled,
                    config.merchant,
                    config.tools.subcategories.regex
                  ];

            const isLevelingOnly = otherFlags.every(flag => !flag);
            console.log('[LevelingOnly] Other feature flags:', otherFlags, '=>', isLevelingOnly);
            return isLevelingOnly;
        } catch (error) {
            console.warn('[Hotkey] Failed to evaluate leveling-only mode', error);
            return false;
        }
    }

    private shouldRouteHotkeyToLeveling(): boolean {
        return this.levelingOnlyMode;
    }

    private handleLevelingOnlyHotkey(): void {
        try {
            if (this.isOverlayVisible) {
                this.hideOverlay();
            }

            this.ensureLevelingWindow().toggle();
        } catch (error) {
            console.error('[Hotkey] Failed to toggle leveling window:', error);
        }
    }

    // Global keyboard shortcuts and simulation logic
    private registerShortcuts(accelerator = this.getHotkeyKey()): boolean {
        if (this.currentRegisteredHotkey === accelerator) return true;
        
        // Define handlers
        const captureHandler = async () => {
            if (captureSettingsShortcut(accelerator)) return;
            if (this.priceWindow?.open && !this.priceWindow.stayOpen) return this.priceWindow.close(true);
            if (this.shouldRouteHotkeyToLeveling()) {
                this.handleLevelingOnlyHotkey();
                return;
            }
            if (this.isOverlayVisible && !this.pinned) {
                this.hideOverlay();
                return;
            }

            await this.handleItemHotkey('craft');
        };
        // Keep the previous binding when another app has already reserved it.
        try {
            if (!globalShortcut.register(accelerator, captureHandler)) return false;
            if (this.currentRegisteredHotkey) globalShortcut.unregister(this.currentRegisteredHotkey);
            this.currentRegisteredHotkey = accelerator;
            return true;
        } catch (e) {
            console.error(`[Hotkey] Failed to register ${accelerator}:`, e);
            return false;
        }
    }

    // IPC handlers
    private setupIPC() {
        ipcMain.handle('get-bundled-image-path', (_event, localPath: string) => this.bundledImageUrl(localPath));
        const resyncGuideHotkeys = () => setImmediate(() => this.syncPriceShortcut());
        ipcMain.on('leveling-hotkey-update', resyncGuideHotkeys);
        ipcMain.on('leveling-custom-hotkeys-update', resyncGuideHotkeys);
        // Shared by the overlay, guide and settings. Register once per app.
        ipcMain.on('settings-install-update-now', () => {
            if (!this.updateDownloaded) return;
            // The updater starts Setup as a child, then exits before Setup can
            // inspect our windows. Pass the state only to that launch.
            const overlay = this.overlayWindow;
            const visible = overlay && !overlay.isDestroyed() && overlay.isVisible() && !overlay.isMinimized();
            const previous = process.env.XILEHUD_UPDATE_TRAY;
            try {
                process.env.XILEHUD_UPDATE_TRAY = visible || this.levelingWindow?.isShownOnDesktop() ? '0' : '1';
                autoUpdater?.quitAndInstall(false, true);
            } catch (error) {
                console.error('[Settings] Install update failed:', error);
            } finally {
                if (previous === undefined) delete process.env.XILEHUD_UPDATE_TRAY;
                else process.env.XILEHUD_UPDATE_TRAY = previous;
            }
        });

        ipcMain.on('open-settings', () => {
            this.openSettings().catch((err) => console.error('[IPC:open-settings] Error:', err));
        });

        ipcMain.on('open-releases-page', () => {
            try {
                const promise = shell.openExternal(RELEASES_URL);
                if (promise && typeof (promise as Promise<void>).catch === 'function') {
                    (promise as Promise<void>).catch((err) => console.error('[IPC:open-releases-page] Error:', err));
                }
            } catch (err) {
                console.error('[IPC:open-releases-page] Error:', err);
            }
        });

        // Register bulk data handlers
        const catalogs = registerDataIpc({
            modifierDatabase: this.modifierDatabase,
            getDataDir: () => this.getDataDir(),
            invalidateDataDir: () => { this.dataDirCache = {}; },
            getUserConfigDir: () => this.getUserConfigDir(),
            getOverlayVersion: () => this.overlayVersion,
            validateDataDir: (dirPath) => this.validateDataDirCandidate(dirPath, this.overlayVersion)
        });
        if (this.overlayVersion === 'poe1') this.itemParser.setPoe1CurrencyLookup(catalogs.hasPoe1Currency);

        // Feature configuration IPC handlers
        ipcMain.handle('get-enabled-features', () => {
            try {
                const config = this.featureService?.getConfig() || this.buildDisabledFeatureConfig();

                console.log('[IPC:get-enabled-features] Resolved config:', JSON.stringify({
                    tools: config.tools,
                    poe1Tools: config.tools?.subcategories,
                    overlayVersion: this.overlayVersion
                }));

                if (this.overlayVersion === 'poe1') {
                    const disabled = this.buildDisabledFeatureConfig();

                    return {
                        ...disabled,
                        merchant: config.merchant ?? disabled.merchant,
                        poe1Modifiers: config.poe1Modifiers ?? disabled.poe1Modifiers,
                        poe1Crafting: {
                            enabled: config.poe1Crafting?.enabled ?? disabled.poe1Crafting.enabled,
                            subcategories: {
                                runegrafts: config.poe1Crafting?.subcategories?.runegrafts ?? disabled.poe1Crafting.subcategories.runegrafts,
                                scarabs: config.poe1Crafting?.subcategories?.scarabs ?? disabled.poe1Crafting.subcategories.scarabs,
                                currency: config.poe1Crafting?.subcategories?.currency ?? disabled.poe1Crafting.subcategories.currency,
                                essences: config.poe1Crafting?.subcategories?.essences ?? disabled.poe1Crafting.subcategories.essences,
                                fossils: config.poe1Crafting?.subcategories?.fossils ?? disabled.poe1Crafting.subcategories.fossils,
                                embers: config.poe1Crafting?.subcategories?.embers ?? disabled.poe1Crafting.subcategories.embers,
                                horticrafting: config.poe1Crafting?.subcategories?.horticrafting ?? disabled.poe1Crafting.subcategories.horticrafting,
                                bestiary: config.poe1Crafting?.subcategories?.bestiary ?? disabled.poe1Crafting.subcategories.bestiary
                            }
                        },
                        poe1Character: {
                            enabled: config.poe1Character?.enabled ?? disabled.poe1Character.enabled,
                            subcategories: {
                                ascendancyNotables: config.poe1Character?.subcategories?.ascendancyNotables ?? disabled.poe1Character.subcategories.ascendancyNotables,
                                divinationCards: config.poe1Character?.subcategories?.divinationCards ?? disabled.poe1Character.subcategories.divinationCards,
                                anointments: config.poe1Character?.subcategories?.anointments ?? disabled.poe1Character.subcategories.anointments,
                                tattoos: config.poe1Character?.subcategories?.tattoos ?? disabled.poe1Character.subcategories.tattoos,
                                gems: config.poe1Character?.subcategories?.gems ?? disabled.poe1Character.subcategories.gems
                            }
                        },
                        poe1Items: {
                            enabled: config.poe1Items?.enabled ?? disabled.poe1Items.enabled,
                            subcategories: {
                                uniques: config.poe1Items?.subcategories?.uniques ?? disabled.poe1Items.subcategories.uniques,
                                bases: config.poe1Items?.subcategories?.bases ?? disabled.poe1Items.subcategories.bases,
                                keepers: config.poe1Items?.subcategories?.keepers ?? disabled.poe1Items.subcategories.keepers
                            }
                        },
                        tools: {
                            enabled: config.tools?.enabled ?? disabled.tools.enabled,
                            subcategories: {
                                regex: false,
                                poe1Regex: config.tools?.subcategories?.poe1Regex ?? disabled.tools.subcategories.poe1Regex,
                                poe1Vorici: config.tools?.subcategories?.poe1Vorici ?? disabled.tools.subcategories.poe1Vorici,
                                poe1Leveling: config.tools?.subcategories?.poe1Leveling ?? disabled.tools.subcategories.poe1Leveling
                            }
                        }
                    };
                }

                return config;
            } catch (e) {
                console.error('[IPC:get-enabled-features] Error:', e);
                return this.buildDisabledFeatureConfig();
            }
        });

        // Feature configuration save is now handled directly by featureSplash.ts
        // (no IPC handler needed - saves config and shows restart dialog there)

        // Font size handlers
        ipcMain.handle('get-font-size', () => {
            try {
                return this.settingsService?.get('fontSize') || 100;
            } catch (e) {
                console.error('[IPC:get-font-size] Error:', e);
                return 100;
            }
        });

        ipcMain.handle('check-updates', () => this.updates.check());

        // Open external URLs in system browser
        ipcMain.handle('open-external', async (_e, url: string) => {
            try {
                if (!url || typeof url !== 'string') {
                    console.warn('[IPC:open-external] Invalid URL:', url);
                    return { success: false, error: 'Invalid URL' };
                }
                await shell.openExternal(url);
                return { success: true };
            } catch (err: any) {
                console.error('[IPC:open-external] Error:', err);
                return { success: false, error: err?.message || 'Failed to open external URL' };
            }
        });
        // Remaining handlers below...

        // Open a lightweight transparent popout window for a modifier section (anchored to overlay)
        try { ipcMain.removeHandler('open-mod-popout'); } catch {}
        ipcMain.handle('open-mod-popout', async (_e, payload: any) => {
            try {
                const json = JSON.stringify(payload || {});
                const b64 = Buffer.from(json, 'utf8').toString('base64');
                const win = new BrowserWindow({
                    ...popoutBounds(this.overlayWindow, 320, 260, this.modPopoutWindows.size * 26),
                    frame: false,
                    alwaysOnTop: true,
                    skipTaskbar: false,
                    resizable: true,
                    transparent: true,
                    show: true,
                    webPreferences: { contextIsolation: true, nodeIntegration: false }
                });
                trackOverlayWindow(`modifier-${win.id}`, win);
                this.modPopoutWindows.add(win);
                win.on('closed', () => { this.modPopoutWindows.delete(win); });
                const html = buildModPopoutHtml(b64);
                win.loadURL('data:text/html;base64,' + Buffer.from(html, 'utf8').toString('base64'));
                return { ok: true };
            } catch (e: any) {
                return { ok: false, error: e?.message || 'failed' };
            }
        });

        // Live tab: saved trade live searches for the current game.
        let travelLog: LiveCheckLog | undefined;
        this.live = new LiveFeature({
            searchId: async (game, league, body) => {
                const { editedSearchId, priceMarketGate } = await import('./price/priceWindow.js');
                this.priceGate = priceMarketGate;
                priceMarketGate.blockUntil(this.tradeBlockedUntil);
                const signedInMode = this.settingsService?.get('priceCheck')?.[game]?.signedInMode === true;
                return editedSearchId({ game, league, signedInMode, body });
            },
            startCooldown: {
                get: () => this.settingsService?.get('liveStartBlockedUntil') ?? 0,
                set: until => this.settingsService?.set('liveStartBlockedUntil', until)
            },
            store: {
                get: () => this.settingsService?.get('liveSearches'),
                set: value => this.settingsService?.set('liveSearches', value)
            },
            cardStore: {
                get: () => this.settingsService?.get('liveCards'),
                set: value => this.settingsService?.set('liveCards', value)
            },
            openLive: () => this.openTrayTab('live'),
            login: () => this.openLiveLoginWindow(),
            sharedGate: {
                blockedUntil: () => this.priceGate?.blockedUntil() ?? 0,
                blockUntil: ms => {
                    this.tradeBlockedUntil = Math.max(this.tradeBlockedUntil, ms);
                    this.priceGate?.blockUntil(ms);
                }
            },
            onTravelState: (id, state) => this.priceWindow?.travelState(id, state),
            onTravelResponse: info => {
                // Scrubbed Travel answers for testers only, to learn what the site
                // sends when an item is in demand.
                try {
                    if (!travelLog) {
                        const dir = testLogDir();
                        if (!dir) return;
                        const created = travelLog = new LiveCheckLog(dir);
                        void readSessionCookie(POE2_TRADE_ORIGIN).then(v => created.addSecret(v));
                        void readSessionCookie().then(v => created.addSecret(v));
                    }
                    travelLog.write('live-travel-response', {
                        game: info.game, url: info.url, status: info.status,
                        headers: pickHeaders(info.headers), body: scrubText(info.body)
                    });
                } catch {}
            },
            game: () => this.overlayVersion === 'poe1' ? 'poe1' : 'poe2',
            overlay: () => this.overlayWindow
        });
        this.live.register();

        // History popout handlers extracted
        registerHistoryPopoutIpc({
            historyPopoutWindowRef: { current: this.historyPopoutWindow },
            overlayWindow: () => this.overlayWindow
        });

        // Floating button IPC handlers
        ipcMain.on('floating-button-clicked', () => {
            console.log('[FloatingButton] Button clicked');
            this.toggleOverlayFromButton();
        });

        ipcMain.on('floating-button-pin-toggled', () => {
            console.log('[FloatingButton] Pin toggled');
            this.floatingButton?.togglePin();
        });

        ipcMain.on('floating-button-close', () => {
            console.log('[FloatingButton] Close button clicked');
            this.floatingButton?.hide();
        });

        ipcMain.on('hide-overlay', () => {
            this.hideOverlay();
        });

        // Show gem details in main overlay
        ipcMain.on('show-gem-details', (_event, gemName: string) => {
            if (!gemName || !this.overlayWindow || this.overlayWindow.isDestroyed() ||
                !this.featureService?.isCategoryEnabled('Gems', this.overlayVersion)) return;

            this.activeCapture?.abort();
            this.hideTargetIndicator();
            this.finishGameReturn(false);
            this.pendingOverlayMessages.clear();
            if (this.overlayVersion === 'poe1') {
                this.safeSendToOverlay('show-poe1-gem-detail', { gemName });
            } else {
                this.safeSendToOverlay('invoke-action', 'gems', gemName);
            }
            // showOverlay(undefined) would immediately restore the previous tab.
            this.bringOverlayToFront({ focus: true });
        });

        // Pinned toggle
        ipcMain.on('set-pinned', (_event, pinned: boolean) => {
            this.pinned = !!pinned;
            this.syncMouseHook();
            if (this.overlayWindow) {
                this.overlayWindow.webContents.send('pinned-changed', this.pinned);
            }
        });

        // Resize height only
        ipcMain.on('resize-overlay-height', (_event, newHeight: number) => {
            if (!this.overlayWindow) return;
            const [currentW] = this.overlayWindow.getSize();
            const minH = this.overlayWindow.getMinimumSize()[1] || 400;
            const maxH = screen.getDisplayMatching(this.overlayWindow.getBounds()).workArea.height;
            const clamped = Math.max(minH, Math.min(newHeight, maxH));
            this.overlayWindow.setSize(currentW, clamped);
        });

        // The public trade page can redirect even when Merchant History works.
        // Check only local availability here. The history response confirms access.
        ipcMain.handle('poe-get-session', async () => {
            const cookiePresent = await this.hasPoeSession();
            return { loggedIn: cookiePresent, cookiePresent, accountName: cookiePresent ? this.poeAccountName : null };
        });

        ipcMain.handle('poe-login', () => this.openPoeLoginWindow());

        ipcMain.handle('poe-fetch-history', async (_e, league: string) => {
            // Rate limiter handles ALL timing - no manual interval checks
            const targetLeague = (typeof league === 'string' && league.trim()) ? league.trim() : this.merchantHistoryLeague;
            // Selecting a league on first launch is allowed before logging in.
            // Don't spend a request or record an expired login on a fresh profile.
            if (!(await this.hasPoeSession())) {
                return { ok: false, loginRequired: true, league: targetLeague };
            }
            const { ok, status, data, headers, error, rateLimited, retryAfter, local, leagueEnded } = await this.fetchPoeHistory(targetLeague);
            
            if (status === 401) this.poeAccountName = null;

            return { 
                ok, 
                status, 
                data,
                // The renderer only needs the request budget.
                headers: headers && Object.fromEntries(Object.entries(headers).filter(([name]) =>
                    name.startsWith('x-rate-limit-') || name === 'retry-after')),
                error,
                rateLimited,
                retryAfter,
                local,
                leagueEnded,
                accountName: this.poeAccountName, 
                lastFetchAt: ok ? Date.now() : 0,
                league: targetLeague
            };
        });

        ipcMain.handle('poe-get-rate-limit-status', async () => {
            const budget = rateLimiter.canRequest();
            const status = rateLimiter.getStatus();
            return { budget, status };
        });

        ipcMain.handle('poe-get-saved-rate-limit-headers', async () => {
            return rateLimiter.getCurrentHeaders();
        });


        ipcMain.handle('poe-open-history-window', async () => {
            if (this.historyWindow && !this.historyWindow.isDestroyed()) {
                this.historyWindow.focus();
                return true;
            }
            const win = new BrowserWindow({
                width: 1200,
                height: 900,
                title: 'PoE Trade History',
                webPreferences: { contextIsolation: true, nodeIntegration: false },
                icon: ((): string | undefined => {
                    for (const p of [
                        path.join(process.resourcesPath || '', 'build', 'icon.ico'),
                        path.join(process.resourcesPath || '', 'icon.ico'),
                        path.join(__dirname, '..', '..', 'build', 'icon.ico'),
                        path.join(__dirname, '..', '..', 'xilehudICO.ico'),
                        path.join(process.cwd(), 'packages', 'overlay', 'build', 'icon.ico'),
                        path.join(process.cwd(), 'packages', 'overlay', 'xilehudICO.ico')
                    ]) { try { if (fs.existsSync(p)) return p; } catch {} }
                    return undefined;
                })()
            });
            this.historyWindow = win;
            win.on('closed', () => { this.historyWindow = null; });
            const tradeRoot = this.overlayVersion === 'poe1' ? 'trade' : 'trade2';
            win.loadURL('https://www.pathofexile.com/' + tradeRoot + '/history');
            // Optional: uncomment to help debug
            // win.webContents.openDevTools({ mode: 'detach' });
            return true;
        });

        // Removed: poe-scrape-open-history (deprecated scraping approach)

        ipcMain.handle('history-get-league', async () => {
            const leagueKey = this.getLeagueSettingKey();
            const sourceKey = this.getLeagueSourceSettingKey();
            const storedLeagueRaw = this.settingsService?.get(leagueKey);
            const storedSource = this.settingsService?.get(sourceKey);
            const hasStoredPreference = storedSource === 'manual'
                && typeof storedLeagueRaw === 'string'
                && storedLeagueRaw.trim().length > 0;

            return {
                league: this.merchantHistoryLeague,
                source: this.merchantHistoryLeagueSource,
                hasStoredPreference
            };
        });

        ipcMain.handle('history-set-league', async (_event, payload: { league?: string; source?: 'auto' | 'manual' }) => {
            const nextLeagueRaw = typeof payload?.league === 'string' ? payload.league.trim() : '';
            const nextLeague = nextLeagueRaw || this.merchantHistoryLeague || this.getDefaultLeague();
            const nextSource: 'auto' | 'manual' = payload?.source === 'manual' ? 'manual' : 'auto';

            const leagueChanged = nextLeague !== this.merchantHistoryLeague;
            const sourceChanged = nextSource !== this.merchantHistoryLeagueSource;

            this.merchantHistoryLeague = nextLeague;
            this.merchantHistoryLeagueSource = nextSource;

            if ((leagueChanged || sourceChanged) && this.settingsService) {
                const leagueKey = this.getLeagueSettingKey();
                const sourceKey = this.getLeagueSourceSettingKey();
                
                const manual = this.merchantHistoryLeagueSource === 'manual';
                this.settingsService.setMany({
                    [leagueKey]: manual ? this.merchantHistoryLeague : undefined,
                    [sourceKey]: manual ? this.merchantHistoryLeagueSource : undefined
                });
            }

            return {
                league: this.merchantHistoryLeague,
                source: this.merchantHistoryLeagueSource
            };
        });

        // Public prices only. Price requests carry no account or individual sale data.
        const prices = this.historyPrices = new HistoryPrices(this.getUserConfigDir(), url => net.fetch(url, {
            credentials: 'omit', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(12_000),
            headers: { Accept: 'application/json', 'User-Agent': 'XileHUD/' + app.getVersion() }
        }));
        ipcMain.handle('currency-quote', async (event, game: OverlayVersion, name: string) => {
            if (event.sender !== this.overlayWindow?.webContents || !this.overlayWindow.isVisible() ||
                game !== this.overlayVersion || typeof name !== 'string' || !name.trim() || name.length > 150) return;
            const league = this.merchantHistoryLeague || this.getDefaultLeague();
            const rates = await readLocalRates(prices, game, league, [name], Date.now(), true);
            if (game === this.overlayVersion && league === (this.merchantHistoryLeague || this.getDefaultLeague())) {
                return { league, rates };
            }
        });
        ipcMain.handle('history-hourly-prices', (event, league: string, query: PriceQuery, online: boolean) => {
            if (event.sender !== this.overlayWindow?.webContents || league !== (this.merchantHistoryLeague || this.getDefaultLeague())) {
                return { prices: {}, more: false };
            }
            if (online && !this.overlayWindow.isVisible()) {
                return { prices: {}, more: true, paused: true };
            }
            return prices.read(this.overlayVersion, league, query, online === true);
        });

        // Local merchant history persistence (per-league)
        try { ipcMain.removeHandler('history-load'); } catch {}
        try { ipcMain.removeHandler('history-save'); } catch {}
        const histories = new MerchantHistoryStore();
        ipcMain.handle('history-load', (_e, league?: string) => {
            const target = league || this.merchantHistoryLeague || this.getDefaultLeague();
            return histories.load(this.historyFile(target), target);
        });
        ipcMain.handle('history-save', (_e, store: any, league?: string) => {
            const target = league || this.merchantHistoryLeague || this.getDefaultLeague();
            return histories.save(this.historyFile(target), target, store);
        });

        // Settings get/set for auto-cleanup flag
        try { ipcMain.removeHandler('get-setting'); } catch {}
        try { ipcMain.removeHandler('set-setting'); } catch {}
        try { ipcMain.removeHandler('get-my-mods-enabled'); } catch {}
        ipcMain.handle('get-setting', async (_e, key: string) => {
            try {
                return this.settingsService?.get(key as keyof UserSettings);
            } catch (e) {
                console.error(`[IPC:get-setting] Error getting ${key}:`, e);
                return undefined;
            }
        });
        ipcMain.handle('set-setting', async (_e, key: string, value: any) => {
            try {
                this.settingsService?.set(key as keyof UserSettings, value);
                return { ok: true };
            } catch (e: any) {
                console.error(`[IPC:set-setting] Error setting ${key}:`, e);
                return { ok: false, error: e?.message };
            }
        });
        ipcMain.handle('get-my-mods-enabled', async () => {
            try {
                return this.settingsService?.get('myModsEnabled') || false;
            } catch (e) {
                console.error('[IPC:get-my-mods-enabled] Error:', e);
                return false;
            }
        });

        // Auto-cleanup merchant history (silent, no prompts)
        try { ipcMain.removeHandler('cleanup-merchant-history-auto'); } catch {}
        ipcMain.handle('cleanup-merchant-history-auto', async () => {
            try {
                const configDir = this.getUserConfigDir();
                const cleanupResult = await MerchantHistoryCleanupService.cleanupAllLeagues(configDir);
                
                if (cleanupResult.success && (cleanupResult.totalRemoved > 0 || cleanupResult.totalMerged > 0)) {
                    console.log(`[HistoryAutoCleanup] Cleaned: ${cleanupResult.totalMerged} merged, ${cleanupResult.totalRemoved} removed`);
                    
                    // Notify renderer to refresh history
                    if (this.overlayWindow && !this.overlayWindow.isDestroyed()) {
                        this.overlayWindow.webContents.send('history-cleaned', cleanupResult);
                    }
                }
                
                return cleanupResult;
            } catch (e) {
                console.error('[HistoryAutoCleanup] Failed:', e);
                return {
                    success: false,
                    results: [],
                    totalRemoved: 0,
                    totalMerged: 0,
                    error: e instanceof Error ? e.message : String(e)
                };
            }
        });

        // Fallback scraping handlers removed
    }

    // ---- Merchant history settings migration ----
    /**
     * Migrate legacy single merchantHistoryLeague setting to version-specific settings
     */
    private async migrateMerchantHistorySettings(): Promise<void> {
        if (!this.settingsService) return;
        
        try {
            const legacyLeague = this.settingsService.get('merchantHistoryLeague');
            const legacySource = this.settingsService.get('merchantHistoryLeagueSource');
            
            // Only migrate if legacy settings exist and version-specific ones don't
            if (legacyLeague && typeof legacyLeague === 'string') {
                const trimmedLegacy = legacyLeague.trim();
                
                // Determine which version this league belongs to based on league name
                const poe1League = resolvePoe1Preference(trimmedLegacy);
                const poe2League = resolvePoe2Preference(trimmedLegacy);
                
                // If it's the current version's league, migrate it
                if (poe1League && (this.overlayVersion === 'poe1' || !poe2League)) {
                    const existingPoe1 = this.settingsService.get('merchantHistoryLeaguePoe1');
                    if (!existingPoe1) {
                        this.settingsService.set('merchantHistoryLeaguePoe1', poe1League);
                        this.settingsService.set('merchantHistoryLeagueSourcePoe1', legacySource || 'auto');
                        console.log('[Migration] Migrated PoE1 league from legacy setting:', trimmedLegacy);
                    }
                } else if (poe2League) {
                    const existingPoe2 = this.settingsService.get('merchantHistoryLeaguePoe2');
                    if (!existingPoe2) {
                        this.settingsService.set('merchantHistoryLeaguePoe2', poe2League);
                        this.settingsService.set('merchantHistoryLeagueSourcePoe2', legacySource || 'auto');
                        console.log('[Migration] Migrated PoE2 league from legacy setting:', trimmedLegacy);
                    }
                }
                
                // Clear legacy settings after successful migration
                this.settingsService.clear('merchantHistoryLeague');
                this.settingsService.clear('merchantHistoryLeagueSource');
            }
        } catch (err) {
            console.warn('[Migration] Failed to migrate merchant history settings:', err);
        }
    }

    // ---- Legacy merchant-history migration ----
    private async migrateLegacyMerchantHistory(): Promise<void> {
        try {
            const cfgDir = this.getUserConfigDir();
            
            // Check if migration has already been completed
            const migrationFlagFile = path.join(cfgDir, '.merchant-history-migration-done');
            if (fs.existsSync(migrationFlagFile)) {
                return; // Migration already done, skip
            }
            
            // STEP 1: Migrate per-league files WITHOUT game version prefix to new format WITH prefix
            // This handles the most recent format (merchant-history-{league}.json -> merchant-history-{gameVersion}-{league}.json)
            try {
                const allFiles = fs.readdirSync(cfgDir);
                // Only match files that DON'T already have poe1/poe2 prefix
                const oldFormatPattern = /^merchant-history-(?!poe[12]-)(.+)\.json$/;
                
                for (const file of allFiles) {
                    const match = file.match(oldFormatPattern);
                    if (!match) continue;
                    
                    const leaguePart = match[1];
                    const oldPath = path.join(cfgDir, file);
                    
                    // Determine which game version this league belongs to
                    let gameVersion: 'poe1' | 'poe2';
                    if (resolvePoe1Preference(leaguePart.replace(/_/g, ' ')) && !/^(standard|hardcore)$/i.test(leaguePart)) {
                        gameVersion = 'poe1';
                    } else {
                        // Keep the original league name when moving older PoE2 files.
                        gameVersion = 'poe2';
                    }
                    
                    const newPath = path.join(cfgDir, `merchant-history-${gameVersion}-${leaguePart}.json`);
                    
                    // Only migrate if new file doesn't exist
                    if (!fs.existsSync(newPath)) {
                        console.log(`[Migration] Renaming ${file} to merchant-history-${gameVersion}-${leaguePart}.json`);
                        fs.renameSync(oldPath, newPath);
                    } else {
                        console.log(`[Migration] Skipping ${file} - new format file already exists`);
                    }
                }
            } catch (migErr) {
                console.warn('[Migration] Failed to migrate per-league history files:', migErr);
            }
            
            // STEP 2: Migrate original single-file format (merchant-history.json) if it still exists
            const oldFile = path.join(cfgDir, 'merchant-history.json');
            
            // Keep historical entries separate from newly selected challenge leagues.
            if (fs.existsSync(oldFile)) {
                const raw = fs.readFileSync(oldFile, 'utf8');
                const json = JSON.parse(raw);
                
                // Create a backup
                const backupFile = path.join(cfgDir, 'merchant-history-legacy-backup.json');
                fs.writeFileSync(backupFile, raw);
                
                const recordedLeague = typeof json?.league === 'string' ? json.league.trim() : '';
                const targetLeague = recordedLeague || 'Legacy';
                const safeLeagueName = targetLeague.replace(/[^a-zA-Z0-9_-]/g, '_');
                const gameVersion = this.overlayVersion;
                const newFile = path.join(cfgDir, `merchant-history-${gameVersion}-${safeLeagueName}.json`);
                
                // Only migrate if the new file doesn't exist or is empty
                if (!fs.existsSync(newFile)) {
                    const entries = Array.isArray(json?.entries) ? json.entries : [];
                    const totals = json?.totals && typeof json.totals === 'object' ? json.totals : {};
                    const lastSync = Number(json?.lastSync || 0) || 0;
                    const lastFetchAt = Number(json?.lastFetchAt || 0) || 0;
                    
                    const migratedData = {
                        entries,
                        totals,
                        lastSync,
                        lastFetchAt,
                        league: targetLeague
                    };
                    
                    fs.writeFileSync(newFile, JSON.stringify(migratedData, null, 2));
                }
                
                // Rename old file to .migrated so we don't re-migrate
                const migratedFile = path.join(cfgDir, 'merchant-history.json.migrated');
                fs.renameSync(oldFile, migratedFile);
            }
            
            // Mark migration as complete
            try {
                fs.writeFileSync(migrationFlagFile, new Date().toISOString());
                console.log('[Migration] Merchant history migration completed successfully');
            } catch {}
        } catch (e) {
            console.error('[Migration] Failed to migrate legacy merchant history:', e);
        }
    }

    // (Removed legacy direct network helpers)
}

// Single instance lock: only allow one instance of the app to run
// If user tries to run the app again, focus the existing instance instead
const gotTheLock = app.requestSingleInstanceLock();

// An installer may race with a normal exit. Never start a fresh overlay for a quit request.
const quitForPatch = '--xilehud-quit-for-patch';
if (!gotTheLock || process.argv.includes(quitForPatch)) {
    // Another instance is already running, quit this one
    console.log('[SingleInstance] Another instance is already running. Quitting...');
    app.quit();
} else {
    // This is the first instance
    app.on('second-instance', (event, commandLine, workingDirectory) => {
        if (commandLine.includes(quitForPatch)) {
            if (autoUpdater) autoUpdater.autoInstallOnAppQuit = false;
            app.quit();
            return;
        }
        console.log('[SingleInstance] Second instance detected. Focusing existing overlay...');
        
        // Find the OverlayApp instance and show its windows
        // Since OverlayApp is instantiated below, we need to handle this via a global reference
        if ((global as any).__overlayAppInstance) {
            const overlayApp = (global as any).__overlayAppInstance;
            overlayApp.showConfiguredOverlay();
        }
    });

    // Start the application
    const overlayApp = new OverlayApp();
    
    // Store global reference for second-instance handler
    (global as any).__overlayAppInstance = overlayApp;
}

// Helpers outside the class for path resolution might also be methods on the class.
