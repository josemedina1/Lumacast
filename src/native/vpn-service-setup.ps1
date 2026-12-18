# Servicio «LumaCast VPN» (herramienta VPN de LumaCast). Lo usan el instalador y el panel VPN.
#   -Mode status     : ¿instalado?, ¿en marcha?, versión y si hay conexión configurada (sin permisos).
#   -Mode install    : copia el servicio y OpenConnect a «Archivos de programa\LumaCast VPN», crea
#                      el servicio de Windows y lo inicia. Pide permiso de administrador una vez.
#   -Mode configure  : guarda la conexión definida por Soporte TI (-Config, JSON en base64) e instala
#                      el servicio si falta. Pide permiso de administrador.
#   -Mode uninstall  : detiene y quita el servicio y sus archivos.
# Resultado: una línea JSON (también en -Result, para el proceso elevado).
param(
  [ValidateSet('status', 'install', 'configure', 'uninstall')][string]$Mode = 'status',
  [string]$ServiceExe = '',
  [string]$OpenConnectDir = '',
  [string]$Config = '',
  [string]$Result = '',
  [switch]$Elevated
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
$ProgressPreference = 'SilentlyContinue'
$Name = 'LumaCastVPN'
$Dest = Join-Path $env:ProgramFiles 'LumaCast VPN'

function Write-Result($data) {
  $json = $data | ConvertTo-Json -Compress -Depth 4
  if ($Result) { [IO.File]::WriteAllText($Result, $json, (New-Object Text.UTF8Encoding $false)) }
  Write-Output $json
}

function Get-Status {
  $svc = Get-Service -Name $Name -ErrorAction SilentlyContinue
  $exe = Join-Path $Dest 'LumaCastVpnService.exe'
  $version = ''
  if (Test-Path $exe) { $version = (Get-Item $exe).VersionInfo.FileVersion }
  @{ ok = $true; installed = [bool]$svc; running = [bool]($svc -and $svc.Status -eq 'Running'); version = "$version"; configured = (Test-Path (Join-Path $Dest 'config.json')); folder = $Dest }
}

# Conexión de Soporte TI: mismos límites que el servicio y que LumaCast (src/vpn.js).
function Read-Config([string]$encoded) {
  $text = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($encoded))
  $data = $text | ConvertFrom-Json
  $name = "$($data.name)"; $server = "$($data.server)"; $port = [int]$data.port; $pin = "$($data.pin)"
  if ($name -notmatch '^[A-Za-z0-9áéíóúñÁÉÍÓÚÑ _.-]{1,40}$') { throw 'Nombre de la conexión no válido.' }
  if ($server -notmatch '^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$') { throw 'Servidor no válido.' }
  if ($port -lt 1 -or $port -gt 65535) { throw 'Puerto no válido.' }
  if ($pin -notmatch '^pin-sha256:[A-Za-z0-9+/]{43}=$') { throw 'Huella del certificado no válida.' }
  [ordered]@{ name = $name; server = $server; port = $port; pin = $pin }
}

function Stop-VpnService {
  $svc = Get-Service -Name $Name -ErrorAction SilentlyContinue
  if ($svc -and $svc.Status -ne 'Stopped') {
    Stop-Service -Name $Name -Force -ErrorAction SilentlyContinue
    try { $svc.WaitForStatus('Stopped', [TimeSpan]::FromSeconds(30)) } catch {}
  }
  Get-Process -Name openconnect, LumaCastVpnService -ErrorAction SilentlyContinue |
    Where-Object { $_.Path -and $_.Path.StartsWith($Dest, [StringComparison]::OrdinalIgnoreCase) } |
    Stop-Process -Force -ErrorAction SilentlyContinue
}

