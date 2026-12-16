# Monitor de red para la barra flotante de LumaCast. Escribe una línea JSON por segundo con
# el adaptador activo (Wi-Fi o cable), bytes acumulados, señal Wi-Fi y latencia (ms).
# Destino de la latencia: LUMACAST_PING_TARGET (receptor configurado) o la puerta de enlace.
$ErrorActionPreference = 'SilentlyContinue'
$invariant = [System.Globalization.CultureInfo]::InvariantCulture
$ping = New-Object System.Net.NetworkInformation.Ping
$target = $env:LUMACAST_PING_TARGET
$wifi = @{ ssid = ''; signal = $null }
$tick = 0
function Quote([string]$value) { '"' + ($value -replace '\\', '\\' -replace '"', '\"') + '"' }
while ($true) {
  $interfaces = [System.Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces() | Where-Object {
    $_.OperationalStatus -eq 'Up' -and ($_.NetworkInterfaceType -eq 'Wireless80211' -or $_.NetworkInterfaceType -eq 'Ethernet' -or $_.NetworkInterfaceType -eq 'GigabitEthernet') -and
    $_.Description -notmatch 'Virtual|Hyper-V|VMware|VirtualBox|Loopback|TAP|VPN|Bluetooth|WAN Miniport'
  }
  $active = $interfaces | Where-Object { @($_.GetIPProperties().GatewayAddresses | Where-Object { $_.Address.AddressFamily -eq 'InterNetwork' -and $_.Address.ToString() -ne '0.0.0.0' }).Count -gt 0 } | Select-Object -First 1
  if (-not $active) { $active = $interfaces | Select-Object -First 1 }
  $kind = 'none'; $rx = 0; $tx = 0; $gateway = ''
  if ($active) {
    $kind = if ($active.NetworkInterfaceType -eq 'Wireless80211') { 'wifi' } else { 'ethernet' }
    $stats = $active.GetIPStatistics(); $rx = $stats.BytesReceived; $tx = $stats.BytesSent
    $gw = $active.GetIPProperties().GatewayAddresses | Where-Object { $_.Address.AddressFamily -eq 'InterNetwork' } | Select-Object -First 1
    if ($gw) { $gateway = $gw.Address.ToString() }
  }
  # Señal y nombre de la red Wi-Fi cada 5 s (netsh es lento). Funciona en Windows en cualquier idioma.
  if ($kind -eq 'wifi' -and ($tick % 5) -eq 0) {
    $wifi = @{ ssid = ''; signal = $null }
    foreach ($line in (netsh wlan show interfaces)) {
      if ($line -match '^\s*SSID\s*:\s*(.+?)\s*$') { $wifi.ssid = $Matches[1] }
      elseif ($line -match '^\s*[^:]+:\s*(\d{1,3})\s*%\s*$') { $wifi.signal = [int]$Matches[1] }
    }
  }
  # Primero el receptor (latencia real de la proyección); si no responde, el router.
  $latency = 'null'; $via = ''
  foreach ($candidate in @(@($target, 'receiver'), @($gateway, 'router'))) {
    if (-not $candidate[0] -or $latency -ne 'null') { continue }
    try { $reply = $ping.Send($candidate[0], 700); if ($reply.Status -eq 'Success') { $latency = [string]$reply.RoundtripTime; $via = $candidate[1] } } catch {}
  }
  $signal = if ($kind -eq 'wifi' -and $wifi.signal -ne $null) { [string]$wifi.signal } else { 'null' }
  $ssid = if ($kind -eq 'wifi') { $wifi.ssid } else { '' }
  $now = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  [Console]::Out.WriteLine('{"kind":' + (Quote $kind) + ',"ssid":' + (Quote $ssid) + ',"signal":' + $signal + ',"rx":' + $rx.ToString($invariant) + ',"tx":' + $tx.ToString($invariant) + ',"ping":' + $latency + ',"via":' + (Quote $via) + ',"at":' + $now + '}')
  [Console]::Out.Flush()
  $tick++
  Start-Sleep -Milliseconds 1000
}
