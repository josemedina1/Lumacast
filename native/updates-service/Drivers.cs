// Controladores y GPU: descarga, verifica e instala controladores SOLO desde fuentes oficiales:
// el Catálogo de Microsoft Update (paquetes .cab firmados por Microsoft) y NVIDIA (instalador
// firmado por NVIDIA, el mismo que usa NVIDIA App). Antes de instalar se comprueba la huella del
// archivo y la firma digital; si algo no cuadra, no se instala nada. También: lista de dispositivos
// y el diagnóstico del PC (scripts de solo lectura).
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using System.Threading;

namespace LumaCast
{
  public partial class UpdatesService
  {
    bool driverBusy, diagBusy;
    string driverMessage = "", driverTitle = "", driverKind = "", driverPhase = "", driverFinished = "";
    int driverProgress;
    bool driverReboot, driverOk;
    Dictionary<string, object> devicesReport, diagReport;
    string diagMessage = "";
    DateTime lastDriverBroadcast = DateTime.MinValue;

    static readonly Regex CatalogUrl = new Regex(@"^https://([a-z0-9-]+\.)*download\.windowsupdate\.com/[A-Za-z0-9/_.\-]+\.cab$", RegexOptions.IgnoreCase);
    static readonly Regex NvidiaUrl = new Regex(@"^https://(us|international)\.download\.nvidia\.com/Windows/[0-9.]+/[A-Za-z0-9._\-]+\.exe$", RegexOptions.IgnoreCase);

    bool HandleDriverCommand(string cmd, Dictionary<string, object> request, StreamWriter writer)
    {
      if (HandleAiCommand(cmd, request, writer)) return true;
      if (cmd == "drivers-status") { Send(writer, DriverMessage()); Send(writer, DiagMessage()); return true; }
      if (cmd == "drivers-list")
      {
        new Thread(() => { var report = RunPowerShellJson(DevicesScript, 3); lock (repairGate) devicesReport = report; SendAll(new Dictionary<string, object> { { "type", "devices" }, { "report", report } }); }) { IsBackground = true }.Start();
        return true;
      }
      if (cmd == "driver-install" || cmd == "gpu-install")
      {
        var url = Get(request, "url"); var title = Get(request, "title"); var version = Get(request, "version"); var digest = Get(request, "digest"); var device = Get(request, "device");
        bool gpu = cmd == "gpu-install";
        if (!(gpu ? NvidiaUrl : CatalogUrl).IsMatch(url)) { Send(writer, Reply("Solo se instalan controladores del Catálogo de Microsoft o de NVIDIA.")); return true; }
        if (!gpu && !Regex.IsMatch(digest, @"^[A-Za-z0-9+/]{27}=$")) { Send(writer, Reply("Falta la huella del controlador.")); return true; }
        lock (repairGate) { if (driverBusy) { Send(writer, Reply("Ya se está instalando un controlador.")); return true; } driverBusy = true; }
        new Thread(() => InstallDriver(gpu, url, digest, title, version, device)) { IsBackground = true }.Start();
        return true;
      }
      if (cmd == "diag-run")
      {
        bool full = Get(request, "full") == "True" || Get(request, "full") == "true";
        lock (repairGate) { if (diagBusy) { Send(writer, Reply("Ya hay un diagnóstico en curso.")); return true; } diagBusy = true; }
        new Thread(() => RunDiagnostics(full)) { IsBackground = true }.Start();
        return true;
      }
      if (cmd == "memory-test")
      {
        // Prueba de la RAM de Windows (la misma de «Diagnóstico de memoria de Windows») al próximo reinicio.
        string last; int code = RunTool(Path.Combine(Environment.SystemDirectory, "bcdedit.exe"), "/bootsequence {memdiag}", null, 1, out last);
        Send(writer, new Dictionary<string, object> { { "type", "memory-test" }, { "ok", code == 0 }, { "message", code == 0 ? "Listo: la prueba de memoria se hará al reiniciar (tarda unos 10 a 20 minutos). El resultado aparecerá aquí después." : "No se pudo programar la prueba de memoria: " + last } });
        return true;
      }
      return false;
    }

