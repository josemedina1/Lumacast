// Servicio «LumaCast VPN»: conecta y desconecta la VPN de la empresa con OpenConnect sin pedir
// permiso de administrador en cada conexión. Corre como servicio de Windows (cuenta del sistema)
// y escucha en la tubería \\.\pipe\LumaCastVPN, a la que solo pueden escribir usuarios con sesión
// iniciada en el equipo. Protocolo: una línea JSON por mensaje.
// El servidor, el puerto y la huella del certificado los define Soporte TI en config.json, junto al
// servicio (carpeta de Archivos de programa: solo administradores pueden cambiarla). Así ningún
// programa del usuario puede hacer que el servicio se conecte a otro servidor.
//   -> {"cmd":"status"} | {"cmd":"connect","user":..,"password":..}
//      {"cmd":"disconnect"} | {"cmd":"log"}
//   <- {"type":"status",...} (también se envía a todos los clientes cada vez que cambia)
// La contraseña solo vive en memoria mientras la VPN está conectada (para reconectar si se corta)
// y nunca se escribe en registros.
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

[assembly: System.Reflection.AssemblyTitle("LumaCast VPN")]
[assembly: System.Reflection.AssemblyProduct("LumaCast")]
[assembly: System.Reflection.AssemblyVersion("1.0.2.0")]
[assembly: System.Reflection.AssemblyFileVersion("1.0.2.0")]

namespace LumaCast
{
  public class VpnService : ServiceBase
  {
    public const string Version = "1.0.2";
    public const string ServiceName_ = "LumaCastVPN";
    const string Adapter = "LumaCastVPN";

    readonly object gate = new object();
    readonly JavaScriptSerializer json = new JavaScriptSerializer();
    readonly List<StreamWriter> clients = new List<StreamWriter>();
    readonly LinkedList<string> log = new LinkedList<string>();
    string pipeName = "LumaCastVPN";
    string baseDir, configFile;
    string[] openconnectCommand; // ejecutable + argumentos previos (solo cambia en pruebas)
    volatile bool running;

    // Estado de la VPN
    string state = "idle", message = "", code = "", ip = "", server = "";
    DateTime? since;
    readonly List<string> routes = new List<string>();
    Process proc;
    bool stopRequested;
    Dictionary<string, object> lastRequest; // para reconectar si el firewall corta la sesión
    int reconnects;

    public VpnService()
    {
      ServiceName = ServiceName_;
      CanStop = true;
      CanShutdown = true;
      baseDir = AppDomain.CurrentDomain.BaseDirectory;
      openconnectCommand = new[] { Path.Combine(baseDir, "openconnect", "openconnect.exe") };
      configFile = Path.Combine(baseDir, "config.json");
    }

    // Conexión definida por Soporte TI. null si falta o no es válida.
    Dictionary<string, object> Config()
    {
      try
      {
        var data = json.Deserialize<Dictionary<string, object>>(File.ReadAllText(configFile, Encoding.UTF8));
        if (data == null) return null;
        int p;
        if (!Regex.IsMatch(Get(data, "server"), @"^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$")) return null;
        if (!int.TryParse(Get(data, "port"), out p) || p < 1 || p > 65535) return null;
        if (!Regex.IsMatch(Get(data, "pin"), @"^pin-sha256:[A-Za-z0-9+/]{43}=$")) return null;
        return data;
      }
      catch { return null; }
    }

    public static void Main(string[] args)
    {
      var service = new VpnService();
      // Modo consola (pruebas): --console [--pipe nombre] [--openconnect exe arg...]
      if (args.Length > 0 && args[0] == "--console")
      {
        for (int i = 1; i < args.Length; i++)
        {
          if (args[i] == "--pipe" && i + 1 < args.Length) service.pipeName = args[++i];
          else if (args[i] == "--config" && i + 1 < args.Length) service.configFile = args[++i];
          else if (args[i] == "--openconnect" && i + 1 < args.Length) { var rest = new string[args.Length - i - 1]; Array.Copy(args, i + 1, rest, 0, rest.Length); service.openconnectCommand = rest; break; }
        }
        service.Start();
        Console.WriteLine("LumaCast VPN " + Version + " en modo consola, tubería " + service.pipeName + ". Enter para salir.");
        Console.ReadLine();
        service.Shutdown();
        return;
      }
      ServiceBase.Run(service);
    }

