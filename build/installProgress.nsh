; One-click setup shows SpiderBanner, which mirrors the NSIS progress bar.
; Nsis7z also finds the bar by control ID and restarts it at zero for each
; archive. Keep NSIS's existing window handle, but give its hidden control
; a private ID before extraction. Only NSIS will drive the visible meter.
!ifdef ONE_CLICK
!ifndef BUILD_UNINSTALLER
  ; electron-builder omits these declarations if customCheckAppRunning is
  ; defined. The installer uses its per-user process check below.
  !include "getProcessInfo.nsh"
  Var pid
  Var xileBanner
  Var xileTray
  Var xilePrevious

  ; Full installs use the existing per-user process check. Only the overlay
  ; and guide count, even if a floating button or a dialog remains on screen.
  !macro xileCheckWindow title
    FindWindow $R5 "" "${title}"
    ${If} $R5 != 0
      System::Call 'user32::IsWindowVisible(p R5) i.R6'
      System::Call 'user32::IsIconic(p R5) i.R7'
      ${If} $R6 != 0
      ${AndIf} $R7 == 0
        StrCpy $xileTray 0
      ${EndIf}
    ${EndIf}
  !macroend

  ; Return as soon as the process exits. Keep a grace period for slow exits.
  !macro waitForXileHUD deadline
    System::Call 'kernel32::GetTickCount() i.r5'
    ${Do}
      !insertmacro FIND_PROCESS "${APP_EXECUTABLE_FILENAME}" $R0
      ${If} $R0 != 0
        ${ExitDo}
      ${EndIf}
      System::Call 'kernel32::GetTickCount() i.r6'
      IntOp $6 $6 - $5
      ${If} $6 >= ${deadline}
        ${ExitDo}
      ${EndIf}
      Sleep 100
    ${Loop}
  !macroend

  !macro customCheckAppRunning
    ReadRegStr $xilePrevious SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "DisplayVersion"
    ${If} ${isUpdated}
      ReadEnvStr $xileTray XILEHUD_UPDATE_TRAY
    ${EndIf}
    ClearErrors
    ${IfNot} ${Silent}
      StrCpy $xileBanner 1
    ${EndIf}
    ; Opt in for paired releases across manual installs and electron-updater
    ; (both Install Now and silent install on quit). Use /FULL for repairs.
    !if "$%XILEHUD_FAST_SETUP%" == "1"
      ${If} ${FileExists} "$appExe"
        ${GetParameters} $R2
        ClearErrors
        ${GetOptions} $R2 "/FULL" $R3
        ${If} ${Errors}
          ClearErrors
          StrCpy $R4 ""
          ${If} ${isUpdated}
            StrCpy $R4 "$R4 --updated"
          ${EndIf}
          ${If} ${Silent}
            StrCpy $R4 "$R4 --silent"
          ${EndIf}
          File /oname=$PLUGINSDIR\xile-patch.exe "${PROJECT_DIR}\dist_electron\XileHUD-fast-${VERSION}.exe"
          ExecWait '"$PLUGINSDIR\xile-patch.exe" --setup "$INSTDIR"$R4' $R0
          ${IfNot} ${Errors}
            ${If} $R0 == 0
            ${OrIf} $R0 == 3
              ; Preserve XILEHUD_UPDATE_TRAY when the updater passed it before
              ; quitting. Otherwise exit 3 marks a hidden or minimized app.
              ${If} $xileTray == ""
                ${If} $R0 == 3
                  StrCpy $xileTray 1
                ${Else}
                  StrCpy $xileTray 0
                ${EndIf}
              ${EndIf}
              ; Keep electron-updater's cached installer aligned with the new
              ; version so the next automatic update can download differentially.
              !ifdef APP_INSTALLER_STORE_FILE
                ${If} $installMode == "all"
                  SetShellVarContext current
                ${EndIf}
                ${If} "$EXEPATH" != "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}"
                  !insertmacro copyFile "$EXEPATH" "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}"
                  ${IfNot} ${isUpdated}
                    ${StdUtils.GetParentPath} $R5 "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}"
                    Delete "$R5\current.blockmap"
                  ${EndIf}
                ${EndIf}
                ${If} $installMode == "all"
                  SetShellVarContext all
                ${EndIf}
                ClearErrors
              !endif
              ${IfNot} ${Silent}
                Call XileFinishProgress
              ${EndIf}
              ${IfNot} ${Silent}
              ${OrIf} ${isForceRun}
                ${If} $xileTray == 1
                  ${StdUtils.ExecShellAsUser} $0 "$appExe" "open" "--updated --xilehud-update-tray"
                ${Else}
                  ${StdUtils.ExecShellAsUser} $0 "$appExe" "open" "--updated"
                ${EndIf}
              ${EndIf}
              !insertmacro quitSuccess
            ${ElseIf} $R0 != 2
              ; The worker reported a failure. Leave any recovery data intact.
              SetErrorLevel 1
              Quit
            ${EndIf}
          ${EndIf}
          ClearErrors
        ${EndIf}
      ${EndIf}
    !endif
    ; Starting Setup directly already confirms the restart. For an updater
    ; launch, first allow the app to quit by itself. If it is still running,
    ; ask before closing it. Unattended updates must never force a restart.
    ${GetProcessInfo} 0 $pid $1 $2 $3 $4
    ${If} $3 != "${APP_EXECUTABLE_FILENAME}"
      ${If} ${isUpdated}
        !insertmacro waitForXileHUD 1300
      ${Else}
        !insertmacro FIND_PROCESS "${APP_EXECUTABLE_FILENAME}" $R0
      ${EndIf}
      ${If} $R0 == 0
        ${If} ${isUpdated}
        ${OrIf} ${Silent}
          MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "$(appRunning)" /SD IDCANCEL IDOK xileClose
          Quit
        ${EndIf}
        xileClose:
        ${If} $xileTray == ""
          StrCpy $xileTray 1
          !insertmacro xileCheckWindow "XileHUD Overlay"
          !insertmacro xileCheckWindow "PoE1 Leveling Guide"
          !insertmacro xileCheckWindow "PoE2 Leveling Guide"
        ${EndIf}
        DetailPrint 'Closing ${PRODUCT_NAME}...'
        ReadEnvStr $R1 USERNAME
        nsExec::Exec 'taskkill /im "${APP_EXECUTABLE_FILENAME}" /fi "PID ne $pid" /fi "USERNAME eq $R1"'
        Pop $R0
        !insertmacro waitForXileHUD 1300
        ${If} $R0 == 0
          ; Older tray versions hide on WM_CLOSE instead of exiting.
          nsExec::Exec 'taskkill /f /im "${APP_EXECUTABLE_FILENAME}" /fi "PID ne $pid" /fi "USERNAME eq $R1"'
          Pop $R0
          xileCheckClosed:
          !insertmacro waitForXileHUD 1000
          ${If} $R0 == 0
            MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" /SD IDCANCEL IDRETRY xileCheckClosed
            Quit
          ${EndIf}
        ${EndIf}
      ${EndIf}
    ${EndIf}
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
    ; Match one-click Setup's restart policy. A silent install on exit stays
    ; closed. A fresh install keeps the default start without an update notice.
    ${IfNot} ${Silent}
    ${OrIf} ${isForceRun}
      StrCpy $R1 ""
      ${If} $xilePrevious != ""
      ${AndIf} $xilePrevious != "${VERSION}"
        StrCpy $R1 "--updated"
      ${ElseIf} ${isUpdated}
        StrCpy $R1 "--updated"
      ${EndIf}
      ${If} $xileTray == 1
        StrCpy $R1 "$R1 --xilehud-update-tray"
      ${EndIf}
      ${If} $R1 != ""
        ${StdUtils.ExecShellAsUser} $0 "$appExe" "open" "$R1"
        !insertmacro quitSuccess
      ${EndIf}
    ${EndIf}
  !macroend
!endif
!endif