    Dictionary<string, object> DriverMessage()
    {
      lock (repairGate)
        return new Dictionary<string, object> { { "type", "driver" }, { "busy", driverBusy }, { "kind", driverKind }, { "title", driverTitle }, { "phase", driverPhase }, { "progress", driverProgress }, { "message", driverMessage }, { "ok", driverOk }, { "reboot", driverReboot }, { "finished", driverFinished } };
    }
    Dictionary<string, object> DiagMessage()
    {
      lock (repairGate) return new Dictionary<string, object> { { "type", "diag" }, { "busy", diagBusy }, { "message", diagMessage }, { "report", diagReport }, { "lastRun", Saved("diagRun") } };
    }
    void DriverState(string phase, int progress, string message, bool force = true)
    {
      lock (repairGate) { driverPhase = phase; if (progress >= 0) driverProgress = progress; if (message != null) driverMessage = message; }
      if (!force && (DateTime.Now - lastDriverBroadcast).TotalMilliseconds < 500) return;
      lastDriverBroadcast = DateTime.Now; SendAll(DriverMessage());
    }

    void InstallDriver(bool gpu, string url, string digest, string title, string version, string device)
    {
      var work = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "descargas");
      var file = Path.Combine(work, gpu ? "nvidia-" + Regex.Replace(version, "[^0-9.]", "") + ".exe" : "driver.cab");
      var folder = Path.Combine(work, "driver");
      try
      {
        lock (repairGate) { driverKind = gpu ? "gpu" : "driver"; driverTitle = title; driverOk = false; driverReboot = false; driverFinished = ""; }
        try { if (Directory.Exists(work)) Directory.Delete(work, true); } catch { }
        Directory.CreateDirectory(work);
        DriverState("restore", 0, "Creando un punto de restauración…");
        string restore; RestorePoint(out restore);
        DriverState("download", 0, "Descargando…");
        Download(url, file);
        DriverState("verify", 100, "Verificando la firma digital…");
        if (!gpu)
        {
          string hash; using (var sha = SHA1.Create()) using (var stream = File.OpenRead(file)) hash = Convert.ToBase64String(sha.ComputeHash(stream));
          if (hash != digest) throw new Exception("El archivo descargado no coincide con el del Catálogo de Microsoft; no se instaló.");
        }
        var signer = Signer(file);
        if (signer == null || !(gpu ? signer.Contains("NVIDIA Corporation") : signer.Contains("Microsoft Corporation")))
          throw new Exception("La firma digital no es válida (" + (signer ?? "sin firma") + "); no se instaló.");
        string last; int code;
        if (gpu)
        {
          DriverState("install", -1, "Instalando el controlador de NVIDIA… la pantalla puede parpadear unos segundos.");
          code = RunTool(file, "-s -noreboot -noeula", null, 45, out last);
          bool ok = code == 0 || code == 1 || code == 3010;
          lock (repairGate) { driverOk = ok; driverReboot = code != 0 || RebootRequired(); }
          DriverState("done", 100, ok ? "Listo: controlador de NVIDIA " + version + " instalado." + (driverReboot ? " Reinicia el equipo para terminar." : "") : "El instalador de NVIDIA terminó con el código " + code + ".");
        }
        else
        {
          DriverState("extract", -1, "Descomprimiendo…");
          Directory.CreateDirectory(folder);
          code = RunTool(Path.Combine(Environment.SystemDirectory, "expand.exe"), "\"" + file + "\" -F:* \"" + folder + "\"", null, 10, out last);
          if (!Directory.EnumerateFiles(folder, "*.inf", SearchOption.AllDirectories).Any()) throw new Exception("El paquete no trae archivos de controlador (.inf).");
          DriverState("install", -1, "Instalando el controlador…");
          code = RunTool(Path.Combine(Environment.SystemDirectory, "pnputil.exe"), "/add-driver \"" + Path.Combine(folder, "*.inf") + "\" /subdirs /install", null, 15, out last);
          // 0: instalado; 3010: instalado, falta reiniciar; 259: agregado, pero Windows ya usa uno igual o mejor.
          bool ok = code == 0 || code == 3010 || code == 259;
          lock (repairGate) { driverOk = ok; driverReboot = code == 3010 || RebootRequired(); }
          DriverState("done", 100, code == 259 ? "El controlador quedó disponible, pero Windows ya usa uno igual o más adecuado para este dispositivo."
            : ok ? "Listo: " + title + " instalado." + (driverReboot ? " Reinicia el equipo para terminar." : "") : "No se pudo instalar (código " + code + "): " + last);
        }
      }
      catch (Exception error) { lock (repairGate) driverOk = false; DriverState("error", -1, error.Message); }
      finally
      {
        try { if (Directory.Exists(work)) Directory.Delete(work, true); } catch { }
        lock (repairGate) { driverBusy = false; driverFinished = DateTime.Now.ToString("o"); }
        SendAll(DriverMessage());
      }
    }

