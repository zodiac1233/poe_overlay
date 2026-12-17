import { BrowserWindow } from 'electron';
import { fitToWorkArea, rememberWindowBounds } from './windowBounds.js';
import { registerOverlayWindow, bringToFront, updateOverlayWindowPinned } from './windowZManager.js';
import type { OverlayVersion } from '../../types/overlayVersion.js';
import type { SettingsService } from '../services/settingsService.js';
import { FeatureService } from '../services/featureService.js';
import { getActiveBuild } from '../../shared/pob/buildManager.js';
import { levelingGemData } from '../../shared/pob/levelingGemData.js';
import { levelingSetSelection } from './levelingSetSelection.js';

interface LevelingGemsWindowOptions {
  settingsService: SettingsService;
  overlayVersion: OverlayVersion;
  parentWindow?: BrowserWindow;
}

let gemsWindow: BrowserWindow | null = null;

export function openLevelingGemsWindow(options: LevelingGemsWindowOptions): BrowserWindow {
  const { settingsService, overlayVersion, parentWindow } = options;

  // If window already exists, focus it
  if (gemsWindow && !gemsWindow.isDestroyed()) {
    bringToFront('gems');
    return gemsWindow;
  }

  // Get saved window position or use defaults
  const settingsKey = overlayVersion === 'poe1' ? 'levelingWindowPoe1' : 'levelingWindowPoe2';
  const savedSettings = settingsService.get(settingsKey) || {};
  const gemsWindowSettings = (savedSettings as any).gemsWindow || {};
  const { x = 100, y = 100, width = 450, height = 600, ultraMinimal = false, pinned = true } = gemsWindowSettings;

  gemsWindow = new BrowserWindow({
    ...fitToWorkArea({ x, y, width, height }),
    frame: false,
    transparent: true,
    resizable: true,
    skipTaskbar: true,
    alwaysOnTop: pinned,
    show: false,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
      webSecurity: false,
    },
    // Important: avoid owned/parent windows so z-order among overlays is free on Windows
    // Parent windows force a z-order group on Win32 where children cannot rise above other top-level windows
    // which breaks click-to-front across sibling overlays. We intentionally do NOT set `parent` here.
  });

  const win = gemsWindow;
  win.once('ready-to-show', () => win.showInactive());
  gemsWindow.setIgnoreMouseEvents(false);
  // Register and elevate when shown/focused
  try { registerOverlayWindow('gems', gemsWindow, pinned); } catch {}

  // Get current PoB build data from the new builds list (pobBuilds) instead of legacy pobBuild
  const pobBuilds = (savedSettings as any).pobBuilds;
  const pobBuild = pobBuilds ? getActiveBuild(pobBuilds) : ((savedSettings as any).pobBuild || null);
  
  const currentActIndex = (savedSettings as any).currentActIndex || 0;
  const characterLevel = (savedSettings as any).characterLevel || 1;
  const savedGemsIndex = (savedSettings as any).selectedGemsIndex ?? -1;
  const autoDetectEnabled = (savedSettings as any).uiSettings?.autoDetectLevelingSets ?? true;
  
  const featureConfig = new FeatureService(settingsService).getConfig();
  const canShowMainOverlayDetails = overlayVersion === 'poe1'
    ? Boolean(featureConfig.poe1Character?.enabled && featureConfig.poe1Character.subcategories?.gems)
    : Boolean(featureConfig.character?.enabled && featureConfig.character.subcategories?.gems);

  // Determine initial act: use saved index if available and valid, otherwise use current game act

  const html = buildLevelingGemsWindowHtml(pobBuild, currentActIndex + 1, characterLevel, overlayVersion, ultraMinimal, autoDetectEnabled, savedGemsIndex, pinned, canShowMainOverlayDetails);
  gemsWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);

  rememberWindowBounds(gemsWindow, bounds => {
    settingsService.update(settingsKey, (current: any) => ({
      ...current,
      gemsWindow: { ...current.gemsWindow, ...bounds }
    }));
  });

  win.on('closed', () => {
    if (gemsWindow === win) gemsWindow = null;
  });
  
  // Handle ultra minimal mode toggle
  gemsWindow.webContents.ipc.on('gems-window-toggle-minimal', (event, isMinimal) => {
    if (!gemsWindow || gemsWindow.isDestroyed()) return;
    
    // Don't use click-through at all - we need buttons to work
    // Instead, we'll just make the window transparent and rely on CSS
    
    // Save minimal mode state
    settingsService.update(settingsKey, (current: any) => ({
      ...current,
      gemsWindow: {
        ...(current.gemsWindow || {}),
        ultraMinimal: isMinimal,
      },
    }));
  });
  
  // Handle pin toggle
  gemsWindow.webContents.ipc.on('gems-window-toggle-pinned', (event, isPinned) => {
    if (!gemsWindow || gemsWindow.isDestroyed()) return;
    
    // Update the window manager's pinned state
    try { updateOverlayWindowPinned('gems', isPinned); } catch {}
    
    // Save pinned state
    settingsService.update(settingsKey, (current: any) => ({
      ...current,
      gemsWindow: {
        ...(current.gemsWindow || {}),
        pinned: isPinned,
      },
    }));
  });

  return gemsWindow;
}

