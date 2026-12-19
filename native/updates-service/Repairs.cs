// «Arregla todo» y TPM: reparaciones de Windows 10 y 11 con herramientas oficiales de Microsoft
// (DISM, SFC, netsh, w32tm, servicios de Windows), ejecutadas por el servicio como sistema, sin
// ventanas. Solo se ejecuta lo que está en la lista de abajo: LumaCast pide una reparación por su
// nombre y nunca puede mandar comandos propios.
// Nada de esto cambia políticas de TI, borra datos del usuario ni limpia el TPM.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Management;
using System.ServiceProcess;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using Microsoft.Win32;

namespace LumaCast
{
  public partial class UpdatesService
  {
    Timer tpmTimer;
    readonly object repairGate = new object();
    bool repairBusy, tpmBusy, repairReboot;
    string repairJob = "", repairMessage = "", tpmMessage = "", repairFinished = "";
    readonly List<Dictionary<string, object>> repairSteps = new List<Dictionary<string, object>>();
    Dictionary<string, object> tpmReport;
    DateTime lastRepairBroadcast = DateTime.MinValue;

    // Orden de «Arreglar todo»: primero lo rápido y un punto de restauración; al final lo más largo.
    static readonly string[] RepairOrder = { "restore-point", "cleanup", "printer", "audio", "time", "windows-update", "network", "system-files" };
    static readonly Dictionary<string, string> RepairTitles = new Dictionary<string, string> {
      { "restore-point", "Punto de restauración" }, { "cleanup", "Liberar espacio" }, { "printer", "Impresoras" }, { "audio", "Sonido" },
      { "time", "Hora de Windows" }, { "windows-update", "Windows Update" }, { "network", "Red e internet" },
      { "system-files", "Archivos de Windows" }
    };

    bool HandleRepairCommand(string cmd, Dictionary<string, object> request, StreamWriter writer)
    {
      if (HandleDriverCommand(cmd, request, writer)) return true;
      if (cmd == "repair-status") { Send(writer, RepairMessage()); Send(writer, TpmMessage()); return true; }
      if (cmd == "repair")
      {
        var ids = new List<string>();
        object list;
        if (request.TryGetValue("ids", out list) && list is System.Collections.IEnumerable && !(list is string))
          foreach (var item in (System.Collections.IEnumerable)list) { var id = Convert.ToString(item); if (RepairOrder.Contains(id) && !ids.Contains(id)) ids.Add(id); }
        if (ids.Count == 0) { Send(writer, Reply("Elige al menos una reparación.")); return true; }
        // Siempre en el orden seguro, con el punto de restauración primero.
        ids = RepairOrder.Where(id => ids.Contains(id) || (id == "restore-point" && ids.Count > 0)).ToList();
        lock (repairGate) { if (repairBusy) { Send(writer, Reply("Ya hay una reparación en curso.")); return true; } repairBusy = true; }
        var job = new Thread(() => RunRepairs(ids)); job.IsBackground = true; job.Start();
        return true;
      }
      if (cmd == "tpm-scan" || cmd == "tpm-fix")
      {
        var fix = Get(request, "fix");
        if (cmd == "tpm-fix" && fix != "prepare" && fix != "device" && fix != "hello") { Send(writer, Reply("Solución desconocida.")); return true; }
        lock (repairGate) { if (tpmBusy) { Send(writer, Reply("Ya se está revisando el TPM.")); return true; } tpmBusy = true; }
        var job = new Thread(() => { try { if (cmd == "tpm-fix") TpmFix(fix); TpmScan(); } finally { lock (repairGate) tpmBusy = false; BroadcastTpm(); } });
        job.IsBackground = true; job.Start();
        return true;
      }
      return false;
    }

