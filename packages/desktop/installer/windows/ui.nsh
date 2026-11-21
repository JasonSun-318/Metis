; Requires nsis.oneClick=false and nsis.allowToChangeInstallationDirectory=true.
; Supports English and SimpChinese. This include owns the wizard text,
; customWelcomePage, and customPageAfterChangeDir.

!include nsDialogs.nsh
!include WinMessages.nsh

!ifdef MUI_WELCOMEFINISHPAGE_BITMAP
  !undef MUI_WELCOMEFINISHPAGE_BITMAP
!endif
!define MUI_WELCOMEFINISHPAGE_BITMAP "${__FILEDIR__}\metis-sidebar.bmp"
!define MUI_WELCOMEFINISHPAGE_BITMAP_STRETCH FitControl
!define MUI_BGCOLOR F7F6F3
!define MUI_TEXTCOLOR 1A1A19
!define MUI_INSTFILESPAGE_COLORS /windows
!define MUI_INSTFILESPAGE_PROGRESSBAR smooth
!define MUI_ABORTWARNING
!define MUI_ABORTWARNING_CANCEL_DEFAULT

!define MUI_DIRECTORYPAGE_TEXT_TOP "$(MetisInvalidDestination)"
!define MUI_DIRECTORYPAGE_TEXT_DESTINATION "$(METIS_DIRECTORY_TEXT_DESTINATION)"
!define MUI_FINISHPAGE_TITLE "$(METIS_FINISH_TITLE)"
!define MUI_FINISHPAGE_TEXT "$(METIS_FINISH_TEXT)"
!define MUI_FINISHPAGE_RUN_TEXT "$(METIS_FINISH_RUN)"

!macro MetisUiStrings
  LangString METIS_WELCOME_TITLE ${LANG_ENGLISH} "Welcome to Metis Setup"
  LangString METIS_WELCOME_TITLE ${LANG_SIMPCHINESE} "欢迎使用 Metis 安装向导"

  LangString METIS_WELCOME_TEXT ${LANG_ENGLISH} "This wizard will install Metis on your computer.$\r$\n$\r$\nYou can choose the installation folder and review it before installation begins.$\r$\n$\r$\nSelect Next to continue."
  LangString METIS_WELCOME_TEXT ${LANG_SIMPCHINESE} "此向导将在您的计算机上安装 Metis。$\r$\n$\r$\n您可以选择安装文件夹，并在开始安装前确认安装位置。$\r$\n$\r$\n单击“下一步”继续。"

  LangString METIS_DIRECTORY_TEXT_DESTINATION ${LANG_ENGLISH} "Destination &folder"
  LangString METIS_DIRECTORY_TEXT_DESTINATION ${LANG_SIMPCHINESE} "目标文件夹(&F)"

  LangString METIS_CONFIRM_TITLE ${LANG_ENGLISH} "Ready to install Metis"
  LangString METIS_CONFIRM_TITLE ${LANG_SIMPCHINESE} "准备安装 Metis"
  LangString METIS_CONFIRM_SUBTITLE ${LANG_ENGLISH} "Review the destination before installation."
  LangString METIS_CONFIRM_SUBTITLE ${LANG_SIMPCHINESE} "请在安装前确认安装位置。"
  LangString METIS_CONFIRM_BODY ${LANG_ENGLISH} "Metis is ready to be installed. Select Install to begin."
  LangString METIS_CONFIRM_BODY ${LANG_SIMPCHINESE} "Metis 已准备就绪。单击“安装”开始安装。"
  LangString METIS_CONFIRM_LOCATION ${LANG_ENGLISH} "Destination &folder:"
  LangString METIS_CONFIRM_LOCATION ${LANG_SIMPCHINESE} "安装位置(&F)："
  LangString METIS_CONFIRM_NOTE ${LANG_ENGLISH} "Select Back to change the folder. Select Cancel to close Setup without installing Metis."
  LangString METIS_CONFIRM_NOTE ${LANG_SIMPCHINESE} "单击“上一步”可更改文件夹。单击“取消”将退出安装向导，不会安装 Metis。"
  LangString METIS_INSTALL_BUTTON ${LANG_ENGLISH} "&Install"
  LangString METIS_INSTALL_BUTTON ${LANG_SIMPCHINESE} "安装(&I)"
  LangString METIS_CANCEL_BUTTON ${LANG_ENGLISH} "&Cancel"
  LangString METIS_CANCEL_BUTTON ${LANG_SIMPCHINESE} "取消(&C)"

  LangString METIS_FINISH_TITLE ${LANG_ENGLISH} "Metis is installed"
  LangString METIS_FINISH_TITLE ${LANG_SIMPCHINESE} "Metis 安装完成"
  LangString METIS_FINISH_TEXT ${LANG_ENGLISH} "Metis has been installed on your computer.$\r$\n$\r$\nSelect Finish to close Setup."
  LangString METIS_FINISH_TEXT ${LANG_SIMPCHINESE} "Metis 已安装到您的计算机。$\r$\n$\r$\n单击“完成”关闭安装向导。"
  LangString METIS_FINISH_RUN ${LANG_ENGLISH} "Launch &Metis"
  LangString METIS_FINISH_RUN ${LANG_SIMPCHINESE} "启动 Metis(&L)"
!macroend

!macro customWelcomePage
  !define MUI_WELCOMEPAGE_TITLE "$(METIS_WELCOME_TITLE)"
  !define MUI_WELCOMEPAGE_TEXT "$(METIS_WELCOME_TEXT)"
  !insertmacro MUI_PAGE_WELCOME
!macroend

!macro customPageAfterChangeDir
  Page custom metisConfirmationPage metisConfirmInstall

  Function metisConfirmationPage
    Call MetisGetInstallDirectory
    Pop $INSTDIR

    !insertmacro MUI_HEADER_TEXT "$(METIS_CONFIRM_TITLE)" "$(METIS_CONFIRM_SUBTITLE)"

    nsDialogs::Create 1018
    Pop $R0
    ${If} $R0 == error
      SetErrorLevel 1
      Quit
    ${EndIf}

    ${NSD_CreateLabel} 0 0 100% 22u "$(METIS_CONFIRM_BODY)"
    Pop $R1

    ${NSD_CreateLabel} 0 30u 100% 10u "$(METIS_CONFIRM_LOCATION)"
    Pop $R1

    ${NSD_CreateText} 0 42u 100% 14u "$INSTDIR"
    Pop $R2
    ${NSD_Edit_SetReadOnly} $R2 1

    ${NSD_CreateLabel} 0 70u 100% 30u "$(METIS_CONFIRM_NOTE)"
    Pop $R1

    GetDlgItem $R1 $HWNDPARENT 1
    SendMessage $R1 ${WM_SETTEXT} 0 "STR:$(METIS_INSTALL_BUTTON)"
    GetDlgItem $R1 $HWNDPARENT 2
    SendMessage $R1 ${WM_SETTEXT} 0 "STR:$(METIS_CANCEL_BUTTON)"

    nsDialogs::Show
  FunctionEnd

  Function metisConfirmInstall
    Call MetisCheckInstallDirectory
    ${If} ${Errors}
      MessageBox MB_OK|MB_ICONEXCLAMATION "$(MetisInvalidDestination)"
      Abort
    ${EndIf}
  FunctionEnd
!macroend
