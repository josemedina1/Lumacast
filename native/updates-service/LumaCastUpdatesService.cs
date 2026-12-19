// Servicio «LumaCast Actualizaciones»: busca, descarga e instala las actualizaciones de Windows
// en segundo plano, sin abrir ventanas de Windows, con el componente oficial de Microsoft
// (Windows Update Agent, «Microsoft.Update.Session»). Corre como servicio de Windows (cuenta del
// sistema, porque instalar actualizaciones requiere permisos de administrador) y escucha en la
// tubería \\.\pipe\LumaCastUpdates, a la que solo pueden escribir usuarios con sesión iniciada.
// Protocolo: una línea JSON por mensaje.
//   -> {"cmd":"status"} | {"cmd":"search"} | {"cmd":"install","ids":[...]} (vacío: las normales)
//   <- {"type":"status",...} (también se envía a todos los clientes cada vez que cambia)
// Una vez al mes, en la segunda semana (el día siguiente al «martes de parches» de Microsoft, o
// después si el equipo estuvo apagado), busca e instala solo las actualizaciones normales. Las
// opcionales y las de versión de Windows solo se instalan si el usuario las elige en LumaCast.
// Nunca reinicia el equipo: avisa que hace falta reiniciar.
// Compilar: csc.exe (incluido en Windows, .NET Framework 4) — ver scripts/build-vpn-service.cjs.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.ServiceProcess;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using Microsoft.Win32;

[assembly: System.Reflection.AssemblyTitle("LumaCast Actualizaciones")]
[assembly: System.Reflection.AssemblyProduct("LumaCast")]
[assembly: System.Reflection.AssemblyVersion("1.3.0.0")]
[assembly: System.Reflection.AssemblyFileVersion("1.2.0.0")]