    // ---- Mensajes ----
    Dictionary<string, object> RepairMessage()
    {
      lock (repairGate)
        return new Dictionary<string, object> {
          { "type", "repair" }, { "busy", repairBusy }, { "job", repairJob }, { "message", repairMessage }, { "reboot", repairReboot || RebootRequired() },
          { "finished", repairFinished }, { "steps", repairSteps.Select(s => new Dictionary<string, object>(s)).ToList() }
        };
    }
    Dictionary<string, object> TpmMessage()
    {
      lock (repairGate)
        return new Dictionary<string, object> { { "type", "tpm" }, { "busy", tpmBusy }, { "message", tpmMessage }, { "report", tpmReport }, { "lastCheck", Saved("tpmCheck") }, { "lastFix", Saved("tpmFix") } };
    }
    void SendAll(Dictionary<string, object> data)
    {
      List<StreamWriter> targets; lock (gate) targets = new List<StreamWriter>(clients);
      foreach (var writer in targets) Send(writer, data);
    }
    void BroadcastRepair(bool force = true)
    {
      if (!force && (DateTime.Now - lastRepairBroadcast).TotalMilliseconds < 400) return;
      lastRepairBroadcast = DateTime.Now; SendAll(RepairMessage());
    }
    void BroadcastTpm() { SendAll(TpmMessage()); }
    void Step(string id, string state, int progress = -1, string detail = null)
    {
      lock (repairGate)
        foreach (var step in repairSteps)
          if ((string)step["id"] == id) { step["state"] = state; if (progress >= 0) step["progress"] = progress; if (detail != null) step["detail"] = detail; }
      BroadcastRepair(state != "running" || detail != null && progress < 0);
    }

    // ---- Reparaciones ----
    void RunRepairs(List<string> ids)
    {
      try
      {
        lock (repairGate)
        {
          repairJob = ids.Count > 3 ? "all" : string.Join(",", ids); repairReboot = false; repairFinished = ""; repairSteps.Clear();
          foreach (var id in ids) repairSteps.Add(new Dictionary<string, object> { { "id", id }, { "title", RepairTitles[id] }, { "state", "pending" }, { "progress", 0 }, { "detail", "" } });
          repairMessage = "Reparando… puedes seguir trabajando.";
        }
        BroadcastRepair();
        int failed = 0;
        foreach (var id in ids)
        {
          Step(id, "running", 0, "");
          string detail; bool ok, reboot = false;
          try { ok = RunRepair(id, out detail, ref reboot); }
          catch (Exception error) { ok = false; detail = error.Message; }
          if (reboot) lock (repairGate) repairReboot = true;
          Step(id, ok ? (detail.StartsWith("Omitido") ? "skipped" : "done") : "failed", ok ? 100 : 0, detail);
          if (!ok) failed++;
        }
        lock (repairGate)
        {
          repairMessage = failed == 0 ? "Listo: todas las reparaciones terminaron." : failed + (failed == 1 ? " reparación no se pudo completar." : " reparaciones no se pudieron completar.");
          if (repairReboot || RebootRequired()) repairMessage += " Reinicia el equipo para terminar.";
          repairFinished = DateTime.Now.ToString("o");
        }
        Remember("lastRepair", DateTime.Now.ToString("o"));
      }
      finally { lock (repairGate) repairBusy = false; BroadcastRepair(); }
    }

    bool RunRepair(string id, out string detail, ref bool reboot)
    {
      switch (id)
      {
        case "restore-point": return RestorePoint(out detail);
        case "cleanup": return Cleanup(out detail);
        case "printer": return Printer(out detail);
        case "audio": return Audio(out detail);
        case "time": return TimeSync(out detail);
        case "windows-update": return ResetWindowsUpdate(out detail);
        case "network": reboot = true; return ResetNetwork(out detail);
        case "system-files": return SystemFiles(out detail, ref reboot);
      }
      detail = "Reparación desconocida."; return false;
    }

    // Punto de restauración antes de reparar. Si Restaurar sistema está apagado (común en equipos
    // de empresa) se omite sin cambiar esa configuración.
    bool RestorePoint(out string detail)
    {
      try
      {
        using (var restore = new ManagementClass(new ManagementScope(@"\\.\root\default"), new ManagementPath("SystemRestore"), null))
        {
          var input = restore.GetMethodParameters("CreateRestorePoint");
          input["Description"] = "LumaCast: antes de reparar Windows"; input["RestorePointType"] = 12; input["EventType"] = 100;
          var output = restore.InvokeMethod("CreateRestorePoint", input, null);
          var code = Convert.ToUInt32(output["ReturnValue"]);
          if (code == 0) { detail = "Creado. Si algo no queda bien, se puede volver atrás."; return true; }
          detail = "Omitido: Restaurar sistema está desactivado en este equipo (código " + code + ")."; return true;
        }
      }
      catch (Exception error) { detail = "Omitido: no se pudo crear (" + error.Message + ")."; return true; }
    }

