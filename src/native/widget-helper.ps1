# Ayudante de la barra flotante: UN solo proceso (antes eran dos de ~65 MB cada uno) para
#   - la red: con «net on [destino]» escribe cada segundo una línea «N {json}» con el adaptador
#     activo, bytes acumulados, señal Wi-Fi y latencia (al receptor configurado o al router);
#     «net off» la detiene.
#   - el fondo detrás de la barra: «x y ancho alto» (píxeles físicos) responde «B promedio dispersión»
#     (brillo de 0 a 1). Solo se copia ese rectángulo; la barra usa protección de contenido, así que
#     no aparece en la copia.
#   - los programas a pantalla completa: con «fs on [pid de LumaCast]» avisa «F modo x y ancho alto»
#     cuando cambia (0 = no hay, 1 = pantalla completa o sin bordes, 2 = exclusiva: juegos y
#     presentaciones), para que la barra no se ponga encima de un juego. «fs off» lo detiene.
# Corre con prioridad baja para no quitarle fluidez a los demás programas.
$ErrorActionPreference = 'SilentlyContinue'
try { (Get-Process -Id $PID).PriorityClass = 'BelowNormal' } catch {}
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
public static class LumaBackdrop {
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [StructLayout(LayoutKind.Sequential)] struct Box { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] struct MonitorInfo { public int Size; public Box Monitor, Work; public int Flags; }
  [DllImport("shell32.dll")] static extern int SHQueryUserNotificationState(out int state);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr window, out Box rect);
  [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr window, uint flags);
  [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr monitor, ref MonitorInfo info);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr window, int index);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, System.Text.StringBuilder name, int length);
  // ¿La ventana en uso ocupa toda la pantalla? No cuentan el escritorio, la barra de tareas, las
  // ventanas de LumaCast ni una ventana normal maximizada con la barra de tareas oculta.
  public static string Fullscreen(uint own) {
    int state; if (SHQueryUserNotificationState(out state) != 0) state = 0;
    bool exclusive = state == 3 || state == 4;
    var window = GetForegroundWindow();
    if (window == IntPtr.Zero) return exclusive ? "2 0 0 0 0" : "0";
    uint pid; GetWindowThreadProcessId(window, out pid);
    var info = new MonitorInfo(); info.Size = Marshal.SizeOf(typeof(MonitorInfo));
    Box rect;
    if (!GetMonitorInfo(MonitorFromWindow(window, 2), ref info) || !GetWindowRect(window, out rect)) return exclusive ? "2 0 0 0 0" : "0";
    var screen = info.Monitor;
    string where = " " + screen.Left + " " + screen.Top + " " + (screen.Right - screen.Left) + " " + (screen.Bottom - screen.Top);
    if (exclusive) return "2" + where;
    if (pid == own) return "0";
    var name = new System.Text.StringBuilder(64); GetClassName(window, name, 64);
    switch (name.ToString()) { case "Progman": case "WorkerW": case "Shell_TrayWnd": case "Shell_SecondaryTrayWnd": case "XamlExplorerHostIslandWindow": case "ForegroundStaging": case "Windows.UI.Core.CoreWindow": return "0"; }
    int style = GetWindowLong(window, -16);
    bool normal = (style & 0x01000000) != 0 && (style & 0x00C00000) == 0x00C00000;
    bool covers = rect.Left <= screen.Left && rect.Top <= screen.Top && rect.Right >= screen.Right && rect.Bottom >= screen.Bottom;
    return covers && !normal ? "1" + where : "0";
  }
  // Pedidos de LumaCast leídos en un hilo aparte: así la red puede salir cada segundo mientras se espera.
  static readonly System.Collections.Concurrent.BlockingCollection<string> lines = new System.Collections.Concurrent.BlockingCollection<string>();
  public static void Init() {
    try { SetProcessDPIAware(); } catch { }
    var reader = new System.Threading.Thread(() => {
      try { string line; var input = Console.In; while ((line = input.ReadLine()) != null) lines.Add(line); } catch { }
      lines.CompleteAdding();
    });
    reader.IsBackground = true; reader.Start();
  }
  // Siguiente pedido (o "" si no llegó nada en ese tiempo); null si LumaCast cerró la conexión.
  public static string Next(int milliseconds) {
    string line;
    if (lines.TryTake(out line, milliseconds)) return line;
    return lines.IsCompleted ? null : "";
  }
  public static string Sample(int x, int y, int w, int h) {
    if (w <= 0 || h <= 0 || w > 4000 || h > 4000) return "";
    using (var bmp = new Bitmap(w, h, PixelFormat.Format32bppArgb)) {
      using (var g = Graphics.FromImage(bmp)) g.CopyFromScreen(x, y, 0, 0, new Size(w, h));
      var data = bmp.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
      try {
        var row = new byte[data.Stride];
        double sum = 0, squares = 0; long count = 0;
        int step = Math.Max(1, Math.Min(w, h) / 24);
        for (int yy = 0; yy < h; yy += step) {
          Marshal.Copy(IntPtr.Add(data.Scan0, yy * data.Stride), row, 0, data.Stride);
          for (int xx = 0; xx < w; xx += step) {
            int i = xx * 4;
            double v = (0.0722 * row[i] + 0.7152 * row[i + 1] + 0.2126 * row[i + 2]) / 255.0;
            sum += v; squares += v * v; count++;
          }
        }
        if (count == 0) return "";
        double mean = sum / count;
        double spread = Math.Sqrt(Math.Max(0, squares / count - mean * mean));
        return mean.ToString("0.0000", System.Globalization.CultureInfo.InvariantCulture) + " " + spread.ToString("0.0000", System.Globalization.CultureInfo.InvariantCulture);
      } finally { bmp.UnlockBits(data); }
    }
  }
}
'@
[LumaBackdrop]::Init()
$invariant = [System.Globalization.CultureInfo]::InvariantCulture
$ping = New-Object System.Net.NetworkInformation.Ping
$wifi = @{ ssid = ''; signal = $null }
function Quote([string]$value) { '"' + ($value -replace '\\', '\\' -replace '"', '\"') + '"' }
function Get-NetworkLine([string]$target, [int]$tick) {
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
  # Señal y nombre de la red Wi-Fi cada 10 s (netsh es lento). Funciona en Windows en cualquier idioma.
  if ($kind -eq 'wifi' -and ($tick % 10) -eq 0) {
    $script:wifi = @{ ssid = ''; signal = $null }
    foreach ($line in (netsh wlan show interfaces)) {
      if ($line -match '^\s*SSID\s*:\s*(.+?)\s*$') { $script:wifi.ssid = $Matches[1] }
      elseif ($line -match '^\s*[^:]+:\s*(\d{1,3})\s*%\s*$') { $script:wifi.signal = [int]$Matches[1] }
    }
  }
  # Primero el receptor (latencia real de la proyección); si no responde, el router.
  $latency = 'null'; $via = ''
  foreach ($candidate in @(@($target, 'receiver'), @($gateway, 'router'))) {
    if (-not $candidate[0] -or $latency -ne 'null') { continue }
    try { $reply = $ping.Send($candidate[0], 700); if ($reply.Status -eq 'Success') { $latency = [string]$reply.RoundtripTime; $via = $candidate[1] } } catch {}
  }
  $signal = if ($kind -eq 'wifi' -and $script:wifi.signal -ne $null) { [string]$script:wifi.signal } else { 'null' }
  $ssid = if ($kind -eq 'wifi') { $script:wifi.ssid } else { '' }
  $now = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  'N {"kind":' + (Quote $kind) + ',"ssid":' + (Quote $ssid) + ',"signal":' + $signal + ',"rx":' + $rx.ToString($invariant) + ',"tx":' + $tx.ToString($invariant) + ',"ping":' + $latency + ',"via":' + (Quote $via) + ',"at":' + $now + '}'
}

