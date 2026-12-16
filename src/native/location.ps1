# Ubicación de Windows (GPS, Wi-Fi o red) para el clima de la barra flotante.
# Requiere «Ubicación» activada en Configuración de Windows > Privacidad. Responde una línea JSON.
$ErrorActionPreference = 'SilentlyContinue'
$invariant = [System.Globalization.CultureInfo]::InvariantCulture
try {
  Add-Type -AssemblyName System.Device
  $watcher = New-Object System.Device.Location.GeoCoordinateWatcher([System.Device.Location.GeoPositionAccuracy]::Default)
  [void]$watcher.TryStart($false, [TimeSpan]::FromSeconds(3))
  $deadline = (Get-Date).AddSeconds(10)
  while ((Get-Date) -lt $deadline -and $watcher.Permission -ne 'Denied' -and ($watcher.Status -ne 'Ready' -or $watcher.Position.Location.IsUnknown)) { Start-Sleep -Milliseconds 200 }
  $location = $watcher.Position.Location
  if ($watcher.Permission -eq 'Denied') { '{"error":"denied"}' }
  elseif ($location -and -not $location.IsUnknown) {
    '{"lat":' + $location.Latitude.ToString($invariant) + ',"lon":' + $location.Longitude.ToString($invariant) + ',"accuracy":' + $location.HorizontalAccuracy.ToString($invariant) + '}'
  } else { '{"error":"unavailable"}' }
  $watcher.Stop()
} catch { '{"error":"unavailable"}' }