    // Archivos temporales de Windows y de los usuarios (con más de 2 días) y descargas viejas de
    // Windows Update. Lo que esté en uso se deja.
    bool Cleanup(out string detail)
    {
      long freed = 0; int files = 0;
      var folders = new List<string> { Path.Combine(Environment.GetEnvironmentVariable("SystemRoot") ?? @"C:\Windows", "Temp") };
      try
      {
        var users = Path.Combine(Path.GetPathRoot(Environment.SystemDirectory), "Users");
        foreach (var profile in Directory.GetDirectories(users)) folders.Add(Path.Combine(profile, @"AppData\Local\Temp"));
      }
      catch { }
      bool updating; lock (gate) updating = busy;
      if (!updating) folders.Add(Path.Combine(Environment.GetEnvironmentVariable("SystemRoot") ?? @"C:\Windows", @"SoftwareDistribution\Download"));
      var limit = DateTime.Now.AddDays(-2);
      for (int i = 0; i < folders.Count; i++)
      {
        CleanFolder(folders[i], limit, ref freed, ref files, true);
        Step("cleanup", "running", (i + 1) * 100 / folders.Count);
      }
      detail = files == 0 ? "No había archivos temporales para borrar." : "Se liberaron " + Size(freed) + " (" + files + " archivos temporales).";
      return true;
    }
    static void CleanFolder(string folder, DateTime limit, ref long freed, ref int files, bool top)
    {
      if (!Directory.Exists(folder)) return;
      // Sin seguir accesos directos de carpeta (uniones) fuera de la carpeta temporal.
      try { if (!top && (File.GetAttributes(folder) & FileAttributes.ReparsePoint) != 0) return; } catch { return; }
      try
      {
        foreach (var file in Directory.GetFiles(folder))
        {
          try
          {
            var info = new FileInfo(file);
            if (info.LastWriteTime > limit) continue;
            if ((info.Attributes & FileAttributes.ReadOnly) != 0) info.Attributes &= ~FileAttributes.ReadOnly;
            long size = info.Length; info.Delete(); freed += size; files++;
          }
          catch { }
        }
        foreach (var sub in Directory.GetDirectories(folder))
        {
          CleanFolder(sub, limit, ref freed, ref files, false);
          try { if (!Directory.EnumerateFileSystemEntries(sub).Any() && Directory.GetLastWriteTime(sub) < limit) Directory.Delete(sub); } catch { }
        }
      }
      catch { }
    }
    static string Size(long bytes) { return bytes >= 1L << 30 ? (bytes / (double)(1L << 30)).ToString("0.0", CultureInfo.GetCultureInfo("es-CL")) + " GB" : Math.Max(1, bytes >> 20) + " MB"; }

    // Cola de impresión trabada: se detiene el servicio, se borran los trabajos atascados y se inicia.
    bool Printer(out string detail)
    {
      var spool = Path.Combine(Environment.SystemDirectory, @"spool\PRINTERS");
      SetService("Spooler", false);
      int removed = 0;
      try { foreach (var file in Directory.GetFiles(spool)) { try { File.Delete(file); removed++; } catch { } } } catch { }
      SetService("Spooler", true);
      detail = (removed == 0 ? "La cola de impresión estaba limpia" : "Se quitaron " + removed / 2 + " trabajos atascados") + " y el servicio de impresión se reinició.";
      return ServiceRunning("Spooler");
    }

