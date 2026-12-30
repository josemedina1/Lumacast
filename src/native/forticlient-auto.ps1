# Opción 2 de la herramienta VPN: LumaCast maneja FortiClient VPN en segundo plano, sin que el
# usuario vea su ventana (ni en la barra de tareas). Usa la accesibilidad de Windows (MSAA, ver
# forticlient-ui.cs), que FortiClient deja activada para lectores de pantalla.
#   -Mode connect    : abre FortiClient (desde su carpeta: si no, no carga sus módulos y falla) y lo
#                      oculta, acepta la bienvenida si aparece, escribe usuario y contraseña (llegan por
#                      la entrada estándar en JSON, nunca como argumento), pulsa «Conectar» y acepta la
#                      advertencia de certificado (LumaCast ya revisó la huella). El resultado se lee del
#                      registro de FortiClient (éxito o código de error) y del adaptador de la VPN. Al
#                      conectar se cierra la ventana: la VPN la mantiene el servicio de FortiClient.
#   -Mode disconnect : pulsa «Desconectar» en FortiClient (oculto).
#   -DryRun          : diagnóstico; llena el formulario y se detiene antes de «Conectar».
# Escribe una línea JSON por paso ({"step":...}) y al final {"ok":true,...} o {"ok":false,...}.
param(
  [ValidateSet('connect', 'disconnect')][string]$Mode = 'connect',
  [string]$Exe = 'C:\Program Files\Fortinet\FortiClient\FortiClient.exe',
  [string]$Tunnel = '',
  [int]$Timeout = 60,
  [switch]$DryRun
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type -ReferencedAssemblies Accessibility -Path (Join-Path $PSScriptRoot 'forticlient-ui.cs')
Add-Type -Namespace LumaCast -Name Win -MemberDefinition @'
[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
[DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
[DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
'@
$A = [System.Windows.Automation.AutomationElement]
$Tree = [System.Windows.Automation.TreeScope]
# Roles MSAA: 42 texto editable, 43 botón, 44 casilla, 46 lista desplegable.
$EDIT = 42; $BUTTON = 43; $CHECK = 44; $COMBO = 46
$USER_FIELD = '^(Nombre de Usuario|Username|User Name)$'
$PASS_FIELD = '^(Contrase.a|Password)$'  # sin tilde: no depende de la codificación
$CONNECT = '^(Conectar|Connect)$'
$LOG = Join-Path $env:LOCALAPPDATA 'FortiClient\logs\trace\fortitray.exe_sslvpnlib_1.log'
$script:wasOpen = $false
$script:top = [IntPtr]::Zero

function Out-Line($data) { [Console]::Out.WriteLine(($data | ConvertTo-Json -Compress)); [Console]::Out.Flush() }
function Step($text) { Out-Line @{ step = $text } }

# Ventana principal de FortiClient (también oculta). La accesibilidad se lee de esa misma ventana.
function Get-Forti {
  foreach ($p in Get-Process -Name FortiClient -ErrorAction SilentlyContinue) {
    foreach ($line in [FortiUi]::Windows($p.Id)) {
      $parts = $line -split '\|', 4
      if ($parts[1] -eq 'Chrome_WidgetWin_1' -and $parts[2] -like 'FortiClient*') { return [IntPtr][long]$parts[0] }
    }
  }
  return [IntPtr]::Zero
}
function Get-ErrorWindows { @(Get-Process -Name FortiClient -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -eq 'Error' }) }
# Oculta del todo (sin botón en la barra de tareas).
function Hide-Forti($h) { if ($h -ne [IntPtr]::Zero -and [FortiUi]::IsWindowVisible($h)) { [void][LumaCast.Win]::ShowWindow($h, 0) } }
# Al terminar: si el usuario tenía FortiClient abierto, vuelve a mostrarse; si lo abrió LumaCast, se
# cierra (FortiClient sigue en la bandeja y la VPN la mantiene su servicio).
function Finish-Forti {
  $h = Get-Forti
  if ($h -eq [IntPtr]::Zero) { [FortiUi]::Unveil(); return }
  if ($script:wasOpen) { [FortiUi]::Unveil(); [void][LumaCast.Win]::ShowWindow($h, 4); return }
  # El velo se quita con la ventana ya cerrada u oculta, para que no se vea al salir.
  [void][LumaCast.Win]::PostMessage($h, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)
  for ($i = 0; $i -lt 10; $i++) { Start-Sleep -Milliseconds 100; if (-not [FortiUi]::IsWindow($h)) { break } }
  Hide-Forti $h
  [FortiUi]::Unveil()
}
function Fail($text, $code = 'ui') {
  # Si FortiClient quedó esperando credenciales, se cancela para no dejar el intento abierto.
  $h = Get-Forti
  if ($h -ne [IntPtr]::Zero) { [void][FortiUi]::Press($h, $BUTTON, '^(Cancelar|Cancel)$') }
  Finish-Forti
  Out-Line @{ ok = $false; error = $text; code = $code }
  exit 1
}
function Open-Forti {
  Get-ErrorWindows | Stop-Process -Force -ErrorAction SilentlyContinue
  $h = Get-Forti
  $script:wasOpen = ($h -ne [IntPtr]::Zero) -and [FortiUi]::IsWindowVisible($h)
  # Antes de abrir FortiClient: sus ventanas nacen transparentes y sin botón en la barra de tareas.
  [FortiUi]::Veil()
  [FortiUi]::CoverNow($h)
  if ($h -eq [IntPtr]::Zero) { Start-Process -FilePath $Exe -WorkingDirectory (Split-Path -Parent $Exe) | Out-Null }
  for ($i = 0; $i -lt 300; $i++) {
    $h = Get-Forti
    if ($h -ne [IntPtr]::Zero) {
      # Mientras carga está transparente; se oculta del todo recién cuando está lista.
      if ([FortiUi]::Has($h, $BUTTON, '.')) { Hide-Forti $h; return $h }
    }
    if (Get-ErrorWindows) {
      Get-ErrorWindows | Stop-Process -Force -ErrorAction SilentlyContinue
      Fail 'FortiClient no pudo abrirse en este equipo (error interno de FortiClient). Reinstálalo desde la tuerca.'
    }
    Start-Sleep -Milliseconds 100
  }
  Fail 'FortiClient no abrió su ventana a tiempo.'
}
# Usuario: se escribe directo y se comprueba. Contraseña: se teclea (FortiClient no acepta otra forma)
# y no se puede leer de vuelta, así que se teclea en un campo recién vaciado.
function Set-User($h, $text) {
  for ($try = 0; $try -lt 3; $try++) {
    [void][FortiUi]::SetValue($h, $EDIT, $USER_FIELD, $text)
    Start-Sleep -Milliseconds 200
    if ([FortiUi]::Value($h, $EDIT, $USER_FIELD) -eq $text) { return $true }
  }
  return $false
}
function Set-Password($h, $text) {
  if (-not [FortiUi]::Focus($h, $EDIT, $PASS_FIELD)) { return $false }
  [void][FortiUi]::SetValue($h, $EDIT, $PASS_FIELD, '')
  Start-Sleep -Milliseconds 300
  if ($text) { [FortiUi]::Type($h, $text) }
  Start-Sleep -Milliseconds 300
  return $true
}
# Advertencia de certificado del servidor (ventana nativa de FortiClient): se oculta y se responde «Sí».
function Accept-Certificate {
  $ids = @(Get-Process -Name FortiClient, FortiTray -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
  if (-not $ids) { return $false }
  $windows = $A::RootElement.FindAll($Tree::Children, [System.Windows.Automation.Condition]::TrueCondition) |
    Where-Object { $ids -contains $_.Current.ProcessId -and $_.Current.ClassName -eq '#32770' }
  foreach ($w in $windows) {
    $texts = ($w.FindAll($Tree::Descendants, [System.Windows.Automation.Condition]::TrueCondition) | ForEach-Object { $_.Current.Name }) -join ' '
    if (($w.Current.Name + ' ' + $texts) -notmatch 'Certificate|certificado') { continue }
    [void][LumaCast.Win]::SetWindowPos([IntPtr]$w.Current.NativeWindowHandle, [IntPtr]::Zero, -32000, -32000, 0, 0, 0x0015)
    $buttons = $w.FindAll($Tree::Descendants, (New-Object System.Windows.Automation.PropertyCondition($A::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button)))
    $yes = $buttons | Where-Object { $_.Current.Name -match '^&?(S[ií]|Yes)$' } | Select-Object -First 1
    if ($yes) { $yes.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke(); return $true }
  }
  return $false
}
function Test-Connected {
  $nic = Get-NetAdapter -IncludeHidden -ErrorAction SilentlyContinue | Where-Object { $_.InterfaceDescription -like 'Fortinet SSL VPN*' -and $_.Status -eq 'Up' } | Select-Object -First 1
  if (-not $nic) { return $null }
  $ip = Get-NetIPAddress -InterfaceIndex $nic.ifIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress -notlike '169.254.*' } | Select-Object -First 1
  if ($ip) { return $ip.IPAddress }
  return $null
}
# Líneas nuevas del registro de conexión de FortiClient desde que LumaCast pulsó «Conectar».
function Get-LogSince([long]$offset) {
  if (-not (Test-Path -LiteralPath $LOG)) { return @() }
  try {
    $stream = New-Object IO.FileStream($LOG, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]'ReadWrite, Delete')
    try {
      if ($stream.Length -lt $offset) { $offset = 0 }
      [void]$stream.Seek($offset, [IO.SeekOrigin]::Begin)
      $reader = New-Object IO.StreamReader($stream)
      return @($reader.ReadToEnd() -split "`n")
    } finally { $stream.Dispose() }
  } catch { return @() }
}
function Get-LogSize { if (Test-Path -LiteralPath $LOG) { (Get-Item -LiteralPath $LOG).Length } else { 0 } }
# Códigos de error de FortiClient más comunes, en palabras simples.
function Describe-Error([int]$code) {
  switch ($code) {
    -7105 { return @{ text = 'El firewall rechazó el usuario o la contraseña.'; code = 'auth' } }
    -7200 { return @{ text = 'El firewall rechazó el usuario o la contraseña.'; code = 'auth' } }
    -455  { return @{ text = 'El firewall rechazó el usuario o la contraseña.'; code = 'auth' } }
    -5    { return @{ text = 'No se pudo llegar al firewall de la empresa. Revisa tu conexión a internet.'; code = 'network' } }
    -14   { return @{ text = 'No se pudo llegar al firewall de la empresa. Revisa tu conexión a internet.'; code = 'network' } }
    -6005 { return @{ text = 'La sesión VPN fue rechazada por el firewall (permiso o límite de sesiones).'; code = 'denied' } }
    default { return @{ text = ('FortiClient no pudo conectar (código ' + $code + ').'); code = 'forti' } }
  }
}

if (-not (Test-Path -LiteralPath $Exe)) { Fail 'FortiClient VPN no está instalado.' 'missing' }

if ($Mode -eq 'connect') {
  $creds = [Console]::In.ReadToEnd() | ConvertFrom-Json
  $user = [string]$creds.username
  $pass = [string]$creds.password
  if (-not $user -or -not $pass) { Fail 'Faltan el usuario o la contraseña.' 'auth' }
  $ip = Test-Connected
  if ($ip) { Out-Line @{ ok = $true; ip = $ip; already = $true }; exit 0 }
  Step 'Abriendo FortiClient en segundo plano…'
  $h = Open-Forti
  $deadline = (Get-Date).AddSeconds($Timeout)
  $formBy = (Get-Date).AddSeconds(12)
  $clicked = $false
  $restarted = $false
  $logStart = 0
  while ((Get-Date) -lt $deadline) {
    # Si la ventana quedó en otra vista (por ejemplo «Desconectando…» de antes), se reinicia solo la
    # ventana de FortiClient (la VPN no está conectada) y se vuelve a intentar.
    if (-not $clicked -and -not $restarted -and (Get-Date) -gt $formBy) {
      $restarted = $true
      Step 'Reiniciando la ventana de FortiClient…'
      Get-Process -Name FortiClient -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
      Start-Sleep -Milliseconds 800
      $wasOpen = $script:wasOpen
      $h = Open-Forti
      $script:wasOpen = $wasOpen
      $deadline = (Get-Date).AddSeconds($Timeout)
    }
    $h = Get-Forti
    Hide-Forti $h
    if (Accept-Certificate) { Step 'Aceptando el certificado del firewall…' }
    $ip = Test-Connected
    if ($ip) { Finish-Forti; Out-Line @{ ok = $true; ip = $ip }; exit 0 }
    if ($clicked) {
      # Resultado según el registro de FortiClient.
      $lines = Get-LogSince $logStart
      $failed = $lines | Where-Object { $_ -match 'DoConnect\(\): bRC=0, ErrorCode=(-?\d+)' } | Select-Object -Last 1
      if ($failed -and $failed -match 'ErrorCode=(-?\d+)') { $info = Describe-Error ([int]$Matches[1]); Fail $info.text $info.code }
      if ($lines | Where-Object { $_ -match 'Not trust server certificate' }) { Fail 'FortiClient no aceptó el certificado del firewall.' 'cert' }
      if ($lines | Where-Object { $_ -match 'MISSING_CREDENTIALS' }) { Fail 'FortiClient volvió a pedir la contraseña.' 'retype' }
      if ($h -ne [IntPtr]::Zero) {
        $texts = [FortiUi]::Dump($h)
        if ($texts -match 'Token|C[oó]digo de verificaci|FortiToken') { Fail 'El firewall pide un código de verificación (token). Por ahora conéctate con FortiClient.' 'token' }
      }
    } elseif ($h -ne [IntPtr]::Zero) {
      # Bienvenida de la versión gratuita: «Reconozco…» y «Acepto».
      if ([FortiUi]::Has($h, $BUTTON, '^(Acepto|I accept|Accept)$')) {
        Step 'Aceptando la bienvenida de FortiClient…'
        [void][FortiUi]::Press($h, $CHECK, 'Reconozco|acknowledge')
        Start-Sleep -Milliseconds 300
        [void][FortiUi]::Press($h, $BUTTON, '^(Acepto|I accept|Accept)$')
        Start-Sleep -Milliseconds 800
        continue
      }
      if ([FortiUi]::Has($h, $BUTTON, $CONNECT) -and [FortiUi]::Has($h, $EDIT, $PASS_FIELD)) {
        $vpn = [FortiUi]::Value($h, $COMBO, '^(Nombre de VPN|VPN Name)$')
        if ($Tunnel -and $vpn -and -not $vpn.EndsWith($Tunnel)) {
          Fail ('En FortiClient está elegida otra conexión («' + $vpn + '»). Elige «' + $Tunnel + '» en FortiClient una vez y vuelve a intentar.')
        }
        Step 'Escribiendo tus credenciales…'
        if (-not (Set-User $h $user)) { Fail 'FortiClient no aceptó el nombre de usuario.' }
        if (-not (Set-Password $h $pass)) { Fail 'No se encontró el campo de contraseña en FortiClient.' }
        if ($DryRun) {
          $typed = [FortiUi]::Value($h, $EDIT, $USER_FIELD)
          [void][FortiUi]::SetValue($h, $EDIT, $USER_FIELD, '')
          [void](Set-Password $h '')
          Finish-Forti
          Out-Line @{ ok = ($typed -eq $user); dry = $true; vpn = $vpn; user = $typed }
          exit 0
        }
        $logStart = Get-LogSize
        Step 'Conectando con FortiClient…'
        [void][FortiUi]::Press($h, $BUTTON, $CONNECT)
        $clicked = $true
        Start-Sleep -Milliseconds 800
        continue
      }
    }
    Start-Sleep -Milliseconds 400
  }
  if (-not $clicked) { Fail 'No se encontró el formulario de conexión en FortiClient.' }
  Fail 'FortiClient no terminó de conectar a tiempo.' 'timeout'
}

# Desconectar
if (-not (Test-Connected)) { Out-Line @{ ok = $true; already = $true }; exit 0 }
Step 'Desconectando con FortiClient…'
$h = Open-Forti
$deadline = (Get-Date).AddSeconds(30)
$pressed = $false
while ((Get-Date) -lt $deadline) {
  $h = Get-Forti
  Hide-Forti $h
  if (-not (Test-Connected)) { Finish-Forti; Out-Line @{ ok = $true }; exit 0 }
  if ($h -ne [IntPtr]::Zero -and -not $pressed -and [FortiUi]::Press($h, $BUTTON, '^(Desconectar|Disconnect)$')) { $pressed = $true }
  Start-Sleep -Milliseconds 500
}
Fail 'FortiClient no desconectó a tiempo.' 'timeout'
