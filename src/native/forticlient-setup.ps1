# FortiClient VPN para LumaCast: estado, última versión publicada, instalación y actualización.
# Lo usan el instalador de LumaCast (customInstall) y el panel VPN.
#   -Mode status   versión instalada (sin descargar nada)
#   -Mode latest   descarga el instalador oficial, verifica la firma y devuelve su versión
#   -Mode install  instala FortiClient VPN si falta (pide permiso de administrador)
#   -Mode uninstall quita FortiClient VPN y sus conexiones (pide permiso de administrador)
#   -Mode update   reinstala con la última versión si es más nueva, conservando las conexiones
# Solo se usa el enlace oficial de Fortinet y solo se ejecuta un archivo firmado por Fortinet, Inc.
# El resultado se escribe como JSON en -Result (si se indica) y en la salida.
param(
  [ValidateSet('status', 'latest', 'install', 'update', 'uninstall')][string]$Mode = 'status',
  [string]$Result = '',
  [switch]$Elevated
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
# Sin barra de progreso: con la ventana oculta, Invoke-WebRequest la dibuja igual y descarga muy lento.
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$OfficialUrl = 'https://links.fortinet.com/forticlient/win/vpnagent'
$TunnelsKey = 'HKLM\SOFTWARE\Fortinet\FortiClient\Sslvpn\Tunnels'

function Write-Result($data) {
  $json = $data | ConvertTo-Json -Compress -Depth 4
  if ($Result) { [IO.File]::WriteAllText($Result, $json, (New-Object Text.UTF8Encoding($false))) }
  Write-Output $json
}
function Get-Installed {
  $keys = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'
  $app = Get-ItemProperty $keys -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like 'FortiClient*' } | Select-Object -First 1
  if (-not $app) { return $null }
  [pscustomobject]@{ name = $app.DisplayName; version = $app.DisplayVersion; productCode = $(if ($app.PSChildName -match '^\{[0-9A-Fa-f-]{36}\}$') { $app.PSChildName } else { '' }) }
}
function Test-Admin { ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator) }
function Compare-Version($a, $b) {
  $x = "$a".Split('.') | ForEach-Object { [int]("0$_" -replace '\D', '') }; $y = "$b".Split('.') | ForEach-Object { [int]("0$_" -replace '\D', '') }
  for ($i = 0; $i -lt [Math]::Max($x.Count, $y.Count); $i++) { $p = $(if ($i -lt $x.Count) { $x[$i] } else { 0 }); $q = $(if ($i -lt $y.Count) { $y[$i] } else { 0 }); if ($p -ne $q) { return [Math]::Sign($p - $q) } }
  return 0
}
# Descarga el instalador oficial en una carpeta nueva y solo lo acepta con firma válida de Fortinet, Inc.
function Get-OfficialInstaller {
  $dir = Join-Path $env:TEMP ('lumacast-forticlient-' + [guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $dir | Out-Null
  $file = Join-Path $dir 'FortiClientVPNInstaller.exe'
  $response = Invoke-WebRequest -Uri $OfficialUrl -OutFile $file -UseBasicParsing -PassThru -TimeoutSec 300
  $signature = Get-AuthenticodeSignature -FilePath $file
  if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch '(^|, )CN="?Fortinet, Inc\."?(,|$)') {
    Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue
    throw 'El instalador descargado no tiene una firma válida de Fortinet; no se ejecutó.'
  }
  [pscustomobject]@{ dir = $dir; file = $file; version = (Get-Item $file).VersionInfo.ProductVersion; lastModified = "$($response.Headers['Last-Modified'])" }
}
# Instalación sin ventanas: el instalador oficial reenvía --msiparams al instalador de Windows (MSI).
# Si alguna versión no lo respeta, se muestra el asistente de FortiClient y basta con seguirlo.
function Install-FortiClient {
  $setup = Get-OfficialInstaller
  try {
    $process = Start-Process -FilePath $setup.file -ArgumentList '--msiparams', '"/qn REBOOT=ReallySuppress"' -WindowStyle Hidden -PassThru
    if (-not $process.WaitForExit(20 * 60 * 1000)) { throw 'La instalación de FortiClient tardó más de 20 minutos.' }
    # El instalador puede dejar msiexec trabajando unos segundos más.
    for ($i = 0; $i -lt 60 -and -not (Get-Installed); $i++) { Start-Sleep -Seconds 2 }
    $installed = Get-Installed
    if (-not $installed) { throw 'FortiClient VPN no quedó instalado.' }
    return [pscustomobject]@{ installed = $installed; downloaded = $setup.version }
  } finally { Remove-Item -LiteralPath $setup.dir -Recurse -Force -ErrorAction SilentlyContinue }
}

try {
  if ($Mode -eq 'status') { Write-Result @{ ok = $true; installed = Get-Installed }; exit 0 }
  if ($Mode -eq 'latest') {
    $setup = Get-OfficialInstaller
    Remove-Item -LiteralPath $setup.dir -Recurse -Force -ErrorAction SilentlyContinue
    Write-Result @{ ok = $true; latest = $setup.version; lastModified = $setup.lastModified; installed = Get-Installed }; exit 0
  }
  $before = Get-Installed
  if ($Mode -eq 'install' -and $before) { Write-Result @{ ok = $true; already = $true; installed = $before }; exit 0 }

  # update: si la versión oficial no es más nueva, no se pide permiso de administrador.
  if ($Mode -eq 'update' -and -not (Test-Admin) -and -not $Elevated) {
    $check = Get-OfficialInstaller
    Remove-Item -LiteralPath $check.dir -Recurse -Force -ErrorAction SilentlyContinue
    if ($before -and (Compare-Version $check.version $before.version) -le 0) { Write-Result @{ ok = $true; upToDate = $true; installed = $before; latest = $check.version }; exit 0 }
  }

  # Instalar o actualizar necesita administrador: se vuelve a abrir este script elevado (una confirmación de Windows).
  if (-not (Test-Admin)) {
    if ($Elevated) { throw 'Se necesita permiso de administrador.' }
    $out = $(if ($Result) { $Result } else { Join-Path $env:TEMP ('lumacast-forticlient-' + [guid]::NewGuid().ToString('N') + '.json') })
    try {
      $p = Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -Verb RunAs -WindowStyle Hidden -Wait -PassThru -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"", '-Mode', $Mode, '-Result', "`"$out`"", '-Elevated')
    } catch { Write-Result @{ ok = $false; canceled = $true; error = 'Se canceló el permiso de administrador.' }; exit 2 }
    if (Test-Path -LiteralPath $out) { $text = Get-Content -LiteralPath $out -Raw; if (-not $Result) { Remove-Item -LiteralPath $out -Force }; Write-Output $text; exit $p.ExitCode }
    Write-Result @{ ok = $false; error = 'FortiClient no respondió.' }; exit 1
  }

  if ($Mode -eq 'uninstall') {
    if ($before) {
      if (-not $before.productCode) { throw 'Quita FortiClient desde Configuración de Windows › Aplicaciones.' }
      $u = Start-Process -FilePath msiexec.exe -ArgumentList '/x', $before.productCode, '/qn', 'REBOOT=ReallySuppress' -Wait -PassThru -WindowStyle Hidden
      if ($u.ExitCode -notin 0, 1605, 3010) { throw "No se pudo quitar FortiClient (código $($u.ExitCode))." }
    }
    Write-Result @{ ok = $true; removed = $true; installed = $null }; exit 0
  }

  if ($Mode -eq 'install') { $done = Install-FortiClient; Write-Result @{ ok = $true; installed = $done.installed }; exit 0 }

  # update: solo si la versión oficial es más nueva que la instalada. FortiClient no se actualiza
  # sobre sí mismo con este instalador (si lo encuentra, termina), así que se desinstala la versión
  # anterior y se instala la nueva, guardando y restaurando las conexiones VPN creadas.
  $setup = Get-OfficialInstaller
  Remove-Item -LiteralPath $setup.dir -Recurse -Force -ErrorAction SilentlyContinue
  if ($before -and (Compare-Version $setup.version $before.version) -le 0) { Write-Result @{ ok = $true; upToDate = $true; installed = $before; latest = $setup.version }; exit 0 }
  $backup = Join-Path $env:TEMP ('lumacast-forticlient-tunnels-' + [guid]::NewGuid().ToString('N') + '.reg')
  $hasTunnels = $false
  if ($before) {
    & reg.exe export $TunnelsKey $backup /y | Out-Null; $hasTunnels = ($LASTEXITCODE -eq 0)
    if (-not $before.productCode) { throw 'No se encontró cómo desinstalar la versión anterior de FortiClient.' }
    $u = Start-Process -FilePath msiexec.exe -ArgumentList '/x', $before.productCode, '/qn', 'REBOOT=ReallySuppress' -Wait -PassThru -WindowStyle Hidden
    if ($u.ExitCode -notin 0, 1605, 3010) { throw "No se pudo desinstalar la versión anterior (código $($u.ExitCode))." }
  }
  try { $done = Install-FortiClient }
  finally { if ($hasTunnels) { & reg.exe import $backup 2>$null | Out-Null; Remove-Item -LiteralPath $backup -Force -ErrorAction SilentlyContinue } }
  Write-Result @{ ok = $true; updated = $true; previous = $before.version; installed = $done.installed }; exit 0
} catch {
  Write-Result @{ ok = $false; error = "$($_.Exception.Message)"; installed = Get-Installed }; exit 1
}