    // Sonido: los servicios de audio de Windows vuelven a automático y se reinician.
    bool Audio(out string detail)
    {
      foreach (var name in new[] { "AudioEndpointBuilder", "Audiosrv" })
      {
        try
        {
          using (var key = Registry.LocalMachine.OpenSubKey(@"SYSTEM\CurrentControlSet\Services\" + name, true))
            if (key != null && Convert.ToInt32(key.GetValue("Start", 2)) != 2) key.SetValue("Start", 2, RegistryValueKind.DWord);
        }
        catch { }
      }
      SetService("Audiosrv", false); SetService("AudioEndpointBuilder", false);
      SetService("AudioEndpointBuilder", true); SetService("Audiosrv", true);
      bool ok = ServiceRunning("Audiosrv") && ServiceRunning("AudioEndpointBuilder");
      detail = ok ? "Los servicios de audio de Windows se reiniciaron." : "No se pudieron iniciar los servicios de audio.";
      return ok;
    }

    // Hora: una hora incorrecta rompe la VPN, Office, Teams y los sitios seguros.
    bool TimeSync(out string detail)
    {
      try
      {
        using (var key = Registry.LocalMachine.OpenSubKey(@"SYSTEM\CurrentControlSet\Services\W32Time", true))
          if (key != null && Convert.ToInt32(key.GetValue("Start", 3)) == 4) key.SetValue("Start", 3, RegistryValueKind.DWord);
      }
      catch { }
      SetService("W32Time", true);
      string last; int code = RunTool("w32tm.exe", "/resync /force", null, 2, out last);
      detail = code == 0 ? "La hora de Windows quedó sincronizada." : "No se pudo sincronizar la hora: " + (last == "" ? "sin conexión con el servidor de hora." : last);
      return code == 0;
    }

    // Windows Update: se detienen sus servicios, se renombran su caché y su catálogo (Windows los
    // crea de nuevo) y se vuelven a iniciar.
    bool ResetWindowsUpdate(out string detail)
    {
      bool updating; lock (gate) updating = busy;
      if (updating) { detail = "Omitido: hay una búsqueda o instalación de actualizaciones en curso."; return true; }
      Repair();
      var services = new[] { "wuauserv", "BITS", "CryptSvc", "msiserver" };
      foreach (var name in services) SetService(name, false);
      var root = Environment.GetEnvironmentVariable("SystemRoot") ?? @"C:\Windows";
      int renamed = 0;
      foreach (var folder in new[] { Path.Combine(root, "SoftwareDistribution"), Path.Combine(Environment.SystemDirectory, "catroot2") })
      {
        try
        {
          var old = folder + ".lumacast-old";
          if (Directory.Exists(old)) Directory.Delete(old, true);
          if (Directory.Exists(folder)) { Directory.Move(folder, old); renamed++; }
        }
        catch { }
      }
      foreach (var name in new[] { "CryptSvc", "BITS", "wuauserv" }) SetService(name, true);
      Step("windows-update", "running", 100);
      detail = renamed == 2 ? "Windows Update quedó como nuevo (caché y catálogo renovados)." : "Servicios reiniciados; parte de la caché estaba en uso y se renovará al reiniciar.";
      return true;
    }

    // Red: DNS, Winsock y la configuración IP vuelven a su estado de fábrica (aplica al reiniciar).
    bool ResetNetwork(out string detail)
    {
      string last; var errors = new List<string>();
      if (RunTool("ipconfig.exe", "/flushdns", null, 1, out last) != 0) errors.Add("DNS");
      Step("network", "running", 33);
      if (RunTool("netsh.exe", "winsock reset", null, 2, out last) != 0) errors.Add("Winsock");
      Step("network", "running", 66);
      if (RunTool("netsh.exe", "int ip reset", null, 2, out last) != 0) errors.Add("IP");
      detail = errors.Count == 0 ? "DNS limpiado; Winsock e IP restablecidos. Termina de aplicarse al reiniciar." : "No se pudo restablecer: " + string.Join(", ", errors) + ".";
      return errors.Count == 0;
    }

    // Archivos de Windows: DISM repara la imagen de Windows (descarga lo necesario de Windows Update)
    // y SFC revisa y reemplaza archivos del sistema dañados. Es lo más largo (15 a 40 minutos).
    bool SystemFiles(out string detail, ref bool reboot)
    {
      string last;
      int dism = RunTool("DISM.exe", "/Online /Cleanup-Image /RestoreHealth /NoRestart", line => {
        var match = Regex.Match(line, @"(\d{1,3})[.,]\d%"); if (match.Success) Step("system-files", "running", int.Parse(match.Groups[1].Value) / 2);
      }, 90, out last);
      if (dism == 3010) reboot = true;
      string sfcLast;
      int sfc = RunTool("sfc.exe", "/scannow", line => {
        var match = Regex.Match(line, @"(\d{1,3})\s?%"); if (match.Success) Step("system-files", "running", 50 + int.Parse(match.Groups[1].Value) / 2);
      }, 90, out sfcLast);
      if (RebootRequired()) reboot = true;
      bool ok = (dism == 0 || dism == 3010) && sfc == 0;
      detail = ok ? "Imagen de Windows y archivos del sistema revisados. " + sfcLast
        : "La revisión terminó con avisos" + (dism != 0 && dism != 3010 ? " (DISM: " + last + ")" : "") + ". " + sfcLast;
      return ok || sfc == 0;
    }

    // ---- TPM ----
    // Diagnóstico con las herramientas de Windows (Get-Tpm, WMI, Administrador de dispositivos,
    // tareas y registro de eventos). La interpretación está en src/tpm.js de LumaCast.
    const string TpmScanScript = @"$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
$r = [ordered]@{ ok = $true; admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator) }
try { $t = Get-Tpm -ErrorAction Stop } catch { $t = $null; $r.error = $_.Exception.Message }
if ($t) {
  $r.present = [bool]$t.TpmPresent; $r.ready = [bool]$t.TpmReady; $r.enabled = [bool]$t.TpmEnabled; $r.activated = [bool]$t.TpmActivated
  $r.owned = [bool]$t.TpmOwned; $r.restartPending = [bool]$t.RestartPending; $r.lockedOut = [bool]$t.LockedOut
  $r.lockoutHealTime = ""$($t.LockoutHealTime)""; $r.lockoutCount = [int]$t.LockoutCount; $r.lockoutMax = [int]$t.LockoutMax
  $r.autoProvisioning = ""$($t.AutoProvisioning)""; $r.manufacturer = ""$($t.ManufacturerIdTxt)"".Trim(); $r.manufacturerVersion = ""$($t.ManufacturerVersion)""
}
$w = Get-CimInstance -Namespace root/cimv2/security/microsofttpm -ClassName Win32_Tpm
if ($w) { $r.specVersion = ""$($w.SpecVersion)"" }
$r.devices = @(Get-PnpDevice -Class SecurityDevices | ForEach-Object { [ordered]@{ name = ""$($_.FriendlyName)""; status = ""$($_.Status)""; problem = [int]$_.Problem; id = ""$($_.InstanceId)"" } })
$task = Get-ScheduledTask -TaskPath '\Microsoft\Windows\TPM\' -TaskName 'Tpm-Maintenance'
$r.maintenanceTask = if ($task) { ""$($task.State)"" } else { 'missing' }
$r.policyManaged = $null -ne (Get-ItemProperty 'HKLM:\SOFTWARE\Policies\Microsoft\TPM' -Name 'ActiveDirectoryBackup','RequireActiveDirectoryBackup','StandardUserAuthorizationFailureTotalThreshold' -ErrorAction SilentlyContinue)
$r.events = @(Get-WinEvent -FilterHashtable @{ LogName = 'System'; ProviderName = @('Microsoft-Windows-TPM-WMI', 'TPM'); Level = @(1, 2, 3); StartTime = (Get-Date).AddDays(-14) } -MaxEvents 12 | ForEach-Object { [ordered]@{ id = $_.Id; time = $_.TimeCreated.ToString('o'); message = (($_.Message -split ""`r?`n"")[0]) } })
$bl = Get-BitLockerVolume -MountPoint $env:SystemDrive
$r.bitlocker = if ($bl) { ""$($bl.ProtectionStatus)"" } else { '' }
$r.helloFolder = [bool](Test-Path ""$env:windir\ServiceProfiles\LocalService\AppData\Local\Microsoft\Ngc"")
$os = Get-CimInstance Win32_OperatingSystem
$r.os = ""$($os.Caption) $($os.Version)""
$r | ConvertTo-Json -Depth 4 -Compress";

    // Preparar el TPM sin borrarlo (Initialize-Tpm nunca limpia el TPM con -AllowClear:$false), dejar
    // activa la tarea de mantenimiento de Windows y ejecutarla. La preparación automática no se toca:
    // viene activada en Windows y, si está apagada, la apagó TI a propósito.
    const string TpmPrepareScript = @"$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
$out = [ordered]@{}
try { $i = Initialize-Tpm -AllowClear:$false -AllowPhysicalPresence:$false -ErrorAction Stop; $out.initialized = $true; $out.restartRequired = [bool]$i.RestartRequired; $out.clearRequired = [bool]$i.ClearRequired } catch { $out.initialized = $false; $out.error = $_.Exception.Message }
$task = Get-ScheduledTask -TaskPath '\Microsoft\Windows\TPM\' -TaskName 'Tpm-Maintenance'
if ($task) { if ($task.State -eq 'Disabled') { Enable-ScheduledTask -InputObject $task | Out-Null; $out.taskEnabled = $true }; Start-ScheduledTask -InputObject $task; $out.taskStarted = $true }
$out | ConvertTo-Json -Compress";

    // Dispositivo TPM con error en el Administrador de dispositivos: se vuelve a detectar y reiniciar.
    const string TpmDeviceScript = @"$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
pnputil.exe /scan-devices | Out-Null
$out = [ordered]@{ restarted = @() }
foreach ($d in @(Get-PnpDevice -Class SecurityDevices | Where-Object { $_.Problem -ne 0 -or $_.Status -ne 'OK' })) { pnputil.exe /restart-device ""$($d.InstanceId)"" | Out-Null; $out.restarted += ""$($d.FriendlyName)"" }
Start-Sleep -Seconds 3
$out.remaining = @(Get-PnpDevice -Class SecurityDevices | Where-Object { $_.Problem -ne 0 } | ForEach-Object { ""$($_.FriendlyName)"" })
$out | ConvertTo-Json -Compress";

    // PIN de Windows Hello dañado por el TPM: se borra la carpeta de Hello (NGC) para crear el PIN de
    // nuevo. No borra archivos ni la cuenta; cada usuario vuelve a crear su PIN al iniciar sesión.
    const string TpmHelloScript = @"$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
$path = ""$env:windir\ServiceProfiles\LocalService\AppData\Local\Microsoft\Ngc""
$out = [ordered]@{ existed = [bool](Test-Path $path) }
if ($out.existed) {
  takeown.exe /f $path /r /d y | Out-Null
  icacls.exe $path /grant ""*S-1-5-32-544:F"" /t /c /q | Out-Null
  Remove-Item -LiteralPath $path -Recurse -Force
}
$out.removed = -not (Test-Path $path)
$out | ConvertTo-Json -Compress";

    void TpmScan()
    {
      lock (repairGate) tpmMessage = "Revisando el TPM…";
      BroadcastTpm();
      var report = RunPowerShellJson(TpmScanScript, 3);
      lock (repairGate) { tpmReport = report; tpmMessage = report == null ? "No se pudo leer el estado del TPM." : ""; }
      Remember("tpmCheck", DateTime.Now.ToString("o"));
    }
    void TpmFix(string fix)
    {
      lock (repairGate) tpmMessage = fix == "prepare" ? "Preparando el TPM…" : fix == "device" ? "Reiniciando el dispositivo TPM…" : "Restableciendo Windows Hello…";
      BroadcastTpm();
      var result = RunPowerShellJson(fix == "prepare" ? TpmPrepareScript : fix == "device" ? TpmDeviceScript : TpmHelloScript, 5);
      Remember("tpmFix", fix + "|" + DateTime.Now.ToString("o") + "|" + (result == null ? "error" : json.Serialize(result)));
    }
    // Cada 6 horas: si el TPM está presente y activo pero quedó sin preparar (y no espera un
    // reinicio), se prepara solo; si la tarea de mantenimiento de Windows quedó apagada, se activa.
    void TpmDailyCheck()
    {
      DateTime last;
      if (DateTime.TryParse(Saved("tpmCheck"), out last) && (DateTime.Now - last).TotalHours < 20) return;
      lock (repairGate) { if (tpmBusy) return; tpmBusy = true; }
      try
      {
        TpmScan();
        Dictionary<string, object> report; lock (repairGate) report = tpmReport;
        if (report == null) return;
        Func<string, bool> flag = key => { object value; return report.TryGetValue(key, out value) && value is bool && (bool)value; };
        object task; report.TryGetValue("maintenanceTask", out task);
        bool needsPrepare = flag("present") && flag("enabled") && !flag("ready") && !flag("restartPending") && !flag("lockedOut");
        if (needsPrepare || Convert.ToString(task) == "Disabled") { TpmFix("prepare"); TpmScan(); }
      }
      catch { }
      finally { lock (repairGate) tpmBusy = false; BroadcastTpm(); }
    }

    // ---- Utilidades ----
    Dictionary<string, object> RunPowerShellJson(string script, int timeoutMinutes)
    {
      // El script se escribe en la carpeta del servicio (solo administradores pueden escribir ahí).
      // Nombre único: pueden correr varias tareas a la vez (diagnóstico y acciones de la IA).
      var file = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "lumacast-tool-" + Guid.NewGuid().ToString("N") + ".ps1");
      try
      {
        File.WriteAllText(file, script, new UTF8Encoding(true));
        var output = new StringBuilder();
        string last;
        var exe = Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe");
        RunTool(exe, "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File \"" + file + "\"", line => output.AppendLine(line), timeoutMinutes, out last, Encoding.UTF8);
        var text = output.ToString().Trim();
        var start = text.LastIndexOf("\n{", StringComparison.Ordinal); if (start >= 0) text = text.Substring(start + 1);
        if (!text.StartsWith("{")) return null;
        return json.Deserialize<Dictionary<string, object>>(text);
      }
      catch { return null; }
      finally { try { File.Delete(file); } catch { } }
    }

