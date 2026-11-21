!include LogicLib.nsh
!include "${__FILEDIR__}\ui.nsh"
!include "${__FILEDIR__}\update.nsh"

!macro customHeader
  !insertmacro MetisUiStrings
  !ifndef BUILD_UNINSTALLER
    !insertmacro MetisInstallerFunctions
    !ifdef APP_64
      !insertmacro MetisUpdateFunctions
    !endif
  !endif
!macroend

!ifndef BUILD_UNINSTALLER
  !macro customInit
    ${If} ${Silent}
      !ifdef APP_64
        Call MetisApplyUpdate
      !endif
      SetErrorLevel 2
      Quit
    ${EndIf}
  !macroend

  !macro customInstallMode
    StrCpy $isForceCurrentInstall "1"
  !macroend

  !macro RejectMetisDirectoryTree ROOT
    StrLen $1 "${ROOT}\"
    StrCpy $2 "$0\" $1
    StrCmp $2 "${ROOT}\" invalid
  !macroend

  !macro MetisInstallerFunctions
    LangString MetisInvalidDestination ${LANG_ENGLISH} "Choose a new or empty folder, or keep the current Metis folder."
    LangString MetisInvalidDestination ${LANG_SIMPCHINESE} "请选择新文件夹或空文件夹，也可以沿用当前的 Metis 安装位置。"
    LangString MetisLegacyRemovalFailed ${LANG_ENGLISH} "Metis was installed, but the previous installation could not be removed. Close the previous version and run this installer again."
    LangString MetisLegacyRemovalFailed ${LANG_SIMPCHINESE} "Metis 已安装，但旧版移除失败。请退出旧版 Metis，然后重新运行这个安装包。"

    Function MetisGetInstallDirectory
      Push $0
      Push $1
      # Match the directory used by electron-builder's instFilesPre.
      ${StrContains} $1 "${APP_FILENAME}" $INSTDIR
      StrCpy $0 "$INSTDIR"
      ${If} $1 == ""
        StrCpy $0 "$INSTDIR\${APP_FILENAME}"
      ${EndIf}
      # The NSIS GetFullPathName command requires the parent to exist.
      System::Call 'kernel32::GetFullPathNameW(w r0, i ${NSIS_MAX_STRLEN}, w .r0, p 0)i.r1'
      ${If} $1 == 0
      ${OrIf} $1 >= ${NSIS_MAX_STRLEN}
        StrCpy $0 ""
      ${EndIf}
      Pop $1
      Exch $0
    FunctionEnd

    Function .onVerifyInstDir
      Call MetisCheckInstallDirectory
      IfErrors 0 +2
        Abort
    FunctionEnd

    Function MetisCheckInstallDirectory
      Push $0
      Push $1
      Push $2
      Call MetisGetInstallDirectory
      Pop $0
      StrCmp $0 "" invalid

      # Keep the installation apart from both user data and the legacy install.
      !insertmacro RejectMetisDirectoryTree "$APPDATA\Metis"
      !insertmacro RejectMetisDirectoryTree "$PROFILE\.metis"
      !insertmacro RejectMetisDirectoryTree "$LOCALAPPDATA\Metis"

      # The NSIS uninstaller owns the whole directory it installs into.
      ReadRegStr $1 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" InstallLocation
      ${If} $0 == $1
      ${AndIf} ${FileExists} "$0\${UNINSTALL_FILENAME}"
        Goto valid
      ${EndIf}

      ClearErrors
      FindFirst $1 $2 "$0\*"
      IfErrors valid
      ${DoUntil} $2 == ""
        ${If} $2 != "."
        ${AndIf} $2 != ".."
          FindClose $1
          Goto invalid
        ${EndIf}
        FindNext $1 $2
      ${Loop}
      FindClose $1

      valid:
        ClearErrors
        Goto done

      invalid:
        SetErrors

      done:
        Pop $2
        Pop $1
        Pop $0
    FunctionEnd

    Function MetisRemoveLegacyInstallation
      ReadRegStr $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Metis" UninstallString
      ${If} $0 == '"$LOCALAPPDATA\Metis\Update.exe" --uninstall'
      ${AndIf} ${FileExists} "$INSTDIR\Metis.exe"
      ${AndIf} ${FileExists} "$INSTDIR\resources\app.asar"
        ClearErrors
        ExecWait '"$LOCALAPPDATA\Metis\Update.exe" --uninstall' $0
        ${If} ${Errors}
        ${OrIf} $0 != 0
          MessageBox MB_OK|MB_ICONEXCLAMATION "$(MetisLegacyRemovalFailed)"
        ${ElseIf} ${FileExists} "$LOCALAPPDATA\Metis\.dead"
          # The legacy uninstaller can leave files that its own exit hooks held open.
          # Keep .dead so a legacy startup hook cannot reinstall the old version.
          Delete "$LOCALAPPDATA\Metis\Update.exe"
          FindFirst $1 $2 "$LOCALAPPDATA\Metis\app-*"
          ${DoUntil} $2 == ""
            ${If} ${FileExists} "$LOCALAPPDATA\Metis\$2\Metis.exe"
              StrCpy $3 0
              ${Do}
                ClearErrors
                RMDir /r "$LOCALAPPDATA\Metis\$2"
                ${IfNot} ${Errors}
                  ${ExitDo}
                ${EndIf}
                Sleep 500
                IntOp $3 $3 + 1
              ${LoopUntil} $3 >= 12
              ${If} ${FileExists} "$LOCALAPPDATA\Metis\$2\Metis.exe"
                MessageBox MB_OK|MB_ICONEXCLAMATION "$(MetisLegacyRemovalFailed)"
              ${EndIf}
            ${EndIf}
            FindNext $1 $2
          ${Loop}
          FindClose $1
        ${EndIf}
      ${EndIf}
    FunctionEnd
  !macroend

  # These hooks run after extraction and before NSIS creates the new shortcuts.
  # Squirrel removes its old shortcuts and install tree as part of uninstalling.
  !macro customFiles_x64
    Call MetisRemoveLegacyInstallation
  !macroend

  !macro customFiles_arm64
    Call MetisRemoveLegacyInstallation
  !macroend

  !macro customFiles_ia32
    Call MetisRemoveLegacyInstallation
  !macroend
!endif
