# Servicio «LumaCast Actualizaciones» (herramienta Actualizaciones S.O). Lo usan el instalador y LumaCast.
#   -Mode status    : ¿instalado?, ¿en marcha? y versión (sin permisos).
#   -Mode install   : copia el servicio a «Archivos de programa\LumaCast Actualizaciones», crea el
#                     servicio de Windows (cuenta del sistema) y lo inicia. Pide permiso de
#                     administrador una vez (el instalador de LumaCast ya lo tiene).
#   -Mode update    : como install, pero solo si el servicio ya está instalado y el nuevo es más
#                     reciente (lo usan las actualizaciones automáticas de LumaCast).
#   -Mode uninstall : detiene y quita el servicio y sus archivos.
# Resultado: una línea JSON (también en -Result, para el proceso elevado).
param(
  [ValidateSet('status', 'install', 'update', 'uninstall')][string]$Mode = 'status',
  [string]$ServiceExe = '',
  [string]$Result = '',
  [switch]$Elevated
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
$ProgressPreference = 'SilentlyContinue'
$Name = 'LumaCastUpdates'
$Dest = Join-Path $env:ProgramFiles 'LumaCast Actualizaciones'

function Write-Result($data) {
  $json = $data | ConvertTo-Json -Compress -Depth 4
  if ($Result) { [IO.File]::WriteAllText($Result, $json, (New-Object Text.UTF8Encoding $false)) }
  Write-Output $json
}

function Get-Status {
  $svc = Get-Service -Name $Name -ErrorAction SilentlyContinue
  $exe = Join-Path $Dest 'LumaCastUpdatesService.exe'
  $version = ''
  if (Test-Path $exe) { $version = (Get-Item $exe).VersionInfo.FileVersion }
  @{ ok = $true; installed = [bool]$svc; running = [bool]($svc -and $svc.Status -eq 'Running'); version = "$version" }
}

function Stop-UpdatesService {
  $svc = Get-Service -Name $Name -ErrorAction SilentlyContinue
  if ($svc -and $svc.Status -ne 'Stopped') {
    Stop-Service -Name $Name -Force -ErrorAction SilentlyContinue
    try { $svc.WaitForStatus('Stopped', [TimeSpan]::FromSeconds(30)) } catch {}
  }
  Get-Process -Name LumaCastUpdatesService -ErrorAction SilentlyContinue |
    Where-Object { $_.Path -and $_.Path.StartsWith($Dest, [StringComparison]::OrdinalIgnoreCase) } |
    Stop-Process -Force -ErrorAction SilentlyContinue
}

function Install-UpdatesService {
  if (-not (Test-Path $ServiceExe)) { throw "No se encontró el servicio de actualizaciones ($ServiceExe)." }
  Stop-UpdatesService
  New-Item -ItemType Directory -Force -Path $Dest | Out-Null
  Copy-Item -LiteralPath $ServiceExe -Destination (Join-Path $Dest 'LumaCastUpdatesService.exe') -Force
  $bin = '"' + (Join-Path $Dest 'LumaCastUpdatesService.exe') + '"'
  if (Get-Service -Name $Name -ErrorAction SilentlyContinue) {
    & sc.exe config $Name binPath= $bin start= auto | Out-Null
  } else {
    New-Service -Name $Name -BinaryPathName $bin -DisplayName 'LumaCast Actualizaciones' -StartupType Automatic -Description 'Mantiene Windows actualizado desde LumaCast (busca e instala las actualizaciones una vez al mes).' | Out-Null
  }
  & sc.exe failure $Name reset= 86400 actions= restart/5000/restart/5000/restart/30000 | Out-Null
  Start-Service -Name $Name
}

try {
  if ($Mode -eq 'status') { Write-Result (Get-Status); exit 0 }
  if ($Mode -eq 'update') {
    # Sin servicio o ya al día: no se pide permiso de administrador.
    $current = Get-Status
    $new = if ($ServiceExe -and (Test-Path $ServiceExe)) { [version](Get-Item $ServiceExe).VersionInfo.FileVersion } else { $null }
    if (-not $current.installed -or -not $new -or ($current.version -and [version]$current.version -ge $new)) { $current.updated = $false; Write-Result $current; exit 0 }
  }

  $admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  if (-not $admin) {
    if ($Elevated) { throw 'Se necesita permiso de administrador.' }
    # Se repite como administrador (Windows lo pregunta una vez) y se lee su resultado.
    $out = Join-Path ([IO.Path]::GetTempPath()) ('lumacast-updates-' + [guid]::NewGuid().ToString('N') + '.json')
    $q = { param($v) '"' + ($v -replace '"', '') + '"' }
    $args_ = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', (& $q $PSCommandPath), '-Mode', $Mode, '-Result', (& $q $out), '-Elevated')
    if ($ServiceExe) { $args_ += @('-ServiceExe', (& $q $ServiceExe)) }
    try { $p = Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -ArgumentList $args_ -Verb RunAs -WindowStyle Hidden -Wait -PassThru }
    catch { Write-Result @{ ok = $false; cancelled = $true; error = 'Se canceló el permiso de administrador.' }; exit 1 }
    if (Test-Path $out) { $text = [IO.File]::ReadAllText($out); Remove-Item $out -Force; Write-Output $text; exit $p.ExitCode }
    Write-Result @{ ok = $false; error = 'La instalación del servicio de actualizaciones no respondió.' }; exit 1
  }

  if ($Mode -eq 'uninstall') {
    Stop-UpdatesService
    if (Get-Service -Name $Name -ErrorAction SilentlyContinue) { & sc.exe delete $Name | Out-Null }
    Remove-Item -LiteralPath $Dest -Recurse -Force -ErrorAction SilentlyContinue
    Write-Result @{ ok = $true; removed = $true }; exit 0
  }

  Install-UpdatesService
  Write-Result (Get-Status)
  exit 0
} catch {
  Write-Result @{ ok = $false; error = "$($_.Exception.Message)" }
  exit 1
}