    // Ejecuta una herramienta de Windows sin ventana y con prioridad baja; entrega cada línea de
    // salida (DISM y SFC actualizan el porcentaje con retorno de carro, sin salto de línea).
    static int RunTool(string file, string args, Action<string> onLine, int timeoutMinutes, out string lastLine, Encoding encoding = null)
    {
      lastLine = "";
      var info = new ProcessStartInfo(file, args) { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true };
      using (var process = Process.Start(info))
      {
        try { process.PriorityClass = ProcessPriorityClass.BelowNormal; } catch { }
        var errors = process.StandardError.ReadToEndAsync();
        var watchdog = new Timer(_ => { try { process.Kill(); } catch { } }, null, TimeSpan.FromMinutes(timeoutMinutes), TimeSpan.FromMilliseconds(-1));
        var stream = process.StandardOutput.BaseStream;
        var buffer = new byte[4096]; Decoder decoder = null; var line = new StringBuilder(); var chars = new char[8192];
        int read;
        while ((read = stream.Read(buffer, 0, buffer.Length)) > 0)
        {
          // SFC escribe en UTF-16 cuando no hay consola; el resto, en la página de códigos de la consola.
          if (decoder == null)
          {
            int zeros = 0; for (int i = 1; i < read; i += 2) if (buffer[i] == 0) zeros++;
            decoder = (encoding ?? (zeros > read / 4 ? Encoding.Unicode : Encoding.GetEncoding(CultureInfo.CurrentCulture.TextInfo.OEMCodePage))).GetDecoder();
          }
          int count = decoder.GetChars(buffer, 0, read, chars, 0);
          for (int i = 0; i < count; i++)
          {
            char c = chars[i];
            if (c == '\r' || c == '\n')
            {
              var text = line.ToString().Trim(); line.Clear();
              if (text.Length == 0) continue;
              lastLine = text; if (onLine != null) onLine(text);
            }
            else if (c != '\0') line.Append(c);
          }
        }
        var rest = line.ToString().Trim(); if (rest.Length > 0) { lastLine = rest; if (onLine != null) onLine(rest); }
        process.WaitForExit();
        watchdog.Dispose();
        if (lastLine == "") { try { lastLine = errors.Result.Trim().Split('\n').LastOrDefault() ?? ""; } catch { } }
        return process.ExitCode;
      }
    }

    static void SetService(string name, bool start)
    {
      try
      {
        using (var service = new ServiceController(name))
        {
          if (start && service.Status != ServiceControllerStatus.Running) { service.Start(); service.WaitForStatus(ServiceControllerStatus.Running, TimeSpan.FromSeconds(30)); }
          else if (!start && service.Status != ServiceControllerStatus.Stopped && service.CanStop) { service.Stop(); service.WaitForStatus(ServiceControllerStatus.Stopped, TimeSpan.FromSeconds(30)); }
        }
      }
      catch { }
    }
    static bool ServiceRunning(string name) { try { using (var service = new ServiceController(name)) return service.Status == ServiceControllerStatus.Running; } catch { return false; } }
  }
}