    void Download(string url, string file)
    {
      ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12;
      var request = (HttpWebRequest)WebRequest.Create(url);
      request.UserAgent = "LumaCast"; request.Timeout = 60000; request.ReadWriteTimeout = 120000;
      using (var response = (HttpWebResponse)request.GetResponse())
      {
        // Sin redirecciones a otros sitios.
        if (!(CatalogUrl.IsMatch(response.ResponseUri.ToString()) || NvidiaUrl.IsMatch(response.ResponseUri.ToString()))) throw new Exception("La descarga fue redirigida a un sitio no oficial.");
        long total = response.ContentLength, done = 0;
        using (var input = response.GetResponseStream())
        using (var output = File.Create(file))
        {
          var buffer = new byte[81920]; int read;
          while ((read = input.Read(buffer, 0, buffer.Length)) > 0)
          {
            output.Write(buffer, 0, read); done += read;
            if (total > 0) DriverState("download", (int)(done * 100 / total), "Descargando… " + Size(done) + " de " + Size(total), false);
          }
        }
      }
    }

    // Firmante del archivo si la firma Authenticode es válida (Windows la verifica completa).
    string Signer(string file)
    {
      var script = "$ErrorActionPreference='Stop'; [Console]::OutputEncoding = New-Object Text.UTF8Encoding $false; $s = Get-AuthenticodeSignature -LiteralPath '" + file.Replace("'", "''") + "'; @{ status = \"$($s.Status)\"; subject = \"$($s.SignerCertificate.Subject)\" } | ConvertTo-Json -Compress";
      var result = RunPowerShellJson(script, 3);
      if (result == null || Convert.ToString(result["status"]) != "Valid") return null;
      return Convert.ToString(result["subject"]);
    }

    const string DevicesScript = @"$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
$drivers = @{}
foreach ($d in Get-CimInstance Win32_PnPSignedDriver) { if ($d.DeviceID) { $drivers[$d.DeviceID] = $d } }
$list = foreach ($e in Get-CimInstance Win32_PnPEntity) {
  if (-not $e.PNPDeviceID -or $e.PNPDeviceID -like 'ROOT\*' -or $e.PNPDeviceID -like 'SWD\*') { continue }
  $d = $drivers[$e.PNPDeviceID]
  [ordered]@{ id = $e.PNPDeviceID; name = ""$($e.Name)""; class = ""$($e.PNPClass)""; problem = [int]$e.ConfigManagerErrorCode; status = ""$($e.Status)""; present = [bool]$e.Present
    manufacturer = ""$($e.Manufacturer)""; hardwareIds = @($e.HardwareID); compatibleIds = @($e.CompatibleID)
    version = ""$($d.DriverVersion)""; date = if ($d.DriverDate) { $d.DriverDate.ToString('yyyy-MM-dd') } else { '' }; provider = ""$($d.DriverProviderName)""; inf = ""$($d.InfName)"" }
}
@{ devices = @($list); os = (Get-CimInstance Win32_OperatingSystem).Caption } | ConvertTo-Json -Depth 4 -Compress";

    void RunDiagnostics(bool full)
    {
      try
      {
        lock (repairGate) diagMessage = full ? "Test completo en curso… puede tardar unos minutos." : "Revisando el PC…";
        SendAll(DiagMessage());
        var report = RunPowerShellJson(DiagScript, 6);
        if (report != null && full)
        {
          lock (repairGate) diagMessage = "Midiendo rendimiento y revisando el disco…";
          SendAll(DiagMessage());
          var extra = RunPowerShellJson(DiagFullScript, 20);
          if (extra != null) report["full"] = extra;
        }
        lock (repairGate) { diagReport = report; diagMessage = report == null ? "No se pudo completar el diagnóstico." : ""; }
        Remember("diagRun", DateTime.Now.ToString("o"));
      }
      finally { lock (repairGate) diagBusy = false; SendAll(DiagMessage()); }
    }

