; SPDX-FileCopyrightText: 2026 Alan Pipitone
; SPDX-License-Identifier: GPL-3.0-or-later

; Included by the installer of Windows that electron-builder makes (nsis.include):
; - the folder of the command `alyvix-studio` (resources\bin) goes on the path: the path of the
;   user for an installation for the current user, the path of the machine for one for all
;   users. The uninstaller takes it away again, but not during an update.
; - the uninstaller also takes away the key of the extension .alyvix (alyvixForgetExtension).
; - the last page of the uninstaller says where the data of the user stay.

!include "WinMessages.nsh"
!include "WordFunc.nsh"

!define ALYVIX_USER_ENVIRONMENT "Environment"
!define ALYVIX_MACHINE_ENVIRONMENT "SYSTEM\CurrentControlSet\Control\Session Manager\Environment"
; The file association of electron-builder.ts: ext, and name, which is the program class.
!define ALYVIX_EXTENSION "alyvix"
!define ALYVIX_PROGRAM_CLASS "Alyvix test case"

!define MUI_UNFINISHPAGE_TEXT "Alyvix Studio has been removed from this computer.$\r$\n$\r$\nYour data are kept: the settings, the server profiles, the vault and the recovery copies in %APPDATA%\Alyvix Studio, and the browser and the Python packages of your test cases in %LOCALAPPDATA%\alyvix-alpha. Delete these folders if you do not need them any more."

; Reads the variable Path of the installation mode into $R0. $R1 says how it went: "found",
; "missing" (there is none yet) or "unusable" (it cannot be read whole, so it must not be
; written: the installer would cut it).
!macro alyvixReadPath
  StrCpy $R0 ""
  StrCpy $R1 "missing"
  StrCpy $R2 0
  ${Do}
    ${If} $installMode == "all"
      EnumRegValue $R3 HKLM "${ALYVIX_MACHINE_ENVIRONMENT}" $R2
    ${Else}
      EnumRegValue $R3 HKCU "${ALYVIX_USER_ENVIRONMENT}" $R2
    ${EndIf}
    ${If} $R3 == ""
      ${Break}
    ${EndIf}
    ; The comparison of NSIS ignores case, as Windows does for names of variables.
    ${If} $R3 == "Path"
      StrCpy $R1 "found"
      ${Break}
    ${EndIf}
    IntOp $R2 $R2 + 1
  ${Loop}
  ${If} $R1 == "found"
    ClearErrors
    ${If} $installMode == "all"
      ReadRegStr $R0 HKLM "${ALYVIX_MACHINE_ENVIRONMENT}" "Path"
    ${Else}
      ReadRegStr $R0 HKCU "${ALYVIX_USER_ENVIRONMENT}" "Path"
    ${EndIf}
    ; A value longer than the strings of NSIS reads as an error.
    ${If} ${Errors}
      StrCpy $R1 "unusable"
    ${EndIf}
  ${EndIf}
!macroend

!macro alyvixWritePath
  ${If} $installMode == "all"
    WriteRegExpandStr HKLM "${ALYVIX_MACHINE_ENVIRONMENT}" "Path" $R0
  ${Else}
    WriteRegExpandStr HKCU "${ALYVIX_USER_ENVIRONMENT}" "Path" $R0
  ${EndIf}
  ; Programs started from now on, a new terminal too, see the new path.
  SendMessage ${HWND_BROADCAST} ${WM_SETTINGCHANGE} 0 "STR:Environment" /TIMEOUT=5000
!macroend

