; Per-user only: an all-users install would make every in-app update ask for administrator rights.
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

; An in-app update runs this installer silently, so it shows its own progress window.
; A first install or a hand-run installer already has the wizard.
!macro writeUpdateStage STAGE
  ${if} ${Silent}
  ${andIf} ${isUpdated}
    FileOpen $9 "$TEMP\${APP_FILENAME}-update\stage.txt" w
    FileWrite $9 "${STAGE}"
    FileClose $9
  ${endIf}
!macroend

!macro customInit
  ${if} ${Silent}
  ${andIf} ${isUpdated}
    CreateDirectory "$TEMP\${APP_FILENAME}-update"
    !insertmacro writeUpdateStage 1
    File "/oname=$TEMP\${APP_FILENAME}-update\update-progress.ps1" "${BUILD_RESOURCES_DIR}\update-progress.ps1"
    File "/oname=$TEMP\${APP_FILENAME}-update\icon.ico" "${BUILD_RESOURCES_DIR}\icon.ico"
    File "/oname=$TEMP\${APP_FILENAME}-update\logo.png" "${BUILD_RESOURCES_DIR}\icon-1024.png"
    ReadRegStr $R8 SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" DisplayVersion
    StrCpy $R7 "0"
    ${if} ${isForceRun}
      StrCpy $R7 "1"
    ${endIf}
    System::Call 'kernel32::GetCurrentProcessId() i .r8'
    ; ExecShell with SW_HIDE starts PowerShell without a console flashing up, and does not wait for it.
    ExecShell "open" "$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "$TEMP\${APP_FILENAME}-update\update-progress.ps1" -StageFile "$TEMP\${APP_FILENAME}-update\stage.txt" -InstallerPid $8 -AppDir "$INSTDIR" -FromVersion "$R8" -ToVersion "${VERSION}" -IconFile "$TEMP\${APP_FILENAME}-update\icon.ico" -LogoFile "$TEMP\${APP_FILENAME}-update\logo.png" -AppName "${PRODUCT_NAME}" -Relaunch $R7' SW_HIDE
  ${endIf}
!macroend

; Defining this replaces electron-builder's own failure handling for the old uninstaller, repeated here.
!macro customUnInstallCheck
  IfErrors 0 +3
  DetailPrint `Uninstall was not successful. Not able to launch uninstaller!`
  Goto updateUninstallChecked
  ${if} $R0 != 0
    MessageBox MB_OK|MB_ICONEXCLAMATION "$(uninstallFailed): $R0" /SD IDOK
    DetailPrint `Uninstall was not successful. Uninstaller error code: $R0.`
    SetErrorLevel 2
    Quit
  ${endif}
  !insertmacro writeUpdateStage 3
  updateUninstallChecked:
!macroend

!macro customInstall
  !insertmacro writeUpdateStage 4
!macroend