    // Diagnóstico de solo lectura: sistema, procesador, memoria, discos, GPU, batería, red, sonido,
    // dispositivos, estabilidad, seguridad y software. La interpretación está en src/diagnostics.js.
    const string DiagScript = @"$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
$r = [ordered]@{}
$since = (Get-Date).AddDays(-30)
$os = Get-CimInstance Win32_OperatingSystem; $cs = Get-CimInstance Win32_ComputerSystem; $bios = Get-CimInstance Win32_BIOS
$lic = Get-CimInstance SoftwareLicensingProduct -Filter ""PartialProductKey IS NOT NULL AND Name LIKE 'Windows%'"" | Select-Object -First 1
$r.system = [ordered]@{ os = ""$($os.Caption)""; version = ""$($os.Version)""; build = ""$($os.BuildNumber)""; installed = $os.InstallDate.ToString('o'); boot = $os.LastBootUpTime.ToString('o')
  maker = ""$($cs.Manufacturer)""; model = ""$($cs.Model)""; serial = ""$($bios.SerialNumber)""; bios = ""$($bios.SMBIOSBIOSVersion)""; biosDate = if ($bios.ReleaseDate) { $bios.ReleaseDate.ToString('yyyy-MM-dd') } else { '' }
  activated = ($lic.LicenseStatus -eq 1); pendingReboot = (Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\WindowsUpdate\Auto Update\RebootRequired') -or (Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Component Based Servicing\RebootPending') }
$cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
$load = (Get-Counter '\Processor(_Total)\% Processor Time' -SampleInterval 1 -MaxSamples 3).CounterSamples | Measure-Object CookedValue -Average
$r.cpu = [ordered]@{ name = ""$($cpu.Name)"".Trim(); cores = [int]$cpu.NumberOfCores; threads = [int]$cpu.NumberOfLogicalProcessors; mhz = [int]$cpu.MaxClockSpeed; load = [math]::Round([double]$load.Average, 0) }
$temps = @(Get-CimInstance -Namespace root/wmi -ClassName MSAcpi_ThermalZoneTemperature | ForEach-Object { [math]::Round($_.CurrentTemperature / 10 - 273.15, 0) } | Where-Object { $_ -gt 0 -and $_ -lt 130 })
$r.cpu.temperature = if ($temps.Count) { ($temps | Measure-Object -Maximum).Maximum } else { $null }
$r.memory = [ordered]@{ total = [int64]$cs.TotalPhysicalMemory; free = [int64]$os.FreePhysicalMemory * 1024; committedPercent = [math]::Round(100 - $os.FreeVirtualMemory / $os.TotalVirtualMemorySize * 100, 0)
  modules = @(Get-CimInstance Win32_PhysicalMemory | ForEach-Object { [ordered]@{ size = [int64]$_.Capacity; speed = [int]$_.ConfiguredClockSpeed; maker = ""$($_.Manufacturer)"".Trim(); part = ""$($_.PartNumber)"".Trim(); slot = ""$($_.DeviceLocator)"" } })
  lastTest = (Get-WinEvent -FilterHashtable @{ LogName = 'System'; ProviderName = 'Microsoft-Windows-MemoryDiagnostics-Results' } -MaxEvents 1 | ForEach-Object { [ordered]@{ id = $_.Id; time = $_.TimeCreated.ToString('o'); message = (($_.Message -split ""`r?`n"")[0]) } }) }
$r.disks = @(Get-PhysicalDisk | ForEach-Object { $c = $_ | Get-StorageReliabilityCounter
  [ordered]@{ name = ""$($_.FriendlyName)"".Trim(); media = ""$($_.MediaType)""; bus = ""$($_.BusType)""; health = ""$($_.HealthStatus)""; status = ""$($_.OperationalStatus)""; size = [int64]$_.Size
    temperature = $c.Temperature; wear = $c.Wear; readErrors = $c.ReadErrorsTotal; writeErrors = $c.WriteErrorsTotal; hours = $c.PowerOnHours } })
$r.volumes = @(Get-Volume | Where-Object { $_.DriveLetter -and $_.DriveType -eq 'Fixed' } | ForEach-Object { [ordered]@{ letter = ""$($_.DriveLetter)""; label = ""$($_.FileSystemLabel)""; fs = ""$($_.FileSystem)""; health = ""$($_.HealthStatus)""; size = [int64]$_.Size; free = [int64]$_.SizeRemaining } })
$r.diskEvents = @(Get-WinEvent -FilterHashtable @{ LogName = 'System'; ProviderName = @('disk', 'Ntfs', 'stornvme', 'storahci'); Level = @(1, 2, 3); StartTime = $since } -MaxEvents 30 | ForEach-Object { [ordered]@{ id = $_.Id; provider = $_.ProviderName; time = $_.TimeCreated.ToString('o') } })
$r.gpus = @(Get-CimInstance Win32_VideoController | ForEach-Object { [ordered]@{ name = ""$($_.Name)""; version = ""$($_.DriverVersion)""; date = if ($_.DriverDate) { $_.DriverDate.ToString('yyyy-MM-dd') } else { '' }; status = ""$($_.Status)""; problem = [int]$_.ConfigManagerErrorCode; ram = [int64]$_.AdapterRAM; width = $_.CurrentHorizontalResolution; height = $_.CurrentVerticalResolution } })
$bat = Get-CimInstance Win32_Battery | Select-Object -First 1
if ($bat) {
  $full = (Get-CimInstance -Namespace root/wmi -ClassName BatteryFullChargedCapacity | Select-Object -First 1).FullChargedCapacity
  $design = (Get-CimInstance -Namespace root/wmi -ClassName BatteryStaticData | Select-Object -First 1).DesignedCapacity
  $r.battery = [ordered]@{ charge = [int]$bat.EstimatedChargeRemaining; status = [int]$bat.BatteryStatus; full = $full; design = $design }
}
$r.network = [ordered]@{ adapters = @(Get-NetAdapter -Physical | ForEach-Object { [ordered]@{ name = ""$($_.Name)""; description = ""$($_.InterfaceDescription)""; status = ""$($_.Status)""; speed = ""$($_.LinkSpeed)""; media = ""$($_.PhysicalMediaType)"" } }) }
$cfg = Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway -and $_.NetAdapter.Status -eq 'Up' } | Select-Object -First 1
$gateway = ""$($cfg.IPv4DefaultGateway.NextHop)""
$ping = New-Object System.Net.NetworkInformation.Ping
function Test-Reply($target) { try { $p = $ping.Send($target, 1500); if ($p.Status -eq 'Success') { [int]$p.RoundtripTime } else { $null } } catch { $null } }
$r.network.gateway = $gateway; $r.network.gatewayMs = if ($gateway) { Test-Reply $gateway } else { $null }
$r.network.internetMs = Test-Reply '1.1.1.1'
$r.network.dns = [bool](Resolve-DnsName 'www.microsoft.com' -QuickTimeout -ErrorAction SilentlyContinue)
$r.network.dnsServers = @($cfg.DNSServer | Where-Object { $_.AddressFamily -eq 2 } | ForEach-Object { $_.ServerAddresses }) -join ', '
$r.audio = [ordered]@{ devices = @(Get-CimInstance Win32_SoundDevice | ForEach-Object { [ordered]@{ name = ""$($_.Name)""; status = ""$($_.Status)"" } })
  endpoints = @(Get-PnpDevice -Class AudioEndpoint -PresentOnly | ForEach-Object { [ordered]@{ name = ""$($_.FriendlyName)""; status = ""$($_.Status)"" } })
  services = @('Audiosrv', 'AudioEndpointBuilder' | ForEach-Object { $s = Get-Service $_; [ordered]@{ name = $_; running = ($s.Status -eq 'Running') } }) }
