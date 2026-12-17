import type { OverlayVersion } from '../../types/overlayVersion.js';

// Leveling popout HTML with all logic embedded inline
export function buildLevelingPopoutHtml(overlayVersion: OverlayVersion = 'poe1'): string {
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset='utf-8'/>
  <title>${overlayVersion === 'poe2' ? 'PoE2' : 'PoE1'} Leveling Guide</title>
  <style>
    *{margin:0;padding:0;box-sizing:border-box;}
    :root{--font-size:12px;}
  html,body{font-family:'Segoe UI',Arial,sans-serif;font-size:var(--font-size);color:#ddd;background:transparent;-webkit-user-select:none;user-select:none;overflow:hidden;width:100%;height:100%;
    /* Force crisp rendering even when window is not focused */
    -webkit-font-smoothing:antialiased;
    -moz-osx-font-smoothing:grayscale;
    text-rendering:optimizeLegibility;
  }
    
    /* Disable all transitions when applying settings */
    .no-transitions,
    .no-transitions * {
      transition: none !important;
    }
    
    /* Unscaled outer frame to preserve border/shadow at any zoom */
    .window-frame{display:flex;flex-direction:column;height:100vh;border:2px solid rgba(254,192,118,0.4);border-radius:12px;box-shadow:0 12px 48px rgba(0,0,0,0.9);background:transparent;overflow:visible;}
    .window-frame.frame-minimal,.window-frame.frame-ultra{border:none!important;border-radius:0!important;box-shadow:none!important;}
    /* Inner content gets zoom applied; remove its own border/shadow */
    .window{display:flex;flex-direction:column;height:100%;border:none;border-radius:12px;box-shadow:none;
      /* Force GPU acceleration for crisp rendering */
      transform:translateZ(0);
      -webkit-transform:translateZ(0);
      will-change:transform;
      backface-visibility:hidden;
      -webkit-backface-visibility:hidden;
    }
    
    /* Minimal Mode - slim drag header */
    .window.minimal-mode{pointer-events:none!important;border:none!important;border-radius:0!important;box-shadow:none!important;background:transparent!important;}
    .window.minimal-mode .header{-webkit-app-region:no-drag;pointer-events:none!important;padding:0!important;background:transparent!important;border:none!important;min-height:0!important;height:0!important;overflow:visible!important;}
    .window.minimal-mode .drag-handle{display:flex!important;flex-direction:column;position:relative;flex:none;height:24px;background:rgba(32,36,44,0.95);border-bottom:1px solid rgba(74,222,128,0.2);padding:4px 6px;gap:0px;z-index:100;pointer-events:auto!important;-webkit-app-region:drag;}
    .window.minimal-mode .drag-handle-row{display:flex;align-items:center;gap:4px;width:100%;-webkit-app-region:drag;}
    .window.minimal-mode .drag-handle-icon{font-size:10px;color:rgba(255,255,255,0.3);cursor:move;-webkit-app-region:drag;}
    .window.minimal-mode .drag-handle .minimal-nav{display:flex!important;gap:4px;margin-right:auto;-webkit-app-region:no-drag;}
    .window.minimal-mode .drag-handle .minimal-btn{width:auto!important;height:16px!important;font-size:9px!important;padding:0 6px!important;display:flex!important;align-items:center;justify-content:center;pointer-events:auto!important;-webkit-app-region:no-drag;opacity:0.7;transition:opacity 0.2s;background:rgba(74,222,128,0.2);border:1px solid rgba(74,222,128,0.3);color:rgba(255,255,255,0.9);border-radius:3px;}
    .window.minimal-mode .drag-handle .minimal-btn:hover{opacity:1!important;background:rgba(74,222,128,0.3);}
    .window.minimal-mode .drag-handle .header-btn{width:20px!important;height:16px!important;font-size:10px!important;display:flex!important;align-items:center;justify-content:center;pointer-events:auto!important;-webkit-app-region:no-drag;opacity:0.5;transition:opacity 0.2s;}
    .window.minimal-mode .drag-handle .header-btn:hover{opacity:1!important;}
    .window.minimal-mode .drag-handle{height:auto!important;gap:2px!important;}
    .window.minimal-mode .drag-handle-info{display:flex!important;flex-direction:row;gap:6px;align-items:center;padding:4px 14px;-webkit-app-region:no-drag;pointer-events:auto!important;}
    .window.minimal-mode .drag-handle-timer{font-size:9px;color:rgba(255,255,255,0.8);font-weight:600;white-space:nowrap;cursor:default;font-family:monospace;}
    .window.minimal-mode .drag-handle-progress{display:flex;align-items:center;gap:4px;flex:1;min-width:0;}
    .window.minimal-mode .drag-handle-progress-bar{flex:1;height:4px;background:rgba(0,0,0,0.4);border-radius:2px;overflow:hidden;border:1px solid rgba(255,255,255,0.1);}
    .window.minimal-mode .drag-handle-progress-fill{height:100%;background:linear-gradient(90deg,#4ade80,#22c55e);transition:width 0.3s;box-shadow:0 0 6px rgba(74,222,128,0.5);}
    .window.minimal-mode .drag-handle-progress-text{font-size:8px;color:rgba(255,255,255,0.7);font-weight:600;min-width:28px;text-align:right;}
    .window.minimal-mode .timer-btn{width:auto!important;height:14px!important;font-size:8px!important;padding:0 4px!important;background:rgba(74,222,128,0.2)!important;border:1px solid rgba(74,222,128,0.3)!important;color:rgba(255,255,255,0.8)!important;border-radius:3px!important;cursor:pointer!important;pointer-events:auto!important;-webkit-app-region:no-drag;opacity:0.7;transition:opacity 0.2s;}
    .window.minimal-mode .timer-btn:hover{opacity:1!important;background:rgba(74,222,128,0.4)!important;}
    .window.minimal-mode #backToNormalBtn{display:none!important;}
    .window.minimal-mode #goToUltraBtn{display:flex!important;}
    .window.minimal-mode .header-content,
    .window.minimal-mode .header-buttons,
    .window.minimal-mode .zone-icon,
    .window.minimal-mode .close,
    .window.minimal-mode .controls,
    .window.minimal-mode .timer-row,
    .window.minimal-mode .minimal-controls{display:none!important;}
    .window.minimal-mode .footer{display:none!important;}
    .window.minimal-mode #weaponBaseInfoNormal{display:none!important;}
    .window.minimal-mode .list{padding:6px 1px 1px;pointer-events:auto!important;}
    .window.minimal-mode .list::-webkit-scrollbar{display:none!important;}
    .window.minimal-mode .list{scrollbar-width:none!important;-ms-overflow-style:none!important;}
    .window.minimal-mode .leveling-step,
    .window.minimal-mode .leveling-group{pointer-events:auto!important;}
    
    /* Ultra Minimal Mode - click-through with no interactivity */
    .window.ultra-minimal-mode{border:none!important;border-radius:0!important;box-shadow:none!important;background:transparent!important;}
    .window.ultra-minimal-mode .header{-webkit-app-region:no-drag;pointer-events:none!important;padding:0!important;background:transparent!important;border:none!important;min-height:0!important;height:0!important;overflow:visible!important;}
  .window.ultra-minimal-mode .drag-handle{display:flex!important;flex-direction:column;position:relative;flex:none;height:auto;background:rgba(32,36,44,0.95);border-bottom:1px solid rgba(74,158,255,0.2);padding:4px 6px;gap:2px;z-index:100;pointer-events:auto!important;-webkit-app-region:drag;}
    .window.ultra-minimal-mode .ultra-drag-overlay{display:block!important;}
    .window.ultra-minimal-mode #minimalCharacterInfo{pointer-events:none!important;}
    .window.ultra-minimal-mode .drag-handle-row{display:flex;align-items:center;gap:4px;width:100%;position:relative;z-index:10;}
    .window.ultra-minimal-mode .drag-handle-icon{font-size:10px;color:rgba(255,255,255,0.3);cursor:move;pointer-events:none!important;}
    .window.ultra-minimal-mode .drag-handle .minimal-nav{display:flex!important;gap:4px;margin-right:auto;-webkit-app-region:no-drag;}
    .window.ultra-minimal-mode .drag-handle .minimal-btn{width:auto!important;height:16px!important;font-size:9px!important;padding:0 6px!important;display:flex!important;align-items:center;justify-content:center;pointer-events:auto!important;-webkit-app-region:no-drag;opacity:0.7;transition:opacity 0.2s;background:rgba(74,158,255,0.2);border:1px solid rgba(74,158,255,0.3);color:rgba(255,255,255,0.9);border-radius:3px;position:relative;z-index:10;}
    .window.ultra-minimal-mode .drag-handle .minimal-btn:hover{opacity:1!important;background:rgba(74,158,255,0.3);}
    .window.ultra-minimal-mode .drag-handle .header-btn{width:20px!important;height:16px!important;font-size:10px!important;display:flex!important;align-items:center;justify-content:center;pointer-events:auto!important;-webkit-app-region:no-drag;opacity:0.5;transition:opacity 0.2s;position:relative;z-index:10;}
    .window.ultra-minimal-mode .drag-handle .header-btn:hover{opacity:1!important;}
    .window.ultra-minimal-mode .drag-handle-info{display:flex!important;flex-direction:row;gap:6px;align-items:center;padding:4px 14px;-webkit-app-region:no-drag;pointer-events:auto!important;position:relative;z-index:10;}
    .window.ultra-minimal-mode .drag-handle-timer{font-size:9px;color:rgba(255,255,255,0.8);font-weight:600;white-space:nowrap;cursor:default;font-family:monospace;}
    .window.ultra-minimal-mode .drag-handle-progress{display:flex;align-items:center;gap:4px;flex:1;min-width:0;}
    .window.ultra-minimal-mode .drag-handle-progress-bar{flex:1;height:4px;background:rgba(0,0,0,0.4);border-radius:2px;overflow:hidden;border:1px solid rgba(255,255,255,0.1);}
    .window.ultra-minimal-mode .drag-handle-progress-fill{height:100%;background:linear-gradient(90deg,#4ade80,#22c55e);transition:width 0.3s;box-shadow:0 0 6px rgba(74,222,128,0.5);}
    .window.ultra-minimal-mode .drag-handle-progress-text{font-size:8px;color:rgba(255,255,255,0.7);font-weight:600;min-width:28px;text-align:right;}
    .window.ultra-minimal-mode .timer-controls{display:flex!important;gap:3px;-webkit-app-region:no-drag;}
    .window.ultra-minimal-mode .timer-btn{width:auto!important;height:14px!important;font-size:8px!important;padding:0 4px!important;background:rgba(74,158,255,0.2)!important;border:1px solid rgba(74,158,255,0.3)!important;color:rgba(255,255,255,0.8)!important;border-radius:3px!important;cursor:pointer!important;pointer-events:auto!important;-webkit-app-region:no-drag;opacity:0.7;transition:opacity 0.2s;}
    .window.ultra-minimal-mode .timer-btn:hover{opacity:1!important;background:rgba(74,158,255,0.4)!important;}
    .window.ultra-minimal-mode #goToUltraBtn{display:none!important;}
    .window.ultra-minimal-mode #backToNormalBtn{display:flex!important;}
    .window.ultra-minimal-mode .header-content,
    .window.ultra-minimal-mode .header-buttons,
    .window.ultra-minimal-mode .zone-icon,
    .window.ultra-minimal-mode .close,
    .window.ultra-minimal-mode .controls,
    .window.ultra-minimal-mode .timer-row,
    .window.ultra-minimal-mode .footer,
    .window.ultra-minimal-mode .minimal-controls{display:none!important;}
    .window.ultra-minimal-mode #weaponBaseInfoNormal{display:none!important;}
    .window.ultra-minimal-mode .step-checkbox,
    .window.ultra-minimal-mode .zone-checkbox,
    .window.ultra-minimal-mode .task-checkbox{display:none!important;}
    .window.ultra-minimal-mode .leveling-step{background:rgba(32,36,44,0.85)!important;border:1px solid rgba(74,158,255,0.15)!important;}
    .window.ultra-minimal-mode .leveling-step.current{background:rgba(50,54,64,0.9)!important;border-color:rgba(74,158,255,0.3)!important;}
    .window.ultra-minimal-mode .leveling-group{padding:8px;margin-bottom:4px;border-radius:3px;background:rgba(32,36,44,0.85)!important;border:1px solid rgba(74,222,128,0.15)!important;}
    .window.ultra-minimal-mode .leveling-group.current{border-top-left-radius:0 !important;border-top-right-radius:0 !important;background:rgba(40,50,44,0.9)!important;border-color:rgba(74,222,128,0.3)!important;}
    .window.ultra-minimal-mode .list{padding:6px 1px 0 0;pointer-events:none!important;}
    .window.ultra-minimal-mode .zone-header{margin-bottom:5px;padding-bottom:5px;border:none}
    .window.ultra-minimal-mode .list::-webkit-scrollbar{display:none!important;}
    .window.ultra-minimal-mode .list{scrollbar-width:none!important;-ms-overflow-style:none!important;}
    .window.ultra-minimal-mode .task-list{gap:4px;}
    .drag-handle{display:none;}
    .drag-handle-row{display:none;}
    .drag-handle-info{display:none;}
    .ultra-drag-overlay{display:none;}
    
    /* Timer row in normal mode - below controls */
    .timer-row{display:flex;flex-direction:row;gap:8px;align-items:center;padding:8px 12px;background:rgba(40,44,52,0.6);border-bottom:1px solid rgba(255,255,255,0.08);-webkit-app-region:no-drag;}
    .timer-display{font-size:13px;color:rgba(255,255,255,0.9);font-weight:600;font-family:monospace;flex:1;}
    .timer-controls{display:flex;gap:6px;}
    .timer-btn{padding:5px 10px;background:rgba(50,54,62,0.75);border:1px solid rgba(255,255,255,0.18);border-radius:4px;cursor:pointer;font-size:11px;color:rgba(255,255,255,0.85);transition:all 0.12s;font-weight:500;white-space:nowrap;}
    .timer-btn:hover{background:rgba(74,158,255,0.6);border-color:rgba(74,158,255,0.9);color:#fff;}
    
    #goToUltraBtn{display:none;}
    #backToNormalBtn{display:none;}
    #weaponBaseInfo{display:none;}
    #weaponBaseInfoNormal{display:none;}
    #weaponBaseTooltip{position:fixed;background:rgba(20,24,32,0.98);border:1px solid rgba(254,192,118,0.3);border-radius:4px;padding:8px 12px;color:#ddd;font-size:11px;z-index:10000;pointer-events:none;display:none;white-space:nowrap;line-height:1.5;box-shadow:0 4px 12px rgba(0,0,0,0.5);min-width:200px;max-width:400px;}
    .weapon-base-current{color:#4ade80;font-weight:700;}
    .weapon-base-locked{color:#777;font-style:italic;}
    #minimalBtn.active{background:rgba(138,43,226,0.5);border-color:rgba(138,43,226,0.9);color:#fff;}
    #minimalBtn.ultra{background:rgba(255,0,255,0.6);border-color:rgba(255,0,255,1);color:#fff;}
    .minimal-controls{display:none;gap:4px;margin-bottom:4px;align-items:stretch;}
    .window.minimal-mode .minimal-controls{display:flex;}
    .minimal-nav{display:flex;gap:4px;flex:1;}
    .minimal-btn{flex:1;padding:8px 12px;background:rgba(30,34,40,0.95);border:1px solid rgba(255,255,255,0.2);border-radius:6px;cursor:pointer;font-size:11px;color:rgba(255,255,255,0.9);transition:all 0.15s;font-weight:600;}
    .minimal-btn:hover{background:rgba(74,158,255,0.8);border-color:rgba(74,158,255,1);color:#fff;}
    .minimal-restore{padding:8px 14px;background:rgba(138,43,226,0.5);border:1px solid rgba(138,43,226,0.9);border-radius:6px;cursor:pointer;font-size:11px;color:#fff;transition:all 0.15s;font-weight:600;flex-shrink:0;}
    .minimal-restore:hover{background:rgba(138,43,226,0.7);border-color:rgba(138,43,226,1);}
  .task-bullet{width:26px;height:20px;display:flex;align-items:center;justify-content:center;font-size:14px;line-height:1;margin-top:2px;flex-shrink:0;}
  /* Opaque cards in minimal mode - always fully readable */
  .window.minimal-mode .leveling-step{background:rgba(32,36,44,0.98)!important;}
  .window.minimal-mode .leveling-step.current{background:rgba(50,54,64,1)!important;}
  .window.minimal-mode .leveling-group{background:rgba(32,36,44,0.98)!important;border-color:rgba(74,222,128,0.4)!important;}
  .window.minimal-mode .leveling-group.current{background:rgba(40,50,44,1)!important;}
    .header{padding:6px 10px;background:rgba(26,26,26,0.92);cursor:default;-webkit-app-region:drag;display:flex;align-items:center;gap:8px;border-bottom:1px solid rgba(254,192,118,0.25);border-radius:8px 8px 0 0;}
    .zone-icon{font-size:14px;line-height:1;text-shadow:0 1px 2px rgba(0,0,0,0.5);}
    .header-content{flex:1;display:flex;min-width:0;flex-direction:column;gap:4px;}
    .act-selector-wrapper{position:relative;-webkit-app-region:no-drag;}
    .act-selector-btn{display:flex;align-items:center;gap:6px;padding:4px 10px;background:rgba(50,54,62,0.85);border:1px solid rgba(254,192,118,0.3);border-radius:4px;cursor:pointer;font-size:11px;font-weight:600;color:#FEC076;transition:all 0.12s;min-width:160px;box-shadow:0 1px 4px rgba(0,0,0,0.2);}
    .act-selector-btn:hover{background:rgba(60,64,72,0.95);border-color:rgba(254,192,118,0.5);box-shadow:0 2px 6px rgba(0,0,0,0.3);}
    .act-selector-btn.open{border-color:rgba(254,192,118,0.7);box-shadow:0 0 8px rgba(254,192,118,0.25);}
    .act-selector-label{flex:1;display:flex;flex-direction:column;gap:1px;}
    .act-selector-title{display:flex;align-items:center;gap:5px;font-size:11px;font-weight:600;color:#FEC076;}
    .act-selector-name{font-size:9px;color:rgba(255,255,255,0.55);font-weight:500;font-style:italic;}
    .act-progress-mini{font-size:8px;color:rgba(255,255,255,0.45);font-weight:600;margin-left:auto;}
    .act-dropdown-arrow{font-size:9px;color:rgba(255,255,255,0.55);transition:transform 0.2s;}
    .act-selector-btn.open .act-dropdown-arrow{transform:rotate(180deg);}
    .act-dropdown{position:absolute;top:calc(100% + 4px);left:0;right:0;background:rgba(25,28,35,0.98);border:1px solid rgba(254,192,118,0.4);border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,0.6);max-height:400px;overflow-y:auto;z-index:1000;display:none;}
    .act-dropdown.open{display:block;animation:dropdownFadeIn 0.15s ease-out;}
    @keyframes dropdownFadeIn{from{opacity:0;transform:translateY(-8px);}to{opacity:1;transform:translateY(0);}}
    .act-dropdown-item{display:flex;align-items:center;gap:10px;padding:10px 12px;cursor:pointer;transition:all 0.15s;border-bottom:1px solid rgba(255,255,255,0.05);}
    .act-dropdown-item:last-child{border-bottom:none;}
    .act-dropdown-item:hover{background:rgba(74,158,255,0.15);}
    .act-dropdown-item.active{background:linear-gradient(90deg,rgba(254,192,118,0.2),rgba(254,192,118,0.1));border-left:3px solid rgba(254,192,118,0.8);}
    .act-dropdown-item.active:hover{background:linear-gradient(90deg,rgba(254,192,118,0.25),rgba(254,192,118,0.15));}
    .act-dropdown-num{font-size:13px;font-weight:700;color:#FEC076;min-width:50px;}
    .act-dropdown-info{flex:1;display:flex;flex-direction:column;gap:3px;}
    .act-dropdown-name{font-size:11px;font-weight:600;color:rgba(255,255,255,0.9);}
    .act-dropdown-progress{display:flex;align-items:center;gap:6px;}
    .act-progress-bar{flex:1;height:4px;background:rgba(0,0,0,0.4);border-radius:2px;overflow:hidden;}
    .act-progress-fill{height:100%;background:linear-gradient(90deg,#4ade80,#22c55e);transition:width 0.3s;}
    .act-progress-text{font-size:9px;color:rgba(255,255,255,0.6);font-weight:600;min-width:45px;text-align:right;}
    .act-complete-badge{font-size:10px;color:#4ade80;font-weight:700;}
    .title{font-size:12px;font-weight:600;color:#FEC076;text-shadow:0 1px 2px rgba(0,0,0,0.4);}
    .subtitle{font-size:10px;color:rgba(255,255,255,0.72);font-weight:500;}
    .zone-tracker{display:flex;align-items:center;gap:6px;-webkit-app-region:no-drag;}
    .zone-tracker button{cursor:pointer;color:#b8c2cd;background:none;border:0;font:inherit;font-size:11px;padding:1px 0;line-height:15px;}
    .zone-tracker button:hover{text-decoration:underline;}
    #zoneStatus{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:left;}
    #zoneStatus[data-tone=ok]{color:#85dca4;}
    #zoneStatus[data-tone=warn],#syncZone{color:#fec076;}
    #syncZone{margin-left:auto;white-space:nowrap;font-weight:600;}
    #zoneSyncPanel{font-size:11px;color:#e3e7ed;line-height:1.45;-webkit-app-region:no-drag;}
    #zoneSyncPanel button{padding:3px 8px;margin:4px 6px 0 0;border:1px solid #706957;border-radius:4px;color:#eee;background:#343840;font:inherit;cursor:pointer;}
    #zoneSyncPanel #confirmZoneSync{color:#ffe1b5;background:#493a26;border-color:#ab8047;}
    #zoneSyncPanel button:hover{border-color:#fec076;}
    /* Both the handle and the reward stay above the scrolling (or wide) route. */
    #zoneRewards{flex:none;margin:6px 10px 0;padding:7px 10px;background:linear-gradient(100deg,#332c20,#262520);border:1px solid #6c5531;border-radius:6px;
      color:#f3ece2;font-size:clamp(11px,var(--font-size),16px);line-height:1.35;pointer-events:none;}
    .window:is(.minimal-mode,.ultra-minimal-mode) #zoneRewards{margin:3px 1px 0;padding:5px 8px;border-radius:3px;}
    .reward-title{display:flex;align-items:center;gap:2px 8px;margin-bottom:3px;font-weight:600;}
    .reward-bonus{color:#ffcf77;font-weight:700;}
    .reward-title .reward-bonus{display:inline-flex;align-items:center;gap:6px;}
    .reward-place{min-width:0;color:#d7cbb8;overflow-wrap:anywhere;}
    .reward-row+.reward-row .reward-place{display:none;}
    .ultra-minimal-mode .reward-row.collected+.reward-row .reward-place{display:inline;}
    .reward-row+.reward-row{margin-top:5px;}
    .reward-row.collected .reward-bonus{color:#98dfb1;}
    .reward-confirm{font-size:0.94em;display:inline-flex;align-items:center;gap:4px;margin-left:auto;white-space:nowrap;font-weight:500;
      pointer-events:auto;cursor:pointer;-webkit-app-region:no-drag;color:#e8dfcc;}
    .reward-confirm input{margin:0;color-scheme:dark;accent-color:#81d7a2;cursor:pointer;}
    .reward-confirm:hover{color:white;}
    .ultra-minimal-mode :is(.reward-confirm,.reward-row.collected),
    .ultra-minimal-mode #zoneRewards:not(:has(.reward-row:not(.collected))){display:none;}
    #passiveGain{flex:none;padding:5px 10px;color:#abf4c3;background:#1e382d;font-size:12px;font-weight:600;
      pointer-events:none;line-height:1.35;text-align:center;}
    .header-buttons{display:flex;gap:4px;-webkit-app-region:no-drag;}
    .header-btn{width:22px;height:22px;border:1px solid rgba(255,255,255,0.2);border-radius:4px;background:rgba(50,54,62,0.7);cursor:pointer;font-size:12px;display:flex;align-items:center;justify-content:center;transition:all 0.12s;color:rgba(255,255,255,0.75);padding:0;line-height:1;}
    .header-btn:hover{background:rgba(74,158,255,0.7);border-color:rgba(74,158,255,0.9);color:#fff;}
    .header-btn.active{background:rgba(74,222,128,0.25);border-color:rgba(74,222,128,0.7);color:#4ade80;}
    .close{background:rgba(192,57,43,0.7);width:22px;height:22px;border:1px solid rgba(255,255,255,0.2);border-radius:4px;cursor:pointer;font-size:14px;display:flex;align-items:center;justify-content:center;transition:all 0.12s;-webkit-app-region:no-drag;}
    .close:hover{background:rgba(231,76,60,0.85);border-color:rgba(231,76,60,0.9);color:#fff;}
    .controls{padding:6px 10px;background:rgba(26,26,26,0.85);border-bottom:1px solid rgba(255,255,255,0.08);display:flex;gap:6px;align-items:center;-webkit-app-region:no-drag;}
    .control-btn{padding:4px 10px;background:rgba(50,54,62,0.75);border:1px solid rgba(255,255,255,0.18);border-radius:4px;cursor:pointer;font-size:10px;color:rgba(255,255,255,0.85);transition:all 0.12s;font-weight:500;}
    .control-btn:hover{background:rgba(74,158,255,0.6);border-color:rgba(74,158,255,0.9);color:#fff;}
    .progress-bar{flex:1;height:8px;background:rgba(0,0,0,0.4);border-radius:4px;overflow:hidden;border:1px solid rgba(255,255,255,0.1);}
    .progress-fill{height:100%;background:linear-gradient(90deg,#4ade80,#22c55e);transition:width 0.3s;box-shadow:0 0 10px rgba(74,222,128,0.5);}
    .progress-text{font-size:10px;color:rgba(255,255,255,0.7);font-weight:600;min-width:60px;text-align:right;}
    .list{flex:1;overflow-y:auto;overflow-x:hidden;padding:12px;display:flex;flex-direction:column;box-sizing:border-box;}
    .list.wide{flex-direction:row;overflow-x:auto;overflow-y:hidden;gap:12px;align-items:flex-start;}
    .list.wide .leveling-group{margin-bottom:0;min-width:320px;max-width:320px;flex-shrink:0;display:flex;flex-direction:column;height:fit-content;}
    .list.wide .leveling-step{margin-bottom:0;min-width:320px;max-width:320px;flex-shrink:0;height:fit-content;}
  /* Footer bar (visible in normal mode; hidden in minimal/ultra via mode rules) */
  .footer{display:flex;align-items:center;justify-content:space-between;padding:4px 8px;background:rgba(26,26,26,0.85);border-top:1px solid rgba(255,255,255,0.08);-webkit-app-region:drag;gap:8px;}
  .footer-actions{-webkit-app-region:no-drag;display:flex;align-items:center;gap:6px;}
  #updateBadge{display:none;background:rgba(254,192,118,0.9);border:1px solid rgba(254,192,118,1);color:#111;border-radius:4px;padding:3px 8px;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.2px;cursor:pointer;}
  #updateBadge:hover{filter:brightness(1.08);}
  .leveling-group{margin-bottom:12px;background:rgba(74,222,128,0.03);border:1px solid rgba(74,222,128,0.15);border-left:3px solid rgba(74,222,128,0.4);border-radius:8px;padding:12px;transition:all 0.2s;overflow:visible;box-sizing:border-box;position:relative;}
    .leveling-group.current{background:rgba(74,222,128,0.08);border-color:rgba(74,222,128,0.3);border-left-color:rgba(74,222,128,0.8);}
    .leveling-group:hover{background:rgba(74,222,128,0.05);border-color:rgba(74,222,128,0.2);}
    /* PoB Import Task Card - Blue Variant */
    .pob-import-card{margin-bottom:12px;background:rgba(74,158,255,0.08);border:1px solid rgba(74,158,255,0.25);border-left:3px solid rgba(74,158,255,0.6);border-radius:8px;padding:14px 12px;transition:all 0.25s;overflow:visible;position:relative;}
    .pob-import-card:hover{background:rgba(74,158,255,0.12);border-color:rgba(74,158,255,0.35);}
    .pob-import-card .step-content{flex:1 1 auto;display:grid;grid-template-columns:1fr;gap:8px;position:relative;}
    .pob-import-card .step-main{display:grid;grid-template-columns:28px 1fr;align-items:flex-start;gap:8px;}
    .pob-import-card .step-icon-wrap{width:28px;height:28px;min-width:28px;border-radius:6px;display:flex;align-items:center;justify-content:center;flex-shrink:0;border:1px solid rgba(74,158,255,0.5);background:rgba(74,158,255,0.15);grid-column:1;}
    .pob-import-card .step-icon{font-size:16px;line-height:1;color:#4a9eff;}
    .pob-import-card .step-desc-wrap{grid-column:2;display:flex;flex-direction:column;gap:6px;min-width:0;position:relative;}
    .pob-import-card .step-desc{color:#e0f2fe;font-weight:600;line-height:1.4;font-size:calc(var(--font-size) + 1px);}
    .pob-import-card .step-hint{padding:6px 0 0 0;font-size:calc(var(--font-size) - 1px);color:#bae6fd;line-height:1.4;font-style:italic;}
    .pob-import-card .pob-import-btn{margin-top:8px;padding:8px 16px;background:rgba(74,158,255,0.3);border:1px solid rgba(74,158,255,0.6);border-radius:6px;color:#e0f2fe;font-weight:600;cursor:pointer;transition:all 0.2s;font-size:calc(var(--font-size));display:inline-flex;align-items:center;gap:6px;}
    .pob-import-card .pob-import-btn:hover{background:rgba(74,158,255,0.5);border-color:rgba(74,158,255,0.8);transform:translateY(-1px);}
    .pob-import-card .pob-hide-btn{position:absolute;top:8px;right:8px;padding:4px 8px;background:rgba(217,83,79,0.2);border:1px solid rgba(217,83,79,0.4);border-radius:4px;color:#ff6b6b;font-size:11px;cursor:pointer;transition:all 0.2s;opacity:0.7;}
    .pob-import-card .pob-hide-btn:hover{opacity:1;background:rgba(217,83,79,0.3);border-color:rgba(217,83,79,0.6);}
    .zone-header{display:flex;align-items:center;gap:10px;margin-bottom:10px;padding-bottom:10px;border-bottom:1px solid rgba(74,222,128,0.2);cursor:pointer;}
    .zone-checkbox{width:18px;height:18px;cursor:pointer;accent-color:#4ade80;}
    .skip-to-btn{margin-left:auto;background:transparent;border:none;color:#888;padding:2px 4px;cursor:pointer;font-size:calc(var(--font-size) - 1px);opacity:0.5;transition:opacity 0.2s;}
    .skip-to-btn:hover{opacity:1;color:#aaa;}
    .leveling-step .skip-to-btn{position:absolute;top:8px;right:8px;z-index:10;}
    .zone-name{flex:1;font-weight:700;color:#4ade80;font-size:calc(var(--font-size) + 1px);}
    .task-list{display:flex;flex-direction:column;gap:6px;padding:0;margin:0;}
  .task-item{display:table;width:100%;table-layout:fixed;border-collapse:collapse;font-size:var(--font-size);}
    .task-checkbox{display:table-cell;width:24px;vertical-align:top;padding:2px 4px 0 0;}
    .task-checkbox input{width:20px;height:20px;cursor:pointer;}
  .task-bullet{display:table-cell;width:30px;text-align:center;vertical-align:top;font-size:calc(var(--font-size) + 2px);padding:2px 4px 0 0;}
  .task-content{display:table-cell;width:auto;vertical-align:top;padding:0;position:relative;}
  .task-desc{color:#ddd;line-height:1.4;word-wrap:break-word;overflow-wrap:break-word;word-break:break-word;padding-left:2px;font-size:var(--font-size);}
  .task-desc-text{display:inline-block;word-break:break-word;}
  .task-desc.checked{color:#888;text-decoration:line-through;opacity:0.6;}
    .task-hint{font-size:calc(var(--font-size) - 2px);color:#999;font-style:italic;margin-top:2px;}
    .task-item.active-side-area{background:rgba(254,192,118,0.1);box-shadow:inset 2px 0 #fec076;}
    .task-reward{font-size:calc(var(--font-size) - 2px);color:#4ade80;margin-top:2px;}
  .leveling-step{display:flex;gap:10px;padding:14px 12px;margin-bottom:8px;background:rgba(255,255,255,0.03);border-left:3px solid rgba(255,255,255,0.3);border-radius:8px;transition:all 0.25s;overflow:visible;position:relative;}
    .leveling-step.current{background:rgba(255,255,255,0.15);padding:16px 14px;box-shadow:0 2px 8px rgba(0,0,0,0.3);border-left-color:rgba(254,192,118,0.8);}
    .leveling-step.priority{border-left-width:4px;}
    .leveling-step.priority.current{box-shadow:0 0 20px rgba(254,192,118,0.3);}
    .step-checkbox{width:18px;height:18px;min-width:18px;margin-top:2px;cursor:pointer;flex-shrink:0;}
  .step-content{flex:1 1 auto;display:grid;grid-template-columns:1fr;gap:6px;position:relative;}
  .step-main{display:grid;grid-template-columns:28px 1fr;align-items:flex-start;gap:8px;}
    .step-icon-wrap{width:28px;height:28px;min-width:28px;border-radius:6px;display:flex;align-items:center;justify-content:center;flex-shrink:0;border:1px solid rgba(255,255,255,0.2);grid-column:1;}
    .step-icon{font-size:16px;line-height:1;}
  .step-desc-wrap{grid-column:2;display:flex;flex-direction:column;gap:4px;min-width:0;position:relative;}
    .zone-label{font-size:calc(var(--font-size) - 2px);color:rgba(254,192,118,0.7);font-weight:600;text-transform:uppercase;letter-spacing:0.5px;margin-bottom:4px;}
  .step-desc{color:#fff;font-weight:600;line-height:1.4;font-size:calc(var(--font-size) + 1px);word-wrap:break-word;overflow-wrap:break-word;display:block;word-break:break-word;padding-left:0;margin-left:0;text-indent:0;position:relative;}
  .step-desc-text{display:block;word-break:break-word;padding-left:0;margin-left:0;text-indent:0;-webkit-font-smoothing:antialiased;}
    .step-desc.checked{color:#888;text-decoration:line-through;opacity:0.6;}
    .step-meta{display:flex;flex-wrap:wrap;gap:8px;padding-left:36px;font-size:calc(var(--font-size) - 1px);}
    .badge{display:inline-flex;align-items:center;gap:4px;padding:3px 8px;border-radius:4px;border:1px solid;font-size:calc(var(--font-size) - 2px);font-weight:600;}
    .step-hint{padding:4px 10px 4px 36px;font-size:calc(var(--font-size) - 1px);color:#b8b8b8;line-height:1.4;font-style:italic;}
    .league-icon{display:inline-flex;font-size:12px;cursor:help;position:relative;margin-left:4px;opacity:0.7;}
    .league-icon:hover{opacity:1;}
    .league-icon .tooltip{position:absolute;bottom:100%;left:50%;transform:translateX(-50%);background:rgba(20,20,28,0.98);border:1px solid rgba(254,192,118,0.5);padding:6px 10px;border-radius:6px;font-size:10px;color:#ddd;white-space:nowrap;pointer-events:none;opacity:0;transition:opacity 0.2s;margin-bottom:4px;z-index:1000;box-shadow:0 4px 12px rgba(0,0,0,0.5);}
    .league-icon:hover .tooltip{opacity:1;}
    .layout-tip-icon{display:inline-flex;cursor:help;position:relative;margin-left:6px;}
    .layout-tip-icon .more-pill{display:inline-block;padding:2px 8px;background:rgba(74,158,255,0.2);border:1px solid rgba(74,158,255,0.5);border-radius:10px;font-size:10px;color:#4a9eff;font-weight:600;opacity:0.8;transition:all 0.2s;}
    .layout-tip-icon:hover .more-pill{opacity:1;background:rgba(74,158,255,0.3);border-color:rgba(74,158,255,0.7);}
    .layout-tip-icon .tooltip{position:fixed;background:rgba(20,20,28,0.98);border:2px solid rgba(74,158,255,0.8);color:#e0e0e0;white-space:normal;word-wrap:break-word;overflow-wrap:break-word;width:320px;max-width:90vw;font-weight:400;font-size:11px;line-height:1.5;padding:12px 14px;box-shadow:0 8px 24px rgba(0,0,0,0.9), 0 0 40px rgba(74,158,255,0.3);pointer-events:none;opacity:0;transition:opacity 0.2s;z-index:99999;border-radius:8px;}
    .layout-tip-icon:hover .tooltip{opacity:1;}
    
    /* Timer Tooltip Styles */
    .timer-tooltip{position:fixed;pointer-events:none;z-index:99999;box-sizing:border-box;width:min(268px,calc(100vw - 16px));padding:10px 14px;background:#1d1f26;border:1px solid rgba(254,192,118,.6);border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.6);}
    .timer-tooltip[hidden]{display:none;}
    .drag-handle-info .drag-handle-timer{-webkit-app-region:no-drag;}
    .timer-tooltip-row{display:flex;justify-content:space-between;align-items:center;padding:5px 0;font-size:12px;color:#e0e0e0;}
    .timer-tooltip-row.current{background:rgba(254,192,118,0.1);margin:0 -8px;padding:6px 8px;border-radius:5px;border-left:3px solid #fec076;}
    .timer-tooltip-row.total{margin-top:8px;padding-top:10px;border-top:1px solid rgba(254,192,118,0.3);font-weight:700;font-size:13px;color:#fec076;}
    .timer-tooltip-label{font-weight:600;color:#b8b8b8;display:flex;align-items:center;gap:6px;}
    .timer-tooltip-row.current .timer-tooltip-label{color:#fec076;}
    .timer-tooltip-value{font-family:monospace;font-size:13px;font-weight:700;color:#fff;letter-spacing:0.5px;}
    .timer-tooltip-row.total .timer-tooltip-value{color:#fec076;font-size:14px;}
    .timer-display{position:relative;cursor:help;}
    
    /* PoB Gem Compact Display Styles */
    .pob-gems-wrapper{margin-left:-90px;margin-right:-14px;padding:4px 14px 4px 36px;}
    .ultra-minimal-mode .pob-gems-wrapper{margin-left:-67px;}
    .ultra-minimal-mode .task-bullet, .ultra-minimal-mode .skip-to-btn{display:none}
    .ultra-minimal-mode .pob-gems-wrapper{margin-left:-35px;}
    .pob-gem-compact{display:flex;align-items:center;gap:4px;padding:1px 0;font-size:calc(var(--font-size) - 1px);line-height:1.3;width:100%;}
    .pob-gem-pill{display:inline-flex;align-items:center;gap:6px;padding:3px 8px;border-radius:3px;transition:all 0.12s;border:none;font-size:calc(var(--font-size) - 1px);flex-wrap:nowrap;flex:1;min-width:0;overflow:hidden;}
    .pob-gem-pill:hover{background:rgba(255,255,255,0.05);transform:translateY(-1px);}
    .pob-gem-icon{font-size:9px;line-height:1;}
    .pob-gem-image{width:20px;height:20px;object-fit:contain;flex-shrink:0;}
    .pob-gem-image.poe2{border-radius:3px;border:1px solid rgba(74,158,255,0.3);background:rgba(0,0,0,0.3);padding:2px;}
    .pob-gem-verb{font-weight:500;color:rgba(255,255,255,0.85);font-size:calc(var(--font-size) - 2px);text-transform:uppercase;letter-spacing:0.3px;flex:0 0 auto;white-space:nowrap;margin-right:2px;}
    .pob-gem-name-inline{font-weight:500;flex:1 1 auto;font-size:calc(var(--font-size) - 1px);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:60px;margin-right:8px;}
    .pob-gem-vendor{font-size:calc(var(--font-size) - 2px);color:rgba(255,255,255,0.4);font-style:italic;flex:0 1 auto;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:30px;max-width:80px;text-align:right;}
    .pob-gem-cost{font-size:10px;opacity:0.6;margin-left:4px;flex-shrink:0;}
    .pob-gem-set-tag{font-size:max(calc(var(--font-size) - 4px),8px);max-width:20%;padding:1px 4px;background:rgba(74,222,128,0.08);border:1px solid rgba(74,222,128,0.15);border-radius:2px;color:rgba(255,255,255,0.45);font-weight:500;white-space:nowrap;cursor:default;flex:0 1 auto;overflow:hidden;text-overflow:ellipsis;min-width:30px;max-width:80px;text-align:center;margin-left:4px;}
    .pob-gem-set-tooltip{cursor:help;position:relative;}
    .pob-gem-set-tooltip:hover{background:rgba(74,222,128,0.15);color:rgba(255,255,255,0.65);}
    
    /* History Modal Styles */
    .history-modal-overlay{position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,0.85);display:none;align-items:center;justify-content:center;z-index:999999;backdrop-filter:blur(8px);animation:fadeIn 0.2s;}
    .history-modal-overlay.visible{display:flex;}
    @keyframes fadeIn{from{opacity:0;}to{opacity:1;}}
    .history-modal{background:linear-gradient(135deg, rgba(25,28,35,0.98) 0%, rgba(20,23,30,0.98) 100%);border:2px solid rgba(254,192,118,0.6);border-radius:12px;max-width:720px;width:90vw;max-height:85vh;overflow:hidden;box-shadow:0 20px 60px rgba(0,0,0,0.9), 0 0 40px rgba(254,192,118,0.3);animation:slideIn 0.3s cubic-bezier(0.34, 1.56, 0.64, 1);}
    @keyframes slideIn{from{transform:scale(0.8) translateY(-20px);opacity:0;}to{transform:scale(1) translateY(0);opacity:1;}}
    .history-modal-header{padding:14px 18px;background:linear-gradient(135deg, rgba(254,192,118,0.15) 0%, rgba(254,192,118,0.05) 100%);border-bottom:2px solid rgba(254,192,118,0.3);display:flex;align-items:center;justify-content:space-between;}
    .history-modal-title{font-size:16px;font-weight:700;color:#fec076;display:flex;align-items:center;gap:8px;letter-spacing:0.5px;}
    .history-modal-close{background:rgba(192,57,43,0.7);border:1px solid rgba(192,57,43,0.9);color:#fff;font-size:16px;width:26px;height:26px;border-radius:6px;cursor:pointer;display:flex;align-items:center;justify-content:center;transition:all 0.2s;}
    .history-modal-close:hover{background:rgba(231,76,60,0.9);transform:scale(1.1);}
    .history-modal-content{padding:12px 16px;overflow-y:auto;max-height:calc(85vh - 100px);}
    .history-acts-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:12px;}
    .history-act-section{padding:12px;background:rgba(40,44,52,0.5);border-left:3px solid rgba(74,158,255,0.6);border-radius:6px;cursor:pointer;transition:all 0.2s;}
    .history-act-section:hover{background:rgba(40,44,52,0.7);border-left-color:rgba(74,158,255,0.9);}
    .history-act-section.expanded{background:rgba(40,44,52,0.8);}
    .history-act-header{font-size:14px;font-weight:700;color:#4a9eff;margin-bottom:10px;display:flex;align-items:center;justify-content:space-between;}
    .history-act-title{display:flex;align-items:center;gap:6px;}
    .history-expand-icon{font-size:12px;color:#9ca3af;transition:transform 0.2s;}
    .history-act-section.expanded .history-expand-icon{transform:rotate(180deg);}
    .history-stats{display:grid;grid-template-columns:repeat(2,1fr);gap:6px;margin-bottom:0;}
    .history-stat{padding:6px 8px;background:rgba(30,34,42,0.8);border-radius:4px;border:1px solid rgba(255,255,255,0.08);}
    .history-stat-label{font-size:9px;color:#9ca3af;text-transform:uppercase;letter-spacing:0.3px;margin-bottom:1px;}
    .history-stat-value{font-size:13px;font-weight:700;font-family:monospace;color:#fff;}
    .history-stat-value.best{color:#4ade80;}
    .history-stat-value.average{color:#9ca3af;}
    .history-runs-container{max-height:0;overflow:hidden;transition:max-height 0.3s ease-out,margin-top 0.3s ease-out;}
    .history-act-section.expanded .history-runs-container{max-height:500px;margin-top:10px;}
    .history-runs-header{font-size:11px;font-weight:600;color:#b8b8b8;margin-bottom:6px;text-transform:uppercase;letter-spacing:0.5px;}
    .history-run-item{padding:5px 8px;background:rgba(30,34,42,0.5);border-radius:3px;margin-bottom:3px;display:flex;justify-content:space-between;align-items:center;font-size:11px;border-left:2px solid transparent;}
    .history-run-item.is-best{border-left-color:#4ade80;background:rgba(74,222,128,0.1);}
    .history-run-time{font-family:monospace;font-weight:700;color:#fff;font-size:11px;}
    .history-run-date{color:#9ca3af;font-size:9px;}
    .history-run-date{color:#9ca3af;font-size:10px;}
    .history-empty{text-align:center;padding:40px 20px;color:#9ca3af;font-size:14px;}
    .history-empty-icon{font-size:48px;margin-bottom:12px;opacity:0.5;}
    
    ::-webkit-scrollbar{width:8px;}::-webkit-scrollbar-track{background:transparent;}::-webkit-scrollbar-thumb{background:rgba(254,192,118,0.3);border-radius:4px;}::-webkit-scrollbar-thumb:hover{background:rgba(254,192,118,0.5);}
    .act-dropdown::-webkit-scrollbar{width:6px;}
    .act-dropdown::-webkit-scrollbar-track{background:rgba(0,0,0,0.2);border-radius:3px;}
    .act-dropdown::-webkit-scrollbar-thumb{background:rgba(254,192,118,0.4);border-radius:3px;}
    .act-dropdown::-webkit-scrollbar-thumb:hover{background:rgba(254,192,118,0.6);}
  </style>
</head>
<body>
<div class='window-frame' id='windowFrame'>
  <div class='window' id='mainWindow'>
  <div class='drag-handle' id='dragHandle'>
    <div class='ultra-drag-overlay' style='position:absolute;top:0;left:0;right:0;bottom:0;-webkit-app-region:drag;pointer-events:auto;z-index:1;'></div>
    <div id='minimalCharacterInfo' style='font-size:9px;color:rgba(255,255,255,0.85);font-weight:600;text-align:center;padding:2px 6px;background:rgba(0,0,0,0.3);border-radius:3px;margin-bottom:2px;display:none;user-select:none;-webkit-user-select:none;cursor:move;position:relative;z-index:2;'></div>
    <div id='weaponBaseInfo' style='font-size:8px;color:rgba(254,192,118,0.95);font-weight:600;text-align:center;padding:2px 6px;background:rgba(0,0,0,0.3);border-radius:3px;margin-bottom:2px;display:none;user-select:none;-webkit-user-select:none;cursor:move;position:relative;z-index:2;'></div>
    <div class='drag-handle-row'>
      <span class='drag-handle-icon'>⋮⋮</span>
      <div class='minimal-nav'>
        <button class='minimal-btn' id='minimalPrevBtn'>◀ Prev</button>
        <button class='minimal-btn' id='minimalNextBtn'>Next ▶</button>
      </div>
      <button class='header-btn' id='goToUltraBtn' title='Go to Ultra Minimal'>⬇</button>
      <button class='header-btn' id='backToNormalBtn' title='Back to Normal'>⬆</button>
    </div>
    <div class='drag-handle-info'>
      <div class='drag-handle-timer' id='dragHandleTimer'>Act 1 00:00</div>
      <div class='drag-handle-progress'>
        <div class='drag-handle-progress-bar'><div class='drag-handle-progress-fill' id='dragHandleProgressFill' style='width:0%'></div></div>
        <div class='drag-handle-progress-text' id='dragHandleProgressText'>0%</div>
      </div>
      <div class='timer-controls'>
        <button class='timer-btn' id='dragTimerStartPause' title='Start/Pause timer'>Start</button>
        <button class='timer-btn' id='dragTimerReset' title='Reset timer'>Reset</button>
      </div>
    </div>
  </div>
  <div class='header'>
    <span class='zone-icon'>⚡</span>
    <div class='header-content'>
      <div class='act-selector-wrapper' id='actSelectorWrapper'>
        <div class='act-selector-btn' id='actSelectorBtn'>
          <div class='act-selector-label'>
            <div class='act-selector-title'>
              <span id='actSelectorText'>Act 1</span>
              <span class='act-progress-mini' id='actProgressMini'>0/0</span>
            </div>
            <div class='act-selector-name' id='actSelectorName'>The Awakening</div>
          </div>
          <span class='act-dropdown-arrow'>▼</span>
        </div>
        <div class='act-dropdown' id='actDropdown'>
          <!-- Dropdown items will be dynamically inserted here -->
        </div>
      </div>
      <div class='subtitle' id='headerSubtitle'>Loading...</div>
      <div class='zone-tracker'>
        <button id='zoneStatus' aria-live='polite'>Checking game log...</button>
        <button id='syncZone' hidden>Sync guide</button>
      </div>
      <div id='zoneSyncPanel' hidden>
        <div id='zoneSyncText'></div>
        <button id='confirmZoneSync'>Sync guide</button><button id='cancelZoneSync'>Cancel</button>
      </div>
    </div>
    <div class='header-buttons'>
      <button class='header-btn' id='minimalBtn' title='Minimize to compact view'>◧</button>
      <button class='header-btn' id='settingsBtn' title='Settings'>⚙️</button>
      <div class='close' onclick='window.close()'>×</div>
    </div>
  </div>
  <div class='controls'>
    <button class='control-btn' id='prevBtn' title='Previous step'>◀ Prev</button>
    <div class='progress-bar'><div class='progress-fill' id='progressFill' style='width:0%'></div></div>
    <div class='progress-text' id='progressText'>0%</div>
    <button class='control-btn' id='nextBtn' title='Next step'>Next ▶</button>
  </div>
  <div class='timer-row'>
    <div class='timer-display' id='timerDisplay'><span id='timerText'>Act 1 00:00</span></div>
    <div id='characterInfo' style='font-size:11px;color:rgba(255,255,255,0.8);font-weight:600;margin-left:auto;margin-right:8px;display:none;'></div>
    <div class='timer-controls'>
      <button class='timer-btn' id='timerStartPause' title='Start/Pause timer'>Start</button>
      <button class='timer-btn' id='timerReset' title='Reset timer'>Reset</button>
    </div>
  </div>
  <div id='weaponBaseInfoNormal' style='font-size:10px;color:rgba(254,192,118,0.95);font-weight:600;padding:4px 8px;background:rgba(40,44,52,0.7);border-top:1px solid rgba(254,192,118,0.2);display:none;text-align:center;'></div>
  <div id='passiveGain' role='status' hidden></div>
  <aside id='zoneRewards' aria-live='polite' aria-atomic='true' hidden></aside>
  <div class='list' id='stepsList'></div>
  
  <!-- Footer with update badge -->
  <div class='footer' id='footer'>
    <div style='display:flex;align-items:center;gap:8px;'>
      <!-- Left side can hold tabs/labels later if needed -->
    </div>
    <div class='footer-actions'>
      <button id='updateBadge' title='New update available'>New Update</button>
    </div>
  </div>
  
  <!-- Weapon Base Tooltip -->
  <div id='weaponBaseTooltip'></div>
  
  <!-- History Modal -->
  <div class='history-modal-overlay' id='historyModal'>
    <div class='history-modal'>
      <div class='history-modal-header'>
        <div class='history-modal-title'>📊 Run History</div>
        <button class='history-modal-close' id='closeHistoryModal'>×</button>
      </div>
      <div class='history-modal-content' id='historyModalContent'>
        <!-- Content will be populated dynamically -->
      </div>
    </div>
  </div>
</div>
</div>
<script>
const {ipcRenderer} = require('electron');

// Overlay version
const overlayVersion = '${overlayVersion}';

// Text is used both inside cards and in quoted title attributes.
const htmlEntities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => htmlEntities[ch]);
}

let state = {
  mode: 'tall',
  showCompleted: false,
  groupByZone: true,
  showHints: true,
  showOptional: true,
  autoDetectZones: true,
  autoDetectMode: 'hybrid', // 'strict' | 'trust' | 'hybrid' (default: hybrid)
  lastDetectedZoneId: null, // For strict mode: track last zone to validate source
  showTreeNodeDetails: false,
  autoDetectLevelingSets: true,
  opacity: 96,
  fontSize: 12,
  zoom: 100,
  minimalMode: 'normal', // 'normal', 'minimal', 'ultra'
  visibleSteps: 99,
  completedSteps: new Set(),
  levelingData: null,
  pobBuild: null,
  currentActIndex: 0, // Currently selected act (0-based index)
  characterName: null,
  characterClass: null,
  characterLevel: null,
  pobImportCardHidden: false, // Flag to permanently hide the PoB import card
  timer: {
    isRunning: false,
    startTime: 0,
    elapsed: 0,
    currentAct: 1
  },
  actTimers: {}, // Store completion time for each act: { 1: 1234567, 2: 2345678, ... }
  currentZoneId: null, // Track current zone for level color coding
  currentZoneName: null
};

let timerInterval = null;
let actCompletionTimeout = null;
let layoutTooltipTimeout = null;
let settingsTransitionFrame = null;
let timerTooltipRequestSeq = 0;
let weaponBaseTooltipHtml = '';
let pendingRender = false;
let pendingCharacterUpdate = false;
const partialActTimes = new Map();
let pendingStartupUpdateCheck = false;
let triggerStartupUpdateCheckFn = null;

function isDocumentHidden() {
  return Boolean(document.hidden || document.visibilityState === 'hidden');
}

function getCurrentTimerElapsed() {
  if (state.timer.isRunning) {
    return Math.max(0, Date.now() - state.timer.startTime);
  }
  return state.timer.elapsed;
}

function syncTimerElapsed() {
  state.timer.elapsed = getCurrentTimerElapsed();
  return state.timer.elapsed;
}

function stopTimerTick() {
  if (timerInterval !== null) {
    clearTimeout(timerInterval);
    timerInterval = null;
  }
}

function handleTimerTick() {
  timerInterval = null;
  if (!state.timer.isRunning || isDocumentHidden()) {
    return;
  }
  updateTimerDisplay();
  scheduleTimerTick();
}

function scheduleTimerTick() {
  stopTimerTick();
  if (!state.timer.isRunning || isDocumentHidden()) {
    return;
  }
  const elapsed = syncTimerElapsed();
  const delay = 1000 - (Math.floor(elapsed) % 1000);
  timerInterval = setTimeout(handleTimerTick, delay);
}

function syncTimerSchedule() {
  if (!state.timer.isRunning || isDocumentHidden()) {
    stopTimerTick();
    return;
  }
  scheduleTimerTick();
}

function scheduleActCompletionCheck(delay, fallbackRender = false) {
  clearTimeout(actCompletionTimeout);
  actCompletionTimeout = setTimeout(() => {
    actCompletionTimeout = null;
    if (fallbackRender) {
      try { checkActCompletionAndAdvance(); } catch { render(); }
    } else {
      checkActCompletionAndAdvance();
    }
  }, delay);
}

function handleVisibilityChange() {

  if (isDocumentHidden()) {
    stopTimerTick();
    if (layoutTooltipTimeout !== null) {
      clearTimeout(layoutTooltipTimeout);
      layoutTooltipTimeout = null;
    }
    if (settingsTransitionFrame !== null) {
      cancelAnimationFrame(settingsTransitionFrame);
      settingsTransitionFrame = null;
      document.body.classList.remove('no-transitions');
    }
    hideWeaponBaseTooltip();
    hideTimerTooltip();
    return;
  }

  if (pendingCharacterUpdate) {
    updateCharacterDisplay();
  }
  if (pendingRender) {
    render();
  } else {
    syncUltraHeaderHeight();
  }
  if (pendingStartupUpdateCheck) {
    pendingStartupUpdateCheck = false;
    if (typeof triggerStartupUpdateCheckFn === 'function') {
      try { triggerStartupUpdateCheckFn(); } catch {}
    }
  }
  updateTimerDisplay();
  syncTimerSchedule();
}

// Recommended levels for POE2 zones (based on speedrun data)
const POE2_ZONE_LEVELS = {
  // Act 1
  'g1_1': 1, // The Riverbank
  'g1_2': 2, // Clearfell
  'g1_4': 2, // The Grelwood
  'g1_5': 2, // The Red Vale
  'g1_6': 4, // The Grim Tangle
  'g1_7': 5, // Cemetery of the Eternals
  'g1_9': 6, // Tomb of the Consort
  'g1_8': 7, // Mausoleum of the Praetor
  'g1_11': 7, // Hunting Grounds
  'g1_12': 8, // Freythorn
  'g1_13_1': 9, // Ogham Farmlands
  'g1_13_2': 10, // Ogham Village
  'g1_14': 11, // The Manor Ramparts
  'g1_15': 12, // Ogham Manor
  
  // Act 2
  'g2_1': 13, // Vastiri Outskirts
  'g2_10_1': 14, // Mawdun Quarry
  'g2_10_2': 15.5, // Mawdun Mine
  'g2_2': 16.5, // Traitor's Passage
  'g2_3': 17.5, // The Halani Gates
  'g2_4_1': 18.5, // Keth
  'g2_4_2': 19, // The Lost City
  'g2_4_3': 20, // Buried Shrines
  'g2_5_1': 21, // Mastodon Badlands
  'g2_5_2': 21.5, // The Bone Pits
  'g2_6': 22.5, // Valley of the Titans
  'g2_7': 23.5, // Titan Grotto
  'g2_8': 24, // Deshar
  'g2_9_1': 25, // Path of Mourning
  'g2_9_2': 25, // Spires of Deshar
  'g2_12': 26, // Dreadnought
  
  // Act 3
  'g3_1': 28, // Sandswept Marsh
  'g3_3': 29, // Jungle Ruins
  'g3_4': 30, // Venom Crypts
  'g3_2_1': 30, // Infested Barrens
  'g3_5': 31, // Chimeral Wetlands
  'g3_6_1': 32, // Jiquani's Machinarium
  'g3_6_2': 32, // Jiquani's Sanctum
  'g3_2_2': 33, // The Matlan Waterways
  'g3_7': 34, // The Azak Bog
  'g3_8': 35, // The Drowned City
  'g3_9': 37, // The Molten Vault
  'g3_11': 36, // Apex of Filth
  'g3_12': 37, // Temple of Kopec
  'g3_14': 37, // Utzaal
  'g3_16': 38, // Aggorat
  'g3_17': 39, // The Black Chambers

  // Act 4
  'g4_1_1': 40, // Isle of Kin
  'g4_1_2': 41, // Volcanic Warrens
  'g4_2_1': 41, // Kedge Bay
  'g4_2_2': 42, // Journey's End
  'g4_3_1': 42, // Whakapanu Island
  'g4_3_2': 43, // Singing Caverns
  'g4_5_1': 43, // Abandoned Prison
  'g4_5_2': 44, // Solitary Confinement
  'g4_7': 44, // Shrike Island
  'g4_4_1': 45, // Eye of Hinekora
  'g4_4_2': 46, // Halls of the Dead
  'g4_8b': 46, // Arastas
  'g4_10': 47, // The Excavation
  'g4_11_1b': 47, // Ngakanu
  'g4_11_2': 48, // Heart of the Tribe

  // Acts 5 and 6 use area levels until speedrun targets are available.
  'g5_1': 54, 'g5_2': 54, 'g5_3_1': 55, 'g5_4': 59,
  'g5_5': 55, 'g5_6': 56, 'g5_7': 56, 'g5_8_1': 56, 'g5_8_2': 58,
  'g5_9': 57, 'g5_10': 57, 'g5_11': 58, 'g5_12': 58, 'g5_13': 59,
  'g5_14': 59, 'g5_15': 60, 'g5_16': 60,
  'g6_1': 61, 'g6_2': 61, 'g6_3': 61, 'g6_4': 61, 'g6_5': 63,
  'g6_6_1': 64, 'g6_6_2': 64
};

const STEP_TYPES = {
  navigation: { icon: '➜', color: '#E0E0E0', label: 'Navigate' },
  waypoint: { icon: '⚑', color: '#00D4FF', label: 'Waypoint' },
  town: { icon: '🏛', color: '#FEC076', label: 'Town' },
  npc_quest: { icon: '💬', color: '#FFB84D', label: 'Quest Turn-in' },
  quest_item: { icon: '◆', color: '#FF9800', label: 'Quest Item' },
  quest: { icon: '❗', color: '#FFEB3B', label: 'Quest Objective' },
  kill_boss: { icon: '☠', color: '#FF5252', label: 'Boss Fight' },
  trial: { icon: '⚗', color: '#4ADE80', label: 'Labyrinth Trial' },
  passive: { icon: '★', color: '#4ADE80', label: 'Passive Point' },
  optional: { icon: 'ℹ', color: '#9E9E9E', label: 'Optional' }
};

// Clean skill set title for display: extract "Act X" or "Level X" patterns, otherwise truncate
function cleanSkillSetTitle(title) {
  if (!title) return '';
  
  // Try to extract "Act X" pattern
  const actMatch = title.match(/Act\\s+(\\d+)/i);
  if (actMatch) return 'Act ' + actMatch[1];
  
  // Try to extract "Level X" or "Level X-Y" pattern
  const levelMatch = title.match(/Level\\s+(\\d+(?:-\\d+)?)/i);
  if (levelMatch) return 'Lvl ' + levelMatch[1];
  
  // Only truncate if there's no space in the title AND it's longer than 8 characters
  if (!title.includes(' ') && title.length > 8) {
    return title.substring(0, 5) + '...';
  }
  
  // Otherwise return as-is (will be truncated by CSS if needed)
  return title;
}

function cleanDescription(desc) {
  return (desc || '').replace(/^\\[LEAGUE START\\]\\s*/i, '');
}

function getLeagueIcon(step) {
  if (!step.optionalNote || !step.optionalNote.toLowerCase().includes('league')) return '';
  return '<span class="league-icon">🏁<span class="tooltip">League Start Recommended</span></span>';
}

function getLayoutTipIcon(step) {
  if (!step.layoutTip) return '';
  return '<span class="layout-tip-icon"><span class="more-pill">...</span><span class="tooltip">'+escapeHtml(step.layoutTip)+'</span></span>';
}

function getHintIcon(hint) {
  if (!hint) return '💡';
  
  const lowerHint = hint.toLowerCase();
  
  // Check for specific directional keywords (most specific first)
  // Diagonal directions (8 directions)
  if (lowerHint.includes('north-east') || lowerHint.includes('northeast')) return '↗️';
  if (lowerHint.includes('north-west') || lowerHint.includes('northwest')) return '↖️';
  if (lowerHint.includes('south-east') || lowerHint.includes('southeast')) return '↘️';
  if (lowerHint.includes('south-west') || lowerHint.includes('southwest')) return '↙️';
  
  // Cardinal directions
  if (lowerHint.includes('north')) return '⬆️';
  if (lowerHint.includes('south')) return '⬇️';
  if (lowerHint.includes('east')) return '➡️';
  if (lowerHint.includes('west')) return '⬅️';
  
  // Clock positions (common in PoE guides)
  if (lowerHint.includes("1 o'clock") || lowerHint.includes("2 o'clock")) return '↗️';
  if (lowerHint.includes("4 o'clock") || lowerHint.includes("5 o'clock")) return '↘️';
  if (lowerHint.includes("7 o'clock") || lowerHint.includes("8 o'clock")) return '↙️';
  if (lowerHint.includes("10 o'clock") || lowerHint.includes("11 o'clock")) return '↖️';
  if (lowerHint.includes("12 o'clock")) return '⬆️';
  if (lowerHint.includes("3 o'clock")) return '➡️';
  if (lowerHint.includes("6 o'clock")) return '⬇️';
  if (lowerHint.includes("9 o'clock")) return '⬅️';
  
  // Movement/direction keywords
  if (lowerHint.includes('upward') || lowerHint.includes('going up')) return '⬆️';
  if (lowerHint.includes('downward') || lowerHint.includes('going down')) return '⬇️';
  if (lowerHint.includes('left')) return '⬅️';
  if (lowerHint.includes('right')) return '➡️';
  
  // Circular movements
  if (lowerHint.includes('clockwise') && lowerHint.includes('counter')) return '↺';
  if (lowerHint.includes('clockwise')) return '↻';
  
  // Generic movement (follow, head, move, etc.) without specific direction
  if (lowerHint.match(/follow|head|move|go|travel|navigate|enter/i)) return '➡️';
  
  // Default to lightbulb for tips, hints, and other information
  return '💡';
}

function gemsForStep(step) {
  const plan = state.showOptional ? state.pobBuild?.gems : state.pobBuild?.requiredGems;
  return plan?.[step.id];
}

function renderPobGemList(gems, currentActNumber) {
  if (!gems || gems.length === 0) return '';
  
  let html = '<div class="pob-gems-wrapper">';
  
  gems.forEach(gem => {
    const color = gem.color;
    const verb = gem.rewardType === 'vendor' ? 'Buy' : 'Take';
    const npcName = gem.vendor || 'NPC';
    
    // Get gem image path
    const imagePath = getGemImagePath(gem.name);
    const imageClass = overlayVersion === 'poe2' ? 'pob-gem-image poe2' : 'pob-gem-image';
    
    // Clean skillSet title for display
    const skillSetTag = gem.skillSetTitle ? cleanSkillSetTitle(gem.skillSetTitle) : '';
    const fullTitle = gem.skillSetTitle || '';
    const isTruncated = skillSetTag.endsWith('...');
    
    const skillAct = gem.skillSetTitle?.match(/^act\\s+(\\d+)\\b/i);
    const isCurrentAct = skillAct && Number(skillAct[1]) === currentActNumber;

    // Apply extra saturation/brightness for current act gems - make it VERY obvious
    const gemPillStyle = isCurrentAct 
      ? 'border-left:3px solid ' + color + ';background:' + color + '50;' // Much brighter, thicker border
      : 'border-left:2px solid ' + color + ';background:' + color + '18;'; // Original subtle background
    
    html += '<div class="pob-gem-compact">';
    // Use subtle background colors with thin border for slick look
    html += '<span class="pob-gem-pill" style="' + gemPillStyle + '">';
    // Add gem image placeholder with data attribute (will be resolved after render)
    if (imagePath) {
      html += '<img data-gem-img="' + escapeHtml(imagePath) + '" class="' + imageClass + '" style="display:none;" />';
    }
    html += '<span class="pob-gem-verb">' + verb + '</span>';
    html += '<span class="pob-gem-name-inline">' + escapeHtml(gem.name) + '</span>';
    html += '<span class="pob-gem-vendor">' + escapeHtml(npcName) + '</span>';
    // Add skill set tag if available, with tooltip for truncated names
    if (skillSetTag) {
      // Extra saturation for current act skill set tags too - make it VERY obvious
      const tagOpacity = isCurrentAct ? '30' : '08';
      const tagBorderOpacity = isCurrentAct ? '80' : '33';
      const tagFontWeight = isCurrentAct ? 'font-weight:700;' : '';
      const tagStyle = 'border-color:' + color + tagBorderOpacity + ';background:' + color + tagOpacity + ';' + tagFontWeight;
      if (isTruncated) {
        html += '<span class="pob-gem-set-tag pob-gem-set-tooltip" style="' + tagStyle + '" title="' + escapeHtml(fullTitle) + '">' + escapeHtml(skillSetTag) + '</span>';
      } else {
        html += '<span class="pob-gem-set-tag" style="' + tagStyle + '">' + escapeHtml(skillSetTag) + '</span>';
      }
    }
    html += '</span>';
    html += '</div>';
  });
  
  html += '</div>'; // Close pob-gems-wrapper
  
  return html;
}

// Helper to get gem image path - converts gem name to expected filename format
function getGemImagePath(gemName) {
  // Check if it's a support gem (has "Support: " prefix)
  const isSupport = gemName.startsWith('Support: ');
  
  // Remove "Support: " prefix
  const cleanName = gemName.replace(/^Support: /, '');
  
  // Convert to lowercase and replace spaces/special chars with underscores
  const slug = cleanName
    .toLowerCase()
    .replace(/[:']/g, '')  // Remove colons and apostrophes
    .replace(/\\s+/g, '_')  // Replace spaces with underscores
    .replace(/-/g, '_')    // Replace hyphens with underscores
    .replace(/[()]/g, '')  // Remove parentheses
    .trim();
  
  // Add _support suffix for support gems
  const filename = isSupport ? slug + '_support' : slug;
  
  // Determine game version folder
  const folder = overlayVersion === 'poe1' ? 'poe1/gems' : 'gems';
  
  // Return the bundled image path (relative, will be resolved via IPC)
  return folder + '/' + filename + '.webp';
}

// Async function to resolve gem image through IPC
async function resolveGemImageIpc(localPath) {
  if (!localPath) return null;
  try {
    const resolvedPath = await ipcRenderer.invoke('get-bundled-image-path', localPath);
    return resolvedPath;
  } catch (err) {
    console.error('[LevelingPopout] Error resolving image:', localPath, err);
    return null;
  }
}

// Only search for gems from the next unfinished acquisition step.
function buildAutoGemRegex() {
  const act = state.levelingData?.acts[state.currentActIndex];
  if (!act || !state.pobBuild) return null;
  for (const step of visibleActSteps(act)) {
    if (state.completedSteps.has(step.id)) continue;
    const gems = gemsForStep(step);
    if (gems?.length) return gems.slice(0, 10).map(g => g.name).join('|');
  }
  return null;
}

const routesWithoutOptional = new WeakMap();
function visibleActSteps(act) {
  if (state.showOptional) return act.steps;
  if (!routesWithoutOptional.has(act)) {
    routesWithoutOptional.set(act, act.steps
      .filter(s => s.type !== 'optional' && s.hidden !== 'optional')
      .map(s => s.whenOptionalHidden ? { ...s, ...s.whenOptionalHidden } : s));
  }
  return routesWithoutOptional.get(act);
}

function groupStepsByZone(steps) {
  if (!state.groupByZone) return steps.map(s => ({zone:s.zone,zoneId:s.zoneId,steps:[s],allChecked:state.completedSteps.has(s.id),layoutTip:s.layoutTip}));
  
  const grouped = [];
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    
    if (grouped.length > 0) {
      const lastGroup = grouped[grouped.length - 1];
      
      // Group by zoneId if available, otherwise fall back to zone name
      const sameZone = step.zoneId && lastGroup.zoneId 
        ? lastGroup.zoneId === step.zoneId
        : lastGroup.zone === step.zone;
      
      if (sameZone) {
        lastGroup.steps.push(step);
        lastGroup.allChecked = lastGroup.allChecked && state.completedSteps.has(step.id);
        continue;
      }
    }
    
    grouped.push({
      zone: step.zone,
      zoneId: step.zoneId,
      steps: [step],
      allChecked: state.completedSteps.has(step.id),
      layoutTip: step.layoutTip
    });
  }
  return grouped;
}

function saveState(completedAct) {
  return ipcRenderer.invoke('save-guide-state', {
    currentActIndex: state.currentActIndex,
    actTimers: state.actTimers,
    completedAct,
    minimalMode: state.minimalMode,
    pobImportCardHidden: state.pobImportCardHidden
  });
}

// A manual jump or a zone sync can leave an act unfinished. Keep its
// elapsed time separate so a later completion records only that act.
function selectGuideAct(index) {
  if (index === state.currentActIndex || !state.levelingData?.acts[index]) return;
  clearTimeout(actCompletionTimeout);
  const oldAct = state.timer.currentAct;
  const elapsed = syncTimerElapsed();
  if (elapsed && !state.actTimers[oldAct]) partialActTimes.set(oldAct, elapsed);
  else partialActTimes.delete(oldAct);
  state.currentActIndex = index;
  state.timer.currentAct = state.levelingData.acts[index].actNumber;
  state.timer.elapsed = partialActTimes.get(state.timer.currentAct) || 0;
  partialActTimes.delete(state.timer.currentAct);
  state.timer.startTime = Date.now() - state.timer.elapsed;
  syncTimerSchedule();
}

function checkActCompletionAndAdvance() {
  if (!state.levelingData) return;
  
  const acts = state.levelingData.acts;
  const currentAct = acts[state.currentActIndex];
  
  if (!currentAct || !currentAct.steps) return;
  
  const allSteps = visibleActSteps(currentAct);
  
  if (!allSteps.length || !allSteps.every(step => state.completedSteps.has(step.id))) {
    render();
    return;
  }
  const actNum = currentAct.actNumber;
  const elapsed = syncTimerElapsed();
  if (!state.actTimers[actNum] && elapsed > 0) state.actTimers[actNum] = elapsed;
  if (state.currentActIndex < acts.length - 1) {
    selectGuideAct(state.currentActIndex + 1);
  } else {
    pauseTimer();
  }
  saveState(actNum);
  render();
}

function updateViewMode() {
  const mainWindow = document.getElementById('mainWindow');
  const windowFrame = document.getElementById('windowFrame');
  const minimalBtn = document.getElementById('minimalBtn');
  const minimal = state.minimalMode === 'minimal';
  const ultra = state.minimalMode === 'ultra';
  mainWindow.classList.toggle('minimal-mode', minimal);
  mainWindow.classList.toggle('ultra-minimal-mode', ultra);
  minimalBtn.classList.toggle('active', minimal);
  minimalBtn.classList.toggle('ultra', ultra);
  windowFrame.classList.toggle('frame-minimal', minimal);
  windowFrame.classList.toggle('frame-ultra', ultra);
  applyBasicUiTuning({ opacity: state.opacity });
  syncUltraHeaderHeight();
}

const ultraHeader = document.getElementById('dragHandle');
ultraHeader?.addEventListener('mouseenter', () => {
  if (!isDocumentHidden() && state.minimalMode === 'ultra') ipcRenderer.send('set-ignore-mouse-events', false);
});
ultraHeader?.addEventListener('mouseleave', () => {
  if (!isDocumentHidden() && state.minimalMode === 'ultra') ipcRenderer.send('set-ignore-mouse-events', true);
});
// Keep only the handle interactive in Ultra, even when its content wraps.
new ResizeObserver(syncUltraHeaderHeight).observe(ultraHeader);
document.addEventListener('visibilitychange', handleVisibilityChange);
function formatTime(ms) {
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  
  if (hours > 0) {
    return \`\${hours}h \${minutes}m \${seconds}s\`;
  } else if (minutes > 0) {
    return \`\${minutes}m \${seconds}s\`;
  } else {
    return \`\${seconds}s\`;
  }
}

function renderActSwitcher() {
  if (!state.levelingData) return;
  
  const actSelectorBtn = document.getElementById('actSelectorBtn');
  const actSelectorText = document.getElementById('actSelectorText');
  const actSelectorName = document.getElementById('actSelectorName');
  const actProgressMini = document.getElementById('actProgressMini');
  const actDropdown = document.getElementById('actDropdown');
  const actSelectorWrapper = document.getElementById('actSelectorWrapper');
  
  if (!actSelectorBtn || !actSelectorText || !actSelectorName || !actProgressMini || !actDropdown) return;
  
  const acts = state.levelingData.acts;
  const currentAct = acts[state.currentActIndex];
  
  // Update button to show current act
  if (currentAct) {
    const actSteps = visibleActSteps(currentAct);
    const completedInAct = actSteps.filter(s => state.completedSteps.has(s.id)).length;
    const totalInAct = actSteps.length;
    
    actSelectorText.textContent = 'Act ' + currentAct.actNumber;
    actSelectorName.textContent = currentAct.actName;
    actProgressMini.textContent = completedInAct + '/' + totalInAct;
  }
  
  // Build dropdown items
  if (!actDropdown.classList.contains('open')) return;
  const totalTime = Object.values(state.actTimers).reduce((sum, t) => sum + t, 0);
  const dropdownItems = acts.map((act, index) => {
    const actSteps = visibleActSteps(act);
    const completedInAct = actSteps.filter(s => state.completedSteps.has(s.id)).length;
    const totalInAct = actSteps.length;
    const progressPct = totalInAct > 0 ? Math.round((completedInAct / totalInAct) * 100) : 0;
    const isComplete = completedInAct === totalInAct && totalInAct > 0;
    const isActive = index === state.currentActIndex;
    
    const classes = ['act-dropdown-item'];
    if (isActive) classes.push('active');
    
    // Calculate time info for tooltip
    const actNum = act.actNumber;
    const actTime = state.actTimers[actNum];
    const timeStr = actTime ? formatTime(actTime) : isComplete ? 'Completed without a timer' : 'Not completed';
    const totalTimeStr = formatTime(totalTime);
    const tooltipTitle = \`Act \${actNum} Time: \${timeStr}\\nCompleted acts: \${totalTimeStr}\`;
    
    return \`<div class="\${classes.join(' ')}" data-act-index="\${index}" title="\${escapeHtml(tooltipTitle)}">
      <div class="act-dropdown-num">Act \${act.actNumber}</div>
      <div class="act-dropdown-info">
        <div class="act-dropdown-name">\${escapeHtml(act.actName)}</div>
        <div class="act-dropdown-progress">
          <div class="act-progress-bar">
            <div class="act-progress-fill" style="width:\${progressPct}%"></div>
          </div>
          <div class="act-progress-text">\${completedInAct}/\${totalInAct}</div>
        </div>
      </div>
      \${isComplete ? '<div class="act-complete-badge">✓ Complete</div>' : ''}
    </div>\`;
  }).join('');
  
  actDropdown.innerHTML = dropdownItems;
}

const actSelectorBtnEl = document.getElementById('actSelectorBtn');
const actDropdownEl = document.getElementById('actDropdown');
const actSelectorWrapperEl = document.getElementById('actSelectorWrapper');

actSelectorBtnEl?.addEventListener('click', (e) => {
  e.stopPropagation();
  if (!actDropdownEl || !actSelectorBtnEl) return;
  const isOpen = actDropdownEl.classList.contains('open');
  if (isOpen) {
    actDropdownEl.classList.remove('open');
    actSelectorBtnEl.classList.remove('open');
  } else {
    actDropdownEl.classList.add('open');
    actSelectorBtnEl.classList.add('open');
    renderActSwitcher();
  }
});

document.addEventListener('click', (e) => {
  if (actSelectorWrapperEl && actDropdownEl && actSelectorBtnEl && !actSelectorWrapperEl.contains(e.target)) {
    actDropdownEl.classList.remove('open');
    actSelectorBtnEl.classList.remove('open');
  }
});

actDropdownEl?.addEventListener('click', (e) => {
  const item = e.target && e.target.closest ? e.target.closest('.act-dropdown-item') : null;
  if (!item) return;
  e.stopPropagation();
  const actIndex = parseInt(item.getAttribute('data-act-index'), 10);
  actDropdownEl.classList.remove('open');
  actSelectorBtnEl.classList.remove('open');
  if (Number.isInteger(actIndex) && actIndex !== state.currentActIndex) {
    selectGuideAct(actIndex);
    saveState();
    render();
  }
});

// Keep this outside the zoomed guide, where the scrollable list and
// compact header would otherwise clip it. Only read history on hover.
const timerTooltip = document.createElement('div');
timerTooltip.className = 'timer-tooltip';
timerTooltip.setAttribute('role', 'tooltip');
timerTooltip.hidden = true;
document.body.appendChild(timerTooltip);
let timerAnchor = null;
let timerComparison = null;
let timerHistoryAct = 0;

function hideTimerTooltip() {
  timerTooltipRequestSeq++;
  timerAnchor = null;
  timerHistoryAct = 0;
  timerComparison = null;
  timerTooltip.hidden = true;
}

function positionTimerTooltip() {
  if (!timerAnchor || timerTooltip.hidden) return;
  const rect = timerAnchor.getBoundingClientRect();
  if (!rect.width || !rect.height) return hideTimerTooltip();
  const { width, height } = timerTooltip.getBoundingClientRect();
  // The header uses CSS zoom. The tooltip is attached to the unscaled body.
  const scale = state.zoom / 100;
  const left = (rect.left + rect.width / 2) * scale - width / 2;
  const top = rect.bottom * scale + height + 16 <= window.innerHeight
    ? rect.bottom * scale + 8 : rect.top * scale - height - 8;
  timerTooltip.style.left = Math.max(8, Math.min(left, window.innerWidth - width - 8)) + 'px';
  timerTooltip.style.top = Math.max(8, Math.min(top, window.innerHeight - height - 8)) + 'px';
}

function paintTimerTooltip() {
  if (!timerAnchor || isDocumentHidden()) return;
  const act = state.timer.currentAct;
  const saved = state.actTimers[act];
  const elapsed = getCurrentTimerElapsed();
  const total = Object.values(state.actTimers).reduce((n, t) => n + t, 0) +
    [...partialActTimes.values()].reduce((n, t) => n + t, 0) + (saved ? 0 : elapsed);
  const row = (label, time, kind = '') =>
    '<div class="timer-tooltip-row ' + kind + '"><span class="timer-tooltip-label">' + label +
    '</span><span class="timer-tooltip-value">' + formatTime(time) + '</span></div>';
  const status = saved ? 'Completed' : state.timer.isRunning ? 'Running' : elapsed ? 'Paused' : 'Ready';
  let html = row('Act ' + act + ' · ' + status, saved || elapsed, 'current');
  if (timerComparison?.totalRuns) {
    html += row('Best', timerComparison.best) + row('Last', timerComparison.previous) +
      row('Average (' + timerComparison.totalRuns + ')', timerComparison.average);
  }
  html += row('This run', total, 'total');
  timerTooltip.innerHTML = html;
  timerTooltip.hidden = false;
  positionTimerTooltip();
}

async function buildTimerTooltip(act) {
  if (!act || !timerAnchor || isDocumentHidden()) return;
  const seq = ++timerTooltipRequestSeq;
  timerHistoryAct = act.actNumber;
  timerComparison = null;
  paintTimerTooltip();
  try {
    const comparison = await ipcRenderer.invoke('get-run-comparison', timerHistoryAct);
    if (seq !== timerTooltipRequestSeq || !timerAnchor) return;
    timerComparison = comparison;
    paintTimerTooltip();
  } catch { /* The local timer still works when history is unavailable. */ }
}

for (const anchor of [document.getElementById('timerDisplay'), document.getElementById('dragHandleTimer')]) {
  anchor.addEventListener('mouseenter', () => {
    timerAnchor = anchor;
    buildTimerTooltip(state.levelingData?.acts[state.currentActIndex]);
  });
  anchor.addEventListener('mouseleave', hideTimerTooltip);
}
window.addEventListener('resize', positionTimerTooltip);

function taskRow(step, actNumber) {
  const checked = state.completedSteps.has(step.id);
  const type = STEP_TYPES[step.type] || STEP_TYPES.navigation;
  const hint = state.showHints && step.hint
    ? '<div class="task-hint">' + getHintIcon(step.hint) + ' ' + escapeHtml(step.hint) + '</div>' : '';
  const reward = step.reward ? '<div class="task-reward">🎁 ' + escapeHtml(step.reward) + '</div>' : '';
  return '<div class="task-item"><div class="task-checkbox">' +
    '<input type="checkbox" data-action="toggle-step" data-step-id="' + escapeHtml(step.id) + '" ' +
    (checked ? 'checked' : '') + ' style="accent-color:' + type.color + ';" /></div>' +
    '<div class="task-bullet" style="color:' + type.color + ';">' + type.icon + '</div>' +
    '<div class="task-content"><div class="task-desc' + (checked ? ' checked' : '') + '">' +
    escapeHtml(cleanDescription(step.description)) + getLeagueIcon(step) + getLayoutTipIcon(step) + '</div>' +
    hint + reward + renderPobGemList(gemsForStep(step), actNumber) + '</div></div>';
}

function zoneCard(group, index, actNumber) {
  const id = escapeHtml(group.steps[0].id);
  const name = escapeHtml(group.zone);
  const multi = group.steps.length > 1;
  const check = multi ? '<input type="checkbox" class="zone-checkbox" data-action="toggle-zone" data-first-step-id="' + id + '" />' : '';
  const skip = index === 1 ? '' : '<button class="skip-to-btn" data-action="skip-to" data-first-step-id="' + id +
    '" title="Skip to this zone (auto-complete all previous steps)">⏭️</button>';
  return '<div class="leveling-group' + (index === 1 ? ' current' : '') +
    '" data-visible="true"><div class="zone-header" data-zone="' + name + '">' +
    check + '<div class="zone-name">📍 ' + name + (multi ? ' (' + group.steps.length + ' tasks)' : '') +
    '</div>' + skip + '</div><div class="task-list">' +
    group.steps.map(step => taskRow(step, actNumber)).join('') + '</div></div>';
}

// Repeated visits to a town have different first step IDs. Keep only visible
// cards and their images, and preserve unchanged nodes across progress updates.
let guideRows = new Map();
function updateGuideRows(list, rows) {
  const next = new Map();
  for (const [id, html, index] of rows) {
    let row = guideRows.get(id);
    if (!row || row.html !== html) {
      const template = document.createElement('template');
      template.innerHTML = html;
      row = { html, node: template.content.firstElementChild };
    }
    if (index && index !== row.index) {
      row.index = index;
      row.node.dataset.incompleteIndex = index;
      row.node.style.opacity = Math.max(0.5, 1 - (index - 1) * 0.15);
    }
    next.set(id, row);
  }
  for (const [id, row] of guideRows) {
    if (next.get(id) !== row) row.node.remove();
  }
  let cursor = list.firstElementChild;
  for (const {node} of next.values()) {
    if (node === cursor) cursor = cursor.nextElementSibling;
    else {
      list.insertBefore(node, cursor);
      resolveGemImagesIn(node);
    }
  }
  guideRows = next;
}

function render() {
  if (!state.levelingData) return;
  if (isDocumentHidden()) {
    pendingRender = true;
    return;
  }
  pendingRender = false;
  
  
  
  const list = document.getElementById('stepsList');
  const headerSubtitle = document.getElementById('headerSubtitle');
  const progressFill = document.getElementById('progressFill');
  const progressText = document.getElementById('progressText');
  document.documentElement.style.setProperty('--font-size', state.fontSize + 'px');
  document.getElementById('mainWindow').style.zoom = (state.zoom / 100).toFixed(2);
  updateViewMode();

  // Apply layout mode
  list.className = 'list ' + (state.mode === 'wide' ? 'wide' : '');
  
  // Render act switcher
  renderActSwitcher();
  
  // Get current act
  const act = state.levelingData.acts[state.currentActIndex];
  if (!act) return;
  
  const allSteps = visibleActSteps(act);
  
  // Calculate progress
  const totalSteps = allSteps.length;
  const completedCount = allSteps.filter(s => state.completedSteps.has(s.id)).length;
  const progressPct = totalSteps > 0 ? Math.round((completedCount / totalSteps) * 100) : 0;
  progressFill.style.width = progressPct + '%';
  progressText.textContent = progressPct + '%';

  const dragHandleProgressFill = document.getElementById('dragHandleProgressFill');
  const dragHandleProgressText = document.getElementById('dragHandleProgressText');
  
  if (dragHandleProgressFill) dragHandleProgressFill.style.width = progressPct + '%';
  if (dragHandleProgressText) dragHandleProgressText.textContent = progressPct + '%';
  
  // Group steps
  const grouped = groupStepsByZone(allSteps);

  // Determine first incomplete group for header and apply visible limit
  const firstIncompleteGroup = grouped.find(g => !g.allChecked);
  const visibleLimit = state.visibleSteps && state.visibleSteps > 0 ? state.visibleSteps : Number.MAX_SAFE_INTEGER;

  // Update header
  if (firstIncompleteGroup) {
    const currentZone = firstIncompleteGroup.zone;
    headerSubtitle.textContent = 'Guide · ' + currentZone + ' • ' + completedCount + '/' + totalSteps + ' completed';
  } else {
    headerSubtitle.textContent = act.actName + ' Complete! 🎉 (' + completedCount + '/' + totalSteps + ')';
  }

  renderTracking();

  // Build PoB Import Card (only show if no PoB build imported AND not hidden)
  const POB_IMPORT_TASK_ID = 'pob-import-task';
  const showPobImportCard = !state.pobImportCardHidden && !state.pobBuild;
  
  let pobImportCardHtml = '';
  if (showPobImportCard) {
    pobImportCardHtml = \`
      <div class="pob-import-card" data-task-id="\${POB_IMPORT_TASK_ID}">
        <div class="step-content">
          <div class="step-main">
            <div class="step-icon-wrap">
              <span class="step-icon">📋</span>
            </div>
            <div class="step-desc-wrap">
              <div class="step-desc">\${overlayVersion === 'poe2' ? 'Import Your Build' : 'Import Your PoB Build'}</div>
              <div class="step-hint">\${overlayVersion === 'poe2' ? 'Import from Path of Building, Mobalytics, or Maxroll for gems, gear, notes, and passive tree tracking' : 'Get personalized gem recommendations and passive tree tracking for your build'}</div>
              <button class="pob-import-btn" onclick="openPobImportSettings()">
                <span>⚙️</span>
                <span>Open Guide Import Settings</span>
              </button>
            </div>
          </div>
        </div>
        <button class="pob-hide-btn" onclick="hidePobImportCard()" title="Hide this card permanently">✕ Hide</button>
      </div>
    \`;
  }

  // Render ALL groups once; hide completed groups and any incomplete groups beyond the visible limit
  const rows = [];
  if (pobImportCardHtml) rows.push([POB_IMPORT_TASK_ID, pobImportCardHtml]);
  let index = 0;
  for (const group of grouped) {
    if (group.allChecked) continue;
    ++index;
    rows.push([group.steps[0].id, zoneCard(group, index, act.actNumber), index]);
    if (index >= visibleLimit) break;
  }
  updateGuideRows(list, rows);
  list.querySelector('.active-side-area')?.classList.remove('active-side-area');
  const sideStep = allSteps.find(step => zonesMatch(step.sideZoneId, state.currentZoneId));
  if (sideStep) {
    const task = list.querySelector('[data-step-id="' + sideStep.id + '"]')?.closest('.task-item');
    task?.classList.add('active-side-area');
  }
  
  // Resolve gem images for VISIBLE groups only
  
  // Update timer display to reflect current act selection
  updateTimerDisplay();
}

// Delegated step/zone/skip-to/layout-tip listeners on static #stepsList
const stepsListEl = document.getElementById('stepsList');
stepsListEl?.addEventListener('change', (e) => {
  const stepEl = e.target && e.target.closest ? e.target.closest('[data-action="toggle-step"]') : null;
  if (stepEl) {
    e.stopPropagation(); // Prevent event bubbling
    const stepId = stepEl.getAttribute('data-step-id');
    if (state.completedSteps.has(stepId)) {
      state.completedSteps.delete(stepId);
    } else {
      state.completedSteps.add(stepId);
    }
    ipcRenderer.invoke('save-leveling-progress', Array.from(state.completedSteps));

    // Immediately re-render to update focused zone
    render();

    // Check for act completion after rendering
    scheduleActCompletionCheck(100);
    return;
  }

  const zoneEl = e.target && e.target.closest ? e.target.closest('[data-action="toggle-zone"]') : null;
  if (zoneEl) {
    e.stopPropagation(); // Prevent event bubbling
    if (!state.levelingData) return;
    const act = state.levelingData.acts[state.currentActIndex];
    if (!act) return;
    const grouped = groupStepsByZone(visibleActSteps(act));
    const firstStepId = zoneEl.getAttribute('data-first-step-id');
    const group = grouped.find(g => g.steps[0]?.id === firstStepId);
    if (!group) return;

    const allChecked = group.steps.every(s => state.completedSteps.has(s.id));
    group.steps.forEach(step => {
      if (allChecked) {
        state.completedSteps.delete(step.id);
      } else {
        state.completedSteps.add(step.id);
      }
    });

    ipcRenderer.invoke('save-leveling-progress', Array.from(state.completedSteps));

    // Immediately re-render to update focused zone
    render();

    // Check for act completion after rendering
    scheduleActCompletionCheck(100);
  }
});

stepsListEl?.addEventListener('click', (e) => {
  const skipEl = e.target && e.target.closest ? e.target.closest('[data-action="skip-to"]') : null;
  if (!skipEl) return;
  e.stopPropagation(); // Prevent triggering zone header click
  const firstStepId = skipEl.getAttribute('data-first-step-id');
  
  if (!firstStepId) {
    console.warn('[Skip To] No first step ID found');
    return;
  }
  if (!state.levelingData) return;
  const act = state.levelingData.acts[state.currentActIndex];
  if (!act) return;
  const allSteps = visibleActSteps(act);
  
  // Find the index of this step in allSteps
  const targetIndex = allSteps.findIndex(s => s.id === firstStepId);
  
  if (targetIndex === -1) {
    console.warn('[Skip To] Target step not found:', firstStepId);
    return;
  }
  
  // Complete all steps BEFORE the target step
  let completedCount = 0;
  for (let i = 0; i < targetIndex; i++) {
    if (!state.completedSteps.has(allSteps[i].id)) {
      state.completedSteps.add(allSteps[i].id);
      completedCount++;
    }
  }
  
  console.log('[Skip To] Auto-completed ' + completedCount + ' steps before step: ' + firstStepId);
  ipcRenderer.invoke('save-leveling-progress', Array.from(state.completedSteps));
  render();
});

// Position layout-tip tooltips dynamically to prevent cutoff (capture phase for non-bubbling mouseenter)
stepsListEl?.addEventListener('mouseenter', (e) => {
  const icon = e.target;
  if (!icon || !icon.classList || !icon.classList.contains('layout-tip-icon')) return;
  const tooltip = icon.querySelector('.tooltip');
  if (!tooltip) return;
  const iconRect = icon.getBoundingClientRect();
  const tooltipRect = tooltip.getBoundingClientRect();

  // Center horizontally on the icon
  const centerX = iconRect.left + (iconRect.width / 2);
  tooltip.style.left = centerX + 'px';
  tooltip.style.transform = 'translateX(-50%)';

  // Position vertically - above the icon by default
  const spaceAbove = iconRect.top;
  const spaceBelow = window.innerHeight - iconRect.bottom;

  if (spaceAbove > tooltipRect.height + 10 || spaceAbove > spaceBelow) {
    // Show above
    tooltip.style.top = (iconRect.top - 8) + 'px';
    tooltip.style.transform = 'translateX(-50%) translateY(-100%)';
  } else {
    // Show below
    tooltip.style.top = (iconRect.bottom + 8) + 'px';
    tooltip.style.transform = 'translateX(-50%)';
  }

  // Ensure it doesn't go off-screen horizontally
  clearTimeout(layoutTooltipTimeout);
  layoutTooltipTimeout = setTimeout(() => {
    layoutTooltipTimeout = null;
    if (!tooltip.isConnected || isDocumentHidden()) return;
    const finalRect = tooltip.getBoundingClientRect();
    if (finalRect.left < 10) {
      tooltip.style.left = '10px';
      tooltip.style.transform = 'translateX(0)';
    } else if (finalRect.right > window.innerWidth - 10) {
      tooltip.style.left = (window.innerWidth - 10) + 'px';
      tooltip.style.transform = 'translateX(-100%)';
    }
  }, 0);
}, true);

// Minimal mode button listeners (drag-handle buttons are always in DOM; bound once)
const minimalPrevBtn = document.getElementById('minimalPrevBtn');
const minimalNextBtn = document.getElementById('minimalNextBtn');
const goToUltraBtn = document.getElementById('goToUltraBtn');
const backToNormalBtn = document.getElementById('backToNormalBtn');

minimalPrevBtn?.addEventListener('click', handlePrevBtn);
minimalNextBtn?.addEventListener('click', handleNextBtn);
goToUltraBtn?.addEventListener('click', () => {
  state.minimalMode = 'ultra';
  updateViewMode(); // Use optimized update instead of full render
  saveState();
});
backToNormalBtn?.addEventListener('click', () => {
  state.minimalMode = 'normal';
  updateViewMode(); // Use optimized update instead of full render
  saveState();
});

// Lightweight style updates for smooth slider drags (no full render)
function applyBasicUiTuning(updates) {
  const mainWindow = document.getElementById('mainWindow');
  if (!mainWindow) return;

  if (updates.opacity !== undefined) {
    const opacityDecimal = (updates.opacity / 100).toFixed(2);
    if (state.minimalMode === 'normal') {
      mainWindow.style.background = 'linear-gradient(135deg,rgba(20,20,28,' + opacityDecimal + '),rgba(15,15,22,' + opacityDecimal + '))';
    } else {
      mainWindow.style.background = 'transparent';
    }
  }
  if (updates.fontSize !== undefined) {
    document.documentElement.style.setProperty('--font-size', updates.fontSize + 'px');
  }
  if (updates.zoomLevel !== undefined) {
    const zoomDecimal = (updates.zoomLevel / 100).toFixed(2);
    mainWindow.style.zoom = zoomDecimal;
    syncUltraHeaderHeight();
  }
  if (updates.visibleSteps !== undefined) {
    render();
  }
}

// Load only the newly visible gem icons, keeping existing cards intact.
function resolveGemImagesIn(row) {
  row.querySelectorAll('img[data-gem-img]').forEach(async img => {
    const path = await resolveGemImageIpc(img.dataset.gemImg);
    if (path && img.isConnected) {
      img.src = path;
      img.style.display = '';
    }
  });
}

// Load data and saved progress
ipcRenderer.invoke('get-leveling-data').then(async (result) => {

  state.levelingData = result.data;
  collectedRewards = new Set(result.collectedRewards);
  for (const act of result.data?.acts || []) {
    for (const step of act.steps) {
      if (!step.zoneReward || !step.zoneId) continue;
      const key = step.zoneId.toLowerCase();
      if (!rewardSteps.has(key)) rewardSteps.set(key, []);
      rewardSteps.get(key).push(step);
    }
  }
  for (const rewards of rewardSteps.values()) {
    rewards.sort((a, b) => (b.zoneReward.passives || 0) - (a.zoneReward.passives || 0));
  }
  
  // Debug: Log loaded acts
  if (state.levelingData && state.levelingData.acts) {
    console.log('=== LEVELING DATA LOADED ===');
    console.log('Total acts loaded:', state.levelingData.acts.length);
    state.levelingData.acts.forEach((a, idx) => {
      console.log('  [' + idx + '] Act ' + a.actNumber + ': ' + a.actName + ' (' + (a.steps ? a.steps.length : 0) + ' steps)');
    });
    console.log('===========================');
  }
  
  // Load saved progress
  if (result.progress && Array.isArray(result.progress)) {
    state.completedSteps = new Set(result.progress);
    console.log('Loaded saved progress:', result.progress.length, 'steps completed');
  }
  // Load saved act index
  if (result.currentActIndex !== undefined && result.currentActIndex !== null) {
    state.currentActIndex = result.currentActIndex;
    state.timer.currentAct = result.currentActIndex + 1;
  }
  // Load saved act timers
  if (result.actTimers) {
    state.actTimers = result.actTimers;
    console.log('Loaded act timers:', state.actTimers);
  }
  // Load saved UI settings
  if (result.settings) {
    if (result.settings.opacity !== undefined) state.opacity = result.settings.opacity;
    if (result.settings.fontSize !== undefined) state.fontSize = result.settings.fontSize;
    // Handle both 'zoom' and 'zoomLevel' for backwards compatibility
    if (result.settings.zoom !== undefined) state.zoom = result.settings.zoom;
    if (result.settings.zoomLevel !== undefined) state.zoom = result.settings.zoomLevel;
    state.pobImportCardHidden = result.settings.pobImportCardHidden === true;
    if (result.settings.minimalMode !== undefined) state.minimalMode = result.settings.minimalMode;
    if (result.settings.mode !== undefined) state.mode = result.settings.mode;
    if (result.settings.visibleSteps !== undefined) state.visibleSteps = result.settings.visibleSteps;
    if (result.settings.showHints !== undefined) state.showHints = result.settings.showHints;
    if (result.settings.showOptional !== undefined) state.showOptional = result.settings.showOptional;
    if (result.settings.groupByZone !== undefined) state.groupByZone = result.settings.groupByZone;
    if (result.settings.showTreeNodeDetails !== undefined) state.showTreeNodeDetails = result.settings.showTreeNodeDetails;
    if (result.settings.autoDetectLevelingSets !== undefined) state.autoDetectLevelingSets = result.settings.autoDetectLevelingSets;
    if (result.settings.autoDetectZones !== undefined) state.autoDetectZones = result.settings.autoDetectZones;
    if (result.settings.autoDetectMode !== undefined) state.autoDetectMode = result.settings.autoDetectMode;
    if (result.settings.currentZoneId !== undefined) state.currentZoneId = result.settings.currentZoneId;
    if (result.settings.currentZoneName !== undefined) state.currentZoneName = result.settings.currentZoneName;
    console.log('Loaded UI settings:', result.settings);
  }
  
  // The initial log tail provides context. Never treat past visits as new
  // transitions or overwrite a live event with a stale saved zone.
  const initialTracking = await ipcRenderer.invoke('get-client-tracking');
  trackingReady = true;
  if (pendingTracking.length) {
    for (const update of pendingTracking.splice(0)) receiveTracking(update.status, update.live);
  } else receiveTracking(initialTracking, false);

  // Load saved character info
  if (result.characterName) state.characterName = result.characterName;
  if (result.characterClass) state.characterClass = result.characterClass;
  if (result.characterLevel !== undefined && result.characterLevel !== null) {
    state.characterLevel = result.characterLevel;
  }
  
  const version = guideBuildVersion;
  const build = await ipcRenderer.invoke('get-guide-build');
  if (version === guideBuildVersion) setGuideBuild(build);

}).catch(err => {

  console.error('Failed to load:', err);
  document.getElementById('stepsList').innerHTML = '<div style="padding:20px;text-align:center;color:#ff6b6b;">Could not load the leveling guide. Try restarting XileHUD.</div>';
});

// Listen for settings changes from the settings splash
ipcRenderer.on('leveling-settings-changed', (event, updates) => {

  console.log('Settings updated from splash:', updates);

  // Update state with new settings
  if (updates.opacity !== undefined) state.opacity = updates.opacity;
  if (updates.fontSize !== undefined) state.fontSize = updates.fontSize;
  if (updates.zoomLevel !== undefined) state.zoom = updates.zoomLevel;
  if (updates.visibleSteps !== undefined) state.visibleSteps = updates.visibleSteps;
  if (updates.showHints !== undefined) state.showHints = updates.showHints;
  if (updates.showOptional !== undefined) state.showOptional = updates.showOptional;
  if (updates.groupByZone !== undefined) state.groupByZone = updates.groupByZone;
  if (updates.showTreeNodeDetails !== undefined) state.showTreeNodeDetails = updates.showTreeNodeDetails;
  if (updates.autoDetectLevelingSets !== undefined) state.autoDetectLevelingSets = updates.autoDetectLevelingSets;
  if (updates.autoDetectZones !== undefined) state.autoDetectZones = updates.autoDetectZones;
  if (updates.autoDetectMode !== undefined) state.autoDetectMode = updates.autoDetectMode;
  if (updates.wideMode !== undefined) {
    state.mode = updates.wideMode ? 'wide' : 'tall';
    ipcRenderer.send('leveling-set-layout', state.mode);

    // Request preset window size
    if (state.mode === 'wide') {
      ipcRenderer.send('leveling-resize-preset', { width: 1200, height: 400 });
    } else {
      ipcRenderer.send('leveling-resize-preset', { width: 400, height: 800 });
    }
  }

  // Fast path: only lightweight UI changes (opacity/fontSize/zoom/visibleSteps)
  const onlyLightweight = Object.keys(updates).every(k => (
    k === 'opacity' || k === 'fontSize' || k === 'zoomLevel' || k === 'visibleSteps'
  ));
  if (onlyLightweight) {
    if (isDocumentHidden()) {
      pendingRender = true;
    } else {
      applyBasicUiTuning(updates);
    }
    return;
  }

  if (isDocumentHidden()) {
    pendingRender = true;
  } else {
    // Disable transitions during settings-triggered render for instant feedback
    document.body.classList.add('no-transitions');
    render();
    // Re-enable transitions after render completes (next frame)
    if (settingsTransitionFrame !== null) {
      cancelAnimationFrame(settingsTransitionFrame);
    }
    settingsTransitionFrame = requestAnimationFrame(() => {
      settingsTransitionFrame = null;
      document.body.classList.remove('no-transitions');
    });
  }
  
});

// Function to open settings with PoB Import tab (global for onclick handler)
window.openPobImportSettings = function() {
  ipcRenderer.invoke('open-leveling-settings', 'pob');
};

// Function to hide PoB import card permanently (global for onclick handler)
window.hidePobImportCard = function() {
  state.pobImportCardHidden = true;
  saveState();
  render();
};

// Button handlers
const settingsBtn = document.getElementById('settingsBtn');
if (settingsBtn) {
  settingsBtn?.addEventListener('click', () => {
    ipcRenderer.invoke('open-leveling-settings');
  });
}

// Attach event listener to all minimal buttons (header only)
document.querySelectorAll('#minimalBtn').forEach(btn => {
  btn?.addEventListener('click', () => {
    // Header button: only works in normal mode (button is hidden in minimal/ultra)
    // Cycle: normal -> minimal
    if (state.minimalMode === 'normal') {
      state.minimalMode = 'minimal';
      updateViewMode(); // Use optimized update instead of full render
      saveState();
    }
  });
});

// Delegated expand/collapse handler for run history modal sections
const historyModalContentEl = document.getElementById('historyModalContent');
historyModalContentEl?.addEventListener('click', (e) => {
  if (e.target && e.target.closest && e.target.closest('.history-run-item')) return;
  const section = e.target && e.target.closest ? e.target.closest('.history-act-section') : null;
  if (section) section.classList.toggle('expanded');
});

// View run history button handler
const viewHistoryBtn = document.getElementById('viewHistoryBtn');
if (viewHistoryBtn) {
  viewHistoryBtn?.addEventListener('click', async () => {
  const allHistories = await ipcRenderer.invoke('get-all-run-histories');

  const modal = document.getElementById('historyModal');
  const content = document.getElementById('historyModalContent');
  
  if (!allHistories || Object.keys(allHistories).length === 0) {
    content.innerHTML = \`
      <div class="history-empty">
        <div class="history-empty-icon">📊</div>
        <div>No run history recorded yet.</div>
        <div style="margin-top:8px;font-size:12px;opacity:0.7;">Complete some acts to start building your history!</div>
      </div>
    \`;
    modal.classList.add('visible');
    return;
  }
  
  // Build formatted HTML for each act in a grid
  const actNumbers = Object.keys(allHistories).map(Number).sort((a, b) => a - b);
  let html = '<div class="history-acts-grid">';
  
  for (const actNum of actNumbers) {
    const runs = allHistories[actNum] || [];
    if (runs.length === 0) continue;
    
    // Calculate stats
    const times = runs.map(r => r.time);
    const best = Math.min(...times);
    const worst = Math.max(...times);
    const average = Math.round(times.reduce((sum, t) => sum + t, 0) / times.length);
    
    html += \`
      <div class="history-act-section" data-act="\${actNum}">
        <div class="history-act-header">
          <div class="history-act-title">⚡ Act \${actNum}</div>
          <div class="history-expand-icon">▼</div>
        </div>
        <div class="history-stats">
          <div class="history-stat">
            <div class="history-stat-label">🏆 Best</div>
            <div class="history-stat-value best">\${formatTime(best)}</div>
          </div>
          <div class="history-stat">
            <div class="history-stat-label">📊 Avg</div>
            <div class="history-stat-value average">\${formatTime(average)}</div>
          </div>
          <div class="history-stat">
            <div class="history-stat-label">Runs</div>
            <div class="history-stat-value">\${runs.length}</div>
          </div>
          <div class="history-stat">
            <div class="history-stat-label">📉 Worst</div>
            <div class="history-stat-value">\${formatTime(worst)}</div>
          </div>
        </div>
        <div class="history-runs-container">
          <div class="history-runs-header">Recent Runs</div>
    \`;
    
    // Show last 10 runs
    const recent = runs.slice(-10).reverse();
    recent.forEach((run) => {
      const date = new Date(run.timestamp).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
      const timeStr = formatTime(run.time);
      const isBest = run.time === best;
      const bestClass = isBest ? ' is-best' : '';
      const bestIcon = isBest ? ' 🏆' : '';
      
      html += \`
        <div class="history-run-item\${bestClass}">
          <span class="history-run-time">\${timeStr}\${bestIcon}</span>
          <span class="history-run-date">\${date}</span>
        </div>
      \`;
    });
    
    html += '</div></div>';
  }
  
  html += '</div>';
  content.innerHTML = html;
  
  modal.classList.add('visible');
  });
}

// Close history modal
const closeHistoryModal = document.getElementById('closeHistoryModal');
if (closeHistoryModal) {
  closeHistoryModal?.addEventListener('click', () => {
    const modal = document.getElementById('historyModal');
    modal.classList.remove('visible');
  });
}

// Close modal when clicking overlay
const historyModal = document.getElementById('historyModal');
if (historyModal) {
  historyModal?.addEventListener('click', (e) => {
    if (e.target.id === 'historyModal') {
      e.target.classList.remove('visible');
    }
  });
}
// Reset run history button handler
const resetHistoryBtn = document.getElementById('resetHistoryBtn');
if (resetHistoryBtn) {
  resetHistoryBtn?.addEventListener('click', async () => {
    const confirmed = confirm('⚠️ WARNING: This will delete ALL run history for ALL acts!\\n\\nAre you sure you want to continue?');
    if (!confirmed) return;
    
    const result = await ipcRenderer.invoke('clear-all-run-history');

    if (result) {
      alert('✅ All run history has been cleared successfully!');
      // Rebuild tooltip to reflect cleared history
      const acts = state.levelingData.acts;
      const currentAct = acts[state.currentActIndex];
      if (currentAct) {
        buildTimerTooltip(currentAct);
      }
    } else {
      alert('❌ Failed to clear run history.');
    }
  });
}

// Reset progress button handler
const resetProgressBtn = document.getElementById('resetProgressBtn');
if (resetProgressBtn) {
  resetProgressBtn?.addEventListener('click', async () => {
  const confirmed = confirm('⚠️ WARNING: This will reset ALL act progress, completed steps, and timers!\\n\\nAre you sure you want to continue?');
  if (!confirmed) return;
  
  // Use pauseTimer to properly stop the timer
  pauseTimer();
  
  const result = await ipcRenderer.invoke('reset-leveling-progress');

  if (result) {
    // Reload all data from backend to get the fresh reset state
    const freshData = await ipcRenderer.invoke('get-leveling-data');

    
    // Reset frontend state with fresh backend data
    state.completedSteps.clear();
    if (freshData.progress && Array.isArray(freshData.progress)) {
      state.completedSteps = new Set(freshData.progress);
    }
    
    state.currentActIndex = freshData.currentActIndex || 0;
    state.actTimers = freshData.actTimers || {};
    partialActTimes.clear();
    
    // Reset timer state
    state.timer.isRunning = false;
    state.timer.startTime = 0;
    state.timer.elapsed = 0;
    state.timer.currentAct = state.currentActIndex + 1;
    
    // Reset character info
    state.characterName = freshData.characterName || null;
    state.characterClass = freshData.characterClass || null;
    state.characterLevel = freshData.characterLevel || null;
    
    // If we have a POB build, auto-set class from it
    if (state.pobBuild && state.pobBuild.className && !state.characterClass) {
      state.characterClass = state.pobBuild.className;
      console.log('[Reset] Auto-set character class from POB:', state.characterClass);
      // Save the auto-detected class
      ipcRenderer.invoke('set-character-info', {
        name: state.characterName,
        class: state.characterClass,
        level: state.characterLevel
      });
    }
    
    // Update character display
    updateCharacterDisplay();
    
    // Force re-render with the reset state
    render();
    
    // Rebuild tooltip to reflect reset state
    if (state.levelingData) {
      const acts = state.levelingData.acts;
      const currentAct = acts[state.currentActIndex];
      if (currentAct) {
        await buildTimerTooltip(currentAct);
      }
    }
    
    alert('✅ All progress has been reset!');
  } else {
    alert('❌ Failed to reset progress.');
  }
  });
}

// PoB Import handler
const importPobBtn = document.getElementById('importPobBtn');
if (importPobBtn) {
  importPobBtn?.addEventListener('click', async () => {
  const input = document.getElementById('pobCodeInput');
  const status = document.getElementById('pobStatus');
  const buildInfo = document.getElementById('pobBuildInfo');
  const code = input.value.trim();
  
  if (!code) {
    status.textContent = '⚠️ Please paste a PoB code or URL';
    status.style.color = 'rgba(255,193,7,0.8)';
    status.style.display = 'block';
    return;
  }
  
  status.textContent = '⏳ Importing build...';
  status.style.color = 'rgba(74,158,255,0.8)';
  status.style.display = 'block';
  buildInfo.style.display = 'none';
  
  const result = await ipcRenderer.invoke('import-pob-code', code);

  
  if (result.success) {
    status.textContent = '✅ Build imported successfully!';
    status.style.color = 'rgba(74,222,128,0.8)';
    
    // Safely display build info with escaped HTML
    const className = escapeHtml(result.build.className);
    const ascendancyName = result.build.ascendancyName ? escapeHtml(result.build.ascendancyName) : '';
    const level = parseInt(result.build.level, 10) || 0;
    const totalNodes = parseInt(result.build.totalNodes, 10) || 0;
    const gemsFound = parseInt(result.build.gemsFound, 10) || 0;
    
    buildInfo.innerHTML = \`
      <strong>\${className}</strong> \${ascendancyName ? '(' + ascendancyName + ')' : ''}<br>
      Level \${level} | \${totalNodes} passive nodes | \${gemsFound} gems
    \`;
    buildInfo.style.display = 'block';
    
    // Clear input
    input.value = '';
    
    // Reload PoB build data and update UI
    setTimeout(() => {
      status.style.display = 'none';
    }, 3000);
  } else {
    status.textContent = '❌ Import failed: ' + (result.error || 'Unknown error');
    status.style.color = 'rgba(255,82,82,0.8)';
  }
  });
}

// Build notifications already carry the guide summary. Re-reading the whole
// build here would send the import, equipment and tree through IPC twice.
let guideBuildVersion = 0;
function setGuideBuild(build) {
  guideBuildVersion++;
  state.pobBuild = build;
  if (build?.className && !state.characterClass) {
    state.characterClass = build.className;
    ipcRenderer.invoke('set-character-info', {
      name: state.characterName, class: state.characterClass, level: state.characterLevel
    });
  }
  updateCharacterDisplay();
  render();
}

ipcRenderer.on('pob-build-imported', (_, build) => setGuideBuild(build));
ipcRenderer.on('pob-build-updated', (_, build) => setGuideBuild(build));
ipcRenderer.on('pob-build-removed', () => setGuideBuild(null));

// Listen for character level-up events
ipcRenderer.on('character-level-up', (event, data) => {

  console.log('Character level up:', data);
  
  // Update state with new character info (handle reset with null values)
  if (data.name !== undefined) state.characterName = data.name;
  if (data.class !== undefined) state.characterClass = data.class;
  if (data.level !== undefined) state.characterLevel = data.level;
  
  // Trigger UI update
  updateCharacterDisplay();

  // If main process uses this event to signal a full progress reset
  // it sends { name: null, class: null, level: null }. Treat that as a reset signal
  const isResetSignal = data && data.name === null && data.class === null && (data.level === null || data.level === undefined);
  if (isResetSignal) {
    console.log('[Reset] Received reset signal from main. Clearing local state and UI.');

    // Clear completed steps and act timers
    state.completedSteps.clear();
    collectedRewards = new Set();
    clearPassiveGain();
    state.actTimers = {};
    partialActTimes.clear();

    // Reset to Act 1
    state.currentActIndex = 0;

    // Stop and reset timer cleanly
    pauseTimer();
    state.timer.isRunning = false;
    state.timer.startTime = 0;
    state.timer.elapsed = 0;
    state.timer.currentAct = 1;
    updateTimerDisplay();

    render();
  }
});

// Timer functions
function updateTimerDisplay() {
  const elapsed = syncTimerElapsed();
  if (timerAnchor) {
    if (state.timer.currentAct !== timerHistoryAct) buildTimerTooltip(state.levelingData?.acts[state.currentActIndex]);
    else paintTimerTooltip();
  }
  const totalSeconds = Math.floor(elapsed / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  const timeStr = minutes.toString().padStart(2, '0') + ':' + seconds.toString().padStart(2, '0');
  
  // Show the currently selected act if timer isn't running, otherwise show timer's tracked act
  const displayActNum = state.timer.isRunning ? state.timer.currentAct : (state.currentActIndex + 1);
  const displayText = 'Act ' + displayActNum + ' ' + timeStr;
  
  // Update main timer display text only (not the entire element to preserve tooltip)
  const mainDisplayText = document.getElementById('timerText');
  if (mainDisplayText && mainDisplayText.textContent !== displayText) {
    mainDisplayText.textContent = displayText;
  }
  
  // Update drag handle timer display (minimal/ultra modes)
  const dragDisplay = document.getElementById('dragHandleTimer');
  if (dragDisplay && dragDisplay.textContent !== displayText) {
    dragDisplay.textContent = displayText;
  }
}

function updateCharacterDisplay() {

  if (isDocumentHidden()) {
    pendingCharacterUpdate = true;
    return;
  }
  pendingCharacterUpdate = false;
  // Format: "Name (Class) Lv.XX" or just level if no name
  let displayText = '';
  
  // Also update weapon base display when character info changes (includes startup)
  updateWeaponBaseDisplay(state.currentZoneId || '', state.currentZoneName || '');
  
  if (state.characterName && state.characterClass && state.characterLevel !== null) {
    displayText = state.characterName + ' (' + state.characterClass + ') Lv.' + state.characterLevel;
  } else if (state.characterLevel !== null) {
    displayText = 'Level ' + state.characterLevel;
  }
  
  // Determine level color based on zone recommendation
  let levelColor = 'rgba(255, 255, 255, 0.8)'; // Default white
  let tooltipText = '';
  
  if (state.characterLevel !== null && state.currentZoneId) {
    const recommendedLevel = POE2_ZONE_LEVELS[state.currentZoneId.toLowerCase()];
    if (recommendedLevel !== undefined) {
      if (state.characterLevel < recommendedLevel) {
        levelColor = '#FF5252'; // Red if below recommended
        const diff = Math.ceil(recommendedLevel - state.characterLevel);
        tooltipText = 'Below recommended level ' + recommendedLevel + ' (-' + diff + ')';
      } else {
        levelColor = '#4ADE80'; // Green if at or above recommended
        const diff = Math.floor(state.characterLevel - recommendedLevel);
        if (diff > 0) {
          tooltipText = 'Above recommended level ' + recommendedLevel + ' (+' + diff + ')';
        } else {
          tooltipText = 'At recommended level ' + recommendedLevel;
        }
      }
      
      if (state.currentZoneName) {
        tooltipText += ' for ' + state.currentZoneName;
      }
    }
  }
  
  // Update all character display elements
  const normalDisplay = document.getElementById('characterInfo');
  const minimalDisplay = document.getElementById('minimalCharacterInfo');
  
  if (normalDisplay) {
    normalDisplay.textContent = displayText;
    normalDisplay.style.display = displayText ? 'block' : 'none';
    normalDisplay.style.color = levelColor;
    normalDisplay.title = tooltipText;
  }
  if (minimalDisplay) {
    minimalDisplay.textContent = displayText;
    minimalDisplay.style.display = displayText ? 'block' : 'none';
    minimalDisplay.style.color = levelColor;
    minimalDisplay.title = tooltipText;
  }
}

function positionWeaponBaseTooltip(event) {
  const tooltipEl = document.getElementById('weaponBaseTooltip');
  if (!tooltipEl) return;
  const windowWidth = window.innerWidth;
  const windowHeight = window.innerHeight;
  const tooltipRect = tooltipEl.getBoundingClientRect();

  // Center horizontally
  const left = (windowWidth - tooltipRect.width) / 2;

  // Position vertically near the hovered element
  let top = event.pageY + 20; // 20px below cursor

  // If tooltip would go off-screen at bottom, position it above cursor
  if (top + tooltipRect.height > windowHeight) {
    top = event.pageY - tooltipRect.height - 10;
  }

  tooltipEl.style.left = left + 'px';
  tooltipEl.style.top = top + 'px';
}

function showWeaponBaseTooltip(event) {
  const tooltipEl = document.getElementById('weaponBaseTooltip');
  if (!tooltipEl || !weaponBaseTooltipHtml) return;
  tooltipEl.innerHTML = weaponBaseTooltipHtml;
  tooltipEl.style.display = 'block';
  positionWeaponBaseTooltip(event);
}

function hideWeaponBaseTooltip() {
  const tooltipEl = document.getElementById('weaponBaseTooltip');
  if (tooltipEl) tooltipEl.style.display = 'none';
}

const weaponBaseInfoStaticEl = document.getElementById('weaponBaseInfo');
const weaponBaseInfoNormalStaticEl = document.getElementById('weaponBaseInfoNormal');
weaponBaseInfoStaticEl?.addEventListener('mouseenter', showWeaponBaseTooltip);
weaponBaseInfoStaticEl?.addEventListener('mouseleave', hideWeaponBaseTooltip);
weaponBaseInfoNormalStaticEl?.addEventListener('mouseenter', showWeaponBaseTooltip);
weaponBaseInfoNormalStaticEl?.addEventListener('mouseleave', hideWeaponBaseTooltip);

function updateWeaponBaseDisplay(zoneId, zoneName) {

  if (isDocumentHidden()) {
    pendingCharacterUpdate = true;
    return;
  }
  const weaponBaseInfoEl = document.getElementById('weaponBaseInfo');
  const weaponBaseInfoNormalEl = document.getElementById('weaponBaseInfoNormal');
  if (!weaponBaseInfoEl || !weaponBaseInfoNormalEl) {
    console.log('[Weapon Base Display] Element not found');
    return;
  }

  console.log('[Weapon Base Display] Zone:', zoneId, zoneName, 'overlayVersion:', overlayVersion);

  // Only show for PoE2
  if (overlayVersion !== 'poe2') {
    console.log('[Weapon Base Display] Not PoE2, hiding');
    weaponBaseTooltipHtml = '';
    hideWeaponBaseTooltip();
    weaponBaseInfoEl.style.display = 'none';
    weaponBaseInfoNormalEl.style.display = 'none';
    return;
  }

  // Check if current zone is a town (zones with "_town" in ID or specific town names)
  const isTown = zoneId.toLowerCase().includes('_town') || /town|encampment|caravan|hideout/i.test(zoneName);
  console.log('[Weapon Base Display] Is town?', isTown, '| zoneId:', zoneId, '| zoneName:', zoneName);
  
  if (!isTown) {
    console.log('[Weapon Base Display] NOT a town, hiding weapon base display');
    weaponBaseTooltipHtml = '';
    hideWeaponBaseTooltip();
    weaponBaseInfoEl.style.display = 'none';
    weaponBaseInfoNormalEl.style.display = 'none';
    return;
  }

  console.log('[Weapon Base Display] Has pobBuild?', !!state.pobBuild);
  console.log('[Weapon Base Display] Has weaponBaseProgression?', !!state.pobBuild?.weaponBaseProgression);
  if (state.pobBuild?.weaponBaseProgression) {
    console.log('[Weapon Base Display] Progression:', state.pobBuild.weaponBaseProgression);
  }

  // Check if we have a PoB build with weapon base progression
  if (!state.pobBuild || !state.pobBuild.weaponBaseProgression) {
    weaponBaseTooltipHtml = '';
    hideWeaponBaseTooltip();
    weaponBaseInfoEl.style.display = 'none';
    weaponBaseInfoNormalEl.style.display = 'none';
    return;
  }

  console.log('[Weapon Base Display] Character level:', state.characterLevel);

  // Check if we have character level
  if (state.characterLevel === null || state.characterLevel === undefined) {
    weaponBaseTooltipHtml = '';
    hideWeaponBaseTooltip();
    weaponBaseInfoEl.style.display = 'none';
    weaponBaseInfoNormalEl.style.display = 'none';
    return;
  }

  const progression = state.pobBuild.weaponBaseProgression;
  
  // Find highest available base(s) for current level
  let currentBases = [];
  let nextBase = null;
  let highestUsableLevel = 0;

  for (let i = 0; i < progression.bases.length; i++) {
    const base = progression.bases[i];
    
    if (base.requiredLevel <= state.characterLevel) {
      // Track highest usable level
      if (base.requiredLevel > highestUsableLevel) {
        highestUsableLevel = base.requiredLevel;
        currentBases = [base];
      } else if (base.requiredLevel === highestUsableLevel) {
        // Multiple bases at same highest level
        currentBases.push(base);
      }
    } else if (!nextBase) {
      // This is the next upgrade (first base above current level)
      nextBase = base;
    }
  }

  if (currentBases.length === 0) {
    weaponBaseTooltipHtml = '';
    hideWeaponBaseTooltip();
    weaponBaseInfoEl.style.display = 'none';
    weaponBaseInfoNormalEl.style.display = 'none';
    return;
  }

  // Build display text
  const currentBase = currentBases[0];
  let displayText = '⚔️ Highest base: ' + currentBase.name + ' (Lv.' + currentBase.requiredLevel + ')';
  if (nextBase) {
    displayText += ', next Lv.' + nextBase.requiredLevel;
  }

  // Build tooltip HTML with color highlighting
  let tooltipHTML = '<div style="color:#fec076;font-weight:600;margin-bottom:8px;">Weapon Type: ' + progression.weaponType + '</div>';
  tooltipHTML += '<div style="color:#aaa;font-size:10px;margin-bottom:6px;">All Available Bases:</div>';
  
  progression.bases.forEach(function(base) {
    const isUsable = base.requiredLevel <= state.characterLevel;
    const isHighest = base.requiredLevel === highestUsableLevel;
    
    if (isUsable && isHighest) {
      tooltipHTML += '<div class="weapon-base-current">► ' + base.name + ' (Lv.' + base.requiredLevel + ') - CURRENT</div>';
    } else if (isUsable) {
      tooltipHTML += '<div>  ' + base.name + ' (Lv.' + base.requiredLevel + ')</div>';
    } else {
      tooltipHTML += '<div class="weapon-base-locked">  ' + base.name + ' (Lv.' + base.requiredLevel + ') - locked</div>';
    }
  });

  // Update tooltip HTML consumed by the managed hover listeners
  weaponBaseTooltipHtml = tooltipHTML;

  weaponBaseInfoEl.textContent = displayText;
  weaponBaseInfoEl.style.display = 'block';
  
  weaponBaseInfoNormalEl.textContent = displayText;
  weaponBaseInfoNormalEl.style.display = 'block';
}

let lastUltraHeight = 0;
function syncUltraHeaderHeight() {
  if (isDocumentHidden()) return;
  
  // Electron 28 reports this rectangle in unzoomed CSS pixels. The main
  // process compares it with cursor coordinates in window pixels.
  const height = state.minimalMode === 'ultra'
    ? Math.round(ultraHeader.getBoundingClientRect().bottom * state.zoom / 100)
    : 0;
  if (height !== lastUltraHeight) {
    lastUltraHeight = height;
    ipcRenderer.send('ultra-mode-change', height);
  }
}


function startTimer() {
  if (!state.timer.isRunning) {
    state.timer.isRunning = true;
    state.timer.startTime = Date.now() - state.timer.elapsed;
    const mainBtn = document.getElementById('timerStartPause');
    const dragBtn = document.getElementById('dragTimerStartPause');
    if (mainBtn) {
      mainBtn.textContent = 'Pause';
      mainBtn.classList.add('active');
    }
    if (dragBtn) {
      dragBtn.textContent = 'Pause';
      dragBtn.classList.add('active');
    }
    
    updateTimerDisplay();
    scheduleTimerTick();
  } else {
    pauseTimer();
  }
}

function pauseTimer() {
  stopTimerTick();
  if (state.timer.isRunning) {
    syncTimerElapsed();
    state.timer.isRunning = false;
    const mainBtn = document.getElementById('timerStartPause');
    const dragBtn = document.getElementById('dragTimerStartPause');
    if (mainBtn) {
      mainBtn.textContent = 'Start';
      mainBtn.classList.remove('active');
    }
    if (dragBtn) {
      dragBtn.textContent = 'Start';
      dragBtn.classList.remove('active');
    }
    updateTimerDisplay();
  }
}

function resetTimer() {
  pauseTimer();
  state.timer.elapsed = 0;
  state.timer.startTime = 0;
  updateTimerDisplay();
}

const timerStartPause = document.getElementById('timerStartPause');
const timerReset = document.getElementById('timerReset');
timerStartPause?.addEventListener('click', startTimer);
timerReset?.addEventListener('click', resetTimer);

// Drag-handle timer buttons (same functionality as footer timer buttons)
const dragTimerStartPause = document.getElementById('dragTimerStartPause');
const dragTimerReset = document.getElementById('dragTimerReset');
dragTimerStartPause?.addEventListener('click', startTimer);
dragTimerReset?.addEventListener('click', resetTimer);

// Prev/Next button handlers
function handlePrevBtn() {
  if (!state.levelingData) return;
  const act = state.levelingData.acts[state.currentActIndex];
  if (!act) return;
  const allSteps = visibleActSteps(act);
  
  const grouped = groupStepsByZone(allSteps);
  
  // Find the LAST fully completed zone
  let lastCompletedZone = null;
  for (let i = grouped.length - 1; i >= 0; i--) {
    if (grouped[i].allChecked) {
      lastCompletedZone = grouped[i];
      break;
    }
  }
  
  if (lastCompletedZone) {
    // Auto-uncheck all steps in that zone
    lastCompletedZone.steps.forEach(step => {
      state.completedSteps.delete(step.id);
    });
    console.log('[PREV] Auto-unchecked last completed zone: ' + lastCompletedZone.zone);
    ipcRenderer.invoke('save-leveling-progress', Array.from(state.completedSteps));
    render();
  } else {
    // No completed zones in current act - try to jump to previous act
    if (state.currentActIndex > 0) {
      console.log('[PREV] No completed zones, jumping to previous act');
      selectGuideAct(state.currentActIndex - 1);
      saveState();
      render();
    } else {
      console.log('[PREV] Already at first act, no completed zones to show');
    }
  }
}

function handleNextBtn() {
  if (!state.levelingData) return;
  
  const act = state.levelingData.acts[state.currentActIndex];
  if (!act) return;
  const allSteps = visibleActSteps(act);
  
  const grouped = groupStepsByZone(allSteps);
  
  // Find the FIRST incomplete zone
  let firstIncompleteZone = null;
  for (let i = 0; i < grouped.length; i++) {
    if (!grouped[i].allChecked) {
      firstIncompleteZone = grouped[i];
      break;
    }
  }
  
  if (firstIncompleteZone) {
    // Auto-check all steps in that zone
    firstIncompleteZone.steps.forEach(step => {
      state.completedSteps.add(step.id);
    });
    console.log('[NEXT] Auto-checked first incomplete zone: ' + firstIncompleteZone.zone);
    ipcRenderer.invoke('save-leveling-progress', Array.from(state.completedSteps));
    // After updating progress, check if the act is now complete and advance if so
    scheduleActCompletionCheck(50, true);
  } else {
    console.log('[NEXT] All zones completed');
    // Nothing left to check in this act; trigger act completion handler to auto-advance
    scheduleActCompletionCheck(50, true);
  }
}

const prevBtn = document.getElementById('prevBtn');
const nextBtn = document.getElementById('nextBtn');
prevBtn?.addEventListener('click', handlePrevBtn);
nextBtn?.addEventListener('click', handleNextBtn);

ipcRenderer.on('leveling-layout-mode', (event, mode) => {

  state.mode = mode;
  render();
});

// Listen for zone entry events from Client.txt watcher
function zonesMatch(left, right) {
  return !!left && !!right && left.toLowerCase() === right.toLowerCase();
}

let trackingReady = false;
let tracking = { phase: 'locating', zone: null };
const pendingTracking = [];
const statusButton = document.getElementById('zoneStatus');
const syncButton = document.getElementById('syncZone');
const syncPanel = document.getElementById('zoneSyncPanel');
const rewardSteps = new Map();
const rewardBox = document.getElementById('zoneRewards');
const grantBox = document.getElementById('passiveGain');
let collectedRewards = new Set();
let rewardMarkup = '';
let grantTimeout;
function clearPassiveGain() {
  clearTimeout(grantTimeout);
  grantBox.hidden = true;
  grantBox.textContent = '';
}

// A book can be kept and used later in another area. A grant is a receipt
// for points only. Never choose a quest or change the route on this signal.
ipcRenderer.on('passive-points-received', (_, points) => {
  if (!trackingReady || !state.autoDetectZones) return;
  clearPassiveGain();
  grantBox.textContent = 'Received ' + points + (points === 1 ? ' passive skill point' : ' passive skill points');
  grantBox.hidden = false;
  grantTimeout = setTimeout(clearPassiveGain, 10000);
});

rewardBox.addEventListener('change', async (event) => {
  const input = event.target;
  const id = input.dataset.reward;
  if (!id) return;
  const run = collectedRewards;
  const checked = input.checked;
  input.disabled = true;
  const saved = await ipcRenderer.invoke('set-leveling-reward', id, checked).catch(() => false);
  if (run !== collectedRewards) return;
  if (!saved) {
    input.disabled = false;
    input.checked = !checked;
    input.title = 'Could not save this reward. Try again.';
    return;
  }
  if (checked) run.add(id);
  else run.delete(id);
  renderTracking();
});

// Leaving an area can advance the guide without the player using a book.
// Field rewards therefore follow the actual area, even on a return visit.
// For repeated town visits only show the hand-ins on the current visit.
function renderZoneRewards(detected, steps, position) {
  const expected = steps[position];
  const outside = state.autoDetectZones && tracking.phase === 'outside';
  const id = detected?.zoneId || (!outside && expected?.zoneId);
  const inArea = id && rewardSteps.get(id.toLowerCase());
  let rewards = inArea || [];
  if (rewards.some(s => s.zoneReward.visitOnly)) {
    const visit = new Set();
    for (let i = position; i >= 0 && i < steps.length && zonesMatch(id, steps[i].zoneId); i++) {
      if (!state.completedSteps.has(steps[i].id)) visit.add(steps[i].id);
    }
    rewards = rewards.filter(s => !s.zoneReward.visitOnly || visit.has(s.id));
  }
  if (!rewards.length) {
    rewardBox.hidden = true;
    rewardBox.replaceChildren();
    return;
  }

  const label = r => r.passives ? '+' + r.passives + (r.passives === 1 ? ' passive' : ' passives') : r.label;
  const place = detected ? detected.zoneName : 'Guide · ' + expected.zone;
  const html = rewards.map(step => {
    const r = step.zoneReward;
    const done = collectedRewards.has(r.id);
    const icon = r.passives
      ? '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" aria-hidden="true"><path d="M8 4Q5 2 1 3v10q4-1 7 1 3-2 7-1V3q-4-1-7 1v10"/></svg>'
      : '<span aria-hidden="true">◆</span>';
    const control = r.id ? '<label class="reward-confirm" title="Mark this reward after gaining the points. This does not change route progress.">' +
      '<input type="checkbox" data-reward="' + escapeHtml(r.id) + '" aria-label="Collected · ' + escapeHtml(r.hint) +
      '"' + (done ? ' checked' : '') + '>Collected</label>' : '';
    return '<div class="reward-row' + (done ? ' collected' : '') + '"><div class="reward-title">' +
      '<span class="reward-bonus">' + icon + escapeHtml(label(r)) + '</span>' +
      '<span class="reward-place">' + escapeHtml(place) + '</span>' + control + '</div>' +
      (done && rewards.length === 1 ? '' : '<div class="reward-hint">' + escapeHtml(r.hint) + '</div>') + '</div>';
  }).join('');
  // Keep keyboard focus on the existing control during unrelated updates.
  if (rewardBox.hidden || rewardMarkup !== html) {
    rewardMarkup = html;
    rewardBox.innerHTML = html;
  }
  rewardBox.hidden = false;
}

// Offer the first uncompleted visit in the detected act. For an old save
// already past the start, offer a reversible new run instead of skipping.
function zoneSyncTarget() {
  const zone = tracking.zone;
  if (!state.levelingData || !zone || tracking.phase !== 'tracking' || !state.autoDetectZones) return;
  // Some routes return to an earlier act's town. Keep the current visit
  // when the guide already points there, even if that older act is unfinished.
  const current = state.levelingData.acts[state.currentActIndex];
  if (current && current.actNumber !== zone.actNumber) {
    const expected = visibleActSteps(current).find(s => !state.completedSteps.has(s.id));
    if (zonesMatch(expected?.zoneId, zone.zoneId)) return;
  }
  const index = state.levelingData.acts.findIndex(a => a.actNumber === zone.actNumber);
  if (index < 0) return;
  const act = state.levelingData.acts[index];
  const pending = visibleActSteps(act).filter(s => !state.completedSteps.has(s.id));
  if (act.steps.some(s => zonesMatch(s.zoneId, pending[0]?.zoneId) && zonesMatch(s.sideZoneId, zone.zoneId))) return;
  const pos = pending.findIndex(s => zonesMatch(s.zoneId, zone.zoneId));
  if (index === 0 && pos < 0 && state.completedSteps.size &&
      (zonesMatch(act.steps[0]?.zoneId, zone.zoneId) ||
        (!pending.length && state.currentActIndex > 0 && act.steps.some(s => zonesMatch(s.zoneId, zone.zoneId))))) {
    return { newRun: true };
  }
  if (pos < 0 || (pos === 0 && index === state.currentActIndex)) return;
  return { index, before: pending.slice(0, pos), target: pending[pos] };
}

function renderTracking() {
  const zone = tracking.zone;
  const messages = {
    locating: 'Looking for Client.txt...',
    reading: 'Reading Client.txt...',
    waiting: 'Connected · Waiting for zone',
    missing: 'Log not found · Set up tracking',
    unreadable: 'Cannot read log · Check path',
    outside: 'Connected · No guide zone',
  };
  const enabled = state.autoDetectZones;
  if (!enabled) clearPassiveGain();
  const known = enabled && zone && tracking.phase === 'tracking';
  statusButton.textContent = !enabled ? 'Zone tracking off · Settings' : known
    ? 'Detected · ' + zone.zoneName
    : messages[tracking.phase] || 'Waiting for zone';
  statusButton.title = (known ? 'Act ' + zone.actNumber + ' · ' + zone.zoneName : statusButton.textContent) +
    ' · Open log settings';
  statusButton.dataset.tone = known ? 'ok' : enabled && ['missing','unreadable'].includes(tracking.phase) ? 'warn' : '';
  const current = state.levelingData?.acts[state.currentActIndex];
  const steps = current ? visibleActSteps(current) : [];
  const position = steps.findIndex(s => !state.completedSteps.has(s.id));
  const expected = steps[position];
  renderZoneRewards(known ? zone : null, steps, position);
  document.getElementById('headerSubtitle').hidden = !!known && zonesMatch(expected?.zoneId, zone.zoneId);
  const sync = zoneSyncTarget();
  syncButton.hidden = !sync;
  syncButton.textContent = sync?.newRun ? 'New run' : 'Sync guide';
  syncPanel.hidden = true;
}

statusButton.addEventListener('click', () => ipcRenderer.invoke('open-leveling-settings', 'integration'));
syncButton.addEventListener('click', () => {
  const sync = zoneSyncTarget();
  if (!sync) return;
  const n = sync.before?.length;
  document.getElementById('zoneSyncText').textContent = sync.newRun
    ? 'Start at Act 1? Your current run becomes the only backup. Restore it in Settings > Advanced.'
    : 'Go to ' + sync.target.zone + ' in Act ' + state.levelingData.acts[sync.index].actNumber +
      (n ? ' and mark ' + n + ' earlier ' + (n === 1 ? 'step' : 'steps') + ' in this act complete?' : '?');
  document.getElementById('confirmZoneSync').textContent = sync.newRun ? 'Start new run' : 'Sync guide';
  syncPanel.dataset.action = sync.newRun ? 'new' : 'sync';
  syncPanel.hidden = false;
  syncButton.hidden = true;
});
document.getElementById('cancelZoneSync').addEventListener('click', renderTracking);
document.getElementById('confirmZoneSync').addEventListener('click', () => {
  const sync = zoneSyncTarget();
  if (!sync || syncPanel.hidden) return;
  if (syncPanel.dataset.action === 'new') {
    if (sync.newRun) ipcRenderer.invoke('switch-leveling-run', 'new').then(started => {
      if (!started) renderTracking();
    });
    syncPanel.hidden = true;
    return;
  }
  if (sync.newRun) return;
  for (const step of sync.before) state.completedSteps.add(step.id);
  ipcRenderer.invoke('save-leveling-progress', Array.from(state.completedSteps));
  if (state.currentActIndex !== sync.index) {
    selectGuideAct(sync.index);
    saveState();
  }
  render();
});

ipcRenderer.on('leveling-run-switched', (_, run) => {
  clearTimeout(actCompletionTimeout);
  pauseTimer();
  state.completedSteps = new Set(run.progress);
  collectedRewards = new Set(run.collectedRewards);
  clearPassiveGain();
  state.currentActIndex = run.currentActIndex;
  state.actTimers = run.actTimers;
  partialActTimes.clear();
  hideTimerTooltip();
  state.timer = { isRunning: false, startTime: 0, elapsed: 0, currentAct: run.currentActIndex + 1 };
  state.characterName = run.characterName ?? null;
  state.characterLevel = run.characterLevel ?? null;
  state.characterClass = run.characterClass ?? state.pobBuild?.className ?? null;
  updateTimerDisplay();
  updateCharacterDisplay();
  render();
});

ipcRenderer.on('client-tracking', (_, status) => receiveTracking(status, false));
ipcRenderer.on('zone-entered', (_, zone) => receiveTracking({ phase: 'tracking', zone }, true));
function receiveTracking(status, live) {
  if (!trackingReady) {
    pendingTracking.push({ status, live });
    return;
  }
  tracking = status;
  const zoneId = status.zone?.zoneId ?? null;
  const zoneName = status.zone?.zoneName ?? null;

  const previous = state.lastDetectedZoneId;
  state.lastDetectedZoneId = zoneId;
  state.currentZoneId = zoneId;
  state.currentZoneName = zoneName;
  renderTracking();
  updateCharacterDisplay();

  if (!live || !state.levelingData || !state.autoDetectZones || zonesMatch(previous, zoneId)) return;
  const acts = state.levelingData.acts;
  const act = acts[state.currentActIndex];
  if (!act) return;

  const steps = visibleActSteps(act);
  const first = steps.findIndex(s => !state.completedSteps.has(s.id));
  if (first === -1) {
    const nextAct = acts[state.currentActIndex + 1];
    if (zonesMatch(nextAct?.steps[0]?.zoneId, zoneId)) checkActCompletionAndAdvance();
    return;
  }

  // Match only this visit to the zone. Towns and several waypoints recur in the route.
  const source = steps[first].zoneId;
  let end = first;
  while (end < steps.length && zonesMatch(steps[end].zoneId, source)) end++;
  const visit = steps.slice(first, end);
  const exits = visit.filter(s => s.nextZoneId || s.alternativeNextZoneId);

  // A side trip (including any of the three dreams) doesn't finish the hub.
  // Check the full list here so hiding optional tasks doesn't change detection.
  const sideTrip = id => act.steps.some(s => zonesMatch(s.zoneId, source) && zonesMatch(s.sideZoneId, id));
  const enteringSideArea = sideTrip(zoneId);
  if (enteringSideArea || zonesMatch(source, zoneId)) {
    if (enteringSideArea || sideTrip(previous)) render();
    return;
  }

  if (state.autoDetectMode === 'strict' && !zonesMatch(previous, source)) return;
  // Only bypass explicitly marked catch-up visits, and only at the
  // destination immediately after them. Never grant a reward by travelling.
  let after = end;
  while (steps[after]?.catchUp && (steps[after].catchUp === true || collectedRewards.has(steps[after].catchUp))) after++;
  const bypass = after > end && zonesMatch((steps[after] || acts[state.currentActIndex + 1]?.steps[0])?.zoneId, zoneId);
  if (state.autoDetectMode !== 'trust') {
    // Hiding optional visits can remove a whole section of the route.
    // Keep both the actual exit and the next visible destination valid.
    const nextVisible = !state.showOptional && (steps[end] || visibleActSteps(acts[state.currentActIndex + 1] || { steps: [] })[0]);
    if (!exits.some(s => zonesMatch(s.nextZoneId, zoneId) || zonesMatch(s.alternativeNextZoneId, zoneId)) &&
        !bypass && !zonesMatch(nextVisible?.zoneId, zoneId)) return;
  } else if (!exits.length && overlayVersion === 'poe2') {
    // Leaving the Refuge cannot confirm that the final reward was claimed.
    return;
  }

  if (bypass) visit.push(...steps.slice(end, after));
  visit.forEach(step => state.completedSteps.add(step.id));
  ipcRenderer.invoke('save-leveling-progress', Array.from(state.completedSteps));
  checkActCompletionAndAdvance();
}

// Listen for hotkey actions
ipcRenderer.on('hotkey-action', (event, action) => {

  console.log('[Hotkey] Action triggered:', action);
  
  if (action === 'prev') {
    // Find and click the prev button (works in all modes)
    const prevBtn = document.getElementById('prevBtn');
    const minimalPrevBtn = document.getElementById('minimalPrevBtn');
    
    if (prevBtn && prevBtn.offsetParent !== null) {
      prevBtn.click();
    } else if (minimalPrevBtn && minimalPrevBtn.offsetParent !== null) {
      minimalPrevBtn.click();
    }
  } else if (action === 'next') {
    // Find and click the next button (works in all modes)
    const nextBtn = document.getElementById('nextBtn');
    const minimalNextBtn = document.getElementById('minimalNextBtn');
    
    if (nextBtn && nextBtn.offsetParent !== null) {
      nextBtn.click();
    } else if (minimalNextBtn && minimalNextBtn.offsetParent !== null) {
      minimalNextBtn.click();
    }
  } else if (action === 'autoGemRegex') {
    // Find the next unchecked step (or future step) with gems and build a regex
    const regex = buildAutoGemRegex();
    if (regex) {
      console.log('[Auto Gem Regex] Sending regex to main process:', regex);
      ipcRenderer.send('auto-gem-regex-result', regex);
    } else {
      console.log('[Auto Gem Regex] No gems found for regex');
    }
  }
});

// --- Update badge wiring (mirrors main overlay) ---
try {
  const updateBadgeBtn = document.getElementById('updateBadge');
  let startupUpdateCheckTriggered = false;

  let updateReady = false;
  function showUpdateBadge(info) {
    if (!updateBadgeBtn) return;
    updateBadgeBtn.style.display = 'inline-flex';
    const version = info?.version ? 'v' + String(info.version).replace(/^v/i, '') : 'update';
    updateBadgeBtn.title = updateReady ? 'Install ' + version + ' and restart XileHUD' : 'View ' + version + ' on GitHub';
  }

  function hideUpdateBadge() {
    if (!updateBadgeBtn || updateReady) return;
    updateBadgeBtn.style.display = 'none';
    updateBadgeBtn.title = '';
  }

  async function triggerStartupUpdateCheck() {
    if (startupUpdateCheckTriggered) return;
    if (isDocumentHidden()) {
      pendingStartupUpdateCheck = true;
      return;
    }
    pendingStartupUpdateCheck = false;
    startupUpdateCheckTriggered = true;
    try {
      const result = await ipcRenderer.invoke('check-updates');
      if (updateReady) return;

      if (result && typeof result === 'object' && result.available) {
        updateReady = result.downloaded === true;
        showUpdateBadge(result);
      } else {
        hideUpdateBadge();
      }
    } catch {
      hideUpdateBadge();
    }
  }
  triggerStartupUpdateCheckFn = triggerStartupUpdateCheck;

  if (updateBadgeBtn) {
    updateBadgeBtn?.addEventListener('click', () => {
      try {
        ipcRenderer.send(updateReady ? 'settings-install-update-now' : 'open-releases-page');
      } catch (err) {
        console.error('[Leveling] Could not open the update:', err);
      }
    });
  }

  // Listen for auto-update ready notification from electron-updater
  try {
    ipcRenderer.on('auto-update-downloading', (_event, info) => {

      console.log('[Leveling] Auto-update downloading:', info);
      // Show small notification
      const notif = document.createElement('div');
      notif.style.cssText = 'position:fixed;top:10px;right:10px;background:rgba(0,120,215,0.95);color:#fff;padding:8px 12px;border-radius:4px;font-size:12px;z-index:999999;box-shadow:0 2px 8px rgba(0,0,0,0.3);';
      notif.textContent = 'Downloading update: ' + info.message;
      document.body.appendChild(notif);
      setTimeout(() => { try { notif.remove(); } catch {} }, 5000);
    });

    ipcRenderer.on('auto-update-progress', (_event, info) => {

      console.log('[Leveling] Auto-update progress:', info.percent);
      // Update or create progress notification
      let progressNotif = document.getElementById('auto-update-progress-notif');
      if (!progressNotif) {
        progressNotif = document.createElement('div');
        progressNotif.id = 'auto-update-progress-notif';
        progressNotif.style.cssText = 'position:fixed;top:10px;right:10px;background:rgba(0,120,215,0.95);color:#fff;padding:8px 12px;border-radius:4px;font-size:12px;z-index:999999;box-shadow:0 2px 8px rgba(0,0,0,0.3);';
        document.body.appendChild(progressNotif);
      }
      progressNotif.textContent = info.message;
      if (info.percent === 100) {
        setTimeout(() => { try { progressNotif?.remove(); } catch {} }, 3000);
      }
    });

    ipcRenderer.on('auto-update-ready', (_event, info) => {

      console.log('[Leveling] Auto-update ready:', info);
      updateReady = true;
      showUpdateBadge(info);
      // Show persistent notification
      const readyNotif = document.createElement('div');
      readyNotif.style.cssText = 'position:fixed;top:10px;right:10px;background:rgba(16,185,129,0.95);color:#fff;padding:8px 12px;border-radius:4px;font-size:12px;z-index:999999;box-shadow:0 2px 8px rgba(0,0,0,0.3);cursor:pointer;';
      readyNotif.textContent = 'Update ' + info.version + ' ready! Click to install now or it installs on quit.';
      readyNotif.onclick = () => {
        try { ipcRenderer.send('settings-install-update-now'); } catch {}
      };
      document.body.appendChild(readyNotif);
    });
  } catch (err) {
    console.warn('[Leveling] Failed to register auto-update listener:', err);
  }

  // Delay the update check slightly after initial render
  setTimeout(() => { try { triggerStartupUpdateCheck(); } catch {} }, 1200);
} catch (e) {
  console.warn('[Leveling] Update badge wiring failed:', e);
}
</script>
</body>
</html>`;
}