; The uninstaller of electron-builder removes the program class of the test cases and its entry
; under OpenWithProgids, but leaves the key .alyvix that names the class it removed. This takes
; the key away too, unless another program has taken the extension since.
!macro alyvixForgetExtension
  DeleteRegValue SHELL_CONTEXT "Software\Classes\.${ALYVIX_EXTENSION}\OpenWithProgids" "${ALYVIX_PROGRAM_CLASS}"
  DeleteRegKey /ifempty SHELL_CONTEXT "Software\Classes\.${ALYVIX_EXTENSION}\OpenWithProgids"
  ReadRegStr $R5 SHELL_CONTEXT "Software\Classes\.${ALYVIX_EXTENSION}" ""
  ${If} $R5 == "${ALYVIX_PROGRAM_CLASS}"
    DeleteRegValue SHELL_CONTEXT "Software\Classes\.${ALYVIX_EXTENSION}" ""
  ${EndIf}
  DeleteRegKey /ifempty SHELL_CONTEXT "Software\Classes\.${ALYVIX_EXTENSION}"
!macroend

!macro alyvixSaveRegisters
  Push $R0
  Push $R1
  Push $R2
  Push $R3
  Push $R4
  Push $R5
!macroend

!macro alyvixRestoreRegisters
  Pop $R5
  Pop $R4
  Pop $R3
  Pop $R2
  Pop $R1
  Pop $R0
!macroend

!macro customInstall
  ; The registers of electron-builder stay as they were.
  !insertmacro alyvixSaveRegisters
  StrCpy $R4 "$INSTDIR\resources\bin"
  !insertmacro alyvixReadPath
  StrLen $R2 $R0
  StrLen $R3 $R4
  ; The new value: the old one, a semicolon, the folder and the end of the string.
  IntOp $R2 $R2 + $R3
  IntOp $R2 $R2 + 2
  ${If} $R1 == "unusable"
  ${OrIf} $R2 >= ${NSIS_MAX_STRLEN}
    DetailPrint "The path is too long to be changed by the installer."
    MessageBox MB_OK|MB_ICONINFORMATION "Alyvix Studio is installed, but the command alyvix-studio could not be added to the path: the path is too long for the installer.$\r$\n$\r$\nTo use the command in a terminal, add this folder to the path in the settings of Windows:$\r$\n$R4" /SD IDOK
  ${Else}
    ClearErrors
    ${WordFind} ";$R0;" ";$R4;" "E+1{" $R5
    ; Error 1: the folder is not there yet.
    ${If} ${Errors}
      ${If} $R0 == ""
        StrCpy $R0 $R4
      ${Else}
        StrCpy $R2 $R0 1 -1
        ${If} $R2 == ";"
          StrCpy $R0 "$R0$R4"
        ${Else}
          StrCpy $R0 "$R0;$R4"
        ${EndIf}
      ${EndIf}
      !insertmacro alyvixWritePath
    ${EndIf}
  ${EndIf}
  !insertmacro alyvixRestoreRegisters
!macroend

!macro customUnInstall
  ; The registers of electron-builder stay as they were.
  !insertmacro alyvixSaveRegisters
  ; An update installs the same folder again at once.
  ${IfNot} ${isUpdated}
    StrCpy $R4 "$INSTDIR\resources\bin"
    !insertmacro alyvixReadPath
    StrLen $R2 $R0
    ; The string that is searched: the value with a semicolon on each side and its end.
    IntOp $R2 $R2 + 2
    ${If} $R1 == "unusable"
    ${OrIf} $R2 >= ${NSIS_MAX_STRLEN}
      DetailPrint "The path is too long to be changed by the uninstaller."
      MessageBox MB_OK|MB_ICONINFORMATION "Alyvix Studio has been removed, but its folder could not be taken off the path: the path is too long for the uninstaller.$\r$\n$\r$\nRemove this folder from the path in the settings of Windows:$\r$\n$R4" /SD IDOK
    ${ElseIf} $R1 == "found"
      ${un.WordReplace} ";$R0;" ";$R4;" ";" "+" $R5
      ; Without the two semicolons that were put around it.
      StrCpy $R5 $R5 "" 1
      StrCpy $R5 $R5 -1
      ${If} $R5 != $R0
        StrCpy $R0 $R5
        !insertmacro alyvixWritePath
      ${EndIf}
    ${EndIf}
    !insertmacro alyvixForgetExtension
  ${EndIf}
  !insertmacro alyvixRestoreRegisters
!macroend
