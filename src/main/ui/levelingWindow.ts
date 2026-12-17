import { BrowserWindow, screen, ipcMain, globalShortcut } from 'electron';
import { SettingsService, type CustomHotkey, type GuideRun } from '../services/settingsService.js';
import { buildLevelingPopoutHtml } from '../popouts/levelingPopoutTemplate.js';
import { fitToWorkArea, keepWindowReachable, rememberWindowBounds } from './windowBounds.js';
import { registerOverlayWindow, bringToFront, withOverlayDialog } from './windowZManager.js';
import { disableWindowTransitions, runningGamePath } from './windowsOverlay.js';
import { CampaignZones, passivePointGrant, type CampaignZone } from '../services/campaignZones.js';
import { openLevelingSettingsSplash, updateClientTracking } from './levelingSettingsSplash.js';
import { openPobInfoBar, closePobInfoBar, updatePobInfoBar, isPobInfoBarOpen } from './pobInfoBar.js';
import { openLevelingGemsWindow, updateLevelingGemsWindow, updateLevelingGemsWindowBuild, updateLevelingGemsWindowCharacterLevel, closeLevelingGemsWindow, isGemsWindowOpen, setGemsAutoDetect } from './levelingGemsWindow.js';
import { openLevelingNotesWindow, updateNotesWindow, closeNotesWindow, isNotesWindowOpen } from './levelingNotesWindow.js';
import { openLevelingGearWindow, updateGearWindow, updateGearWindowContext, setGearAutoDetect, closeGearWindow, isGearWindowOpen } from './levelingGearWindow.js';
import { createPassiveTreeWindow, sendTreeData, updateTreeWindowContext, setTreeAutoDetect, setTreeNodeDetails, isTreeWindowOpen, closeTreeWindow } from '../windows/levelingTreeWindow.js';
import { levelingHotkeyManager } from '../hotkeys/levelingHotkeyManager.js';
import { executeLogout, typeInChat, typeInStashSearch } from '../utils/chatCommand.js';
import fs from 'fs';
import path from 'path';
import { app } from 'electron';
import { StringDecoder } from 'string_decoder';
import type { OverlayVersion } from '../../types/overlayVersion.js';
import { planGuideGems } from '../../shared/pob/gemQuestMatcher.js';
import { 
  parsePobCode, 
  extractUniqueGems, 
  enrichGemSocketGroups,
  enrichSkillSets,
  matchGemsToQuestSteps,
  POB_GEM_DATA_VERSION,
  repairStoredPobBuildGems,
  calculateTreeProgressionByAct,
  calculateTreeProgressionFromHistory,
  createEmptyBuildsList,
  addBuild,
  deleteBuild,
  renameBuild,
  setActiveBuild,
  getActiveBuild,
  getAllBuilds,
  getNodeLookup,
  resolvePoe1TreeVersion,
  resolvePoe2TreeKey,
  getSkillTree,
  LATEST_POE2_TREE,
  migrateLegacyBuild,
  extractWeaponType,
  hasWrongQuarterstaffProgression,
  buildWeaponBaseProgression,
  processWeaponBases,
} from '../../shared/pob/index.js';
import { fetchMobalyticsBuild, convertMobalyticsToPobBuild } from '../../shared/mobalytics/index.js';
import { fetchMaxrollBuild, convertMaxrollToPobBuild } from '../../shared/maxroll/index.js';
import type { 
  StoredPobBuild, 
  PobBuildsList, 
  ParsedPobBuild, 
  GemRequirement, 
  GemSocketGroup, 
  TreeSpec,
  PobBuildEntry
} from '../../shared/pob/types.js';