export function updateLevelingGemsWindow(currentAct: number, overlayVersion: OverlayVersion, settingsService: SettingsService) {
  if (!gemsWindow || gemsWindow.isDestroyed()) return;

  // Send act update to renderer
  gemsWindow.webContents.send('gems-window-act-changed', currentAct);
}

export function updateLevelingGemsWindowBuild(pobBuild: any, overlayVersion: OverlayVersion, settingsService: SettingsService) {
  if (!gemsWindow || gemsWindow.isDestroyed()) return;

  // Send build update to renderer
  gemsWindow.webContents.send('gems-window-build-updated', levelingGemData(pobBuild, overlayVersion));
}

export function setGemsAutoDetect(enabled: boolean) {
  if (!gemsWindow || gemsWindow.isDestroyed()) return;
  gemsWindow.webContents.send('gems-auto-detect', enabled);
}

export function updateLevelingGemsWindowCharacterLevel(level: number) {
  if (!gemsWindow || gemsWindow.isDestroyed()) return;

  // Send character level update to renderer
  gemsWindow.webContents.send('character-level-up', { level });
}

export function closeLevelingGemsWindow() {
  if (gemsWindow && !gemsWindow.isDestroyed()) {
    gemsWindow.close();
    gemsWindow = null;
  }
}

export function isGemsWindowOpen(): boolean {
  return gemsWindow !== null && !gemsWindow.isDestroyed();
}