function Install-VpnService {
  if (-not (Test-Path $ServiceExe)) { throw "No se encontró el servicio VPN ($ServiceExe)." }
  if (-not (Test-Path (Join-Path $OpenConnectDir 'openconnect.exe'))) { throw "No se encontró OpenConnect ($OpenConnectDir)." }
  Stop-VpnService
  New-Item -ItemType Directory -Force -Path (Join-Path $Dest 'openconnect') | Out-Null
  Copy-Item -LiteralPath $ServiceExe -Destination (Join-Path $Dest 'LumaCastVpnService.exe') -Force
  Get-ChildItem -LiteralPath $OpenConnectDir -File | Copy-Item -Destination (Join-Path $Dest 'openconnect') -Force
  $bin = '"' + (Join-Path $Dest 'LumaCastVpnService.exe') + '"'
  if (Get-Service -Name $Name -ErrorAction SilentlyContinue) {
    & sc.exe config $Name binPath= $bin start= auto | Out-Null
  } else {
    New-Service -Name $Name -BinaryPathName $bin -DisplayName 'LumaCast VPN' -StartupType Automatic -Description 'Conecta la VPN de la empresa desde LumaCast (OpenConnect).' | Out-Null
  }
  # Si el servicio falla, Windows lo reinicia.
  & sc.exe failure $Name reset= 86400 actions= restart/5000/restart/5000/restart/30000 | Out-Null
  Start-Service -Name $Name
}

try {
  if ($Mode -eq 'status') { Write-Result (Get-Status); exit 0 }

  $settings = $null
  if ($Mode -eq 'configure') { $settings = Read-Config $Config }

  $admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  if (-not $admin) {
    if ($Elevated) { throw 'Se necesita permiso de administrador.' }
    # Se repite como administrador (Windows lo pregunta una vez) y se lee su resultado.
    $out = Join-Path ([IO.Path]::GetTempPath()) ('lumacast-vpn-' + [guid]::NewGuid().ToString('N') + '.json')
    $q = { param($v) '"' + ($v -replace '"', '') + '"' }
    $args_ = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', (& $q $PSCommandPath), '-Mode', $Mode, '-Result', (& $q $out), '-Elevated')
    if ($ServiceExe) { $args_ += @('-ServiceExe', (& $q $ServiceExe)) }
    if ($OpenConnectDir) { $args_ += @('-OpenConnectDir', (& $q $OpenConnectDir)) }
    if ($Config) { $args_ += @('-Config', $Config) }
    try { $p = Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -ArgumentList $args_ -Verb RunAs -WindowStyle Hidden -Wait -PassThru }
    catch { Write-Result @{ ok = $false; cancelled = $true; error = 'Se canceló el permiso de administrador.' }; exit 1 }
    if (Test-Path $out) { $text = [IO.File]::ReadAllText($out); Remove-Item $out -Force; Write-Output $text; exit $p.ExitCode }
    Write-Result @{ ok = $false; error = 'La instalación del servicio VPN no respondió.' }; exit 1
  }

  if ($Mode -eq 'uninstall') {
    Stop-VpnService
    if (Get-Service -Name $Name -ErrorAction SilentlyContinue) { & sc.exe delete $Name | Out-Null }
    Remove-Item -LiteralPath $Dest -Recurse -Force -ErrorAction SilentlyContinue
    Write-Result @{ ok = $true; removed = $true }; exit 0
  }

  # Se instala (o se actualiza) si falta, o si el que trae LumaCast es de otra versión que el instalado.
  $installed = Join-Path $Dest 'LumaCastVpnService.exe'
  $outdated = $ServiceExe -and (Test-Path $ServiceExe) -and (-not (Test-Path $installed) -or (Get-Item $ServiceExe).VersionInfo.FileVersion -ne (Get-Item $installed).VersionInfo.FileVersion)
  if ($Mode -eq 'install' -or $outdated -or -not (Get-Service -Name $Name -ErrorAction SilentlyContinue)) { Install-VpnService }
  if ($settings) {
    New-Item -ItemType Directory -Force -Path $Dest | Out-Null
    [IO.File]::WriteAllText((Join-Path $Dest 'config.json'), ($settings | ConvertTo-Json -Compress), (New-Object Text.UTF8Encoding $false))
  }
  $status = Get-Status
  if ($status.installed -and -not $status.running) { Start-Service -Name $Name; $status = Get-Status }
  Write-Result $status
  exit 0
} catch {
  Write-Result @{ ok = $false; error = "$($_.Exception.Message)" }
  exit 1
}