    protected override void OnStart(string[] args) { Start(); }
    protected override void OnStop() { Shutdown(); }
    protected override void OnShutdown() { Shutdown(); }

    void Start()
    {
      // OpenConnect debe poder recibir Ctrl+C aunque quien inició este proceso lo ignorara.
      IgnoreCtrlC(IntPtr.Zero, false);
      running = true;
      for (int i = 0; i < 4; i++) { var t = new Thread(PipeLoop); t.IsBackground = true; t.Start(); }
    }

    void Shutdown()
    {
      running = false;
      Disconnect();
    }

    // ---- Tubería ----
    PipeSecurity Security()
    {
      var security = new PipeSecurity();
      security.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null), PipeAccessRights.FullControl, AccessControlType.Allow));
      security.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid, null), PipeAccessRights.FullControl, AccessControlType.Allow));
      // La cuenta del servicio (SYSTEM; en pruebas, quien lo ejecuta) es la única que crea instancias.
      security.AddAccessRule(new PipeAccessRule(WindowsIdentity.GetCurrent().User, PipeAccessRights.FullControl, AccessControlType.Allow));
      // Usuarios con sesión iniciada en este equipo (no la red): leer y escribir. LumaCast (Node) abre la
      // tubería con GENERIC_WRITE, que incluye FILE_APPEND_DATA (= CreateNewInstance); sin ese permiso
      // Windows rechaza la conexión (EPERM). La primera instancia la crea siempre el servicio al iniciar.
      security.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.InteractiveSid, null),
        PipeAccessRights.ReadWrite | PipeAccessRights.ReadPermissions | PipeAccessRights.Synchronize,
        AccessControlType.Allow));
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
          var worker = new Thread(() => HandleClient(connected));
          worker.IsBackground = true;
          worker.Start();
        }
        catch (Exception error)
        {
          AddLog("Tubería: " + error.Message);
          if (pipe != null) pipe.Dispose();
          Thread.Sleep(500);
        }
      }
    }

    void HandleClient(NamedPipeServerStream pipe)
    {
      var reader = new StreamReader(pipe, new UTF8Encoding(false));
      var writer = new StreamWriter(pipe, new UTF8Encoding(false));
      writer.AutoFlush = true;
      lock (gate) clients.Add(writer);
      try
      {
        Send(writer, StatusMessage());
        string line;
        while ((line = reader.ReadLine()) != null)
        {
          if (line.Length > 16384) break;
          Dictionary<string, object> request;
          try { request = json.Deserialize<Dictionary<string, object>>(line); }
          catch { Send(writer, Reply("error", "Mensaje no válido.")); continue; }
          if (request == null) continue;
          var cmd = Get(request, "cmd");
          if (cmd == "status") Send(writer, StatusMessage());
          else if (cmd == "connect")
          {
            var config = Config();
            string problem = config == null ? "Falta configurar la conexión VPN (Soporte TI, desde la tuerca)." : Validate(request);
            if (problem != null) Send(writer, Reply("error", problem));
            else
            {
              foreach (var key in new[] { "name", "server", "port", "pin" }) request[key] = Get(config, key);
              reconnects = 0;
              var t = new Thread(() => Connect(request)); t.IsBackground = true; t.Start();
            }
          }
          else if (cmd == "disconnect") { var t = new Thread(Disconnect); t.IsBackground = true; t.Start(); }
          else if (cmd == "log") { lock (gate) Send(writer, new Dictionary<string, object> { { "type", "log" }, { "lines", new List<string>(log) } }); }
          else Send(writer, Reply("error", "Orden desconocida."));
        }
      }
      catch (IOException) { }
      finally
      {
        lock (gate) clients.Remove(writer);
        try { pipe.Dispose(); } catch { }
      }
    }

    static string Get(Dictionary<string, object> data, string key)
    {
      object value;
      return data.TryGetValue(key, out value) && value != null ? Convert.ToString(value) : "";
    }

    static Dictionary<string, object> Reply(string type, string text)
    {
      return new Dictionary<string, object> { { "type", type }, { "message", text } };
    }

    void Send(StreamWriter writer, Dictionary<string, object> data)
    {
      try { lock (writer) writer.WriteLine(json.Serialize(data)); } catch { }
    }

    void Broadcast()
    {
      Dictionary<string, object> data;
      List<StreamWriter> targets;
      lock (gate) { data = StatusMessage(); targets = new List<StreamWriter>(clients); }
      foreach (var writer in targets) Send(writer, data);
    }

    Dictionary<string, object> StatusMessage()
    {
      var config = Config();
      lock (gate)
      {
        return new Dictionary<string, object> {
          { "type", "status" }, { "version", Version }, { "configured", config != null },
          { "name", config == null ? "" : Get(config, "name") }, { "target", config == null ? "" : Get(config, "server") + ":" + Get(config, "port") },
          { "pin", config == null ? "" : Get(config, "pin") }, { "state", state }, { "message", message }, { "code", code },
          { "ip", ip }, { "server", server }, { "routes", new List<string>(routes) },
          { "since", since.HasValue ? since.Value.ToString("o") : "" }
        };
      }
    }

    // ---- Validación: los datos llegan de un programa del usuario ----
    static string Validate(Dictionary<string, object> r)
    {
      var user = Get(r, "user"); var password = Get(r, "password");
      if (!Regex.IsMatch(user, @"^[A-Za-z0-9._@\\-]{1,64}$")) return "Usuario no válido.";
      if (password.Length == 0 || password.Length > 256 || password.IndexOfAny(new[] { '\r', '\n', '\0' }) >= 0) return "Contraseña no válida.";
      return null;
    }

    static string Quote(string value) { return "\"" + value.Replace("\"", "") + "\""; }

    // ---- OpenConnect ----
    void Connect(Dictionary<string, object> request)
    {
      bool running_;
      lock (gate) running_ = proc != null;
      if (running_) Disconnect();
      lock (gate)
      {
        lastRequest = request;
        stopRequested = false;
        state = "connecting"; message = "Conectando…"; code = ""; ip = ""; routes.Clear(); since = null;
        server = Get(request, "server") + ":" + Get(request, "port");
      }
      Broadcast();
      var args = new StringBuilder();
      for (int i = 1; i < openconnectCommand.Length; i++) args.Append(Quote(openconnectCommand[i])).Append(' ');
      var dir = Path.GetDirectoryName(openconnectCommand[0]);
      // --no-dtls: el canal DTLS de este FortiGate envía latidos que OpenConnect no reconoce y corta la sesión.
      args.Append("--protocol=fortinet --no-dtls --non-inter --passwd-on-stdin ");
      args.Append("--servercert ").Append(Quote(Get(request, "pin"))).Append(' ');
      args.Append("--user ").Append(Quote(Get(request, "user"))).Append(' ');
      args.Append("--interface ").Append(Adapter).Append(' ');
      var script = Path.Combine(dir, "vpnc-script-win.js");
      if (File.Exists(script)) args.Append("--script ").Append(Quote(script)).Append(' ');
      args.Append(Quote("https://" + Get(request, "server") + ":" + Get(request, "port")));
      var info = new ProcessStartInfo(openconnectCommand[0], args.ToString());
      info.UseShellExecute = false; info.CreateNoWindow = true;
      info.RedirectStandardInput = true; info.RedirectStandardOutput = true; info.RedirectStandardError = true;
      info.StandardOutputEncoding = Encoding.UTF8; info.StandardErrorEncoding = Encoding.UTF8;
      info.WorkingDirectory = dir;
      try
      {
        var p = new Process();
        p.StartInfo = info;
        p.EnableRaisingEvents = true;
        p.OutputDataReceived += (s, e) => { if (e.Data != null) OnLine(e.Data); };
        p.ErrorDataReceived += (s, e) => { if (e.Data != null) OnLine(e.Data); };
        p.Exited += (s, e) => OnExit(p);
        p.Start();
        lock (gate) proc = p;
        var watcher = new Thread(() => Watch(p)); watcher.IsBackground = true; watcher.Start();
        p.BeginOutputReadLine(); p.BeginErrorReadLine();
        p.StandardInput.WriteLine(Get(request, "password"));
        p.StandardInput.Close();
      }
      catch (Exception error)
      {
        lock (gate) { state = "error"; code = "start"; message = "No se pudo iniciar OpenConnect: " + error.Message; proc = null; }
        Broadcast();
      }
    }

    static readonly Regex Configured = new Regex(@"^Configured as ([0-9.]+)");
    static readonly Regex Route = new Regex(@"^Got IPv4 route ([0-9.]+)/([0-9.]+)");

    void OnLine(string line)
    {
      AddLog(line);
      bool changed = false;
      lock (gate)
      {
        Match m;
        if ((m = Route.Match(line)).Success) { routes.Add(m.Groups[1].Value + "/" + MaskBits(m.Groups[2].Value)); }
        else if ((m = Configured.Match(line)).Success) { state = "connected"; ip = m.Groups[1].Value; since = DateTime.UtcNow; message = "Conectado"; code = ""; reconnects = 0; changed = true; }
        else if (Regex.IsMatch(line, @"Login failed|Invalid (user|credentials|password)|permission denied", RegexOptions.IgnoreCase)) { code = "auth"; message = "Usuario o contraseña incorrectos."; }
        else if (Regex.IsMatch(line, @"non-interactive|User input required", RegexOptions.IgnoreCase)) { code = "input"; message = "El servidor pide un dato adicional (por ejemplo un código de doble factor)."; }
        else if (Regex.IsMatch(line, @"didn't match|does not match|Certificate from VPN server .* failed verification", RegexOptions.IgnoreCase)) { code = "cert"; message = "El certificado del servidor cambió. Soporte TI debe confirmarlo en la tuerca."; }
        else if (Regex.IsMatch(line, @"Cookie (was rejected|is no longer valid)", RegexOptions.IgnoreCase) && code == "") { code = "expired"; message = "El firewall cerró la sesión."; }
        else if (Regex.IsMatch(line, @"Failed to connect to host|Failed to open HTTPS connection|getaddrinfo failed|Failed to resolve|Connection refused|timed out", RegexOptions.IgnoreCase) && code == "") { code = "network"; message = "No se pudo llegar al servidor VPN. Revisa la conexión a internet."; }
        else if (Regex.IsMatch(line, @"Wintun|TAP-Windows", RegexOptions.IgnoreCase) && Regex.IsMatch(line, @"fail|error|cannot", RegexOptions.IgnoreCase)) { code = "adapter"; message = "No se pudo crear el adaptador de red de la VPN."; }
      }
      if (changed) Broadcast();
    }

    static int MaskBits(string mask)
    {
      int bits = 0;
      foreach (var part in mask.Split('.')) { int n; if (int.TryParse(part, out n)) for (; n > 0; n = (n << 1) & 255) bits++; }
      return bits;
    }

    bool WaitGone(Process p, int ms)
    {
      // Se mira el proceso directamente: el evento Exited de .NET puede llegar tarde.
      for (int i = 0; i < ms / 100; i++)
      {
        lock (gate) { if (proc != p) return true; }
        try { if (p.HasExited) return true; } catch { return true; }
        Thread.Sleep(100);
      }
      return false;
    }

    void OnExit(Process p)
    {
      bool reconnect = false;
      Dictionary<string, object> again = null;
      lock (gate)
      {
        if (proc != p) return;
        proc = null;
        var wasConnected = state == "connected";
        if (stopRequested) { state = "idle"; message = "Desconectado"; code = ""; lastRequest = null; }
        else
        {
          // Corte inesperado: el firewall no permite reanudar la sesión, así que se vuelve a iniciar
          // con los mismos datos (hasta 3 veces seguidas).
          if (wasConnected && lastRequest != null && reconnects < 3 && code != "auth" && code != "cert") { reconnect = true; reconnects++; again = lastRequest; }
          state = reconnect ? "connecting" : "error";
          if (reconnect) { message = "Reconectando…"; code = ""; }
          else if (code == "") { code = wasConnected ? "dropped" : "failed"; message = wasConnected ? "La VPN se desconectó." : "No se pudo conectar (OpenConnect terminó con código " + SafeExit(p) + ")."; }
          if (!reconnect) lastRequest = null;
        }
        ip = ""; routes.Clear(); since = null;
      }
      CleanupRoutes();
      Broadcast();
      if (reconnect) { Thread.Sleep(3000); lock (gate) { if (stopRequested) return; } Connect(again); }
    }

    static string SafeExit(Process p) { try { return p.ExitCode.ToString(); } catch { return "?"; } }

    [DllImport("kernel32.dll", SetLastError = true)] static extern bool AttachConsole(uint pid);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool FreeConsole();
    [DllImport("kernel32.dll")] static extern bool SetConsoleCtrlHandler(CtrlHandler handler, bool add);
    [DllImport("kernel32.dll", EntryPoint = "SetConsoleCtrlHandler")] static extern bool IgnoreCtrlC(IntPtr none, bool ignore);
    delegate bool CtrlHandler(uint type);
    // El servicio atiende (y descarta) el Ctrl+C que envía a OpenConnect. Queda puesto siempre: el
    // aviso puede llegar tarde y, sin esto, cerraría al propio servicio. No se usa la opción de
    // «ignorar Ctrl+C» de Windows porque la heredaría OpenConnect.
    static readonly CtrlHandler SwallowCtrlC = type => type == 0;
    [DllImport("kernel32.dll")] static extern bool GenerateConsoleCtrlEvent(uint ctrlEvent, uint group);

    // Desconexión ordenada: Ctrl+C a OpenConnect (cierra sesión en el firewall y quita rutas);
    // si no responde en 10 s, se termina el proceso y se limpian las rutas.
    void Disconnect()
    {
      Process p;
      bool wasPending;
      lock (gate)
      {
        p = proc; stopRequested = true; lastRequest = null;
        wasPending = p == null && state == "connecting"; // p. ej. cancelar una reconexión en espera
        if (p != null) { state = "disconnecting"; message = "Desconectando…"; }
        else if (wasPending) { state = "idle"; message = "Desconectado"; code = ""; }
      }
      if (p == null) { if (wasPending) Broadcast(); return; }
      Broadcast();
      // Ctrl+C en la consola (oculta) de OpenConnect: cierra la sesión en el firewall y quita sus
      // rutas antes de terminar; OnExit deja el estado en «idle». El servicio sigue unido a esa
      // consola hasta que OpenConnect termina. Si no termina en 10 s, se cierra a la fuerza.
      bool gone = false;
      try
      {
        lock (typeof(VpnService))
        {
          FreeConsole();
          if (AttachConsole((uint)p.Id))
          {
            SetConsoleCtrlHandler(SwallowCtrlC, false);
            SetConsoleCtrlHandler(SwallowCtrlC, true);
            GenerateConsoleCtrlEvent(0, 0);
            gone = WaitGone(p, 10000);
            FreeConsole();
          }
          else AddLog("Ctrl+C: no se pudo usar la consola de OpenConnect (" + Marshal.GetLastWin32Error() + ").");
        }
      }
      catch (Exception error) { AddLog("Desconectar: " + error.Message); }
      if (!gone)
      {
        AddLog("OpenConnect no respondió a Ctrl+C; se termina.");
        try { p.Kill(); } catch (Exception error) { AddLog("Terminar: " + error.Message); }
        WaitGone(p, 5000);
      }
      lock (gate) { if (proc == p) { proc = null; state = "idle"; message = "Desconectado"; code = ""; ip = ""; routes.Clear(); since = null; } }
      CleanupRoutes();
      Broadcast();
    }

    // Vigila que OpenConnect siga vivo aunque el evento Exited se retrase.
    void Watch(Process p)
    {
      while (true)
      {
        Thread.Sleep(500);
        lock (gate) { if (proc != p) return; }
        bool exited;
        try { exited = p.HasExited; } catch { exited = true; }
        if (exited) { OnExit(p); return; }
      }
    }

    // Si OpenConnect terminó sin limpiar, queda la ruta directa al servidor VPN: se quita.
    void CleanupRoutes()
    {
      string host;
      lock (gate) { host = server.Split(':')[0]; }
      if (!Regex.IsMatch(host, @"^\d{1,3}(\.\d{1,3}){3}$")) return;
      try
      {
        var info = new ProcessStartInfo("route.exe", "delete " + host);
        info.UseShellExecute = false; info.CreateNoWindow = true; info.RedirectStandardOutput = true; info.RedirectStandardError = true;
        using (var r = Process.Start(info)) { r.WaitForExit(5000); }
      }
      catch { }
    }

    void AddLog(string line)
    {
      lock (gate)
      {
        log.AddLast(DateTime.Now.ToString("HH:mm:ss ") + line);
        while (log.Count > 300) log.RemoveFirst();
      }
    }
  }
}
