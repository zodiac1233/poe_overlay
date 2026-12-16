; One-click setup shows SpiderBanner, which mirrors the NSIS progress bar.
; Nsis7z also finds the bar by control ID and restarts it at zero for each
; archive. Keep NSIS's existing window handle, but give its hidden control
; a private ID before extraction. Only NSIS will drive the visible meter.
!ifdef ONE_CLICK
!ifndef BUILD_UNINSTALLER
  ; electron-builder omits these declarations if customCheckAppRunning is
  ; defined. Keep its complete running-app check and existing retry logic.
  !include "getProcessInfo.nsh"
  Var pid
  Var xileBanner

  !macro customCheckAppRunning
    ${IfNot} ${Silent}
      StrCpy $xileBanner 1
    ${EndIf}
    !insertmacro _CHECK_APP_RUNNING
    ${IfNot} ${Silent}
      ; MUI has already attached SpiderBanner to control 1004.
      System::Call 'user32::SetWindowLongW(p $mui.InstFilesPage.ProgressBar, i -12, i 1600)' ; GWL_ID
    ${EndIf}
  !macroend

  !macro customHeader
    Function .onGUIEnd
      ; Release the banner on the UI thread before NSIS unloads plugins.
      ; Destroying it inside the install section flashes the hidden page.
      ${If} $xileBanner == 1
        SpiderBanner::Destroy
      ${EndIf}
    FunctionEnd

    Function XileFinishProgress
      System::Call 'user32::SetWindowLongW(p $mui.InstFilesPage.ProgressBar, i -12, i 1004)'
      ; NSIS uses 30000 as the full scale. Close the banner before launch
      ; bookkeeping can move it back from complete.
      SendMessage $mui.InstFilesPage.ProgressBar 0x0402 30000 0 ; PBM_SETPOS
      ; Let the native progress animation actually reach its endpoint.
      Sleep 200
      HideWindow
    FunctionEnd
  !macroend

  !macro customInstall
    ${IfNot} ${Silent}
      Call XileFinishProgress
    ${EndIf}
  !macroend
!endif
!endif
