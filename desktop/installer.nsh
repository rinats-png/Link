; Additions to electron-builder's assisted NSIS installer (desktop/electron-builder.yml → nsis.include).
; A page with an optional desktop shortcut (fresh installs only; on updates electron-builder keeps whatever the
; user did with the old shortcut). The start menu entry is always created.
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

  !macro customInstall
    ${if} $AetherDesktopShortcut == "0"
      WinShell::UninstShortcut "$newDesktopLink"
      Delete "$newDesktopLink"
    ${endif}
  !macroend
!endif
