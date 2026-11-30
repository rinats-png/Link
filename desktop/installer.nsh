; Additions to electron-builder's assisted NSIS installer (desktop/electron-builder.yml → nsis.include).
; A page with an optional desktop shortcut; a shortcut the user deleted stays deleted when a newer version is
; installed over the old one (customInit). The start menu entry is always created.
; Neither installer nor uninstaller touches the vault (Documents\Aether Vault) or the app data (%APPDATA%\Aether).

!ifndef BUILD_UNINSTALLER
  !include nsDialogs.nsh

  Var AetherDesktopBox
  ; "0" = no desktop shortcut. Empty (silent install, page skipped) keeps electron-builder's default: create it.
  Var AetherDesktopShortcut

  ; Inserted where the assisted installer lists its pages (after StdUtils and MUI are loaded).
  !macro customPageAfterChangeDir
    Function AetherShortcutPage
      ${if} ${isUpdated}
        Abort
      ${endif}
      !insertmacro MUI_HEADER_TEXT "Verknüpfungen" "Wo soll ${PRODUCT_NAME} zu finden sein?"
      nsDialogs::Create 1018
      Pop $0
      ${NSD_CreateLabel} 0 0 100% 24u "Ein Eintrag im Startmenü wird immer angelegt."
      Pop $0
      ${NSD_CreateCheckbox} 0 30u 100% 12u "Verknüpfung auf dem &Desktop anlegen"
      Pop $AetherDesktopBox
      ${if} $AetherDesktopShortcut != "0"
        ${NSD_Check} $AetherDesktopBox
      ${endif}
      nsDialogs::Show
    FunctionEnd

    Function AetherShortcutPageLeave
      ${NSD_GetState} $AetherDesktopBox $0
      ${if} $0 == ${BST_CHECKED}
        StrCpy $AetherDesktopShortcut "1"
      ${else}
        StrCpy $AetherDesktopShortcut "0"
      ${endif}
    FunctionEnd

    Page custom AetherShortcutPage AetherShortcutPageLeave
  !macroend

  ; A newer version run by hand (assistant or /S) is no auto-update, so electron-builder would recreate the desktop
  ; shortcut. Already installed and the user removed it: keep it removed (and untick the box on the page).
  !macro customInit
    ReadRegStr $0 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" InstallLocation
    ${if} $0 != ""
    ${andIfNot} ${FileExists} "$DESKTOP\${SHORTCUT_NAME}.lnk"
      StrCpy $AetherDesktopShortcut "0"
    ${endif}
  !macroend

  !macro customInstall
    ${if} $AetherDesktopShortcut == "0"
      WinShell::UninstShortcut "$newDesktopLink"
      Delete "$newDesktopLink"
    ${endif}
  !macroend
!endif
