; Pagina «VPN» del asistente: que partes de la VPN instalar. La eleccion queda guardada para la proxima
; instalacion; despues se cambia en LumaCast > Configuracion > Instalacion de la VPN.
!ifndef BUILD_UNINSTALLER
  !include nsDialogs.nsh
  Var VpnForti
  Var VpnService
  Var VpnFortiBox
  Var VpnServiceBox
  ; Las funciones van dentro del macro: aqui electron-builder ya definio isUpdated.
  !macro customPageAfterChangeDir
  Function VpnPage
    ${If} ${isUpdated}
      Abort
    ${EndIf}
    !insertmacro MUI_HEADER_TEXT "VPN de la empresa" "Elige si quieres instalarla en este equipo."
    nsDialogs::Create 1018
    Pop $0
    ${If} $0 == error
      Abort
    ${EndIf}
    ${NSD_CreateCheckbox} 0 0 100% 12u "Instalar FortiClient VPN (se descarga del sitio oficial de Fortinet)"
    Pop $VpnFortiBox
    ${If} $VpnForti != "0"
      ${NSD_Check} $VpnFortiBox
    ${EndIf}
    ${NSD_CreateCheckbox} 0 20u 100% 12u "Instalar el servicio LumaCast VPN (forma alternativa de conectar)"
    Pop $VpnServiceBox
    ${If} $VpnService != "0"
      ${NSD_Check} $VpnServiceBox
    ${EndIf}
    ${NSD_CreateLabel} 0 44u 100% 36u "Windows pedirá permiso de administrador. Si no usas la VPN, desmarca las dos: podrás instalarla o quitarla después en LumaCast, en Configuración > Instalación de la VPN."
    Pop $0
    nsDialogs::Show
  FunctionEnd
  Function VpnPageLeave
    ${NSD_GetState} $VpnFortiBox $VpnForti
    ${NSD_GetState} $VpnServiceBox $VpnService
    WriteRegStr HKCU "Software\LumaCast" "InstalarFortiClient" "$VpnForti"
    WriteRegStr HKCU "Software\LumaCast" "InstalarServicioVPN" "$VpnService"
  FunctionEnd
    Page custom VpnPage VpnPageLeave
  !macroend
!endif

; Evita que una instancia anterior conserve el bloqueo y vuelva a mostrar su interfaz.
!macro customInit
  ReadRegStr $VpnForti HKCU "Software\LumaCast" "InstalarFortiClient"
  ReadRegStr $VpnService HKCU "Software\LumaCast" "InstalarServicioVPN"
  Push $R0
  legacy_running_check:
    nsProcess::_FindProcess /NOUNLOAD "TSG Pantalla.exe"
    Pop $R0
    ${If} $R0 == 0
      MessageBox MB_RETRYCANCEL|MB_ICONINFORMATION "La version anterior (TSG Pantalla) sigue abierta. Cierrala desde su boton X, tambien si esta minimizada, y pulsa Reintentar para instalar LumaCast. No abras el acceso directo anterior." /SD IDCANCEL IDRETRY legacy_running_check
      Pop $R0
      Quit
    ${EndIf}
  Pop $R0
!macroend

!macro customUnInstall
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "TSG Pantalla Receptor"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "LumaCast Receptor"
  ; Inicio con Windows: solo al desinstalar de verdad (en una actualizacion se mantiene).
  ${IfNot} ${isUpdated}
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "LumaCast"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "LumaCast"
  ${EndIf}
  ${IfNot} ${isUpdated}
    DeleteRegKey HKCU "Software\LumaCast"
  ${EndIf}
  ; Al desinstalar de verdad (no en una actualizacion) se quita tambien el servicio LumaCast VPN.
  ${IfNot} ${isUpdated}
    nsExec::ExecToLog '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "$INSTDIR\resources\app.asar.unpacked\src\native\vpn-service-setup.ps1" -Mode uninstall'
    Pop $0
    nsExec::ExecToLog '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "$INSTDIR\resources\app.asar.unpacked\src\native\updates-service-setup.ps1" -Mode uninstall'
    Pop $0
  ${EndIf}
!macroend

!macro customInstall
  Delete "$DESKTOP\TSG Pantalla.lnk"
  Delete "$SMPROGRAMS\TSG Pantalla.lnk"
  ; FortiClient VPN (herramienta VPN): si falta, se descarga del enlace oficial de Fortinet y se
  ; instala sin ventanas; Windows pide permiso de administrador una vez. En las actualizaciones
  ; automaticas (silenciosas) no se hace: el panel VPN ofrece instalarlo.
  ${IfNot} ${Silent}
    Push $R1
    StrCpy $R1 "$SYSDIR\WindowsPowerShell\v1.0\powershell.exe"
    ${If} ${FileExists} "$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe"
      StrCpy $R1 "$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe"
    ${EndIf}
    ${If} $VpnForti != "0"
    DetailPrint "Instalando FortiClient VPN desde el sitio oficial de Fortinet..."
    nsExec::ExecToLog '"$R1" -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "$INSTDIR\resources\app.asar.unpacked\src\native\forticlient-setup.ps1" -Mode install'
    Pop $R2
    ${If} $R2 != 0
      DetailPrint "FortiClient VPN no se instalo ahora; se puede instalar desde el panel VPN de LumaCast."
    ${EndIf}
    ${EndIf}
    ; Servicio LumaCast VPN (opcion OpenConnect del panel VPN): incluido en el instalador, sin descargas.
    ${If} $VpnService != "0"
    DetailPrint "Instalando el servicio LumaCast VPN..."
    nsExec::ExecToLog '"$R1" -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "$INSTDIR\resources\app.asar.unpacked\src\native\vpn-service-setup.ps1" -Mode install -ServiceExe "$INSTDIR\resources\vpn\LumaCastVpnService.exe" -OpenConnectDir "$INSTDIR\resources\vpn\openconnect"'
    Pop $R2
    ${If} $R2 != 0
      DetailPrint "El servicio LumaCast VPN no se instalo ahora; se puede instalar desde el panel VPN."
    ${EndIf}
    ${EndIf}
    ; Servicio LumaCast Actualizaciones (herramienta Actualizaciones S.O): mantiene Windows al dia.
    DetailPrint "Instalando el servicio LumaCast Actualizaciones..."
    nsExec::ExecToLog '"$R1" -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "$INSTDIR\resources\app.asar.unpacked\src\native\updates-service-setup.ps1" -Mode install -ServiceExe "$INSTDIR\resources\updates\LumaCastUpdatesService.exe"'
    Pop $R2
    ${If} $R2 != 0
      DetailPrint "El servicio LumaCast Actualizaciones no se instalo ahora; se puede activar desde Actualizaciones S.O."
    ${EndIf}
    Pop $R1
  ${Else}
    ; Actualizacion automatica: si el servicio LumaCast Actualizaciones ya esta instalado y esta
    ; version trae uno mas nuevo, se reemplaza (Windows pide permiso de administrador una vez).
    ; Asi la IA no queda pidiendo «Actualizar servicio» despues de actualizar LumaCast.
    nsExec::ExecToLog '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "$INSTDIR\resources\app.asar.unpacked\src\native\updates-service-setup.ps1" -Mode update -ServiceExe "$INSTDIR\resources\updates\LumaCastUpdatesService.exe"'
    Pop $R2
  ${EndIf}
!macroend