function buildLevelingGemsWindowHtml(pobBuild: any, currentAct: number, characterLevel: number, overlayVersion: OverlayVersion, ultraMinimal: boolean = false, autoDetectEnabled: boolean = true, savedGemsIndex: number = -1, pinned: boolean = true, canShowMainOverlayDetails: boolean = true): string {
  const pobBuildJSON = JSON.stringify(levelingGemData(pobBuild, overlayVersion)).replace(/</g, '\\u003c');
  return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <style>
    :root {
      --bg-primary: #1a1a1a;
      --bg-secondary: #2d2d2d;
      --bg-tertiary: #3a3a3a;
      --bg-card: #252525;
      --text-primary: #ffffff;
      --text-secondary: #b0b0b0;
      --text-muted: #808080;
      --border-color: #404040;
      --accent-blue: #4a9eff;
      --accent-green: #5cb85c;
      --accent-red: #d9534f;
      --gem-str: #ff4444;
      --gem-dex: #44ff44;
      --gem-int: #4444ff;
    }
    
    * { box-sizing: border-box; }
    
    body {
      margin: 0;
      padding: 0;
      font-family: 'Segoe UI', Roboto, Arial, sans-serif;
      background: var(--bg-primary);
      color: var(--text-primary);
      overflow: visible !important;
      user-select: none;
      -webkit-user-select: none;
      display: flex;
      flex-direction: column;
      height: 100vh;
      border: 1px solid rgba(74, 158, 255, 0.3);
      box-shadow: 0 0 20px rgba(0, 0, 0, 0.5), 0 0 40px rgba(74, 158, 255, 0.15);
      border-radius: 8px;
      /* Force crisp rendering even when window is not focused */
      -webkit-font-smoothing: antialiased;
      -moz-osx-font-smoothing: grayscale;
      text-rendering: optimizeLegibility;
      transform: translateZ(0);
      -webkit-transform: translateZ(0);
      will-change: transform;
      backface-visibility: hidden;
      -webkit-backface-visibility: hidden;
    }
    
    .header {
      padding: 4px 8px;
      background: rgba(26, 26, 26, 0.85);
      border-bottom: 1px solid rgba(74, 158, 255, 0.2);
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-shrink: 0;
      -webkit-app-region: drag;
      border-radius: 8px 8px 0 0;
      min-height: 24px;
    }
    
    .header-title {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 11px;
      color: var(--text-secondary);
    }
    
    .header-title h1 {
      margin: 0;
      font-size: 11px;
      color: var(--accent-blue);
      font-weight: 500;
    }
    
    .header-subtitle {
      font-size: 10px;
      color: var(--text-muted);
    }
    
    .header-controls {
      display: flex;
      gap: 4px;
      align-items: center;
      -webkit-app-region: no-drag;
    }
    
    .act-nav-btn {
      width: 20px;
      height: 20px;
      background: rgba(74, 158, 255, 0.1);
      border: 1px solid rgba(74, 158, 255, 0.3);
      border-radius: 3px;
      color: var(--accent-blue);
      font-size: 11px;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      transition: all 0.15s ease;
      flex-shrink: 0;
    }
    
    .act-nav-btn:hover:not(.disabled) {
      background: rgba(74, 158, 255, 0.2);
      border-color: rgba(74, 158, 255, 0.5);
    }
    
    .act-nav-btn.disabled {
      opacity: 0.25;
      cursor: not-allowed;
    }
    
    .minimal-btn {
      width: 20px;
      height: 20px;
      background: rgba(74, 158, 255, 0.1);
      border: 1px solid rgba(74, 158, 255, 0.3);
      border-radius: 3px;
      color: var(--accent-blue);
      font-size: 10px;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      transition: all 0.15s ease;
      flex-shrink: 0;
    }
    
    .minimal-btn:hover {
      background: rgba(74, 158, 255, 0.2);
      border-color: rgba(74, 158, 255, 0.5);
    }
    
    .minimal-btn.active {
      background: rgba(74, 158, 255, 0.3);
      border-color: rgba(74, 158, 255, 0.6);
    }
    
    .pin-btn {
      width: 20px;
      height: 20px;
      background: rgba(74, 158, 255, 0.1);
      border: 1px solid rgba(74, 158, 255, 0.3);
      border-radius: 3px;
      color: var(--accent-blue);
      font-size: 10px;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      transition: all 0.15s ease;
      flex-shrink: 0;
    }
    
    .pin-btn:hover {
      background: rgba(74, 158, 255, 0.2);
      border-color: rgba(74, 158, 255, 0.5);
    }
    
    .pin-btn.active {
      background: rgba(74, 158, 255, 0.3);
      border-color: rgba(74, 158, 255, 0.6);
    }
    
    .close-btn {
      width: 20px;
      height: 20px;
      background: rgba(217, 83, 79, 0.1);
      border: 1px solid rgba(217, 83, 79, 0.3);
      border-radius: 3px;
      color: var(--accent-red);
      font-size: 12px;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      transition: all 0.15s ease;
      flex-shrink: 0;
    }
    
    .close-btn:hover {
      background: rgba(217, 83, 79, 0.2);
      border-color: rgba(217, 83, 79, 0.5);
    }
    
    /* Ultra Minimal Mode */
    body.ultra-minimal {
      background: transparent;
      border: none;
      box-shadow: none;
      pointer-events: none;
    }
    
    body.ultra-minimal .header {
      background: transparent;
      border-bottom: none;
      pointer-events: auto;
    }
    
    body.ultra-minimal .content {
      background: transparent;
      pointer-events: auto;
    }
    
    body.ultra-minimal .socket-group {
      pointer-events: auto;
    }
    
    body.ultra-minimal .gem-item {
      pointer-events: auto;
    }
    
    .content {
      flex: 1;
      overflow-y: auto;
      overflow-x: hidden;
      padding: 10px;
      display: flex;
      flex-direction: column;
      gap: 8px;
      opacity: 1;
      transition: opacity 0.1s ease;
    }
    
    .content.updating {
      opacity: 0;
    }
    
    .no-build {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      height: 100%;
      color: var(--text-muted);
      gap: 12px;
    }
    
    .no-build-icon {
      font-size: 64px;
      opacity: 0.3;
    }
    
    .no-build-text {
      font-size: 14px;
    }
    
    .socket-group {
      background: rgba(37, 37, 37, 0.6);
      border: 1px solid rgba(64, 64, 64, 0.5);
      border-radius: 6px;
      padding: 8px;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    
    .socket-group-header {
      display: flex;
      align-items: center;
      gap: 4px;
      padding-bottom: 6px;
      margin-bottom: 6px;
      border-bottom: 1px solid rgba(74, 158, 255, 0.15);
    }
    
    .socket-count {
      font-size: 9px;
      color: rgba(150, 150, 150, 0.8);
      font-weight: 500;
      letter-spacing: 0.5px;
      background: rgba(50, 50, 50, 0.5);
      padding: 2px 6px;
      border-radius: 3px;
      border: 1px solid rgba(100, 100, 100, 0.3);
    }
    
    .gems-list {
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 6px;
    }
    
    .gem-item {
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 4px 6px;
      background: rgba(255, 255, 255, 0.015);
      border-radius: 3px;
      border-left: 2px solid var(--gem-color);
      transition: all 0.15s;
    }
    
    .gem-item:hover {
      background: rgba(255, 255, 255, 0.04);
    }
    
    .gem-item.str {
      --gem-color: var(--gem-str);
    }
    
    .gem-item.dex {
      --gem-color: var(--gem-dex);
    }
    
    .gem-item.int {
      --gem-color: var(--gem-int);
    }
    
    .gem-item.support {
      opacity: 0.85;
    }
    
    .gem-icon {
      font-size: 12px;
      width: 16px;
      text-align: center;
    }
    
    .gem-image {
      width: 24px;
      height: 24px;
      object-fit: contain;
      flex-shrink: 0;
    }
    
    .gem-image.poe2 {
      border-radius: 4px;
      border: 1px solid rgba(74, 158, 255, 0.3);
      background: rgba(0, 0, 0, 0.3);
      padding: 2px;
    }
    
    .gem-name {
      flex: 1;
      font-size: 11px;
      color: var(--text-primary);
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    
    .gem-name.support {
      font-style: italic;
      color: var(--text-secondary);
    }
    
    .gem-level {
      font-size: 9px;
      color: var(--text-muted);
      background: rgba(0, 0, 0, 0.3);
      padding: 1px 4px;
      border-radius: 2px;
      font-family: monospace;
    }
    
    .gem-quest-info {
      font-size: 9px;
      color: var(--accent-green);
      padding: 1px 5px;
      border-radius: 2px;
      background: rgba(74, 222, 128, 0.08);
      border: 1px solid rgba(74, 222, 128, 0.25);
    }
    
    .gem-quest-info.buy {
      color: var(--accent-blue);
      background: rgba(74, 158, 255, 0.08);
      border-color: rgba(74, 158, 255, 0.25);
    }
    
    .act-filter {
      background: var(--bg-secondary);
      padding: 6px 8px;
      border-radius: 4px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-size: 11px;
      margin-bottom: 8px;
    }
    
    .act-filter-info {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    
    .act-filter-label {
      color: var(--text-secondary);
    }
    
    .act-filter-value {
      color: var(--accent-blue);
      font-weight: 600;
    }
    
    .act-filter-controls {
      display: flex;
      gap: 4px;
    }
    
    ::-webkit-scrollbar {
      width: 8px;
    }
    
    ::-webkit-scrollbar-track {
      background: var(--bg-secondary);
    }
    
    ::-webkit-scrollbar-thumb {
      background: var(--bg-tertiary);
      border-radius: 4px;
    }
    
    ::-webkit-scrollbar-thumb:hover {
      background: rgba(74, 158, 255, 0.3);
    }
    
    .gem-set-dropdown {
      background: var(--bg-tertiary);
      color: var(--text-primary);
      border: 1px solid rgba(74, 158, 255, 0.3);
      border-radius: 4px;
      padding: 4px 8px;
      font-size: 11px;
      cursor: pointer;
      outline: none;
      max-width: 200px;
      position: relative;
      z-index: 10000;
    }
    
    .gem-set-dropdown:hover {
      border-color: rgba(74, 158, 255, 0.5);
      background: rgba(74, 158, 255, 0.05);
    }
    
    .gem-set-dropdown option {
      background: var(--bg-secondary);
      color: var(--text-primary);
      padding: 4px;
    }
    
    .gem-info-btn {
      width: 16px;
      height: 16px;
      background: transparent;
      border: none;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      padding: 0;
      flex-shrink: 0;
      transition: all 0.15s;
      margin-left: 4px;
      opacity: 0.5;
    }
    
    .gem-info-btn svg {
      width: 16px;
      height: 16px;
      display: block;
    }
    
    .gem-info-btn:hover {
      transform: scale(1.1);
      opacity: 0.8;
    }
    
    .gem-info-btn:active {
      transform: scale(0.95);
    }
    
    /* Modal overlay */
    #gem-modal-overlay {
      position: fixed;
      top: 0;
      left: 0;
      right: 0;
      bottom: 0;
      background: rgba(0, 0, 0, 0.75);
      display: none;
      align-items: center;
      justify-content: center;
      z-index: 100000;
      backdrop-filter: blur(3px);
    }
    
    #gem-modal-overlay.active {
      display: flex;
    }
    
    #gem-modal {
      background: rgba(20, 20, 28, 0.98);
      border: 1px solid rgba(74, 158, 255, 0.4);
      border-radius: 6px;
      max-width: 700px;
      max-height: 80vh;
      width: 90%;
      display: flex;
      flex-direction: column;
      box-shadow: 0 8px 32px rgba(0, 0, 0, 0.6), 0 0 0 1px rgba(255, 255, 255, 0.05);
      overflow: hidden;
    }
    
    .modal-header {
      padding: 12px 16px;
      background: rgba(74, 158, 255, 0.15);
      border-bottom: 1px solid rgba(74, 158, 255, 0.3);
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    
    .modal-title {
      font-size: 13px;
      font-weight: 600;
      color: #ffffff;
    }
    
    .modal-close {
      width: 24px;
      height: 24px;
      border-radius: 3px;
      background: rgba(217, 83, 79, 0.15);
      border: 1px solid rgba(217, 83, 79, 0.3);
      color: #d9534f;
      font-size: 16px;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      transition: all 0.15s;
    }
    
    .modal-close:hover {
      background: rgba(217, 83, 79, 0.25);
      border-color: rgba(217, 83, 79, 0.5);
    }
    
    .modal-body {
      padding: 16px;
      overflow-y: auto;
      flex: 1;
    }
    
    .gem-description {
      padding: 12px;
      margin-bottom: 16px;
      background: rgba(74, 158, 255, 0.08);
      border-left: 3px solid rgba(74, 158, 255, 0.5);
      border-radius: 4px;
      font-size: 11px;
      line-height: 1.6;
      color: #b8d4f1;
    }
    
    .details-button {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 8px 16px;
      margin-bottom: 16px;
      background: rgba(74, 158, 255, 0.15);
      border: 1px solid rgba(74, 158, 255, 0.3);
      border-radius: 4px;
      color: #4A9EFF;
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
      transition: all 0.15s;
    }
    
    .details-button:hover {
      background: rgba(74, 158, 255, 0.25);
      border-color: rgba(74, 158, 255, 0.5);
      transform: translateY(-1px);
    }
    
    .modal-section {
      margin-bottom: 20px;
    }
    
    .modal-section:last-child {
      margin-bottom: 0;
    }
    
    .modal-section-title {
      font-size: 11px;
      font-weight: 600;
      color: #aaaaaa;
      text-transform: uppercase;
      letter-spacing: 0.5px;
      margin-bottom: 12px;
      padding-bottom: 6px;
      border-bottom: 1px solid rgba(74, 158, 255, 0.2);
    }
    
    .modal-section-desc {
      font-size: 10px;
      color: #b0b0b0;
      line-height: 1.5;
      margin-bottom: 12px;
      padding: 8px 12px;
      background: rgba(255, 255, 255, 0.02);
      border-left: 2px solid rgba(74, 158, 255, 0.3);
      border-radius: 3px;
    }
    
    .modal-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 10px;
    }
    
    .modal-table thead th {
      padding: 6px 8px;
      text-align: center;
      font-weight: 600;
      color: #999;
      background: rgba(255, 255, 255, 0.03);
      border-bottom: 2px solid rgba(74, 158, 255, 0.2);
      font-size: 9px;
      text-transform: uppercase;
      letter-spacing: 0.3px;
    }
    
    .modal-table tbody td {
      padding: 8px;
      text-align: center;
      border-bottom: 1px solid rgba(255, 255, 255, 0.03);
    }
    
    .modal-table tbody tr:hover {
      background: rgba(74, 158, 255, 0.05);
    }
    
    .modal-table tbody tr:last-child td {
      border-bottom: none;
    }
    
    .quest-cell {
      text-align: left !important;
      padding-left: 12px !important;
    }
    
    .quest-name {
      font-weight: 600;
      color: #e0e0e0;
      font-size: 10px;
      margin-bottom: 2px;
    }
    
    .quest-act {
      font-size: 9px;
      color: #888;
    }
    
    .quest-npc {
      font-size: 8px;
      color: #666;
      font-style: italic;
    }
    
    .availability-yes {
      color: #5cb85c;
      font-size: 14px;
    }
    
    .availability-no {
      color: #d9534f;
      opacity: 0.3;
      font-size: 14px;
    }
    
    .availability-partial {
      color: #f0ad4e;
      font-size: 14px;
    }
    
    .availability-na {
      color: #666;
      font-size: 14px;
    }
    
    .availability-unknown {
      color: #888;
    }
    
    /* Highlight the active character class column */
    .modal-table thead th.active-class {
      background: rgba(74, 158, 255, 0.25);
      color: #4A9EFF;
      font-weight: 700;
    }
    
    .modal-table tbody td.active-class {
      background: rgba(74, 158, 255, 0.15);
      font-weight: 600;
    }
    
    .modal-subsection {
      margin-top: 16px;
      padding: 12px;
      background: rgba(255, 255, 255, 0.02);
      border-radius: 4px;
      border: 1px solid rgba(255, 255, 255, 0.05);
    }
    
    .modal-subsection-title {
      font-size: 10px;
      font-weight: 600;
      color: #aaa;
      margin-bottom: 8px;
    }
    
    .modal-list {
      margin: 0;
      padding-left: 20px;
      font-size: 9px;
      color: #b0b0b0;
      line-height: 1.6;
    }
    
    .modal-list li {
      margin-bottom: 4px;
    }
  </style>
</head>
<body>
  <div class="header">
    <div class="header-title">
      <h1>💎 ${overlayVersion === 'poe2' ? 'Skill Gems' : 'Gem Links'}</h1>
      <div class="header-subtitle"></div>
    </div>
    <div class="header-controls">
      <div class="pin-btn active" onclick="togglePinned()" id="pinBtn" title="Toggle Always On Top">📌</div>
      <div class="minimal-btn" onclick="toggleMinimalMode()" id="minimalBtn" title="Toggle Ultra Minimal Mode">◐</div>
      <div class="close-btn" onclick="closeWindow()">×</div>
    </div>
  </div>
  
  <div class="content" id="content">
    <!-- Content will be rendered by JavaScript -->
  </div>
  
  <!-- Modal for gem acquisition info -->
  <div id="gem-modal-overlay">
    <div id="gem-modal">
      <div class="modal-header">
        <div class="modal-title" id="modal-title">Gem Acquisition</div>
        <button class="modal-close" onclick="closeGemModal()">×</button>
      </div>
      <div class="modal-body" id="modal-body">
        <!-- Content injected by JS -->
      </div>
    </div>
  </div>
  
  <script>
    const { ipcRenderer } = require('electron');
    let currentBuild = ${pobBuildJSON};
    let currentAct = ${currentAct};
    let characterLevel = ${characterLevel};
    let isUltraMinimal = ${ultraMinimal};
    let isPinned = ${pinned};
    let autoDetectEnabled = ${autoDetectEnabled};
    let selectedIndex = autoDetectEnabled ? -1 : ${savedGemsIndex};
    let displayedIndex = -1;
    const overlayVersion = '${overlayVersion}';
    const canShowMainOverlayDetails = ${canShowMainOverlayDetails};
    const imageUrls = new Map();
    const content = document.getElementById('content');

    async function loadIcon(img) {
      const path = img.dataset.gemImg;
      if (!imageUrls.has(path)) {
        imageUrls.set(path, ipcRenderer.invoke('get-bundled-image-path', path).catch(() => null));
      }
      const url = await imageUrls.get(path);
      if (url && img.isConnected) {
        img.src = url;
        img.style.display = '';
      }
    }

    function escapeHtml(value) {
      if (value === null || value === undefined) return '';
      return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }

    function entryHasContent(entry) {
      if (!entry) return false;
      if (entry.questRewards && Array.isArray(entry.questRewards.rows) && entry.questRewards.rows.length) return true;
      if (entry.vendorRewards && Array.isArray(entry.vendorRewards.rows) && entry.vendorRewards.rows.length) return true;
      if (entry.itemAcquisition) {
        if (entry.itemAcquisition.summary) return true;
        if (Array.isArray(entry.itemAcquisition.sections) && entry.itemAcquisition.sections.length) return true;
      }
      return false;
    }

    function renderAvailabilitySymbol(value) {
      switch (value) {
        case 'yes':
          return '✔';
        case 'no':
          return '✖';
        case 'partial':
          return '◐';
        case 'na':
          return '—';
        case 'unknown':
          return '?';
        default:
          return escapeHtml(value || '?');
      }
    }

    function buildQuestVendorSection(title, data, characterClass) {
      if (!data || !Array.isArray(data.rows) || data.rows.length === 0) return '';
      const classes = Array.isArray(data.classes) && data.classes.length ? data.classes : [];
      let html = '<div class="modal-section">';
      html += '<div class="modal-section-title">' + escapeHtml(title) + '</div>';
      if (data.description) {
        html += '<div class="modal-section-desc">' + escapeHtml(data.description) + '</div>';
      }
      html += '<table class="modal-table">';
      html += '<thead><tr><th class="quest-cell">Quest / Act / NPC</th>';
      for (const cls of classes) {
        // Highlight the class column that matches the character's class
        const isActiveClass = characterClass && cls.toLowerCase() === characterClass.toLowerCase();
        const classAttr = isActiveClass ? ' class="active-class"' : '';
        html += '<th' + classAttr + '>' + escapeHtml(cls) + '</th>';
      }
      html += '</tr></thead><tbody>';

      for (const row of data.rows) {
        html += '<tr>';
        html += '<td class="quest-cell">';
        html += '<div class="quest-name">' + escapeHtml(row.quest || 'Unknown quest') + '</div>';
        if (row.act) {
          html += '<div class="quest-act">' + escapeHtml(row.act) + '</div>';
        }
        if (row.npc) {
          html += '<div class="quest-npc">' + escapeHtml(row.npc) + '</div>';
        }
        if (Array.isArray(row.extra)) {
          for (const line of row.extra) {
            html += '<div class="quest-npc">' + escapeHtml(line) + '</div>';
          }
        }
        html += '</td>';

        const availability = Array.isArray(row.availability) ? row.availability : [];
        for (let i = 0; i < classes.length; i += 1) {
          const value = availability[i] || 'unknown';
          const isActiveClass = characterClass && classes[i] && classes[i].toLowerCase() === characterClass.toLowerCase();
          const cellClass = 'availability-' + value + (isActiveClass ? ' active-class' : '');
          html += '<td class="' + cellClass + '">' + renderAvailabilitySymbol(value) + '</td>';
        }

        html += '</tr>';
      }

      html += '</tbody></table></div>';
      return html;
    }

    function buildItemAcquisitionSection(data) {
      if (!data) return '';
      const hasSummary = typeof data.summary === 'string' && data.summary.length > 0;
      const hasSections = Array.isArray(data.sections) && data.sections.length > 0;
      if (!hasSummary && !hasSections) return '';

      let html = '<div class="modal-section">';
      html += '<div class="modal-section-title">Item acquisition (recipes, divination cards)</div>';
      if (hasSummary) {
        html += '<div class="modal-section-desc">' + escapeHtml(data.summary) + '</div>';
      }

      if (hasSections) {
        for (const section of data.sections) {
          html += '<div class="modal-subsection">';
          html += '<div class="modal-subsection-title">' + escapeHtml(section.title || '') + '</div>';
          if (Array.isArray(section.blocks)) {
            for (const block of section.blocks) {
              if (!block) continue;
              if (block.type === 'paragraph' && block.text) {
                html += '<div class="modal-section-desc">' + escapeHtml(block.text) + '</div>';
              } else if (block.type === 'list' && Array.isArray(block.items)) {
                html += '<ul class="modal-list">';
                for (const item of block.items) {
                  html += '<li>' + escapeHtml(item) + '</li>';
                }
                html += '</ul>';
              } else if (block.type === 'table' && Array.isArray(block.rows)) {
                // Filter out META column
                const columns = Array.isArray(block.columns) ? block.columns.filter(col => col.toUpperCase() !== 'META') : [];
                const metaIndex = Array.isArray(block.columns) ? block.columns.findIndex(col => col.toUpperCase() === 'META') : -1;
                
                html += '<table class="modal-table">';
                if (columns.length > 0) {
                  html += '<thead><tr>';
                  for (const column of columns) {
                    html += '<th>' + escapeHtml(column) + '</th>';
                  }
                  html += '</tr></thead>';
                }
                html += '<tbody>';
                for (const row of block.rows) {
                  html += '<tr>';
                  const cells = Array.isArray(row) ? row : [];
                  for (let i = 0; i < cells.length; i++) {
                    // Skip META column
                    if (i === metaIndex) continue;
                    html += '<td>' + escapeHtml(cells[i]) + '</td>';
                  }
                  html += '</tr>';
                }
                html += '</tbody></table>';
              }
            }
          }
          html += '</div>';
        }
      }

      html += '</div>';
      return html;
    }

    function buildGemModalHtml(displayName, entry, lookupName) {
      if (!entryHasContent(entry)) return '';
      const characterClass = currentBuild?.className || '';
      let html = '';
      
      // Add gem description at the top if available
      if (entry.description) {
        html += '<div class="gem-description">' + escapeHtml(entry.description) + '</div>';
      }
      
      // Add Details button to open main overlay when available - use lookupName for accurate matching
      const gemNameForDetails = lookupName || displayName;
      if (canShowMainOverlayDetails) {
        html += '<button class="details-button" data-gem-details="' + escapeHtml(gemNameForDetails) + '">';
        html += '<span>📖</span>';
        html += '<span>View Details in Main Overlay</span>';
        html += '</button>';
      }
      
      if (entry.questRewards && Array.isArray(entry.questRewards.rows) && entry.questRewards.rows.length) {
        html += buildQuestVendorSection('Quest rewards', entry.questRewards, characterClass);
      }
      if (entry.vendorRewards && Array.isArray(entry.vendorRewards.rows) && entry.vendorRewards.rows.length) {
        html += buildQuestVendorSection('Vendor rewards', entry.vendorRewards, characterClass);
      }
      html += buildItemAcquisitionSection(entry.itemAcquisition);
      
      // Add References section
      const gemSlug = gemNameForDetails.replace(/\\s+/g, '_');
      const wikiUrl = \`https://www.poewiki.net/wiki/\${encodeURIComponent(gemSlug)}\`;
      html += \`
        <div class="modal-section" style="margin-top: 16px; padding-top: 16px; border-top: 1px solid rgba(144, 164, 174, 0.2);">
          <h3 class="modal-section-title">References</h3>
          <div style="margin-top: 8px;">
            <a href="#" class="wiki-link" data-wiki-url="\${wikiUrl}" style="color: #4A9EFF; text-decoration: none; font-size: 13px; display: inline-flex; align-items: center; gap: 6px;">
              <span style="font-size: 14px;">🌐</span>
              <span>PoE Wiki - \${escapeHtml(displayName)}</span>
            </a>
          </div>
        </div>
      \`;
      
      return html;
    }
    
    function openGemModal(displayName, lookupName) {
      const entry = currentBuild.acquisitionByName[lookupName];
      if (!entry || !entryHasContent(entry)) {
        console.log('[GemsWindow] No acquisition data for:', lookupName);
        return;
      }
      
      const modalOverlay = document.getElementById('gem-modal-overlay');
      const modalTitle = document.getElementById('modal-title');
      const modalBody = document.getElementById('modal-body');
      
      modalTitle.textContent = displayName;
      modalBody.innerHTML = buildGemModalHtml(displayName, entry, lookupName);
      modalOverlay.classList.add('active');
    }
    
    function closeGemModal() {
      const modalOverlay = document.getElementById('gem-modal-overlay');
      modalOverlay.classList.remove('active');
    }
    
    function openGemInMainOverlay(gemName) {
      try {
        // Send IPC message to main process to open gem details in main overlay
        ipcRenderer.send('show-gem-details', gemName);
        console.log('[GemsWindow] Requested gem details for:', gemName);
      } catch (err) {
        console.error('[GemsWindow] Failed to open gem details:', err);
      }
    }

    ${levelingSetSelection}

    function selectedSet() {
      const sets = currentBuild.skillSets;
      if (!sets.length) return null;
      const saved = sets.find(set => set.index === selectedIndex);
      if (saved) return saved;
      if (!autoDetectEnabled) return sets[0];
      const match = matchingSetIndex(sets, currentAct, characterLevel);
      return sets[match] || sets[Math.max(0, Math.min(currentAct - 1, sets.length - 1))];
    }

    function renderGroup(gems) {
      const count = gems.length;
      const label = overlayVersion === 'poe2'
        ? count + (count === 1 ? ' Gem' : ' Gems')
        : (count >= 2 ? count + '-Link' : '1 Socket');
      let html = '<div class="socket-group"><div class="socket-group-header"><span class="socket-count">'
        + label + '</span></div><div class="gems-list">';
      for (const gem of gems) {
        const name = escapeHtml(gem.name || 'Unknown Gem');
        const type = gem.support ? ' support' : '';
        const art = overlayVersion === 'poe2' ? 'gem-image poe2' : 'gem-image';
        html += '<div class="gem-item ' + (gem.color || 'int') + type + '">'
          + '<img data-gem-img="' + escapeHtml(gem.image) + '" class="' + art + '" alt="" style="display:none">'
          + '<span class="gem-name' + type + '">' + name + '</span>'
          + '<div class="gem-meta"><span class="gem-level">L' + gem.level
          + (gem.quality > 0 ? ' Q' + gem.quality : '') + '</span>';
        if (entryHasContent(currentBuild.acquisitionByName[gem.name])) {
          html += '<button class="gem-info-btn" data-gem-info="' + name
            + '" title="How to get ' + name + '" aria-label="How to get ' + name + '">i</button>';
        }
        html += '</div></div>';
      }
      return html + '</div></div>';
    }

    function renderGems(newBuild = false) {
      const set = selectedSet();
      const index = set?.index ?? -1;
      if (!newBuild && index === displayedIndex) return;
      displayedIndex = index;
      closeGemModal();
      if (newBuild) {
        const title = currentBuild.ascendancyName || currentBuild.className;
        document.querySelector('.header-subtitle').textContent = title
          ? title + (currentBuild.level ? ' - Level ' + currentBuild.level : '') : 'No build loaded';
        content.replaceChildren();
        if (set) {
          content.innerHTML = '<div class="act-filter"><div class="act-filter-info">'
            + '<label for="gemSetSelector" class="act-filter-label">Gem Set</label>'
            + '<select id="gemSetSelector" class="gem-set-dropdown"></select></div></div>';
          const selector = document.getElementById('gemSetSelector');
          for (const option of currentBuild.skillSets) selector.add(new Option(option.title, String(option.index)));
          selector.addEventListener('change', () => {
            selectedIndex = Number(selector.value);
            ipcRenderer.send('gems-set-selected', selectedIndex);
            renderGems();
          });
        }
        const container = document.createElement('div');
        container.className = 'gem-groups-container';
        content.append(container);
      }
      if (set) document.getElementById('gemSetSelector').value = String(index);
      const groups = set?.groups || currentBuild.groups;
      const container = content.querySelector('.gem-groups-container');
      container.innerHTML = groups.length ? groups.map(renderGroup).join('')
        : '<div class="no-build"><div class="no-build-icon">💎</div><div class="no-build-text">No gem setup available</div>'
          + '<div class="no-build-text">Import a build with skill gems to see them here.</div></div>';
      container.querySelectorAll('[data-gem-img]').forEach(loadIcon);
    }

    document.addEventListener('click', (event) => {
      const target = event.target;
      if (target.id === 'gem-modal-overlay') closeGemModal();
      const info = target.closest('[data-gem-info]');
      if (info) openGemModal(info.dataset.gemInfo, info.dataset.gemInfo);
      const details = target.closest('[data-gem-details]');
      if (details) openGemInMainOverlay(details.dataset.gemDetails);
      const wiki = target.closest('.wiki-link');
      if (wiki) {
        event.preventDefault();
        require('electron').shell.openExternal(wiki.dataset.wikiUrl);
      }
    });

    function toggleMinimalMode() {
      isUltraMinimal = !isUltraMinimal;
      const body = document.body;
      const btn = document.getElementById('minimalBtn');
      
      if (isUltraMinimal) {
        body.classList.add('ultra-minimal');
        btn.classList.add('active');
      } else {
        body.classList.remove('ultra-minimal');
        btn.classList.remove('active');
      }
      
      // Notify main process to save state
      ipcRenderer.send('gems-window-toggle-minimal', isUltraMinimal);
    }
    
    function togglePinned() {
      isPinned = !isPinned;
      const btn = document.getElementById('pinBtn');
      
      if (isPinned) {
        btn.classList.add('active');
      } else {
        btn.classList.remove('active');
      }
      
      // Notify main process to change alwaysOnTop
      ipcRenderer.send('gems-window-toggle-pinned', isPinned);
    }
    
    function closeWindow() {
      ipcRenderer.send('leveling-gems-window-close');
    }
    
    // Listen for act changes
    ipcRenderer.on('gems-window-act-changed', (_event, act) => {
      if (act === currentAct) return;
      currentAct = act;
      if (autoDetectEnabled) {
        selectedIndex = -1;
        renderGems();
      }
    });

    ipcRenderer.on('gems-window-build-updated', (_event, build) => {
      currentBuild = build;
      selectedIndex = -1;
      renderGems(true);
    });

    ipcRenderer.on('character-level-up', (_event, data) => {
      if (typeof data?.level !== 'number' || characterLevel === data.level) return;
      characterLevel = data.level;
      if (autoDetectEnabled && selectedIndex === -1) renderGems();
    });

    ipcRenderer.on('gems-auto-detect', (_event, enabled) => {
      if (autoDetectEnabled === enabled) return;
      autoDetectEnabled = enabled;
      selectedIndex = enabled ? -1 : displayedIndex;
      if (!enabled && selectedIndex >= 0) ipcRenderer.send('gems-set-selected', selectedIndex);
      renderGems();
    });

    renderGems(true);
    if (isUltraMinimal) {
      document.body.classList.add('ultra-minimal');
      document.getElementById('minimalBtn').classList.add('active');
    }
  </script>
</body>
</html>
  `;
}

export { buildLevelingGemsWindowHtml };