namespace LumaCast
{
  // Interfaces de devolución de llamada de Windows Update (wuapi.dll). Solo hacen falta para poder
  // usar BeginDownload/BeginInstall, que permiten leer el porcentaje mientras avanza.
  [ComImport, Guid("8C3F1CDD-6173-4591-AEBD-A56A53CA77C1"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IDownloadProgressChangedCallback { void Invoke([MarshalAs(UnmanagedType.IDispatch)] object job, [MarshalAs(UnmanagedType.IDispatch)] object args); }
  [ComImport, Guid("77254866-9F5B-4C8E-B9E2-C77A8530D64B"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IDownloadCompletedCallback { void Invoke([MarshalAs(UnmanagedType.IDispatch)] object job, [MarshalAs(UnmanagedType.IDispatch)] object args); }
  [ComImport, Guid("E01402D5-F8DA-43BA-A012-38894BD048F1"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IInstallationProgressChangedCallback { void Invoke([MarshalAs(UnmanagedType.IDispatch)] object job, [MarshalAs(UnmanagedType.IDispatch)] object args); }
  [ComImport, Guid("45F4F6F3-D602-4F98-9A8A-3EFA152AD2D3"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IInstallationCompletedCallback { void Invoke([MarshalAs(UnmanagedType.IDispatch)] object job, [MarshalAs(UnmanagedType.IDispatch)] object args); }

  [ComVisible(true), ClassInterface(ClassInterfaceType.None)]
  public class Quiet : IDownloadProgressChangedCallback, IDownloadCompletedCallback, IInstallationProgressChangedCallback, IInstallationCompletedCallback
  {
    void IDownloadProgressChangedCallback.Invoke(object job, object args) { }
    void IDownloadCompletedCallback.Invoke(object job, object args) { }
    void IInstallationProgressChangedCallback.Invoke(object job, object args) { }
    void IInstallationCompletedCallback.Invoke(object job, object args) { }
  }

  public partial class UpdatesService : ServiceBase
  {
    public const string Version = "1.3.0";
    readonly object gate = new object();
    readonly JavaScriptSerializer json = new JavaScriptSerializer();
    readonly List<StreamWriter> clients = new List<StreamWriter>();
    string pipeName = "LumaCastUpdates", stateFile;
    volatile bool running;
    Timer scheduler;

    // Estado (lo que ve LumaCast)
    string phase = "idle", message = "", current = "";
    int progress;
    bool busy;
    readonly List<Dictionary<string, object>> updates = new List<Dictionary<string, object>>();
    readonly List<string> repaired = new List<string>();
    Dictionary<string, object> saved = new Dictionary<string, object>(); // lastCheck, lastInstall, lastAuto, lastAutoTry, lastResult

    public UpdatesService()
    {
      ServiceName = "LumaCastUpdates"; CanStop = true; CanShutdown = true;
      stateFile = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "state.json");
    }

    public static void Main(string[] args)
    {
      var service = new UpdatesService();
      // Modo consola (pruebas, sin instalar nada): --console [--pipe nombre] [--state archivo]
      if (args.Length > 0 && args[0] == "--console")
      {
        for (int i = 1; i < args.Length; i++)
        {
          if (args[i] == "--pipe" && i + 1 < args.Length) service.pipeName = args[++i];
          else if (args[i] == "--state" && i + 1 < args.Length) service.stateFile = args[++i];
        }
        service.Start(false);
        Console.WriteLine("LumaCast Actualizaciones " + Version + " en modo consola, tubería " + service.pipeName + ". Enter para salir.");
        Console.ReadLine();
        service.running = false;
        return;
      }
      ServiceBase.Run(service);
    }

    protected override void OnStart(string[] args) { Start(true); }
    protected override void OnStop() { running = false; if (scheduler != null) scheduler.Dispose(); if (tpmTimer != null) tpmTimer.Dispose(); }
    protected override void OnShutdown() { OnStop(); }

    void Start(bool schedule)
    {
      running = true;
      LoadState();
      for (int i = 0; i < 4; i++) { var t = new Thread(PipeLoop); t.IsBackground = true; t.Start(); }
      // Revisa cada 30 minutos si toca la actualización del mes (primera revisión a los 5 minutos).
      if (schedule) scheduler = new Timer(_ => MonthlyCheck(), null, TimeSpan.FromMinutes(5), TimeSpan.FromMinutes(30));
      // Revisión diaria del TPM (ver Repairs.cs): si quedó sin preparar, se prepara solo.
      if (schedule) tpmTimer = new Timer(_ => TpmDailyCheck(), null, TimeSpan.FromMinutes(10), TimeSpan.FromHours(6));
    }

    // ---- Estado guardado ----
    void LoadState()
    {
      try { var data = json.Deserialize<Dictionary<string, object>>(File.ReadAllText(stateFile, Encoding.UTF8)); if (data != null) saved = data; } catch { }
    }
    void SaveState()
    {
      try { lock (gate) File.WriteAllText(stateFile, json.Serialize(saved), new UTF8Encoding(false)); } catch { }
    }
    string Saved(string key) { object value; lock (gate) return saved.TryGetValue(key, out value) && value != null ? Convert.ToString(value) : ""; }
    void Remember(string key, string value) { lock (gate) saved[key] = value; SaveState(); }

    // ---- Calendario: una vez al mes, en la segunda semana ----
    // Día de inicio: el siguiente al segundo martes (cuando Microsoft publica los parches); si cae
    // después del 14, el 14. Si el equipo estuvo apagado, se hace en la siguiente oportunidad del mes.
    public static DateTime MonthlyStart(DateTime now)
    {
      var first = new DateTime(now.Year, now.Month, 1);
      int offset = ((int)DayOfWeek.Tuesday - (int)first.DayOfWeek + 7) % 7;
      var patchTuesday = first.AddDays(offset + 7);
      var start = patchTuesday.AddDays(1);
      var cap = new DateTime(now.Year, now.Month, 14);
      return start > cap ? cap : start;
    }
    void MonthlyCheck()
    {
      try
      {
        var now = DateTime.Now; var month = now.ToString("yyyy-MM");
        if (Saved("lastAuto") == month || now < MonthlyStart(now)) return;
        // Si falló, se reintenta cada 6 horas.
        DateTime tried;
        if (DateTime.TryParse(Saved("lastAutoTry"), out tried) && (now - tried).TotalHours < 6) return;
        lock (gate) { if (busy) return; busy = true; }
        Remember("lastAutoTry", now.ToString("o"));
        bool ok = false;
        try { ok = Run(null, true); }
        finally { lock (gate) busy = false; Broadcast(); }
        if (ok) Remember("lastAuto", month);
      }
      catch (Exception error) { SetPhase("error", "No se pudo hacer la actualización automática: " + error.Message); }
    }

    // ---- Tubería ----
    PipeSecurity Security()
    {
      var security = new PipeSecurity();
      security.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null), PipeAccessRights.FullControl, AccessControlType.Allow));
      security.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid, null), PipeAccessRights.FullControl, AccessControlType.Allow));
      security.AddAccessRule(new PipeAccessRule(WindowsIdentity.GetCurrent().User, PipeAccessRights.FullControl, AccessControlType.Allow));
      // Usuarios con sesión en este equipo (no la red): leer y escribir (ver el servicio VPN).
      security.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.InteractiveSid, null),
        PipeAccessRights.ReadWrite | PipeAccessRights.ReadPermissions | PipeAccessRights.Synchronize, AccessControlType.Allow));
      security.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.NetworkSid, null), PipeAccessRights.FullControl, AccessControlType.Deny));
      return security;
    }

    void PipeLoop()
    {
      while (running)
      {
        NamedPipeServerStream pipe = null;
        try
        {
          pipe = new NamedPipeServerStream(pipeName, PipeDirection.InOut, 8, PipeTransmissionMode.Byte, PipeOptions.Asynchronous, 8192, 8192, Security());
          pipe.WaitForConnection();
          var connected = pipe;
          var worker = new Thread(() => HandleClient(connected)); worker.IsBackground = true; worker.Start();
        }
        catch { if (pipe != null) pipe.Dispose(); Thread.Sleep(500); }
      }
    }

    void HandleClient(NamedPipeServerStream pipe)
    {
      var reader = new StreamReader(pipe, new UTF8Encoding(false));
      var writer = new StreamWriter(pipe, new UTF8Encoding(false)); writer.AutoFlush = true;
      lock (gate) clients.Add(writer);
      try
      {
        Send(writer, StatusMessage());
        string line;
        while ((line = reader.ReadLine()) != null)
        {
          if (line.Length > 16384) break;
          Dictionary<string, object> request;
          try { request = json.Deserialize<Dictionary<string, object>>(line); } catch { Send(writer, Reply("Mensaje no válido.")); continue; }
          if (request == null) continue;
          var cmd = Get(request, "cmd");
          if (cmd == "status") Send(writer, StatusMessage());
          else if (cmd == "search" || cmd == "install")
          {
            List<string> ids = null;
            if (cmd == "install")
            {
              ids = new List<string>();
              object list;
              if (request.TryGetValue("ids", out list) && list is System.Collections.IEnumerable && !(list is string))
                foreach (var item in (System.Collections.IEnumerable)list)
                {
                  var id = Convert.ToString(item);
                  // Solo identificadores de Windows Update (GUID) que vinieron de la última búsqueda.
                  if (Regex.IsMatch(id, "^[0-9a-fA-F-]{36}$") && ids.Count < 200) ids.Add(id.ToLowerInvariant());
                }
            }
            lock (gate) { if (busy) { Send(writer, Reply("Ya hay una búsqueda o instalación en curso.")); continue; } busy = true; }
            var job = new Thread(() => { try { Run(ids, false, cmd == "search"); } finally { lock (gate) busy = false; Broadcast(); } });
            job.IsBackground = true; job.Start();
          }
          else if (HandleRepairCommand(cmd, request, writer)) { }
          else Send(writer, Reply("Orden desconocida."));
        }
      }
      catch (IOException) { }
      finally { lock (gate) clients.Remove(writer); try { pipe.Dispose(); } catch { } }
    }

    static string Get(Dictionary<string, object> data, string key) { object value; return data.TryGetValue(key, out value) && value != null ? Convert.ToString(value) : ""; }
    static Dictionary<string, object> Reply(string text) { return new Dictionary<string, object> { { "type", "error" }, { "message", text } }; }
    void Send(StreamWriter writer, Dictionary<string, object> data) { try { lock (writer) writer.WriteLine(json.Serialize(data)); } catch { } }
    void Broadcast()
    {
      Dictionary<string, object> data; List<StreamWriter> targets;
      lock (gate) { data = StatusMessage(); targets = new List<StreamWriter>(clients); }
      foreach (var writer in targets) Send(writer, data);
    }
    DateTime lastBroadcast = DateTime.MinValue;
    void SetPhase(string value, string text, int percent = -1, string item = null, bool force = true)
    {
      lock (gate) { phase = value; message = text; if (percent >= 0) progress = percent; if (item != null) current = item; }
      // Durante la descarga, como máximo 4 avisos por segundo.
      if (!force && (DateTime.Now - lastBroadcast).TotalMilliseconds < 250) return;
      lastBroadcast = DateTime.Now; Broadcast();
    }

    Dictionary<string, object> StatusMessage()
    {
      lock (gate)
      {
        var now = DateTime.Now; var start = MonthlyStart(now);
        // Ya hecha este mes: la del próximo. Pendiente y ya en fecha: hoy (en la próxima revisión).
        var next = Saved("lastAuto") == now.ToString("yyyy-MM") ? MonthlyStart(new DateTime(now.Year, now.Month, 1).AddMonths(1)) : now >= start ? now.Date : start;
        return new Dictionary<string, object> {
          { "type", "status" }, { "version", Version }, { "phase", phase }, { "message", message }, { "progress", progress },
          { "current", current }, { "busy", busy }, { "updates", new List<Dictionary<string, object>>(updates) },
          { "repaired", new List<string>(repaired) }, { "rebootRequired", RebootRequired() }, { "windows", WindowsName() },
          { "lastCheck", Saved("lastCheck") }, { "lastInstall", Saved("lastInstall") }, { "lastAuto", Saved("lastAuto") },
          { "lastResult", Saved("lastResult") }, { "nextAuto", next.ToString("yyyy-MM-dd") }
        };
      }
    }

    static string WindowsName()
    {
      try
      {
        using (var key = Registry.LocalMachine.OpenSubKey(@"SOFTWARE\Microsoft\Windows NT\CurrentVersion"))
        {
          var name = Convert.ToString(key.GetValue("ProductName")); var build = Convert.ToString(key.GetValue("CurrentBuild"));
          int number; if (int.TryParse(build, out number) && number >= 22000) name = name.Replace("Windows 10", "Windows 11");
          return (name + " " + Convert.ToString(key.GetValue("DisplayVersion")) + " (compilación " + build + "." + Convert.ToString(key.GetValue("UBR")) + ")").Trim();
        }
      }
      catch { return "Windows"; }
    }

    static bool RebootRequired()
    {
      try { dynamic info = Activator.CreateInstance(Type.GetTypeFromProgID("Microsoft.Update.SystemInfo")); return (bool)info.RebootRequired; }
      catch { return false; }
    }

    // ---- Windows Update vuelve a quedar activo si el usuario lo desactivó o lo pausó ----
    void Repair()
    {
      var fixes = new List<string>();
      foreach (var name in new[] { "wuauserv", "UsoSvc", "BITS" })
      {
        try
        {
          using (var key = Registry.LocalMachine.OpenSubKey(@"SYSTEM\CurrentControlSet\Services\" + name, true))
          {
            if (key != null && Convert.ToInt32(key.GetValue("Start", 3)) == 4)
            {
              key.SetValue("Start", name == "UsoSvc" ? 2 : 3, RegistryValueKind.DWord);
              fixes.Add(name == "wuauserv" ? "Se reactivó el servicio Windows Update." : name == "UsoSvc" ? "Se reactivó el orquestador de actualizaciones." : "Se reactivó el servicio de descargas (BITS).");
            }
          }
        }
        catch { }
      }
      try
      {
        using (var key = Registry.LocalMachine.OpenSubKey(@"SOFTWARE\Microsoft\WindowsUpdate\UX\Settings", true))
        {
          bool paused = false;
          if (key != null)
            foreach (var value in new[] { "PauseUpdatesExpiryTime", "PauseUpdatesStartTime", "PauseQualityUpdatesStartTime", "PauseQualityUpdatesEndTime", "PauseFeatureUpdatesStartTime", "PauseFeatureUpdatesEndTime" })
              if (key.GetValue(value) != null) { key.DeleteValue(value, false); paused = true; }
          if (paused) fixes.Add("Se quitó la pausa de las actualizaciones.");
        }
      }
      catch { }
      try { using (var service = new ServiceController("wuauserv")) if (service.Status == ServiceControllerStatus.Stopped) { service.Start(); service.WaitForStatus(ServiceControllerStatus.Running, TimeSpan.FromSeconds(30)); } } catch { }
      lock (gate) { repaired.Clear(); repaired.AddRange(fixes); }
    }

    // ---- Buscar, descargar e instalar ----
    static bool IsDriver(dynamic update) { try { return Convert.ToInt32(update.Type) == 2; } catch { return false; } }
    static bool IsUpgrade(dynamic update)
    {
      try { foreach (dynamic category in update.Categories) { string name = Convert.ToString(category.Name); if (name == "Upgrades" || name == "Actualizaciones de versión") return true; } } catch { }
      return false;
    }
    Dictionary<string, object> Describe(dynamic update)
    {
      var kbs = new List<string>();
      try { foreach (object kb in update.KBArticleIDs) kbs.Add("KB" + Convert.ToString(kb)); } catch { }
      string kind = "normal";
      bool browseOnly = false; try { browseOnly = (bool)update.BrowseOnly; } catch { }
      // Como en Windows: los controladores van en «Actualizaciones opcionales».
      bool driver = IsDriver(update);
      if (IsUpgrade(update)) kind = "version"; else if (browseOnly || driver) kind = "optional";
      double size = 0; try { size = Convert.ToDouble(update.MaxDownloadSize); } catch { }
      int reboot = 0; try { reboot = Convert.ToInt32(update.InstallationBehavior.RebootBehavior); } catch { }
      return new Dictionary<string, object> {
        { "id", Convert.ToString(update.Identity.UpdateID).ToLowerInvariant() }, { "title", Convert.ToString(update.Title) },
        { "kb", string.Join(", ", kbs) }, { "kind", kind }, { "driver", driver }, { "size", size },
        { "mayReboot", reboot != 0 }, { "state", "available" }, { "percent", 0 }
      };
    }
    void SetItem(string id, string state, int percent)
    {
      lock (gate) foreach (var item in updates) if (Convert.ToString(item["id"]) == id) { item["state"] = state; item["percent"] = percent; }
    }

    // ids: null = actualización automática (las normales), vacío = las normales, o las elegidas.
    // Devuelve true si terminó sin errores.
    bool Run(List<string> ids, bool automatic, bool searchOnly = false)
    {
      try
      {
        Repair();
        SetPhase("searching", automatic ? "Actualización mensual: buscando actualizaciones de Windows…" : "Buscando actualizaciones de Windows…", 0, "");
        dynamic session = Activator.CreateInstance(Type.GetTypeFromProgID("Microsoft.Update.Session"));
        session.ClientApplicationID = "LumaCast";
        dynamic searcher = session.CreateUpdateSearcher();
        searcher.Online = true;
        dynamic result = searcher.Search("IsInstalled=0 and IsHidden=0");
        var found = new List<dynamic>();
        lock (gate) updates.Clear();
        foreach (dynamic update in result.Updates) { found.Add(update); var info = Describe(update); lock (gate) updates.Add(info); }
        Remember("lastCheck", DateTime.Now.ToString("o"));
        if (searchOnly)
        {
          int normal = 0, optional = 0;
          lock (gate) foreach (var item in updates) { if (Convert.ToString(item["kind"]) == "normal") normal++; else optional++; }
          string opt = optional == 0 ? "" : optional == 1 ? "1 actualización opcional" : optional + " actualizaciones opcionales";
          SetPhase("idle", normal == 0 ? "Windows está al día." + (optional > 0 ? " Hay " + opt + " para elegir." : "")
            : normal + (normal == 1 ? " actualización disponible" : " actualizaciones disponibles") + (optional > 0 ? " y " + opt + "." : "."), 0, "");
          return true;
        }
        // Qué se instala: las elegidas, o (automático / sin elegir) solo las normales.
        dynamic chosen = Activator.CreateInstance(Type.GetTypeFromProgID("Microsoft.Update.UpdateColl"));
        var chosenIds = new List<string>();
        foreach (dynamic update in found)
        {
          string id = Convert.ToString(update.Identity.UpdateID).ToLowerInvariant();
          bool browseOnly = false; try { browseOnly = (bool)update.BrowseOnly; } catch { }
          bool take = ids != null && ids.Count > 0 ? ids.Contains(id) : !browseOnly && !IsUpgrade(update) && !IsDriver(update);
          if (!take) continue;
          try { if (!(bool)update.EulaAccepted) update.AcceptEula(); } catch { }
          chosen.Add(update); chosenIds.Add(id);
        }
        if (chosenIds.Count == 0)
        {
          Remember("lastResult", "ok");
          SetPhase("idle", found.Count == 0 ? "Windows está al día." : "No hay actualizaciones normales pendientes.", 0, "");
          return true;
        }
        foreach (var id in chosenIds) SetItem(id, "queued", 0);
        // Descarga (con porcentaje).
        SetPhase("downloading", "Descargando " + chosenIds.Count + (chosenIds.Count == 1 ? " actualización…" : " actualizaciones…"), 0, "");
        dynamic downloader = session.CreateUpdateDownloader();
        downloader.Updates = chosen;
        try
        {
          var callback = new Quiet();
          dynamic job = downloader.BeginDownload(callback, callback, null);
          while (!(bool)job.IsCompleted)
          {
            Thread.Sleep(400);
            dynamic p = job.GetProgress();
            int index = Convert.ToInt32(p.CurrentUpdateIndex), percent = Convert.ToInt32(p.PercentComplete);
            if (index >= 0 && index < chosenIds.Count)
            {
              for (int i = 0; i < index; i++) SetItem(chosenIds[i], "downloaded", 100);
              SetItem(chosenIds[index], "downloading", Convert.ToInt32(p.CurrentUpdatePercentComplete));
              SetPhase("downloading", "Descargando " + (index + 1) + " de " + chosenIds.Count + "…", percent, Convert.ToString(chosen[index].Title), false);
            }
          }
          downloader.EndDownload(job);
        }
        catch (COMException) { downloader.Download(); } // sin porcentaje, pero descarga igual
        foreach (var id in chosenIds) SetItem(id, "downloaded", 100);
        // Instalación (solo las que se descargaron).
        dynamic ready = Activator.CreateInstance(Type.GetTypeFromProgID("Microsoft.Update.UpdateColl"));
        var readyIds = new List<string>();
        for (int i = 0; i < chosenIds.Count; i++)
        {
          dynamic update = chosen[i];
          bool downloaded = false; try { downloaded = (bool)update.IsDownloaded; } catch { }
          if (downloaded) { ready.Add(update); readyIds.Add(chosenIds[i]); } else SetItem(chosenIds[i], "failed", 0);
        }
        if (readyIds.Count == 0) throw new Exception("No se pudo descargar ninguna actualización.");
        SetPhase("installing", "Instalando " + readyIds.Count + (readyIds.Count == 1 ? " actualización…" : " actualizaciones…"), 0, "");
        dynamic installer = session.CreateUpdateInstaller();
        installer.Updates = ready;
        dynamic outcome;
        try
        {
          var callback = new Quiet();
          dynamic job = installer.BeginInstall(callback, callback, null);
          while (!(bool)job.IsCompleted)
          {
            Thread.Sleep(500);
            dynamic p = job.GetProgress();
            int index = Convert.ToInt32(p.CurrentUpdateIndex), percent = Convert.ToInt32(p.PercentComplete);
            if (index >= 0 && index < readyIds.Count)
            {
              SetItem(readyIds[index], "installing", Convert.ToInt32(p.CurrentUpdatePercentComplete));
              SetPhase("installing", "Instalando " + (index + 1) + " de " + readyIds.Count + "…", percent, Convert.ToString(ready[index].Title), false);
            }
          }
          outcome = installer.EndInstall(job);
        }
        catch (COMException) { outcome = installer.Install(); }
        int failed = 0;
        for (int i = 0; i < readyIds.Count; i++)
        {
          dynamic one = outcome.GetUpdateResult(i);
          int code = Convert.ToInt32(one.ResultCode); // 2 = correcta, 3 = correcta con errores
          bool reboot = false; try { reboot = (bool)one.RebootRequired; } catch { }
          if (code == 2 || code == 3) SetItem(readyIds[i], reboot ? "reboot" : "installed", 100); else { SetItem(readyIds[i], "failed", 0); failed++; }
        }
        Remember("lastInstall", DateTime.Now.ToString("o"));
        Remember("lastResult", failed == 0 ? "ok" : "partial");
        bool needsReboot = RebootRequired();
        SetPhase("done", (failed == 0 ? "Actualizaciones instaladas." : failed + " no se pudieron instalar; se reintentará en la próxima revisión.") + (needsReboot ? " Reinicia el equipo para terminar." : ""), 100, "");
        return failed == 0;
      }
      catch (Exception error)
      {
        var text = error is COMException ? Explain((uint)((COMException)error).ErrorCode) : error.Message;
        Remember("lastResult", "error");
        SetPhase("error", text, 0, "");
        return false;
      }
    }

    // Códigos frecuentes de Windows Update, en palabras simples.
    static string Explain(uint code)
    {
      switch (code)
      {
        case 0x8024402C: case 0x80244022: case 0x8024401C: case 0x80072EE2: case 0x80072EFD: case 0x80072EE7: return "Sin conexión con Windows Update. Revisa internet y vuelve a intentarlo.";
        case 0x80240044: return "Se necesita el servicio de LumaCast para instalar actualizaciones.";
        case 0x8024001E: return "Windows se está apagando o reiniciando.";
        case 0x80240016: return "Windows Update ya está instalando otra actualización. Vuelve a intentarlo en unos minutos.";
        case 0x80070070: return "No hay espacio suficiente en el disco.";
        default: return "Windows Update respondió con el código 0x" + code.ToString("X8") + ".";
      }
    }
  }
}
