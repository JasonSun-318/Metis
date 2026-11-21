!macro MetisUpdateLog MESSAGE
  System::Call 'kernel32::GetStdHandle(i -12) p.r8'
  FileWrite $8 "${MESSAGE}$\r$\n"
!macroend

!macro MetisUpdateFunctions
  !ifndef ZIP_COMPRESSION
    !error "Metis updates require the NSIS ZIP payload."
  !endif

  LangString MetisUpdateRestored ${LANG_ENGLISH} "Metis could not apply the update. The previous version is still available."
  LangString MetisUpdateRestored ${LANG_SIMPCHINESE} "Metis 无法应用更新，仍可使用旧版本。"
  LangString MetisUpdateRestoreFailed ${LANG_ENGLISH} "Metis could not restore the installation. The previous version is at $R0\previous."
  LangString MetisUpdateRestoreFailed ${LANG_SIMPCHINESE} "Metis 无法恢复安装。旧版本保存在 $R0\previous。"

  Function MetisApplyUpdate
    ${GetParameters} $0
    ClearErrors
    ${GetOptions} $0 "--metis-parent=" $1
    ${If} ${Errors}
    ${OrIfNot} ${isUpdated}
    ${OrIf} $1 <= 1
      Return
    ${EndIf}
    ReadRegStr $0 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
    ${If} $0 == ""
    ${OrIf} $INSTDIR != $0
    ${OrIfNot} ${FileExists} "$0\${APP_EXECUTABLE_FILENAME}"
    ${OrIfNot} ${FileExists} "$0\${UNINSTALL_FILENAME}"
      Return
    ${EndIf}

    # Keep the same handle from path verification through the exit wait.
    System::Call 'kernel32::OpenProcess(i 0x00101000, i 0, i r1) p.r2'
    ${If} $2 == 0
      Return
    ${EndIf}
    StrCpy $4 ${NSIS_MAX_STRLEN}
    System::Call 'kernel32::QueryFullProcessImageNameW(p r2, i 0, w .r3, *i r4) i.r4'
    ${If} $4 == 0
    ${OrIf} $3 != "$0\${APP_EXECUTABLE_FILENAME}"
      Return
    ${EndIf}

    # Stage alongside the installed directory so both renames stay on the same volume.
    InitPluginsDir
    SetOutPath "$PLUGINSDIR"
    !ifdef COMPRESS
      SetCompress off
    !endif
    File "/oname=app-64.zip" "${APP_64}"
    !ifdef COMPRESS
      SetCompress "${COMPRESS}"
    !endif
    ${GetParent} "$INSTDIR" $1
    ClearErrors
    GetTempFileName $R0 "$1"
    IfErrors prepare_failed
    Delete "$R0"
    IfErrors prepare_failed
    SetOutPath "$R0\candidate"
    IfErrors stage_failed
    nsisunz::Unzip "$PLUGINSDIR\app-64.zip" "$OUTDIR"
    Pop $3
    ${If} $3 != "success"
      !insertmacro MetisUpdateLog "Update extraction failed: $3"
      Goto stage_failed
    ${EndIf}
    ClearErrors
    File "/oname=${UNINSTALL_FILENAME}" "${UNINSTALLER_OUT_FILE}"
    IfErrors stage_failed
    !ifdef UNINSTALLER_ICON
      File /oname=uninstallerIcon.ico "${UNINSTALLER_ICON}"
      IfErrors stage_failed
    !endif
    SetOutPath "$TEMP"

    # The app can quit now that the entire candidate is on disk.
    System::Call 'kernel32::GetStdHandle(i -11) p.r4'
    ClearErrors
    FileWriteByte $4 1
    IfErrors stage_failed
    System::Call 'kernel32::WaitForSingleObject(p r2, i 60000) i.r3'
    System::Call 'kernel32::CloseHandle(p r2)'
    ${If} $3 != 0
      !insertmacro MetisUpdateLog "Metis did not finish closing."
      RMDir /r "$R0"
      Goto show_failure
    ${EndIf}

    # Windows can keep files in the old directory open briefly after the main process exits.
    StrCpy $5 0
    ${Do}
      ClearErrors
      Rename "$INSTDIR" "$R0\previous"
      ${IfNot} ${Errors}
        ${ExitDo}
      ${EndIf}
      IntOp $5 $5 + 1
      ${If} $5 >= 25
        Goto restart_previous
      ${EndIf}
      Sleep 200
    ${Loop}
    !insertmacro MetisUpdateLog "Retained previous installation."
    ClearErrors
    Rename "$R0\candidate" "$INSTDIR"
    IfErrors restore_previous
    SetOutPath "$INSTDIR"
    ClearErrors
    Exec '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --updated'
    IfErrors move_failed_candidate
    # Refresh the versioned fields using the installer's existing registry entry.
    WriteRegStr HKCU "${UNINSTALL_REGISTRY_KEY}" DisplayName "${UNINSTALL_DISPLAY_NAME}"
    WriteRegStr HKCU "${UNINSTALL_REGISTRY_KEY}" DisplayVersion "${VERSION}"
    RMDir /r "$R0"
    !insertmacro quitSuccess

  move_failed_candidate:
    SetOutPath "$TEMP"
    ClearErrors
    Rename "$INSTDIR" "$R0\candidate"
    IfErrors restore_failed

  restore_previous:
    ClearErrors
    Rename "$R0\previous" "$INSTDIR"
    IfErrors restore_failed
    !insertmacro MetisUpdateLog "Restored previous installation."

  restart_previous:
    RMDir /r "$R0"
    SetOutPath "$INSTDIR"
    ClearErrors
    Exec '"$INSTDIR\${APP_EXECUTABLE_FILENAME}"'
    IfErrors 0 show_failure
    !insertmacro MetisUpdateLog "Could not restart the previous version."

  show_failure:
    MessageBox MB_OK|MB_ICONEXCLAMATION "$(MetisUpdateRestored)"
    SetErrorLevel 4
    Quit

  restore_failed:
    !insertmacro MetisUpdateLog "Could not restore $R0\previous."
    MessageBox MB_OK|MB_ICONEXCLAMATION "$(MetisUpdateRestoreFailed)"
    SetErrorLevel 5
    Quit

  stage_failed:
    SetOutPath "$TEMP"
    RMDir /r "$R0"

  prepare_failed:
    !insertmacro MetisUpdateLog "Could not prepare the update files."
    SetErrorLevel 3
    Quit
  FunctionEnd
!macroend
