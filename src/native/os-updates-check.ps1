# Cuenta las actualizaciones de Windows pendientes para el aviso de la barra flotante.
# Solo consulta: no descarga, no instala, no cambia la configuración ni quita pausas.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
try {
  try { (Get-Process -Id $PID).PriorityClass = 'BelowNormal' } catch {}
  $session = New-Object -ComObject Microsoft.Update.Session
  $session.ClientApplicationID = 'LumaCast'
  $found = $session.CreateUpdateSearcher().Search('IsInstalled=0 and IsHidden=0')
  $pending = 0
  foreach ($update in $found.Updates) {
    # Igual que en «Actualizaciones S.O»: opcionales, controladores y versiones nuevas no cuentan.
    # Tampoco las definiciones del antivirus (Windows las instala solo, varias veces al día).
    if ($update.BrowseOnly -or $update.Type -eq 2 -or $update.RebootRequired) { continue }
    $skip = $false
    foreach ($category in $update.Categories) {
      if ($category.CategoryID -in 'e0789628-ce08-4437-be74-2495b842f43b', '3689bdc8-b205-4af4-8d4a-a63924c5e9d5') { $skip = $true }
    }
    if (-not $skip) { $pending++ }
  }
  @{ ok = $true; pending = $pending } | ConvertTo-Json -Compress
} catch { @{ ok = $false; pending = 0; error = [string]$_.Exception.Message } | ConvertTo-Json -Compress }