[Console]::Out.WriteLine('R')
[Console]::Out.Flush()
$fullOn = $false; $fullLast = ''; $fullNext = [DateTime]::MinValue; $own = [uint32]0
$networkOn = $false; $target = ''; $next = [DateTime]::MinValue; $tick = 0
while ($true) {
  # Espera pedidos sin gastar procesador; entre medio, la muestra de red de cada segundo.
  $line = [LumaBackdrop]::Next(60)
  if ($null -eq $line) { break }
  if ($line -ne '') {
    $line = $line.Trim()
    if ($line -match '^net on(?:\s+([A-Za-z0-9.:-]{1,253}))?$') { $networkOn = $true; $target = "$($Matches[1])"; $next = [DateTime]::MinValue; $tick = 0 }
    elseif ($line -eq 'net off') { $networkOn = $false }
    elseif ($line -match '^fs on(?:\s+(\d{1,9}))?$') { $fullOn = $true; $own = [uint32]"0$($Matches[1])"; $fullLast = ''; $fullNext = [DateTime]::MinValue }
    elseif ($line -eq 'fs off') { $fullOn = $false }
    else {
      $parts = $line -split '\s+'
      $answer = ''
      if ($parts.Count -eq 4) { try { $answer = [LumaBackdrop]::Sample([int]$parts[0], [int]$parts[1], [int]$parts[2], [int]$parts[3]) } catch { $answer = '' } }
      [Console]::Out.WriteLine('B ' + $answer)
      [Console]::Out.Flush()
    }
    continue
  }
  if ($fullOn -and [DateTime]::UtcNow -ge $fullNext) {
    $fullNext = [DateTime]::UtcNow.AddMilliseconds(700)
    $full = [LumaBackdrop]::Fullscreen($own)
    if ($full -ne $fullLast) { $fullLast = $full; [Console]::Out.WriteLine('F ' + $full); [Console]::Out.Flush() }
  }
  if ($networkOn -and [DateTime]::UtcNow -ge $next) {
    $next = [DateTime]::UtcNow.AddMilliseconds(1000)
    $out = Get-NetworkLine $target $tick
    $tick++
    [Console]::Out.WriteLine($out)
    [Console]::Out.Flush()
  }
}