const CLIENT_TXT_STARTUP_TAIL_BYTES = 50_000;
const CLIENT_TXT_OVERLAP_BYTES = 128;
const CLIENT_TXT_CHUNK_BYTES = 64 * 1024;
const CLIENT_TXT_MAX_LINE_CHARS = 64 * 1024;
const CLIENT_TXT_YIELD_CHUNKS = 16;
const CLIENT_TXT_POLL_INTERVAL_MS = 500;
const CLIENT_TXT_RETRY_DELAY_MS = 500;
const CLIENT_TXT_MAX_RETRIES = 3;
const CLIENT_TXT_DISCOVERY_INTERVAL_MS = 10_000;
type TrackingPhase = 'off' | 'levels' | 'locating' | 'missing' | 'reading' | 'waiting' | 'outside' | 'tracking' | 'unreadable';
const CLIENT_TXT_LEVEL_REGEX = /^[^\[\]\r\n]{0,160}\[INFO Client(?: \d+)?\]\s*(?::\s*)?([\p{L}\p{N}\p{M}_-]+) \(([\p{L}\p{M}][\p{L}\p{M}\s'’-]*)\) is now level ([1-9]\d?|100)[.!]?\s*$/u;

const ULTRA_HOVER_ACTIVE_MS = 40;
const ULTRA_HOVER_AWAY_MS = 70;
const ULTRA_HOVER_NEAR_MARGIN_PX = 160;
const ULTRA_HOVER_BOUNDS_REFRESH_MS = 1000;

export interface LevelingWindowParams {
  settingsService: SettingsService;
  overlayVersion: OverlayVersion;
}

export class LevelingWindow {
  private window: BrowserWindow | null = null;
  private settingsService: SettingsService;
  private overlayVersion: OverlayVersion;
  private levelingData: any = null;
  private zoneRegistry: any = null;
  private completedSteps: Set<string> = new Set();
  private layoutMode: 'tall' | 'wide' = 'tall';
  private isWideMode = false;
  private registeredHotkeys: string[] = [];
  // Ultra-mode hover tracker
  private ultraHoverInterval: NodeJS.Timeout | null = null;
  private ultraHeaderHeight = 0;
  private lastIgnoreMouseState = false;
  private ultraCachedBounds: Electron.Rectangle | null = null;
  private ultraLastBoundsAt = 0;

  constructor(params: LevelingWindowParams) {
    this.settingsService = params.settingsService;
    this.overlayVersion = params.overlayVersion;
    const saved = this.settingsService.get(this.getLevelingWindowKey());
    this.isWideMode = saved?.wideMode ?? false;
    this.loadLevelingData();
    this.loadZoneRegistry();
    this.campaignZones = new CampaignZones(this.zoneRegistry, this.levelingData);
    this.migratePoe2Interludes();
    this.loadProgress();
    this.registerIpcHandlers();
    this.registerHotkeys();
  }

  // Hotkeys are global again; no foreground gating.

  // Helper methods to get game-specific setting keys
  private getClientTxtPathKey(): 'clientTxtPathPoe1' | 'clientTxtPathPoe2' {
    return this.overlayVersion === 'poe1' ? 'clientTxtPathPoe1' : 'clientTxtPathPoe2';
  }

  private getClientTxtAutoDetectedKey(): 'clientTxtAutoDetectedPoe1' | 'clientTxtAutoDetectedPoe2' {
    return this.overlayVersion === 'poe1' ? 'clientTxtAutoDetectedPoe1' : 'clientTxtAutoDetectedPoe2';
  }

  private getClientTxtLastCheckedKey(): 'clientTxtLastCheckedPoe1' | 'clientTxtLastCheckedPoe2' {
    return this.overlayVersion === 'poe1' ? 'clientTxtLastCheckedPoe1' : 'clientTxtLastCheckedPoe2';
  }

  private getLevelingWindowKey(): 'levelingWindowPoe1' | 'levelingWindowPoe2' {
    return this.overlayVersion === 'poe1' ? 'levelingWindowPoe1' : 'levelingWindowPoe2';
  }

  show(): void {
    if (!this.window || this.window.isDestroyed()) {
      this.createWindow();
      this.startClientTxtWatcher();
    }
    if (!this.window || this.window.isDestroyed()) return;
    if (!this.window.isVisible()) {
      this.window.showInactive();
      this.applyIgnoreMouseEvents(false);
      if (this.ultraHeaderHeight) this.startUltraHoverTracker();
      this.settingsService.update(this.getLevelingWindowKey(), c => ({ ...c, enabled: true }));
    } else {
      bringToFront('leveling');
    }
  }

  close(): void {
    if (this.window && !this.window.isDestroyed()) {
      this.window.close();
    }
  }

  // A visibility toggle should preserve the current act timer and zone tracking.
  // The close button still releases the window and its watcher.
  hide(): void {
    if (!this.window || this.window.isDestroyed() || !this.window.isVisible()) return;
    this.stopUltraHoverTracker();
    this.window.hide();
    this.settingsService.update(this.getLevelingWindowKey(), c => ({ ...c, enabled: false }));
  }

  private applyIgnoreMouseEvents(enabled: boolean): void {
    if (!this.window || this.window.isDestroyed() || this.lastIgnoreMouseState === enabled) return;
    if (enabled && (!this.ultraHeaderHeight || !this.isVisible())) return;
    this.window.setIgnoreMouseEvents(enabled, { forward: enabled });
    this.lastIgnoreMouseState = enabled;
    if (!enabled && this.ultraHoverInterval && this.ultraHeaderHeight > 0 && this.isVisible()) {
      clearTimeout(this.ultraHoverInterval);
      this.ultraHoverInterval = setTimeout(() => this.checkUltraHover(), ULTRA_HOVER_ACTIVE_MS);
      this.ultraHoverInterval.unref?.();
    }
  }

  toggle(): void {
    this.isVisible() ? this.hide() : this.show();
  }

  forceToPrimaryMonitor(): void {
    if (!this.window || this.window.isDestroyed()) {
      console.warn('[LevelingWindow] Cannot force to primary - window not open');
      return;
    }
    
    const area = screen.getPrimaryDisplay().workArea;
    const { width, height } = this.window.getBounds();
    this.window.setBounds(fitToWorkArea({
      x: area.x + area.width - width - 20, y: area.y + 20, width, height
    }, area));
    this.savePosition();
    this.show();
  }

  isVisible(): boolean {
    return !!this.window && !this.window.isDestroyed() && this.window.isVisible();
  }

  isShownOnDesktop(): boolean {
    return this.isVisible() && !this.window!.isMinimized();
  }

  toggleWideMode(): void {
    this.isWideMode = !this.isWideMode;
    this.settingsService.update(this.getLevelingWindowKey(), (c) => ({
      ...c,
      wideMode: this.isWideMode,
    }));

    if (this.window && !this.window.isDestroyed()) {
      const { w, h } = this.getTargetSize();
      this.window.setSize(w, h);
      keepWindowReachable(this.window);
      this.window.webContents.send('leveling-layout-mode', this.isWideMode ? 'wide' : 'tall');
    }
  }

  private createWindow(): void {
    const saved = this.settingsService.get(this.getLevelingWindowKey());
    
    const area = screen.getPrimaryDisplay().workArea;
    const { w, h } = this.getTargetSize();
    const position = saved?.position ?? { x: area.x + area.width - w - 20, y: area.y + 20 };
    this.window = new BrowserWindow({
      ...fitToWorkArea({ ...position, width: w, height: h }),
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: true,
      hasShadow: false,
      show: false,  // Don't show window automatically - only when explicitly requested
      webPreferences: {
        nodeIntegration: true,
        contextIsolation: false,
        webSecurity: false,
        devTools: true,
      },
    });

    // The guide cannot take keyboard focus. Only reserve its DevTools
    // shortcut while visible, and only release it if registration succeeded.
    let ownsShortcut = false;
    const accelerator = 'CommandOrControl+Shift+I';
    const releaseShortcut = () => {
      if (ownsShortcut) globalShortcut.unregister(accelerator);
      ownsShortcut = false;
    };
    const invalidateBounds = () => { this.ultraCachedBounds = null; };
    this.window.on('move', invalidateBounds);
    this.window.on('resize', invalidateBounds);
    this.window.on('show', () => {
      if (ownsShortcut) return;
      try {
        ownsShortcut = globalShortcut.register(accelerator, () => {
          if (!this.isVisible() || !this.window) return;
          const contents = this.window.webContents;
          if (contents.isDevToolsOpened()) contents.closeDevTools();
          else contents.openDevTools({ mode: 'detach' });
        });
      } catch (error) {
        console.warn('[LevelingWindow] Could not register DevTools shortcut', error);
      }
    });
    this.window.on('hide', releaseShortcut);
    this.window.once('closed', releaseShortcut);

    disableWindowTransitions(this.window);
    registerOverlayWindow('leveling', this.window);

    // Load inline HTML (like floating button does)
    console.log(`[LevelingWindow] Loading window HTML via data URL...`);
    const dataUrl = this.buildDataUrl();
    this.window.loadURL(dataUrl);
    console.log(`[LevelingWindow] ✓ Window HTML loaded`);

    // Check if there's a saved PoB build and auto-open the info bar
    this.window.webContents.once('did-finish-load', () => {
      const saved = this.settingsService.get(this.getLevelingWindowKey());
      const pobBuild = this.getActivePobBuild();
      if (pobBuild) {
        const currentActIndex = (saved as any)?.currentActIndex ?? 0;
        openPobInfoBar({
          settingsService: this.settingsService,
          overlayVersion: this.overlayVersion,
          pobBuild: pobBuild,
          currentAct: currentActIndex + 1
        });
      }
    });

    rememberWindowBounds(this.window, ({ x, y, width, height }) => {
      this.settingsService.update(this.getLevelingWindowKey(), current => ({
        ...current, position: { x, y }, size: { width, height }
      }));
    });
    this.window.on('closed', () => {
      this.settingsService.update(this.getLevelingWindowKey(), c => ({ ...c, enabled: false }));
      console.log(`[LevelingWindow] Window 'closed' event fired`);
      // Clean up everything
      this.stopClientTxtWatcher();
      this.stopUltraHoverTracker();

      this.ultraHeaderHeight = 0;
      this.lastIgnoreMouseState = false;
      this.window = null;
    });

    // Setup IPC handlers
    this.setupIpcHandlers(this.window);
  }

  private setupIpcHandlers(win: BrowserWindow): void {
    ipcMain.removeHandler('leveling-toggle-wide');
    ipcMain.handle('leveling-toggle-wide', () => {
      this.toggleWideMode();
      return this.isWideMode;
    });

    ipcMain.removeHandler('leveling-close');
    ipcMain.handle('leveling-close', () => {
      this.close();
    });

    win.webContents.ipc.on('set-ignore-mouse-events', (_event, ignore: boolean) => {
      this.applyIgnoreMouseEvents(ignore);
    });
    win.webContents.ipc.on('ultra-mode-change', (_event, headerHeight: number) => {
      this.ultraHeaderHeight = headerHeight;
      if (headerHeight > 0) this.startUltraHoverTracker();
      else this.stopUltraHoverTracker();
    });
  }

  private getTargetSize(): { w: number; h: number } {
    const saved = this.settingsService.get(this.getLevelingWindowKey());

    if (saved?.size) {
      return { w: saved.size.width, h: saved.size.height };
    }

    if (this.isWideMode) {
      return { w: 800, h: 500 };
    }
    return { w: 380, h: 600 };
  }

  private savePosition(): void {
    if (!this.window || this.window.isDestroyed()) return;
    const b = this.window.getBounds();
    this.settingsService.update(this.getLevelingWindowKey(), (c) => ({
      ...(c || {}),
      position: { x: b.x, y: b.y },
    }));
  }

  private loadLevelingData(): void {
    try {
      const gameFolder = this.overlayVersion; // 'poe1' or 'poe2'
      
      // Try multiple possible paths (including extraResources path for packaged app)
      const possiblePaths = [
        path.join(process.resourcesPath || '', 'data', gameFolder, 'Leveling', 'leveling-data-v2.json'), // Packaged app
        path.join(app.getAppPath(), 'data', gameFolder, 'Leveling', 'leveling-data-v2.json'),
        path.join(process.cwd(), 'data', gameFolder, 'Leveling', 'leveling-data-v2.json'),
        path.join(__dirname, `../../data/${gameFolder}/Leveling/leveling-data-v2.json`),
        path.join(__dirname, `../../../data/${gameFolder}/Leveling/leveling-data-v2.json`),
      ];
      
      let loaded = false;
      for (const dataPath of possiblePaths) {
        if (fs.existsSync(dataPath)) {
          const rawData = fs.readFileSync(dataPath, 'utf-8');
          const parsedData = JSON.parse(rawData);
          // Filter to only include acts that have steps
          if (parsedData && parsedData.acts) {
            parsedData.acts = parsedData.acts.filter((act: any) => act.steps && act.steps.length > 0);
          }
          this.levelingData = parsedData;
          console.log(`[LevelingWindow] ${gameFolder.toUpperCase()} data loaded from:`, dataPath);
          console.log('[LevelingWindow] Loaded acts:', parsedData.acts.map((a: any) => `Act ${a.actNumber}`).join(', '));
          loaded = true;
          break;
        }
      }
      
      if (!loaded) {
        console.warn('[LevelingWindow] Data file not found in any location, using embedded');
        this.levelingData = this.getEmbeddedData();
      }
    } catch (err) {
      console.error('[LevelingWindow] Failed to load leveling data:', err);
      this.levelingData = this.getEmbeddedData();
    }
  }

  private loadZoneRegistry(): void {
    try {
      const gameFolder = this.overlayVersion; // 'poe1' or 'poe2'
      
      // Try multiple possible paths for zone registry (including extraResources path for packaged app)
      const possiblePaths = [
        path.join(process.resourcesPath || '', 'data', gameFolder, 'Leveling', `${gameFolder}-zone-registry.json`), // Packaged app
        path.join(app.getAppPath(), 'data', gameFolder, 'Leveling', `${gameFolder}-zone-registry.json`),
        path.join(process.cwd(), 'data', gameFolder, 'Leveling', `${gameFolder}-zone-registry.json`),
        path.join(__dirname, `../../data/${gameFolder}/Leveling/${gameFolder}-zone-registry.json`),
        path.join(__dirname, `../../../data/${gameFolder}/Leveling/${gameFolder}-zone-registry.json`),
      ];
      
      let loaded = false;
      for (const dataPath of possiblePaths) {
        if (fs.existsSync(dataPath)) {
          const rawData = fs.readFileSync(dataPath, 'utf-8');
          this.zoneRegistry = JSON.parse(rawData);
          console.log(`[LevelingWindow] ${gameFolder.toUpperCase()} zone registry loaded from:`, dataPath);
          console.log('[LevelingWindow] Zone registry version:', this.zoneRegistry.version);
          loaded = true;
          break;
        }
      }
      
      if (!loaded) {
        console.warn(`[LevelingWindow] ${gameFolder.toUpperCase()} zone registry file not found`);
        this.zoneRegistry = { version: '2.0', zonesByAct: [] };
      }
    } catch (err) {
      console.error('[LevelingWindow] Failed to load zone registry:', err);
      this.zoneRegistry = { version: '2.0', zonesByAct: [] };
    }
  }

  private getEmbeddedData(): any {
    // Minimal embedded data for Act 1 (copied from module.ts)
    return {
      acts: [{
        actNumber: 1,
        actName: "The Awakening",
        recommendedEndLevel: 12,
        steps: [
          { id: "a1_s1", type: "kill_boss", zone: "The Twilight Strand", description: "Kill Hillock", hint: "Guaranteed Level 2", layoutTip: "Walk East/North-East along the coastline. Hillock is always at the far East end. Ignore all enemies - only grab weapon, skill gem, and support gem.", checkable: true },
          { id: "a1_s2", type: "town", zone: "Lioneye's Watch", description: "Enter Lioneye's Watch", checkable: true },
          { id: "a1_s3", type: "npc_quest", zone: "Lioneye's Watch", description: "Talk to Tarkleigh", quest: "Enemy at the Gate", reward: "Level 1 Skill Gem", checkable: true }
          // ... Add more steps as needed
        ]
      }],
      stepTypes: {
        navigation: { icon: "arrow-right", color: "#E0E0E0", label: "Navigate" },
        waypoint: { icon: "waypoint", color: "#00D4FF", label: "Waypoint" },
        town: { icon: "home", color: "#FEC076", label: "Town" },
        npc_quest: { icon: "chat", color: "#FFB84D", label: "Quest Turn-in" },
        quest: { icon: "exclamation", color: "#FFEB3B", label: "Quest Objective" },
        kill_boss: { icon: "skull", color: "#FF5252", label: "Boss Fight" },
        trial: { icon: "lab", color: "#4ADE80", label: "Labyrinth Trial" },
        passive: { icon: "star", color: "#4ADE80", label: "Passive Point" },
        optional: { icon: "info", color: "#9E9E9E", label: "Optional" }
      }
    };
  }

  private migratePoe2Interludes(): void {
    if (this.overlayVersion !== 'poe2' || this.levelingData?.metadata?.version !== '3.0') return;

    const saved = this.settingsService.get('levelingWindowPoe2') ?? {};
    if (saved.campaignVersion) return;

    // Old slots 5-7 were interludes. Keep their records out of the new act comparisons.
    const progress = new Set(Array.isArray(saved.progress) ? saved.progress : []);
    const currentActIndex = Math.min(saved.currentActIndex ?? 0, 4);
    const actTimers = { ...saved.actTimers };
    const runHistory = { ...saved.runHistory };
    const interludes = {
      progress: [...progress].filter(id => /^poe2_a[567]_/.test(id)),
      actTimers: {} as typeof actTimers,
      runHistory: {} as typeof runHistory
    };
    for (const id of interludes.progress) progress.delete(id);
    for (const act of [5, 6, 7]) {
      if (act in actTimers) interludes.actTimers[act] = actTimers[act];
      if (act in runHistory) interludes.runHistory[act] = runHistory[act];
      delete actTimers[act];
      delete runHistory[act];
    }

    // The exit IDs for Acts 1-4 are stable. New directions shouldn't reopen a finished act.
    for (const act of this.levelingData.acts.slice(0, currentActIndex)) {
      if (!progress.has(act.steps.at(-1).id)) continue;
      for (const step of act.steps) {
        if (saved.uiSettings?.showOptional === false && step.type === 'optional') continue;
        progress.add(step.id);
      }
    }

    const uiSettings = { ...saved.uiSettings };
    if (/^(?:p[123]_|g2_12_[12]$)/i.test(uiSettings.currentZoneId ?? '')) {
      delete uiSettings.currentZoneId;
      delete uiSettings.currentZoneName;
    }
    const hasInterludes = interludes.progress.length || Object.keys(interludes.actTimers).length
      || Object.keys(interludes.runHistory).length;
    this.settingsService.set('levelingWindowPoe2', {
      ...saved,
      campaignVersion: this.levelingData.metadata.version,
      currentActIndex,
      progress: [...progress],
      actTimers, runHistory, uiSettings,
      interludes: hasInterludes ? interludes : undefined
    });
  }

  private loadProgress(): void {
    const saved = this.settingsService.get(this.getLevelingWindowKey());
    if (saved && saved.progress && Array.isArray(saved.progress)) {
      this.completedSteps = new Set(saved.progress);
    }
  }

  private saveProgress(): void {
    this.settingsService.update(this.getLevelingWindowKey(), (c) => ({ 
      ...c, 
      progress: Array.from(this.completedSteps) 
    }));
  }

  private updateGuideWindows(actIndex: number): void {
    const act = actIndex + 1;
    const level = this.settingsService.get(this.getLevelingWindowKey())?.characterLevel || 1;
    updateLevelingGemsWindow(act, this.overlayVersion, this.settingsService);
    updateTreeWindowContext(act, level);
    updateGearWindowContext(act, level);
    updatePobInfoBar(act);
  }

  private refreshBuildWindows(build: StoredPobBuild | null, imported = false): void {
    const saved = this.settingsService.get(this.getLevelingWindowKey());
    const act = (saved?.currentActIndex ?? 0) + 1;
    const level = saved?.characterLevel || 1;
    updateNotesWindow(build);
    if (!build) {
      closePobInfoBar();
      closeTreeWindow();
      closeLevelingGemsWindow();
      closeGearWindow();
      if (this.window && !this.window.isDestroyed()) this.window.webContents.send('pob-build-removed');
      return;
    }

    if (this.window && !this.window.isDestroyed()) {
      this.window.webContents.send(imported ? 'pob-build-imported' : 'pob-build-updated', this.guideBuild(build));
    }
    if (imported || isPobInfoBarOpen()) {
      openPobInfoBar({ settingsService: this.settingsService, overlayVersion: this.overlayVersion,
        pobBuild: build, currentAct: act });
    }
    updateLevelingGemsWindowBuild(build, this.overlayVersion, this.settingsService);
    updateGearWindow(build, act, level);
    if (isTreeWindowOpen()) this.refreshTree(build);
  }

  private hasTree(build: StoredPobBuild | null): boolean {
    return !!build?.treeSpecs?.some(spec => spec.allocatedNodes?.length || spec.parsedUrl?.nodes?.length || (spec as any).preview);
  }

  private refreshTree(build: StoredPobBuild | null): void {
    if (!build?.treeSpecs || !this.hasTree(build)) {
      closeTreeWindow();
      return;
    }
    const saved = this.settingsService.get(this.getLevelingWindowKey());
    sendTreeData(build.treeSpecs, this.overlayVersion, (saved?.currentActIndex ?? 0) + 1,
      saved?.characterLevel || 1, saved?.uiSettings?.autoDetectLevelingSets ?? true,
      saved?.selectedTreeIndex, build.treeVersion, build.buildSource, saved?.uiSettings?.showTreeNodeDetails);
  }

  private toggleTree(): void {
    if (isTreeWindowOpen()) {
      closeTreeWindow();
    } else if (this.hasTree(this.getActivePobBuild())) {
      // The player may change the build or advance an act while the window loads.
      createPassiveTreeWindow(() => this.refreshTree(this.getActivePobBuild()));
    }
  }

  private registerIpcHandlers(): void {
    // Provide leveling data to renderer
    ipcMain.handle('get-leveling-data', async () => {
      const saved = this.settingsService.get(this.getLevelingWindowKey());
      
      // Validate that currentActIndex is valid for the loaded data
      let currentActIndex = saved?.currentActIndex ?? 0;
      if (this.levelingData?.acts && currentActIndex >= this.levelingData.acts.length) {
        // Reset to 0 if the saved index is out of bounds (e.g., switching from POE1 to POE2)
        console.log(`[LevelingWindow] currentActIndex ${currentActIndex} out of bounds, resetting to 0`);
        currentActIndex = 0;
      }
      
      return {
        data: this.levelingData,
        progress: Array.from(this.completedSteps),
        collectedRewards: this.rewardIds(saved?.collectedRewards),
        currentActIndex: currentActIndex,
        actTimers: saved?.actTimers ?? {},
        settings: { ...saved?.uiSettings, mode: this.isWideMode ? 'wide' : 'tall' },
        characterName: saved?.characterName ?? null,
        characterClass: saved?.characterClass ?? null,
        characterLevel: saved?.characterLevel ?? null
      };
    });

    // Provide zone registry data to renderer
    ipcMain.handle('get-zone-registry', async () => {
      return this.zoneRegistry;
    });

    // Save progress
    ipcMain.handle('save-leveling-progress', async (event, stepIds: string[]) => {
      this.completedSteps = new Set(stepIds);
      this.saveProgress();
      return true;
    });

    // Auto-advancing a route and using a reward are independent. Only a
    // player's explicit confirmation can mark a specific reward collected.
    ipcMain.handle('set-leveling-reward', (event, id: string, collected: boolean) => {
      if (event.sender !== this.window?.webContents || typeof collected !== 'boolean' ||
          !this.rewardIds([id]).length) return false;
      const key = this.getLevelingWindowKey();
      this.settingsService.update(key, saved => {
        const ids = new Set(this.rewardIds(saved?.collectedRewards));
        if (collected) ids.add(id);
        else ids.delete(id);
        return { ...saved, collectedRewards: [...ids] };
      });
      return true;
    });

    // Save a route or view change with a single settings write.
    ipcMain.handle('save-guide-state', (event, state: {
      currentActIndex: number;
      actTimers: Record<number, number>;
      completedAct?: number;
      minimalMode: string;
      pobImportCardHidden: boolean;
    }) => {
      if (event.sender !== this.window?.webContents || !Number.isInteger(state.currentActIndex) ||
          !this.levelingData?.acts[state.currentActIndex]) return false;
      const key = this.getLevelingWindowKey();
      const saved = this.settingsService.get(key);
      const { currentActIndex, actTimers, completedAct, minimalMode, pobImportCardHidden } = state;
      const runHistory: NonNullable<typeof saved>['runHistory'] = { ...saved?.runHistory };
      if (completedAct && !saved?.actTimers?.[completedAct] && actTimers[completedAct] > 0) {
        const timestamp = Date.now();
        const entry = { time: actTimers[completedAct], timestamp, date: new Date(timestamp).toISOString() };
        runHistory[completedAct] = [...(runHistory[completedAct] ?? []), entry].slice(-50);
      }
      // The settings window owns the sliders and toggles. A hotkey or mode
      // change mustn't overwrite a more recent edit made in that window.
      this.settingsService.set(key, {
        ...saved, currentActIndex, actTimers, runHistory,
        uiSettings: { ...saved?.uiSettings, minimalMode, pobImportCardHidden }
      });
      if ((saved?.currentActIndex ?? 0) !== currentActIndex) this.updateGuideWindows(currentActIndex);
      return true;
    });

    ipcMain.handle('get-current-zone', () => this.currentZone);
    ipcMain.handle('get-client-tracking', () => this.clientTrackingStatus());

    // Switching a guide is always explicit. A zone or a level-up alone can
    // never clear progress, even if a different character starts in Act 1.
    ipcMain.handle('switch-leveling-run', (_event, action: 'new' | 'previous') => {
      if (action !== 'new' && action !== 'previous') return false;
      const key = this.getLevelingWindowKey();
      const saved = this.settingsService.get(key);
      const active: GuideRun = {
        currentActIndex: saved?.currentActIndex ?? 0,
        progress: Array.from(this.completedSteps),
        actTimers: saved?.actTimers ?? {}
      };
      const collected = this.rewardIds(saved?.collectedRewards);
      if (collected.length) active.collectedRewards = collected;
      const target: GuideRun | undefined = action === 'previous'
        ? this.previousGuideRun()
        : { currentActIndex: 0, progress: [], actTimers: {} };
      if (!target) return false;
      if (action === 'new' && !active.currentActIndex && !active.progress.length &&
          !collected.length && !Object.keys(active.actTimers).length) return false;
      const character = action === 'new' ? this.liveCharacter : saved;
      const fields = {
        characterName: character?.characterName,
        characterClass: character?.characterClass,
        characterLevel: character?.characterLevel
      };
      this.settingsService.set(key, { ...saved, ...target, ...fields, collectedRewards: target.collectedRewards ?? [], previousRun: active });
      this.completedSteps = new Set(target.progress);
      this.updateGuideWindows(target.currentActIndex);
      if (this.window && !this.window.isDestroyed()) {
        this.window.webContents.send('leveling-run-switched', { ...target, ...fields });
      }
      updateClientTracking(this.clientTrackingStatus());
      return true;
    });

    // Save character info
    ipcMain.handle('set-character-info', async (event, info: { name?: string, class?: string, level?: number }) => {
      this.settingsService.update(this.getLevelingWindowKey(), (c) => ({
        ...c,
        characterName: info.name !== undefined ? info.name : c?.characterName,
        characterClass: info.class !== undefined ? info.class : c?.characterClass,
        characterLevel: info.level !== undefined ? info.level : c?.characterLevel
      }));
      return true;
    });

    // Get run history for an act
    ipcMain.handle('get-run-history', async (event, actNumber: number) => {
      const saved = this.settingsService.get(this.getLevelingWindowKey());
      const runHistory = saved?.runHistory || {};
      return runHistory[actNumber] || [];
    });

    // Get all run histories
    ipcMain.handle('get-all-run-histories', async () => {
      const saved = this.settingsService.get(this.getLevelingWindowKey());
      return saved?.runHistory || {};
    });

    // Get best and previous run times for an act
    ipcMain.handle('get-run-comparison', async (event, actNumber: number) => {
      const saved = this.settingsService.get(this.getLevelingWindowKey());
      const runHistory = saved?.runHistory || {};
      const runs = runHistory[actNumber] || [];
      
      if (runs.length === 0) {
        return { best: null, previous: null, average: null, totalRuns: 0 };
      }
      
      // Get best time
      const best = Math.min(...runs.map((r: any) => r.time));
      
      // Get previous time (last completed run)
      const previous = runs.length > 0 ? runs[runs.length - 1].time : null;
      
      // Get average
      const average = runs.length > 0 
        ? Math.round(runs.reduce((sum: number, r: any) => sum + r.time, 0) / runs.length)
        : null;
      
      return { best, previous, average, totalRuns: runs.length };
    });

    // Delete a specific run
    ipcMain.handle('delete-run', async (event, actNumber: number, timestamp: number) => {
      const saved = this.settingsService.get(this.getLevelingWindowKey());
      const runHistory = saved?.runHistory || {};
      
      if (runHistory[actNumber]) {
        runHistory[actNumber] = runHistory[actNumber].filter((r: any) => r.timestamp !== timestamp);
        
        this.settingsService.update(this.getLevelingWindowKey(), (c) => ({
          ...c,
          runHistory: runHistory
        }));
      }
      
      return true;
    });

    // Clear all runs for an act
    ipcMain.handle('clear-act-runs', async (event, actNumber: number) => {
      const saved = this.settingsService.get(this.getLevelingWindowKey());
      const runHistory = saved?.runHistory || {};
      
      delete runHistory[actNumber];
      
      this.settingsService.update(this.getLevelingWindowKey(), (c) => ({
        ...c,
        runHistory: runHistory
      }));
      
      return true;
    });

    // Clear all run history
    ipcMain.handle('clear-all-run-history', async () => {
      this.settingsService.update(this.getLevelingWindowKey(), (c) => ({
        ...c,
        runHistory: {}
      }));
      
      return true;
    });

    // Reset progress
    ipcMain.handle('reset-leveling-progress', async () => {
      this.completedSteps = new Set();
      this.liveCharacter = null;
      
      const key = this.getLevelingWindowKey();
      this.settingsService.update(key, saved => ({
        ...saved, progress: [], actTimers: {}, collectedRewards: [], currentActIndex: 0,
        characterLevel: undefined, characterName: undefined, characterClass: undefined
      }));
      this.updateGuideWindows(0);

      // Notify renderer to clear character display
      if (this.window && !this.window.isDestroyed()) {
        this.window.webContents.send('character-level-up', {
          name: null,
          class: null,
          level: null
        });
      }
      
      return true;
    });

    // Get act times summary
    ipcMain.handle('get-act-times-summary', async () => {
      const saved = this.settingsService.get(this.getLevelingWindowKey());
      if (!saved || !saved.actTimers || Object.keys(saved.actTimers).length === 0) {
        return null;
      }

      const formatTime = (ms: number) => {
        const totalSeconds = Math.floor(ms / 1000);
        const minutes = Math.floor(totalSeconds / 60);
        const seconds = totalSeconds % 60;
        return minutes.toString().padStart(2, '0') + ':' + seconds.toString().padStart(2, '0');
      };

      const lines: string[] = ['Act Speedrunning Summary\n========================'];
      let total = 0;

      const actTimers = saved.actTimers;
      Object.keys(actTimers).sort((a, b) => parseInt(a) - parseInt(b)).forEach(actNum => {
        const time = actTimers[parseInt(actNum)];
        if (time !== undefined) {
          lines.push('Act ' + actNum + ': ' + formatTime(time));
          total += time;
        }
      });

      lines.push('------------------------');
      lines.push('Total: ' + formatTime(total));
      
      return lines.join('\n');
    });

    // Set layout mode
    ipcMain.on('leveling-set-layout', (event, mode: 'tall' | 'wide') => {
      this.layoutMode = mode;
      this.isWideMode = mode === 'wide';
      if (this.window && !this.window.isDestroyed()) {
        this.window.webContents.send('leveling-layout-mode', mode);
      }
    });

    // Resize to preset dimensions
    ipcMain.on('leveling-resize-preset', (event, size: { width: number; height: number }) => {
      if (this.window && !this.window.isDestroyed()) {
        this.window.setSize(size.width, size.height, true);
        keepWindowReachable(this.window);
      }
    });

    // Open leveling settings splash
    ipcMain.handle('open-leveling-settings', async (event, tabName?: string) => {
      bringToFront('leveling');
      openLevelingSettingsSplash({
        settingsService: this.settingsService,
        overlayVersion: this.overlayVersion,
        overlayWindow: this.window,
        initialTab: tabName
      });
      return true;
    });

    // Handle settings updates from settings splash
    ipcMain.on('leveling-settings-update', (event, updates: any) => {
      this.settingsService.update(this.getLevelingWindowKey(), (current: any) => {
        const updated: any = { ...(current || {}) };
        
        // UI settings should be nested under uiSettings
        const uiSettingKeys = ['opacity', 'fontSize', 'zoomLevel', 'visibleSteps', 'groupByZone', 'showHints', 'showOptional', 'showTreeNodeDetails', 'autoDetectLevelingSets', 'autoDetectZones', 'autoDetectMode'];
        const uiUpdates: any = {};
        const otherUpdates: any = {};
        
        for (const [key, value] of Object.entries(updates)) {
          if (uiSettingKeys.includes(key)) {
            uiUpdates[key] = value;
          } else {
            otherUpdates[key] = value;
          }
        }
        
        // Merge UI settings properly
        if (Object.keys(uiUpdates).length > 0) {
          updated.uiSettings = { ...((current || {}).uiSettings || {}), ...uiUpdates };
        }
        
        return { ...updated, ...otherUpdates };
      });
      
      // Notify renderer of setting changes
      if (typeof updates.showTreeNodeDetails === 'boolean') setTreeNodeDetails(updates.showTreeNodeDetails);
      if (typeof updates.autoDetectLevelingSets === 'boolean') {
        setGemsAutoDetect(updates.autoDetectLevelingSets);
        setGearAutoDetect(updates.autoDetectLevelingSets);
        setTreeAutoDetect(updates.autoDetectLevelingSets);
      }
      if (this.window && !this.window.isDestroyed()) {
        this.window.webContents.send('leveling-settings-changed', updates);
        if (typeof updates.autoDetectZones === 'boolean' || typeof updates.autoDetectLevelingSets === 'boolean') {
          const mode = this.clientTrackingMode();
          if (mode !== this.logMode) this.startClientTxtWatcher();
        }
      }
    });

    // Handle auto gem regex result from renderer.
    // Guard against duplicate registrations (setup may be called more than once).
    if (!ipcMain.listenerCount('auto-gem-regex-result')) {
      ipcMain.on('auto-gem-regex-result', (_event, rawRegex: string) => {
        const incoming = String(rawRegex || '').trim();
        if (!incoming) return;

        let regex = incoming;

        // Defensive cleanup for previously logged/debug payloads that may be sent by stale handlers.
        // Example bad payload: "Pasting regex into stash search: Rolling Magma|Arcane Surge Support"
        const marker = 'Pasting regex into stash search:';
        const markerIndex = regex.indexOf(marker);
        if (markerIndex !== -1) {
          regex = regex.slice(markerIndex + marker.length).trim();
        }

        // Reject clearly invalid payloads
        if (!regex || regex === marker) return;

        // PoE stash search expects quoted regex string
        if (!(regex.startsWith('"') && regex.endsWith('"'))) {
          regex = `"${regex}"`;
        }

        typeInStashSearch(regex);
      });
    }

    // Handle hotkey updates from settings splash
    ipcMain.on('leveling-hotkey-update', (event, { hotkeyName, accelerator }) => {
      const current = this.settingsService.get(this.getLevelingWindowKey()) || {};
      const currentHotkeys = (current as any).hotkeys || {};
      
      this.settingsService.update(this.getLevelingWindowKey(), (c) => ({
        ...c,
        hotkeys: {
          ...currentHotkeys,
          [hotkeyName]: accelerator
        }
      } as any));
      
      // Re-register hotkeys
      this.registerHotkeys();
    });

    // Handle custom hotkeys update
    ipcMain.on('leveling-custom-hotkeys-update', (event, customHotkeys: CustomHotkey[]) => {
      this.settingsService.update(this.getLevelingWindowKey(), (c) => ({
        ...c,
        customHotkeys
      } as any));
      
      // Re-register hotkeys
      this.registerHotkeys();
    });

    // Open/toggle gems window from PoB info bar
    ipcMain.on('open-pob-gems-window', () => {
      const currentSettings = this.settingsService.get(this.getLevelingWindowKey()) || {};
      const pobBuild = this.getActivePobBuild();
      const currentActIndex = (currentSettings as any).currentActIndex || 0;
      const currentAct = currentActIndex + 1; // Convert index to act number
      
      if (!pobBuild) {
        console.warn('[LevelingWindow] Cannot open gems window - no PoB build loaded');
        return;
      }
      
      if (isGemsWindowOpen()) {
        closeLevelingGemsWindow();
        console.log('[LevelingWindow] Gems window closed (toggle)');
      } else {
        console.log('[LevelingWindow] Opening gems window for Act', currentAct);
        openLevelingGemsWindow({
          settingsService: this.settingsService,
          overlayVersion: this.overlayVersion,
          parentWindow: this.window || undefined
        });
      }
    });

    // Open/toggle passive tree window from PoB info bar
    ipcMain.on('open-pob-tree-window', () => this.toggleTree());

    // Open/toggle notes from the build bar.
    ipcMain.on('open-pob-notes-window', () => {
      const pobBuild = this.getActivePobBuild();
      
      if (isNotesWindowOpen()) {
        closeNotesWindow();
        console.log('[LevelingWindow] Notes window closed (toggle)');
      } else {
        console.log('[LevelingWindow] Opening notes window');
        openLevelingNotesWindow({
          settingsService: this.settingsService,
          overlayVersion: this.overlayVersion,
          parentWindow: this.window || undefined
        });
      }
    });

    // Open/toggle gear window from PoB info bar
    ipcMain.on('open-pob-gear-window', () => {
      const pobBuild = this.getActivePobBuild();
      
      if (isGearWindowOpen()) {
        closeGearWindow();
        console.log('[LevelingWindow] Gear window closed (toggle)');
      } else {
        console.log('[LevelingWindow] Opening gear window');
        openLevelingGearWindow({
          settingsService: this.settingsService,
          overlayVersion: this.overlayVersion,
          parentWindow: this.window || undefined
        });
      }
    });

    // Close gems window
    ipcMain.on('leveling-gems-window-close', () => {
      closeLevelingGemsWindow();
    });
    
    // Close notes window
    ipcMain.on('leveling-notes-window-close', () => {
      closeNotesWindow();
    });
    
    // Close gear window
    ipcMain.on('leveling-gear-window-close', () => {
      closeGearWindow();
    });
    
    // Handle tree spec selection (save user's manual choice)
    ipcMain.on('tree-spec-selected', (event, specIndex: number) => {
      console.log('[LevelingWindow] Saving tree spec selection:', specIndex, 'to key:', this.getLevelingWindowKey());
      this.settingsService.update(this.getLevelingWindowKey(), (current: any) => {
        const updated = {
          ...current,
          selectedTreeIndex: specIndex, // Root-level persistent selection
        };
        console.log('[LevelingWindow] Updated settings:', updated);
        return updated;
      });
      console.log('[LevelingWindow] Settings saved successfully');
    });
    
    // Handle gems set selection (save user's manual choice)
    ipcMain.on('gems-set-selected', (event, setIndex: number) => {
      this.settingsService.update(this.getLevelingWindowKey(), (current: any) => ({
        ...current,
        selectedGemsIndex: setIndex, // Root-level persistent selection
      }));
    });
    
    // Show PoB info bar
    ipcMain.on('show-pob-info-bar', () => {
      const config = this.settingsService.get(this.getLevelingWindowKey());
      const pobBuild = this.getActivePobBuild();
      
      if (pobBuild) {
        const currentAct = (config?.currentActIndex || 0) + 1;
        openPobInfoBar({
          settingsService: this.settingsService,
          overlayVersion: this.overlayVersion,
          pobBuild: pobBuild,
          currentAct: currentAct
        });
      }
    });

    // Toggle leveling guide window
    ipcMain.on('toggle-leveling-guide', () => {
      // Use the same toggle logic as the class method
      this.toggle();
    });

    // Force window to primary monitor
    ipcMain.handle('force-to-primary-monitor', async () => {
      if (!this.window || this.window.isDestroyed()) {
        return { success: false, message: 'Window not open' };
      }
      
      this.forceToPrimaryMonitor();
      return { success: true };
    });

    // Import PoB build from settings splash
    ipcMain.handle('import-pob-from-settings', async (event, code: string) => {
      return await this.importPobCode(code);
    });

    // Import Mobalytics build from settings splash
    ipcMain.handle('import-mobalytics-from-settings', async (event, url: string) => {
      return await this.importMobalyticsUrl(url);
    });

    // Import Maxroll build from settings splash
    ipcMain.handle('import-maxroll-from-settings', async (event, url: string) => {
      return await this.importMaxrollUrl(url);
    });

    // Get all POB builds
    ipcMain.handle('get-pob-builds-list', async () => {
      const buildsList = this.getPobBuildsList();
      return {
        success: true,
        builds: getAllBuilds(buildsList).map(entry => ({
          id: entry.id,
          name: entry.name,
          isActive: entry.isActive,
          className: entry.build.className,
          ascendancyName: entry.build.ascendancyName,
          level: entry.build.level,
          createdAt: entry.createdAt,
          updatedAt: entry.updatedAt
        })),
        activeId: buildsList.activeId
      };
    });

    // Rename POB build
    ipcMain.handle('rename-pob-build', async (event, buildId: string, newName: string) => {
      try {
        const buildsList = this.getPobBuildsList();
        const updatedList = renameBuild(buildsList, buildId, newName);
        this.savePobBuildsList(updatedList);
        
        // If this was the active build, update windows
        if (updatedList.activeId === buildId) {
          const activeBuild = getActiveBuild(updatedList);
          if (activeBuild && this.window && !this.window.isDestroyed()) {
            this.window.webContents.send('pob-build-updated', this.guideBuild(activeBuild));
          }
        }
        
        return { success: true };
      } catch (error: any) {
        console.error('[LevelingWindow] Failed to rename build:', error);
        return { success: false, error: 'Could not rename this build. Please try again.' };
      }
    });

    // Delete POB build
    ipcMain.handle('delete-pob-build', async (event, buildId: string) => {
      try {
        const buildsList = this.getPobBuildsList();
        const wasActive = buildsList.activeId === buildId;
        const updatedList = deleteBuild(buildsList, buildId);
        this.savePobBuildsList(updatedList);
        
        // If we deleted the active build and a new one was activated, update windows
        if (wasActive) this.refreshBuildWindows(getActiveBuild(updatedList));

        return { success: true, newActiveId: updatedList.activeId };
      } catch (error: any) {
        console.error('[LevelingWindow] Failed to delete build:', error);
        return { success: false, error: 'Could not delete this build. Please try again.' };
      }
    });

    // Activate POB build
    ipcMain.handle('activate-pob-build', async (event, buildId: string) => {
      try {
        const buildsList = this.getPobBuildsList();
        const updatedList = setActiveBuild(buildsList, buildId);
        this.savePobBuildsList(updatedList);
        
        this.refreshBuildWindows(getActiveBuild(updatedList));
        return { success: true };
      } catch (error: any) {
        console.error('[LevelingWindow] Failed to activate build:', error);
        return { success: false, error: 'Could not activate this build. Please try again.' };
      }
    });

    // Remove PoB build (legacy - now deletes all builds)
    ipcMain.handle('remove-pob-build', async () => {
      this.savePobBuildsList(createEmptyBuildsList());
      this.refreshBuildWindows(null);

      return { success: true };
    });

    // Auto-detect client.txt path
    ipcMain.handle('auto-detect-client-txt', async () => {
      const generation = this.clientTxtWatchGeneration;
      const detected = this.activeClientPath() ?? await this.findInstalledClientPath();
      if (!detected || generation !== this.clientTxtWatchGeneration) return { success: false, path: null };
      this.useClientPath(detected, true);
      return { success: true, path: detected };
    });

    // Manual select client.txt path (shared logic)
    const selectClientTxt = async (event: Electron.IpcMainInvokeEvent) => {
      const { dialog } = await import('electron');
      const owner = BrowserWindow.fromWebContents(event.sender);
      if (!owner || owner.isDestroyed()) return { success: false, path: null };
      const gameLabel = this.overlayVersion === 'poe1' ? 'PoE1' : 'PoE2';
      const result = await withOverlayDialog(() => dialog.showOpenDialog(owner, {
        title: `Select ${gameLabel} Client.txt`,
        defaultPath: 'C:\\Program Files (x86)',
        filters: [
          { name: 'Text Files', extensions: ['txt'] },
          { name: 'All Files', extensions: ['*'] }
        ],
        properties: ['openFile']
      }));

      if (!result.canceled && result.filePaths.length > 0) {
        const selectedPath = result.filePaths[0];
        
        // Validate that the selected path matches the current overlay version
        const selectedDir = path.dirname(path.dirname(selectedPath)); // Go up from logs/Client.txt to game root
        if (!this.isPathValidForVersion(selectedDir)) {
          console.warn(`[LevelingWindow] Rejected manually selected path (wrong version):`, selectedPath);
          return { 
            success: false, 
            path: null,
            error: `The selected Client.txt appears to be from ${this.overlayVersion === 'poe1' ? 'PoE2' : 'PoE1'}. Please select the correct Client.txt file for ${gameLabel}.`
          };
        }
        
        this.useClientPath(selectedPath, false);
        return { success: true, path: selectedPath };
      }

      return { success: false, path: null };
    };

    ipcMain.handle('select-client-txt', selectClientTxt);
    ipcMain.handle('select-client-txt-path', selectClientTxt);

    // Get current client.txt path
    ipcMain.handle('get-client-txt-path', async () => {
      const savedPath = this.settingsService.get(this.getClientTxtPathKey());
      const autoDetected = this.settingsService.get(this.getClientTxtAutoDetectedKey()) ?? false;
      
      // Validate that the path actually exists
      let exists = false;
      if (savedPath && typeof savedPath === 'string') {
        try {
          exists = fs.existsSync(savedPath);
        } catch {
          exists = false;
        }
      }
      
      return { path: savedPath, autoDetected, exists };
    });

    // Clean client.txt file
    ipcMain.handle('clean-client-txt', async () => {
      const gameLabel = this.overlayVersion === 'poe1' ? 'PoE1' : 'PoE2';
      try {
        const clientPath = this.settingsService.get(this.getClientTxtPathKey());
        if (!clientPath) {
          return { success: false, error: `${gameLabel} Client.txt path is not configured.` };
        }
        
        if (!fs.existsSync(clientPath)) {
          return { success: false, error: `${gameLabel} Client.txt was not found at the configured path.` };
        }

        // Clear the file by writing an empty string
        fs.writeFileSync(clientPath, '', 'utf8');
        return { success: true };
      } catch (error) {
        console.error(`Error cleaning ${gameLabel} Client.txt:`, error);
        const code = (error as NodeJS.ErrnoException)?.code;
        const message = code === 'EACCES' || code === 'EPERM' || code === 'EBUSY'
          ? 'Client.txt is currently locked or access was denied. Close the game or run XileHUD as administrator and try again.'
          : 'Could not clear Client.txt. Check the file path and permissions, then try again.';
        return { success: false, error: message };
      }
    });

    // Toggle auto-detect zones
    ipcMain.handle('toggle-auto-detect-zones', async (event, enabled: boolean) => {
      if (enabled) {
        this.startClientTxtWatcher();
      } else {
        this.stopClientTxtWatcher();
      }
      return { success: true };
    });

    // Import PoB code
    ipcMain.handle('import-pob-code', async (event, code: string) => {
      return await this.importPobCode(code);
    });

    ipcMain.handle('get-guide-build', () => this.guideBuild(this.getActivePobBuild()));
  }

  // The route never needs the original import, notes, gear or tree. Resolve
  // both variants once per build so hiding optional quests needs no IPC.
  private guideBuild(build: StoredPobBuild | null) {
    if (!build) return null;
    const summary = {
      className: build.className,
      weaponBaseProgression: build.weaponBaseProgression
    };
    if (this.overlayVersion !== 'poe1' || !build.gems?.length) return summary;
    const acts = this.levelingData?.acts ?? [];
    return {
      ...summary,
      gems: planGuideGems(acts, build.gems, build.className, true),
      requiredGems: planGuideGems(acts, build.gems, build.className, false)
    };
  }

  private clientTxtPath: string | null = null;
  private clientTxtWatchListener: fs.BigIntStatsListener | null = null;
  private lastFilePosition: number = 0;
  private clientTxtOverlap = Buffer.alloc(0);
  private lastFileIno: bigint | null = null;
  private lastFileDev: bigint | null = null;
  private clientTxtInitialized: boolean = false;
  private clientTxtFileUnlinked: boolean = false;
  private clientTxtPendingLine: string = '';
  private clientTxtDiscardingOversizedLine: boolean = false;
  private clientTxtDecoder: StringDecoder = new StringDecoder('utf8');
  private clientTxtReadInFlight: Promise<void> | null = null;
  private clientTxtReadPending: boolean = false;
  private clientTxtWatchGeneration: number = 0;
  private clientTxtRetryTimer: NodeJS.Timeout | null = null;
  private clientTxtRetryCount: number = 0;
  private readonly campaignZones: CampaignZones;
  private liveCharacter: { characterName: string; characterClass: string; characterLevel: number } | null = null;
  private currentZone: CampaignZone | null = null;
  private trackingPhase: TrackingPhase = 'locating';
  private discoveryTimer: NodeJS.Timeout | null = null;

  private rewardIds(ids?: string[]): string[] {
    if (!Array.isArray(ids) || !ids.length) return [];
    const selected = new Set(ids);
    const valid = new Set<string>();
    for (const act of this.levelingData.acts) {
      for (const step of act.steps) {
        const id = step.zoneReward?.id;
        if (id && selected.has(id)) valid.add(id);
      }
    }
    return [...valid];
  }

  private previousGuideRun(): GuideRun | undefined {
    const previous = this.settingsService.get(this.getLevelingWindowKey())?.previousRun;
    if (!previous || !Number.isInteger(previous.currentActIndex) || !this.levelingData.acts[previous.currentActIndex] ||
        !Array.isArray(previous.progress)) return;
    // Only route state belongs to a run. Never overwrite unrelated settings
    // with extra keys from an imported backup.
    return { currentActIndex: previous.currentActIndex, progress: previous.progress,
      actTimers: previous.actTimers ?? {}, collectedRewards: this.rewardIds(previous.collectedRewards) };
  }

  private clientTrackingStatus() {
    const previous = this.previousGuideRun();
    return {
      previousRun: previous ? { act: previous.currentActIndex + 1, steps: previous.progress.length } : null,
      phase: this.trackingPhase,
      zone: this.currentZone,
      path: this.clientTxtPath,
      autoDetected: !!this.settingsService.get(this.getClientTxtAutoDetectedKey())
    };
  }

  // Historical entries establish context for Strict mode. Only new transitions
  // can complete a step, including when the log is changed in Settings.
  private reportTracking(phase: TrackingPhase, zone: CampaignZone | null = null, live = false): void {
    if (phase === this.trackingPhase && zone === this.currentZone) return;
    this.trackingPhase = phase;
    this.currentZone = zone;
    const status = this.clientTrackingStatus();
    if (this.window && !this.window.isDestroyed()) {
      if (live && zone) this.window.webContents.send('zone-entered', zone);
      else this.window.webContents.send('client-tracking', status);
    }
    updateClientTracking(status);
  }

  private useClientPath(filePath: string, automatic: boolean): void {
    this.settingsService.set(this.getClientTxtPathKey(), filePath);
    this.settingsService.set(this.getClientTxtAutoDetectedKey(), automatic);
    this.settingsService.set(this.getClientTxtLastCheckedKey(), Date.now());
    if (this.window && !this.window.isDestroyed()) this.startClientTxtWatcher();
  }

  private findPoeProcessPath(): string | null {
    const executable = runningGamePath(this.overlayVersion);
    if (!executable || !fs.existsSync(executable)) return null;
    const dir = path.dirname(executable);
    return this.isPathValidForVersion(dir) ? dir : null;
  }

  /**
   * Check if a path is valid for the current overlay version.
   * Prevents cross-contamination between PoE1 and PoE2 paths.
   */
  private isPathValidForVersion(dirPath: string): boolean {
    const normalizedPath = dirPath.toLowerCase().replace(/\\/g, '/');
    
    if (this.overlayVersion === 'poe1') {
      // PoE1 should NOT contain POE2 markers
      // This prevents selecting PoE2 paths when in PoE1 mode
      if (normalizedPath.includes('path of exile 2') || 
          normalizedPath.includes('path of exile ii') ||
          normalizedPath.includes('pathofexile2') ||
          normalizedPath.includes('pathofexileii') ||
          normalizedPath.includes('poe2')) {
        return false;
      }
      // Allow any path that doesn't have PoE2 markers
      // This supports custom installation locations like D:/Games/PoE
      return true;
    } else {
      // PoE2 should NOT contain POE1-only markers
      // Reject paths that explicitly look like PoE1 (but allow paths with just "poe" or numbers)
      if ((normalizedPath.includes('path of exile') && 
           !normalizedPath.includes('path of exile 2') && 
           !normalizedPath.includes('path of exile ii')) ||
          (normalizedPath.includes('pathofexile') && 
           !normalizedPath.includes('pathofexile2') && 
           !normalizedPath.includes('pathofexileii'))) {
        return false;
      }
      // Allow any other path (including custom locations like D:/Games/PoE2)
      return true;
    }
  }

  private activeClientPath(): string | null {
    const root = this.findPoeProcessPath();
    if (!root) return null;
    const log = path.join(root, 'logs', 'Client.txt');
    return fs.existsSync(log) ? log : null;
  }

  // One asynchronous scan per missing configuration or explicit Auto Detect.
  // Prefer the most recently written install if there are several copies.
  private async findInstalledClientPath(): Promise<string | null> {
    if (process.platform !== 'win32') return null;
    const names = this.overlayVersion === 'poe1'
      ? ['Path of Exile', 'Path of Exile 1', 'PathOfExile']
      : ['Path of Exile 2', 'Path of Exile II', 'PathOfExile2'];
    const roots = [
      ...['Program Files (x86)\\Steam', 'Program Files\\Steam', 'Steam', 'SteamLibrary']
        .map(folder => path.join(folder, 'steamapps', 'common')),
      'Program Files (x86)\\Grinding Gear Games', 'Program Files\\Grinding Gear Games',
      'Grinding Gear Games', 'Games', 'Program Files\\Epic Games', 'Epic Games'
    ];
    const choices: Array<{ log: string; time: number }> = [];
    await Promise.all(Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ', async letter => {
      const drive = letter + ':\\';
      try { await fs.promises.access(drive); } catch { return; }
      for (const folder of roots) {
        for (const name of names) {
          const log = path.join(drive, folder, name, 'logs', 'Client.txt');
          try {
            const stat = await fs.promises.stat(log);
            if (stat.isFile()) choices.push({ log, time: stat.mtimeMs });
          } catch { /* Not installed here. */ }
        }
      }
    }));
    return choices.sort((a, b) => b.time - a.time)[0]?.log ?? null;
  }

  // The game may start after the guide, or in another Steam library. This
  // checks only the selected game's window. A manual choice always wins.
  private waitForGame(generation: number): void {
    if (process.platform !== 'win32') return;
    this.discoveryTimer = setTimeout(() => {
      this.discoveryTimer = null;
      if (generation !== this.clientTxtWatchGeneration) return;
      const detected = this.activeClientPath();
      if (!detected) this.waitForGame(generation);
      else if (detected !== this.clientTxtPath) this.useClientPath(detected, true);
    }, CLIENT_TXT_DISCOVERY_INTERVAL_MS);
    this.discoveryTimer.unref();
  }

  private resetClientTxtStreamState(): void {
    this.clientTxtPendingLine = '';
    this.clientTxtDiscardingOversizedLine = false;
    this.clientTxtDecoder = new StringDecoder('utf8');
  }

  private resetClientTxtFileState(): void {
    this.liveCharacter = null;
    this.clientTxtInitialized = false;
    this.lastFilePosition = 0;
    this.clientTxtOverlap = Buffer.alloc(0);
    this.lastFileIno = null;
    this.lastFileDev = null;
    this.resetClientTxtStreamState();
  }

  private rememberLogEnd(bytes: Buffer): void {
    // Copy only a short suffix. The read buffer is reused on the next chunk.
    const keep = CLIENT_TXT_OVERLAP_BYTES;
    this.clientTxtOverlap = bytes.length >= keep
      ? Buffer.from(bytes.subarray(-keep))
      : Buffer.concat([this.clientTxtOverlap, bytes]).subarray(-keep);
  }

  private clearClientTxtRetryTimer(): void {
    if (this.clientTxtRetryTimer) {
      clearTimeout(this.clientTxtRetryTimer);
      this.clientTxtRetryTimer = null;
    }
  }

  private scheduleClientTxtRetry(filePath: string, generation: number): void {
    if (
      generation !== this.clientTxtWatchGeneration ||
      this.clientTxtPath !== filePath ||
      this.clientTxtRetryCount >= CLIENT_TXT_MAX_RETRIES
    ) {
      return;
    }
    this.clientTxtRetryCount++;
    this.clearClientTxtRetryTimer();
    this.clientTxtRetryTimer = setTimeout(() => {
      this.clientTxtRetryTimer = null;
      if (generation !== this.clientTxtWatchGeneration || this.clientTxtPath !== filePath) {
        return;
      }
      void this.handleClientTxtChange(filePath);
    }, CLIENT_TXT_RETRY_DELAY_MS);
    this.clientTxtRetryTimer.unref?.();
  }

  private selectedGuideAct(): number {
    const index = this.settingsService.get(this.getLevelingWindowKey())?.currentActIndex ?? 0;
    return this.levelingData.acts[index]?.actNumber ?? 1;
  }

  private detectStartupZoneFromText(recentContent: string): void {
    const act = this.selectedGuideAct();
    let latest: CampaignZone | null | undefined;
    const lines = recentContent.split('\n');
    // A write can straddle the initial read. Carry its incomplete line into
    // the next chunk instead of dropping half the first live transition.
    this.clientTxtPendingLine = lines.pop() ?? '';
    if (this.logMode === 'levels') {
      this.reportTracking('levels');
      return;
    }
    for (const line of lines) {
      const zone = this.campaignZones.read(line, act, latest);
      if (zone !== undefined) latest = zone;
    }
    this.reportTracking(latest ? 'tracking' : latest === null ? 'outside' : 'waiting', latest);
  }

  // Set selection can still use live character levels with zone tracking off.
  private logMode: 'zones' | 'levels' | 'off' = 'off';

  private clientTrackingMode(): 'zones' | 'levels' | 'off' {
    const ui = this.settingsService.get(this.getLevelingWindowKey())?.uiSettings;
    return ui?.autoDetectZones !== false ? 'zones' : ui.autoDetectLevelingSets !== false ? 'levels' : 'off';
  }

  private startClientTxtWatcher() {
    this.stopClientTxtWatcher();
    this.logMode = this.clientTrackingMode();
    if (this.logMode === 'off') {
      this.reportTracking('off');
      return;
    }
    const generation = this.clientTxtWatchGeneration;
    const saved = this.settingsService.get(this.getClientTxtPathKey());
    const manual = !!saved && !this.settingsService.get(this.getClientTxtAutoDetectedKey());
    const active = manual ? null : this.activeClientPath();
    if (active && active !== saved) {
      this.settingsService.set(this.getClientTxtPathKey(), active);
      this.settingsService.set(this.getClientTxtAutoDetectedKey(), true);
      this.settingsService.set(this.getClientTxtLastCheckedKey(), Date.now());
    }
    const clientPath = active ?? saved;
    const exists = !!clientPath && fs.existsSync(clientPath);
    if (!manual && !active) {
      this.waitForGame(generation);
      if (!exists) {
        this.reportTracking('locating');
        void this.findInstalledClientPath().then(file => {
          if (generation !== this.clientTxtWatchGeneration || this.clientTxtInitialized) return;
          if (file) this.useClientPath(file, true);
          else this.reportTracking('missing');
        });
      }
    }
    if (!clientPath) return;
    this.clientTxtPath = clientPath;
    this.reportTracking(exists ? 'reading' : 'missing');

    // Use fs.watchFile (polling-based) instead of fs.watch for better reliability on Windows.
    const watchListener: fs.BigIntStatsListener = curr => {
      if (generation !== this.clientTxtWatchGeneration || this.clientTxtPath !== clientPath) {
        return;
      }

      if (curr.nlink === 0n) this.clientTxtFileUnlinked = true;
      void this.handleClientTxtChange(clientPath);
    };

    this.clientTxtWatchListener = watchListener;
    fs.watchFile(clientPath, { bigint: true, persistent: false, interval: CLIENT_TXT_POLL_INTERVAL_MS }, watchListener);

    // Initial detection and retries use the same bounded asynchronous tail read.
    if (exists) void this.handleClientTxtChange(clientPath);
  }

  private handleClientTxtChange(filePath: string): Promise<void> {
    if (this.clientTxtPath !== filePath) {
      return Promise.resolve();
    }

    if (this.clientTxtReadInFlight) {
      this.clientTxtReadPending = true;
      return this.clientTxtReadInFlight;
    }

    const generation = this.clientTxtWatchGeneration;
    let run!: Promise<void>;
    run = (async () => {
      try {
        do {
          this.clientTxtReadPending = false;
          await this.readClientTxtDelta(filePath, generation);
        } while (
          this.clientTxtReadPending &&
          generation === this.clientTxtWatchGeneration &&
          this.clientTxtPath === filePath
        );
      } finally {
        if (this.clientTxtReadInFlight === run) {
          this.clientTxtReadInFlight = null;
          this.clientTxtReadPending = false;
        }
      }
    })();

    this.clientTxtReadInFlight = run;
    return run;
  }

  private async readClientTxtDelta(filePath: string, generation: number): Promise<void> {
    let fh: fs.promises.FileHandle | null = null;
    try {
      fh = await fs.promises.open(filePath, 'r');
      if (generation !== this.clientTxtWatchGeneration || this.clientTxtPath !== filePath) {
        return;
      }

      const stats = await fh.stat({ bigint: true });
      if (generation !== this.clientTxtWatchGeneration || this.clientTxtPath !== filePath) {
        return;
      }

      const currentSize = Number(stats.size);
      const rotated = this.clientTxtFileUnlinked || currentSize < this.lastFilePosition ||
        (this.lastFileIno !== null && this.lastFileIno !== 0n && stats.ino !== 0n &&
          (stats.ino !== this.lastFileIno || stats.dev !== this.lastFileDev));

      // A truncate and rewrite between notifications can leave the same file
      // ID and even the same byte count. Check the old end before appending.
      if (rotated) {
        this.resetClientTxtFileState();
      } else if (this.clientTxtInitialized && this.clientTxtOverlap.length) {
        const old = this.clientTxtOverlap;
        const check = Buffer.allocUnsafe(old.length);
        const { bytesRead } = await fh.read(check, 0, old.length, this.lastFilePosition - old.length);
        if (generation !== this.clientTxtWatchGeneration) return;
        if (bytesRead !== old.length || !check.equals(old)) this.resetClientTxtFileState();
      }
      if (!this.clientTxtInitialized) {
        // Treat a replacement exactly like a newly selected file. Its history
        // is context, never a set of live quest completions or level-ups.
        const size = Math.min(CLIENT_TXT_STARTUP_TAIL_BYTES, currentSize);
        const tail = Buffer.allocUnsafe(size);
        let total = 0;
        while (total < size) {
          const { bytesRead } = await fh.read(tail, total, size - total, currentSize - size + total);
          if (generation !== this.clientTxtWatchGeneration) return;
          if (!bytesRead) break;
          total += bytesRead;
        }
        const bytes = tail.subarray(0, total);
        this.detectStartupZoneFromText(this.clientTxtDecoder.write(bytes));
        this.rememberLogEnd(bytes);
        this.lastFilePosition = currentSize - size + total;
        this.lastFileIno = stats.ino;
        this.lastFileDev = stats.dev;
        this.clientTxtInitialized = true;
        this.clientTxtFileUnlinked = false;
        this.clientTxtRetryCount = 0;
        this.clearClientTxtRetryTimer();
        return;
      }

      if (this.trackingPhase === 'unreadable') this.reportTracking(this.logMode === 'levels' ? 'levels' : this.currentZone ? 'tracking' : 'waiting', this.currentZone);

      this.lastFileIno = stats.ino;
      this.lastFileDev = stats.dev;

      // Only read if file has grown beyond last position
      if (currentSize <= this.lastFilePosition) {
        return;
      }

      let offset = this.lastFilePosition;
      const bufferSize = Math.min(CLIENT_TXT_CHUNK_BYTES, currentSize - offset);
      const buffer = Buffer.allocUnsafe(bufferSize);
      let chunksRead = 0;

      while (offset < currentSize) {
        if (generation !== this.clientTxtWatchGeneration) return;

        const toRead = Math.min(buffer.length, currentSize - offset);
        const { bytesRead } = await fh.read(buffer, 0, toRead, offset);
        if (generation !== this.clientTxtWatchGeneration) return;

        if (bytesRead <= 0) {
          const postStats = await fh.stat({ bigint: true });
          if (generation !== this.clientTxtWatchGeneration || this.clientTxtPath !== filePath) {
            return;
          }
          if (Number(postStats.size) < offset) {
            console.log('[CLIENT.TXT] File truncated mid-read, resetting position');
            this.resetClientTxtFileState();
            this.clientTxtReadPending = true;
          }
          break;
        }

        offset += bytesRead;
        this.lastFilePosition = offset;
        this.clientTxtRetryCount = 0;
        this.clearClientTxtRetryTimer();
        const bytes = buffer.subarray(0, bytesRead);
        this.rememberLogEnd(bytes);
        this.processClientTxtChunk(bytes);
        chunksRead++;

        if (chunksRead % CLIENT_TXT_YIELD_CHUNKS === 0 && offset < currentSize) {
          await new Promise<void>(resolve => setImmediate(resolve));
        }
      }
    } catch (error: any) {
      if (generation !== this.clientTxtWatchGeneration || this.clientTxtPath !== filePath) {
        return;
      }
      if (error.code === 'ENOENT') this.reportTracking('missing');
      else this.reportTracking('unreadable', this.currentZone);
      if (error.code === 'EACCES' || error.code === 'EPERM' || error.code === 'EBUSY' || error.code === 'EAGAIN') {
        console.error('[Client.txt] Access denied - file may be locked by antivirus or permissions issue:', error.message);
        this.scheduleClientTxtRetry(filePath, generation);
      } else if (error.code === 'ENOENT') {
        console.error('[Client.txt] File not found - it may have been moved or deleted:', error.message);
        if (this.clientTxtInitialized) {
          this.clientTxtFileUnlinked = false;
          this.resetClientTxtFileState();
        }
      } else {
        console.error('[Client.txt] Error reading file changes:', error);
      }
    } finally {
      if (fh) {
        try {
          await fh.close();
        } catch {
          // Ignore close errors
        }
      }
    }
  }

  private processClientTxtChunk(chunk: Buffer): void {
    // Keep at most one partial line. The decoder also carries partial UTF-8.
    const text = this.clientTxtPendingLine + this.clientTxtDecoder.write(chunk);
    let start = 0;
    let end: number;
    while ((end = text.indexOf('\n', start)) !== -1) {
      if (!this.clientTxtDiscardingOversizedLine && end - start <= CLIENT_TXT_MAX_LINE_CHARS) {
        this.processClientTxtLine(text.slice(start, end));
      }
      this.clientTxtDiscardingOversizedLine = false;
      start = end + 1;
    }
    if (text.length - start > CLIENT_TXT_MAX_LINE_CHARS) this.clientTxtDiscardingOversizedLine = true;
    this.clientTxtPendingLine = this.clientTxtDiscardingOversizedLine ? '' : text.slice(start);
  }

  private processClientTxtLine(rawLine: string): void {
    if (!rawLine) return;
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    if (!line) return;

    if (this.logMode === 'zones' && (line.includes('Generating level') || line.includes('You have entered'))) {
      const zone = this.campaignZones.read(line, this.selectedGuideAct(), this.currentZone);
      if (zone !== undefined) {
        this.reportTracking(zone ? 'tracking' : 'outside', zone, true);
        return;
      }
    }

    // Only the live tail reaches here. Never replay an old grant on startup,
    // resume, or log rotation. No text, chat or inferred quest ID leaves here.
    if (this.logMode === 'zones' && line.includes('You have received')) {
      const amount = passivePointGrant(line);
      if (amount && this.window && !this.window.isDestroyed()) {
        this.window.webContents.send('passive-points-received', amount);
      }
      return;
    }

    // Level-up detection (same for both POE1 and POE2)
    if (line.includes('is now level')) {
      const match = CLIENT_TXT_LEVEL_REGEX.exec(line);
      if (match) {
        const [, characterName, className, levelStr] = match;
        const level = parseInt(levelStr, 10);
        this.liveCharacter = { characterName, characterClass: className, characterLevel: level };
        this.settingsService.update(this.getLevelingWindowKey(), c => ({ ...c, ...this.liveCharacter }));

        // Send to renderer
        if (this.window && !this.window.isDestroyed()) {
          this.window.webContents.send('character-level-up', {
            name: characterName,
            class: className,
            level: level
          });
        }

        // Update gems window with new character level
        updateLevelingGemsWindowCharacterLevel(level);

        // Update tree and gear windows context with new level
        const saved = this.settingsService.get(this.getLevelingWindowKey());
        const currentAct = (saved as any)?.currentActIndex + 1 || 1;
        updateTreeWindowContext(currentAct, level);
        updateGearWindowContext(currentAct, level);
      }
    }
  }

  private stopClientTxtWatcher() {
    this.logMode = 'off';
    this.clientTxtWatchGeneration++;
    if (this.discoveryTimer) clearTimeout(this.discoveryTimer);
    this.discoveryTimer = null;
    this.currentZone = null;
    this.trackingPhase = 'locating';
    this.clientTxtReadPending = false;
    this.clientTxtReadInFlight = null;
    this.clientTxtFileUnlinked = false;
    this.clientTxtInitialized = false;
    this.clientTxtRetryCount = 0;
    this.clearClientTxtRetryTimer();
    this.resetClientTxtFileState();
    if (this.clientTxtPath) {
      console.log('Stopping file watcher for:', this.clientTxtPath);
      if (this.clientTxtWatchListener) {
        fs.unwatchFile(this.clientTxtPath, this.clientTxtWatchListener);
        this.clientTxtWatchListener = null;
      } else {
        fs.unwatchFile(this.clientTxtPath);
      }
      this.clientTxtPath = null;
    }
  }

  // Mouse events need a fallback while the OS sends clicks to the game.
  private startUltraHoverTracker() {
    if (!this.isVisible() || !this.window || this.window.isDestroyed() || this.ultraHeaderHeight <= 0) return;
    if (this.ultraHoverInterval) {
      clearTimeout(this.ultraHoverInterval);
      this.ultraHoverInterval = null;
    }
    this.ultraCachedBounds = null;
    this.checkUltraHover();
  }

  private checkUltraHover(): void {
    this.ultraHoverInterval = null;
    if (!this.window || this.window.isDestroyed() || !this.isVisible() || this.ultraHeaderHeight <= 0) {
      this.stopUltraHoverTracker();
      return;
    }

    let delay = ULTRA_HOVER_AWAY_MS;
    try {
      const now = Date.now();
      const pt = screen.getCursorScreenPoint();
      if (!this.ultraCachedBounds || now - this.ultraLastBoundsAt >= ULTRA_HOVER_BOUNDS_REFRESH_MS) {
        this.ultraCachedBounds = this.window.getBounds();
        this.ultraLastBoundsAt = now;
      }

      const { x, y, width } = this.ultraCachedBounds;
      const inside = (margin: number) =>
        pt.x >= x - margin && pt.x < x + width + margin &&
        pt.y >= y - margin && pt.y < y + this.ultraHeaderHeight + margin;
      this.applyIgnoreMouseEvents(!inside(0));

      // Keep the fallback fast enough to catch a click after a quick mouse move.
      if (inside(ULTRA_HOVER_NEAR_MARGIN_PX)) delay = ULTRA_HOVER_ACTIVE_MS;
    } catch {
      // Cursor information may be temporarily unavailable during a desktop switch.
      this.ultraCachedBounds = null;
    }
    this.ultraHoverInterval = setTimeout(() => this.checkUltraHover(), delay);
    this.ultraHoverInterval.unref();
  }

  private stopUltraHoverTracker() {
    if (this.ultraHoverInterval) {
      clearTimeout(this.ultraHoverInterval);
      this.ultraHoverInterval = null;
    }
    this.ultraCachedBounds = null;
    this.applyIgnoreMouseEvents(false);
  }

  private checkedBuildRefs = new WeakSet<StoredPobBuild>();

  /**
   * Get or migrate POB builds list from settings
   */
  private getPobBuildsList(): PobBuildsList {
    const saved = this.settingsService.get(this.getLevelingWindowKey()) as any;
    let buildsList: PobBuildsList;
    let migratedLegacy = false;

    // If we have the new format, use it
    if (saved?.pobBuilds) {
      buildsList = saved.pobBuilds as PobBuildsList;
    } else if (saved?.pobBuild) {
      // If we have legacy pobBuild, migrate it
      buildsList = migrateLegacyBuild(saved.pobBuild as StoredPobBuild);
      migratedLegacy = true;
    } else {
      // No builds yet
      return createEmptyBuildsList();
    }

    const { buildsList: repairedList, changed } = this.repairSavedBuildsList(buildsList);
    if (migratedLegacy || changed) {
      this.settingsService.update(this.getLevelingWindowKey(), (c: any) => ({
        ...c,
        pobBuilds: repairedList,
        pobBuild: undefined // Remove legacy field
      }));
    }

    return repairedList;
  }

  /**
   * Safely repair saved builds offline where possible:
   * - Recover skill set gem levels and skillSetTitle from inline local PoB code
   * - Recover PoE2 Quarterstaff builds misclassified as Staff/Staves
   */
  private repairSavedBuildsList(buildsList: PobBuildsList): { buildsList: PobBuildsList; changed: boolean } {
    if (!Array.isArray(buildsList?.builds) || buildsList.builds.length === 0) {
      return { buildsList, changed: false };
    }

    let changed = false;
    let poe2BasesData: Record<string, any> | null | undefined;

    const updatedBuilds = buildsList.builds.map(entry => {
      if (!entry?.build || this.checkedBuildRefs.has(entry.build)) {
        return entry;
      }

      let nextBuild = entry.build;
      let entryChanged = false;

      try {
        const repairedGems = repairStoredPobBuildGems(nextBuild, this.overlayVersion);
        if (repairedGems) {
          nextBuild = repairedGems;
          entryChanged = true;
        }
      } catch (error) {
        console.warn('[LevelingWindow] Could not repair saved PoB build gems:', error);
      }

      try {
        if (this.overlayVersion === 'poe2' && hasWrongQuarterstaffProgression(nextBuild)) {
          if (poe2BasesData === undefined) {
            poe2BasesData = this.loadPoe2WeaponBasesData();
          }
          const progression = poe2BasesData
            ? buildWeaponBaseProgression('Quarterstaff', poe2BasesData)
            : null;
          if (progression) {
            nextBuild = {
              ...nextBuild,
              weaponBaseProgression: progression,
            };
            entryChanged = true;
          }
        }
      } catch (error) {
        console.warn('[LevelingWindow] Could not repair saved quarterstaff progression:', error);
      }

      this.checkedBuildRefs.add(nextBuild);

      if (!entryChanged) {
        return entry;
      }

      changed = true;
      return {
        ...entry,
        build: nextBuild,
      };
    });

    if (!changed) {
      return { buildsList, changed: false };
    }

    return {
      buildsList: {
        ...buildsList,
        builds: updatedBuilds,
      },
      changed: true,
    };
  }

  /**
   * Save POB builds list to settings
   */
  private savePobBuildsList(buildsList: PobBuildsList): void {
    this.settingsService.update(this.getLevelingWindowKey(), (c: any) => {
      const current = c || {};
      const previousActiveId = current.pobBuilds?.activeId ?? null;
      const nextActiveId = buildsList?.activeId ?? null;
      const activeBuildChanged =
        previousActiveId !== nextActiveId ||
        (!current.pobBuilds && !!current.pobBuild && nextActiveId === null);

      const updated: any = {
        ...current,
        pobBuilds: buildsList,
        pobBuild: undefined // Ensure legacy field is removed
      };

      if (activeBuildChanged) {
        delete updated.selectedGemsIndex;
        delete updated.selectedTreeIndex;
        delete updated.selectedGearIndex;
        if (updated.gearWindow && typeof updated.gearWindow === 'object') {
          const { selectedSetIndex: _removed, ...restGearWindow } = updated.gearWindow;
          updated.gearWindow = restGearWindow;
        }
      }

      return updated;
    });
  }

  /**
   * Get the currently active POB build (for backwards compatibility)
   */
  private getActivePobBuild(): StoredPobBuild | null {
    const buildsList = this.getPobBuildsList();
    return getActiveBuild(buildsList);
  }

  private loadPoe2WeaponBasesData(): Record<string, any> | null {
    // Load bases using same path logic as main overlay's getDataDir + 'Bases.json'
    // The data dir for PoE2 is 'Rise of the Abyssal' folder
    const possiblePaths: string[] = [];
    if (process.resourcesPath) {
      possiblePaths.push(path.join(process.resourcesPath, 'data', 'poe2', 'Rise of the Abyssal', 'Bases.json')); // Packaged
    }
    try {
      const appPath = app?.getAppPath?.();
      if (appPath) {
        possiblePaths.push(path.join(appPath, 'data', 'poe2', 'Rise of the Abyssal', 'Bases.json'));
      }
    } catch {
      // Ignore if Electron app path is unavailable
    }
    possiblePaths.push(
      path.join(process.cwd(), 'data', 'poe2', 'Rise of the Abyssal', 'Bases.json'),
      path.join(__dirname, '../../data/poe2/Rise of the Abyssal/Bases.json'),
      path.join(__dirname, '../../../data/poe2/Rise of the Abyssal/Bases.json'),
    );

    for (const basesPath of possiblePaths) {
      if (fs.existsSync(basesPath)) {
        try {
          const data = JSON.parse(fs.readFileSync(basesPath, 'utf8'));
          console.log('[Weapon Bases] Loaded bases from:', basesPath);
          return data?.bases || {};
        } catch (err) {
          console.warn('[Weapon Bases] Failed to read from', basesPath, err);
        }
      }
    }

    console.error('[Weapon Bases] Bases.json not found in any of the tried paths:', possiblePaths);
    return null;
  }

  /**
   * Process weapon bases for a build to enable highest available base display in towns
   */
  private async processWeaponBasesForBuild(build: ParsedPobBuild): Promise<any> {
    // Only process for PoE2
    if (this.overlayVersion !== 'poe2') {
      console.log('[Weapon Bases] Skipping - not PoE2');
      return null;
    }
    
    console.log('[Weapon Bases] Processing build, itemSets:', build.itemSets);
    
    // Extract weapon type from itemSets
    const weaponType = extractWeaponType(build.itemSets);
    if (!weaponType) {
      console.log('[Weapon Bases] No weapon found in build');
      return null;
    }

    console.log('[Weapon Bases] Detected weapon type:', weaponType);

    try {
      const basesData = this.loadPoe2WeaponBasesData();
      if (!basesData) {
        return null;
      }

      console.log('[Weapon Bases] Bases categories:', Object.keys(basesData));
      
      // Process weapon bases for the detected type
      const progression = await processWeaponBases(weaponType, basesData);
      
      if (progression) {
        console.log('[Weapon Bases] Processed', progression.bases.length, 'bases for', weaponType);
        console.log('[Weapon Bases] First few bases:', progression.bases.slice(0, 5));
      } else {
        console.log('[Weapon Bases] No progression generated');
      }
      
      return progression;
    } catch (error) {
      console.error('[Weapon Bases] Error processing bases:', error);
      return null;
    }
  }


  private async importPobCode(code: string): Promise<any> {
    try {
      console.log('[PoB Import] Parsing PoB code...');
      
      // Parse PoB code (now async to support fetching pobb.in URLs)
      const build = await parsePobCode(code, this.overlayVersion);
      if (!build) {
        return { success: false, error: 'Could not read this Path of Building code or pobb.in link. Make sure it is valid and includes a passive tree.' };
      }

      console.log('[PoB Import] Build parsed:', {
        class: build.className,
        ascendancy: build.ascendancyName,
        level: build.level,
        treeSpecs: build.treeSpecs.length,
        gems: build.gems.length
      });

      return await this.processParsedBuild(build, code);
    } catch (error: any) {
      console.error('[PoB Import] Error:', error);
      return {
        success: false,
        error: 'Could not import this Path of Building build. Make sure the code or pobb.in link is valid and try again.'
      };
    }
  }

  // Third-party planners identify the class by display name, without PoB IDs.
  private setCurrentTreeClass(build: StoredPobBuild): void {
    if (this.overlayVersion !== 'poe2') return;
    build.treeVersion = LATEST_POE2_TREE;
    const type = getSkillTree(LATEST_POE2_TREE).classes.find(c => c.name === build.className);
    if (!type) return;
    const index = type.ascendancies.indexOf(build.ascendancyName);
    for (const spec of build.treeSpecs) {
      spec.classId = type.integerId;
      spec.ascendancyInternalId = type.ascendancyIds?.[index];
    }
  }

  private async importMobalyticsUrl(url: string): Promise<any> {
    try {
      console.log('[Mobalytics Import] Fetching build from URL...');
      
      // Fetch and parse the Mobalytics build
      const mobaBuild = await fetchMobalyticsBuild(url);
      console.log('[Mobalytics Import] Build fetched:', mobaBuild.title);
      
      // Convert to StoredPobBuild format
      const pobBuild = convertMobalyticsToPobBuild(mobaBuild);
      this.setCurrentTreeClass(pobBuild);
      
      // Process weapon bases for PoE2 builds
      if (this.overlayVersion === 'poe2' && pobBuild.itemSets) {
        const weaponBaseProgression = await this.processWeaponBasesForBuild(pobBuild as any);
        if (weaponBaseProgression) {
          pobBuild.weaponBaseProgression = weaponBaseProgression;
        }
      }
      
      // Add to builds list and set as active
      const currentBuildsList = this.getPobBuildsList();
      const updatedBuildsList = addBuild(currentBuildsList, pobBuild);
      this.savePobBuildsList(updatedBuildsList);

      console.log('[Mobalytics Import] Build added to list and set as active');

      // Send update to renderer
      this.refreshBuildWindows(pobBuild, true);

      return {
        success: true,
        build: {
          characterName: pobBuild.characterName,
          variantsCount: pobBuild.skillSets?.length || 1,
          skillsCount: pobBuild.gems?.length || 0,
          itemsCount: pobBuild.itemSets?.length || 0
        }
      };
    } catch (error: any) {
      console.error('[Mobalytics Import] Error:', error);
      return {
        success: false,
        error: error.message || 'Failed to import Mobalytics build'
      };
    }
  }

  private async importMaxrollUrl(url: string): Promise<any> {
    try {
      console.log('[Maxroll Import] Fetching build from URL...');

      const maxrollBuild = await fetchMaxrollBuild(url);
      console.log('[Maxroll Import] Build fetched:', maxrollBuild.title);

      const pobBuild = await convertMaxrollToPobBuild(maxrollBuild);
      this.setCurrentTreeClass(pobBuild);

      // Process weapon bases for PoE2 builds
      if (this.overlayVersion === 'poe2' && pobBuild.itemSets) {
        const weaponBaseProgression = await this.processWeaponBasesForBuild(pobBuild as any);
        if (weaponBaseProgression) {
          pobBuild.weaponBaseProgression = weaponBaseProgression;
        }
      }

      const currentBuildsList = this.getPobBuildsList();
      const updatedBuildsList = addBuild(currentBuildsList, pobBuild);
      this.savePobBuildsList(updatedBuildsList);

      console.log('[Maxroll Import] Build added to list and set as active');

      this.refreshBuildWindows(pobBuild, true);

      return {
        success: true,
        build: {
          characterName: pobBuild.characterName,
          variantsCount: pobBuild.skillSets?.length || 1,
          skillsCount: pobBuild.gems?.length || 0,
          itemsCount: pobBuild.itemSets?.length || 0
        }
      };
    } catch (error: any) {
      console.error('[Maxroll Import] Error:', error);
      return {
        success: false,
        error: error.message || 'Failed to import Maxroll build'
      };
    }
  }

  private async processParsedBuild(build: ParsedPobBuild, code: string): Promise<any> {
    try {
      // Filter out header-only tree specs with no nodes before saving/using
      const hasNodes = (spec: any) => {
        const a = Array.isArray(spec?.parsedUrl?.nodes) ? spec.parsedUrl.nodes : [];
        const b = Array.isArray(spec?.allocatedNodes) ? spec.allocatedNodes : [];
        return (a.length > 0) || (b.length > 0);
      };
      const filteredTreeSpecs = (build.treeSpecs || []).filter(hasNodes);
      const treeSpecsToUse = filteredTreeSpecs.length > 0 ? filteredTreeSpecs : (build.treeSpecs || []);

      // Use the first non-empty tree spec
      const firstTreeSpec = treeSpecsToUse[0];
      if (!firstTreeSpec) {
        return { success: false, error: 'This build does not contain a passive tree.' };
      }
      
      // Prefer parsedUrl.nodes (from tree URL, preserves allocation order) over allocatedNodes (arbitrary XML order)
      const allocatedNodes = firstTreeSpec.parsedUrl?.nodes 
        ? firstTreeSpec.parsedUrl.nodes.map(n => parseInt(n, 10))
        : firstTreeSpec.allocatedNodes || [];

      console.log('[PoB Import] Using tree spec:', firstTreeSpec.title);
      console.log('[PoB Import] Tree specs available:', (treeSpecsToUse || []).map((s: any) => s?.title || 'Untitled').join(', '));
      console.log('[PoB Import] Using', firstTreeSpec.parsedUrl?.nodes ? 'tree URL nodes (ordered)' : 'XML nodes (unordered)');

      const gameVersion = this.overlayVersion;
      const version = firstTreeSpec.treeVersion ?? build.treeVersion;
      const treeKey = gameVersion === 'poe1'
        ? resolvePoe1TreeVersion(version)
        : resolvePoe2TreeKey(version, 'pob', firstTreeSpec.parsedUrl?.version);
      const start = treeKey === LATEST_POE2_TREE && !firstTreeSpec.maxrollHistory
        ? getSkillTree(treeKey).classes.find(c => c.integerId === firstTreeSpec.classId || c.name === build.className)?.startNodeId
        : undefined;
      const treeProgression = firstTreeSpec.maxrollHistory
        ? calculateTreeProgressionFromHistory(firstTreeSpec.maxrollHistory, build.level)
        : calculateTreeProgressionByAct(allocatedNodes, build.level, build.className, getNodeLookup(treeKey), start);

      console.log('[PoB Import] Tree progression calculated for', treeProgression.length, 'acts', 
        firstTreeSpec.maxrollHistory ? '(using Maxroll history)' : firstTreeSpec.parsedUrl?.nodes ? '(using PoB URL order)' : '(sorted by distance)');

      // Extract unique gems from ALL skill sets (not just first one)
      const allSocketGroups: GemSocketGroup[] = [];
      if (build.skillSets && build.skillSets.length > 0) {
        // Collect socket groups from all skill sets
        for (const skillSet of build.skillSets) {
          allSocketGroups.push(...skillSet.socketGroups);
        }
        console.log('[PoB Import] Collected', allSocketGroups.length, 'socket groups from', build.skillSets.length, 'skill sets');
      } else {
        // Fallback to build.gems if no skill sets
        allSocketGroups.push(...build.gems);
      }
      
      const uniqueGems = extractUniqueGems(allSocketGroups);
      
      // Extract gems without quest matching - matching happens at render time per-step
      const pobGems = matchGemsToQuestSteps(uniqueGems, this.levelingData, build.className);

      console.log('[PoB Import] Extracted', pobGems.length, 'unique gems for dynamic matching');
      
      // Enrich socket groups and skill sets without clobbering per-gem level or skillSetTitle
      const enrichedSocketGroups = enrichGemSocketGroups(build.gems, pobGems);
      const enrichedSkillSets = enrichSkillSets(build.skillSets || [], pobGems);

      console.log('[PoB Import] Enriched', enrichedSkillSets.length, 'skill sets with gem data');

      // Store the flat gem list for dynamic matching at render time
      // No quest data attached - matching happens per-step
      const allGems = pobGems.map(gem => ({
        name: gem.name,
        level: gem.level || 1,
        quality: 0,
        enabled: true,
        isSupport: gem.isSupport,
        act: 0, // Will be determined at render time
        quest: undefined,
        vendor: undefined,
        rewardType: undefined as 'quest' | 'vendor' | undefined,
        availableFrom: undefined,
        skillSetTitle: gem.skillSetTitle // Preserve skillSet title
      }));
      
      console.log('[PoB Import] Stored', allGems.length, 'gems for per-step matching');

      // Process weapon bases for PoE2 builds
      const weaponBaseProgression = await this.processWeaponBasesForBuild(build);

      // Store PoB build in settings
      const pobBuild: StoredPobBuild = {
        code: code,
        className: build.className,
        ascendancyName: build.ascendancyName,
        characterName: build.characterName,
        level: build.level,
  treeSpecs: treeSpecsToUse, // Store only non-empty specs
        allocatedNodes: allocatedNodes, // Current selected spec nodes
        treeProgression: treeProgression,
        gems: allGems, // Flat list of gems without quest data - matching happens at render time
        socketGroups: enrichedSocketGroups, // Socket groups with gem info (from first skill set)
        skillSets: enrichedSkillSets, // ALL skill sets with gem info enriched
        itemSets: build.itemSets, // Item sets (gear)
        treeVersion: build.treeVersion,
        notes: build.notes, // Notes from PoB Notes tab
        importedAt: Date.now(),
        weaponBaseProgression: weaponBaseProgression || undefined, // Pre-processed weapon base data
        gemDataVersion: POB_GEM_DATA_VERSION
      };

      // Add to builds list and set as active
      const currentBuildsList = this.getPobBuildsList();
      const updatedBuildsList = addBuild(currentBuildsList, pobBuild);
      this.savePobBuildsList(updatedBuildsList);

      console.log('[PoB Import] Build added to list and set as active');

      // Send update to renderer
      this.refreshBuildWindows(pobBuild, true);

      return {
        success: true,
        build: {
          className: build.className,
          ascendancyName: build.ascendancyName,
          level: build.level,
          totalNodes: firstTreeSpec.allocatedNodes.length,
          gemsFound: allGems.length
        }
      };
    } catch (error: any) {
      console.error('[PoB Import] Error:', error);
      return {
        success: false,
        error: 'Could not process this Path of Building build. Please try re-exporting it and importing again.'
      };
    }
  }

  private async registerHotkeys(): Promise<void> {
    levelingHotkeyManager.beginRegistration();
    this.registeredHotkeys = [];
    
    // Get current hotkey settings
    const settings = this.settingsService.get(this.getLevelingWindowKey()) || {};
    const hotkeys = (settings as any).hotkeys || {};
    
    // Register prev hotkey
    if (hotkeys.prev) {
      const success = levelingHotkeyManager.register('prev', hotkeys.prev, () => {
        if (this.window && !this.window.isDestroyed() && this.window.isVisible()) {
          this.window.webContents.send('hotkey-action', 'prev');
        }
      });
      if (success) {
        this.registeredHotkeys.push(hotkeys.prev);
      }
    }
    
    // Register next hotkey
    if (hotkeys.next) {
      const success = levelingHotkeyManager.register('next', hotkeys.next, () => {
        if (this.window && !this.window.isDestroyed() && this.window.isVisible()) {
          this.window.webContents.send('hotkey-action', 'next');
        }
      });
      if (success) {
        this.registeredHotkeys.push(hotkeys.next);
      }
    }
    
    // Register tree hotkey
    if (hotkeys.tree) {
      const success = levelingHotkeyManager.register('tree', hotkeys.tree, () => this.toggleTree());
      if (success) {
        this.registeredHotkeys.push(hotkeys.tree);
      }
    }
    
    // Register gems hotkey
    if (hotkeys.gems) {
      const success = levelingHotkeyManager.register('gems', hotkeys.gems, () => {
        // Toggle gems window (close if open, open if closed)
        if (isGemsWindowOpen()) {
          closeLevelingGemsWindow();
        } else {
          const pobBuild = this.getActivePobBuild();
          
          if (pobBuild) {
            openLevelingGemsWindow({
              settingsService: this.settingsService,
              overlayVersion: this.overlayVersion,
              parentWindow: this.window || undefined
            });
          }
        }
      });
      if (success) {
        this.registeredHotkeys.push(hotkeys.gems);
      }
    }

    // Register gear hotkey
    if (hotkeys.gear) {
      const success = levelingHotkeyManager.register('gear', hotkeys.gear, () => {
        if (isGearWindowOpen()) {
          closeGearWindow();
        } else {
          const pobBuild = this.getActivePobBuild();
          if (pobBuild && pobBuild.itemSets && pobBuild.itemSets.length > 0) {
            openLevelingGearWindow({
              settingsService: this.settingsService,
              overlayVersion: this.overlayVersion,
              parentWindow: this.window || undefined
            });
          }
        }
      });
      if (success) {
        this.registeredHotkeys.push(hotkeys.gear);
      }
    }

    // Register notes hotkey
    if (hotkeys.notes) {
      const success = levelingHotkeyManager.register('notes', hotkeys.notes, () => {
        if (isNotesWindowOpen()) {
          closeNotesWindow();
        } else {
          const pobBuild = this.getActivePobBuild();
          if (pobBuild) {
            openLevelingNotesWindow({
              settingsService: this.settingsService,
              overlayVersion: this.overlayVersion,
              parentWindow: this.window || undefined
            });
          }
        }
      });
      if (success) {
        this.registeredHotkeys.push(hotkeys.notes);
      }
    }

    // Register "Toggle All Windows" hotkey (Gems, Tree, Gear, Notes)
    if (hotkeys.allWindows) {
      const success = levelingHotkeyManager.register('allWindows', hotkeys.allWindows, () => {
        // Window creation and close run as one toggle. Delayed opens could
        // otherwise reopen a panel after a second toggle or a build deletion.
        if (isGemsWindowOpen() || isTreeWindowOpen() || isGearWindowOpen() || isNotesWindowOpen()) {
          closeLevelingGemsWindow();
          closeTreeWindow();
          closeGearWindow();
          closeNotesWindow();
          return;
        }
        const build = this.getActivePobBuild();
        if (!build) return;
        const options = {
          settingsService: this.settingsService,
          overlayVersion: this.overlayVersion,
          parentWindow: this.window || undefined
        };
        openLevelingGemsWindow(options);
        this.toggleTree();
        if (build.itemSets?.length) openLevelingGearWindow(options);
        openLevelingNotesWindow(options);
      });
      if (success) {
        this.registeredHotkeys.push(hotkeys.allWindows);
      }
    }

    // Register PoB Info Bar toggle hotkey
    if ((hotkeys as any).pobBar) {
      const accel = (hotkeys as any).pobBar as string;
      const success = levelingHotkeyManager.register('pobBar', accel, () => {
        const currentSettings = this.settingsService.get(this.getLevelingWindowKey()) || {};
        const pobBuild = this.getActivePobBuild();
        if (isPobInfoBarOpen()) {
          closePobInfoBar();
        } else if (pobBuild) {
          const currentActIndex = (currentSettings as any)?.currentActIndex ?? 0;
          openPobInfoBar({
            settingsService: this.settingsService,
            overlayVersion: this.overlayVersion,
            pobBuild,
            currentAct: currentActIndex + 1,
          });
        }
      });
      if (success) {
        this.registeredHotkeys.push(accel);
      }
    }

    // Register Leveling window toggle hotkey
    if ((hotkeys as any).leveling) {
      const accel = (hotkeys as any).leveling as string;
      const success = levelingHotkeyManager.register('leveling', accel, () => {
        // Toggle the main leveling window visibility
        this.toggle();
      });
      if (success) {
        this.registeredHotkeys.push(accel);
      }
    }

    // Register Logout hotkey
    if ((hotkeys as any).logout) {
      const accel = (hotkeys as any).logout as string;
      const success = levelingHotkeyManager.register('logout', accel, async () => {
        await executeLogout();
      });
      if (success) {
        this.registeredHotkeys.push(accel);
      }
    }

    // Register Auto Gem Regex hotkey
    if ((hotkeys as any).autoGemRegex) {
      const accel = (hotkeys as any).autoGemRegex as string;
      const success = levelingHotkeyManager.register('autoGemRegex', accel, () => {
        if (this.window && !this.window.isDestroyed() && this.window.isVisible()) {
          this.window.webContents.send('hotkey-action', 'autoGemRegex');
        }
      });
      if (success) {
        this.registeredHotkeys.push(accel);
      }
    }

    // Register Custom Hotkeys
    const customHotkeys = (settings as any).customHotkeys as CustomHotkey[] | undefined;
    if (customHotkeys && customHotkeys.length > 0) {
      for (const customHotkey of customHotkeys) {
        if (customHotkey.hotkey) {
          const success = levelingHotkeyManager.register(`custom-${customHotkey.id}`, customHotkey.hotkey, async () => {
            await typeInChat(customHotkey.command, customHotkey.pressEnter);
          });
          if (success) {
            this.registeredHotkeys.push(customHotkey.hotkey);
          }
        }
      }
    }
    await levelingHotkeyManager.syncListener();
  }

  private buildDataUrl(): string {
    const html = buildLevelingPopoutHtml(this.overlayVersion);
    return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
  }
}