$r.problemDevices = @(Get-CimInstance Win32_PnPEntity | Where-Object { $_.ConfigManagerErrorCode -ne 0 -and $_.Present } | ForEach-Object { [ordered]@{ name = ""$($_.Name)""; code = [int]$_.ConfigManagerErrorCode; class = ""$($_.PNPClass)""; id = ""$($_.PNPDeviceID)"" } })
$stab = Get-CimInstance Win32_ReliabilityStabilityMetrics | Sort-Object TimeGenerated -Descending | Select-Object -First 1
$crash = @(Get-WinEvent -FilterHashtable @{ LogName = 'Application'; Id = 1000; ProviderName = 'Application Error'; StartTime = (Get-Date).AddDays(-14) } -MaxEvents 200 | ForEach-Object { $_.Properties[0].Value })
$r.stability = [ordered]@{ index = if ($stab) { [math]::Round($stab.SystemStabilityIndex, 1) } else { $null }
  unexpectedShutdowns = @(Get-WinEvent -FilterHashtable @{ LogName = 'System'; ProviderName = 'Microsoft-Windows-Kernel-Power'; Id = 41; StartTime = $since } -MaxEvents 50).Count
  blueScreens = @(Get-WinEvent -FilterHashtable @{ LogName = 'System'; ProviderName = 'Microsoft-Windows-WER-SystemErrorReporting'; Id = 1001; StartTime = $since } -MaxEvents 50).Count
  hardwareErrors = @(Get-WinEvent -FilterHashtable @{ LogName = 'System'; ProviderName = 'Microsoft-Windows-WHEA-Logger'; Level = @(1, 2, 3); StartTime = $since } -MaxEvents 50).Count
  appCrashes = @($crash | Group-Object | Sort-Object Count -Descending | Select-Object -First 5 | ForEach-Object { [ordered]@{ app = ""$($_.Name)""; count = $_.Count } }) }
$mp = Get-MpComputerStatus
$av = @(Get-CimInstance -Namespace root/SecurityCenter2 -ClassName AntiVirusProduct | ForEach-Object { ""$($_.displayName)"" })
$secure = $null; try { $secure = Confirm-SecureBootUEFI } catch { }
$bl = Get-BitLockerVolume -MountPoint $env:SystemDrive
$r.security = [ordered]@{ antivirus = $av; defenderRealtime = $mp.RealTimeProtectionEnabled; defenderSignatureAge = $mp.AntivirusSignatureAge; defenderEnabled = $mp.AntivirusEnabled
  firewall = @(Get-NetFirewallProfile | ForEach-Object { [ordered]@{ name = ""$($_.Name)""; enabled = [bool]$_.Enabled } }); secureBoot = $secure
  bitlocker = if ($bl) { ""$($bl.ProtectionStatus)"" } else { '' }; tpmReady = (Get-Tpm).TpmReady }
$watch = 'Audiosrv', 'Dhcp', 'Dnscache', 'EventLog', 'LanmanWorkstation', 'Spooler', 'Winmgmt', 'BFE', 'mpssvc', 'CryptSvc', 'W32Time', 'wuauserv', 'BITS'
$r.services = @($watch | ForEach-Object { $s = Get-CimInstance Win32_Service -Filter ""Name='$_'""; if ($s) { [ordered]@{ name = $_; display = ""$($s.DisplayName)""; state = ""$($s.State)""; start = ""$($s.StartMode)"" } } })
$r.software = [ordered]@{ startup = @(Get-CimInstance Win32_StartupCommand | ForEach-Object { ""$($_.Name)"" } | Sort-Object -Unique).Count
  programs = @(Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*' | Where-Object { $_.DisplayName -and -not $_.SystemComponent }).Count
  lastUpdate = (Get-HotFix | Where-Object InstalledOn | Sort-Object InstalledOn -Descending | Select-Object -First 1 | ForEach-Object { $_.InstalledOn.ToString('o') }) }
$r | ConvertTo-Json -Depth 6 -Compress";

    // Test completo: puntajes de Windows (WinSAT: procesador, memoria, disco y gráficos), revisión
    // en línea del sistema de archivos del disco C (sin reparar ni bloquear nada) y del almacén de
    // componentes de Windows.
    const string DiagFullScript = @"$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
$r = [ordered]@{}
$w = Start-Process -FilePath ""$env:windir\System32\winsat.exe"" -ArgumentList 'formal', '-restart', 'clean' -WindowStyle Hidden -PassThru -Wait
$s = Get-CimInstance Win32_WinSAT
$r.winsat = [ordered]@{ exit = $w.ExitCode; cpu = $s.CPUScore; memory = $s.MemoryScore; disk = $s.DiskScore; graphics = $s.GraphicsScore; base = $s.WinSPRLevel; state = [int]$s.WinSATAssessmentState }
$r.volumeScan = ""$(Repair-Volume -DriveLetter ($env:SystemDrive.TrimEnd(':')) -Scan)""
$d = Start-Process -FilePath ""$env:windir\System32\Dism.exe"" -ArgumentList '/Online', '/Cleanup-Image', '/CheckHealth' -WindowStyle Hidden -PassThru -Wait
$r.componentStore = $d.ExitCode
$r | ConvertTo-Json -Depth 4 -Compress";
  }
}
