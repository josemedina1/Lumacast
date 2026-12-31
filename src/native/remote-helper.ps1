# Ayudante de la conexión remota de LumaCast. Solo corre mientras hay una sesión que el usuario aceptó.
#   Entrada (una orden por línea): mouse y teclado del técnico, solo si el usuario permitió el control.
#     m x y · b botón(0-2) 0|1 · w dx dy · k tecla 0|1 · u códigos · r (soltar todo)
#   Monitor: «mon ms» escribe «S {json}» con el uso de CPU, RAM, GPU y disco por programa; «mon 0» lo detiene.
#   Siempre: «V 1» cuando la ventana de adelante es de administrador y este ayudante no puede manejarla.
#   Control total: el mismo ayudante, abierto con el permiso de administrador de Windows. Recibe las órdenes
#   por un canal privado de la sesión (LUMACAST_REMOTE_PIPE = «canal clave proceso») y termina con ella.
#   «fin id nombre» cierra a la fuerza un programa. «foco id nombre|otros» da prioridad a un programa y baja la de los otros; «normal id nombres» lo deshace.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
Add-Type -ReferencedAssemblies System.Core -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.IO.Pipes;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
public static class LumaRemote {
  static StreamWriter output;
  static readonly object gate = new object();
  static void Say(string line) { lock (gate) { output.WriteLine(line); output.Flush(); } }

  // ---- Mouse y teclado ----
  [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx, dy; public uint data, flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort vk, scan; public uint flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Explicit)] struct UNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public UNION u; }
  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint count, INPUT[] inputs, int size);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int index);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] static extern uint MapVirtualKey(uint code, uint type);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
  static bool dry;
  static readonly HashSet<ushort> keysDown = new HashSet<ushort>();
  static readonly HashSet<int> buttonsDown = new HashSet<int>();
  static readonly uint[] downFlag = { 2, 0x20, 8 }, upFlag = { 4, 0x40, 0x10 };
  static readonly HashSet<ushort> extended = new HashSet<ushort> { 0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x28, 0x2D, 0x2E, 0x5B, 0x5C, 0x5D, 0x6F, 0xA3, 0xA5 };
  static void Send(params INPUT[] inputs) { if (!dry) SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT))); }
  static INPUT Mouse(uint flags, int dx, int dy, int data) { var i = new INPUT(); i.type = 0; i.u.mi.dx = dx; i.u.mi.dy = dy; i.u.mi.data = unchecked((uint)data); i.u.mi.flags = flags; return i; }
  static INPUT Key(ushort vk, ushort scan, uint flags) { var i = new INPUT(); i.type = 1; i.u.ki.vk = vk; i.u.ki.scan = scan; i.u.ki.flags = flags; return i; }
  static void Move(int x, int y) {
    int left = GetSystemMetrics(76), top = GetSystemMetrics(77), width = GetSystemMetrics(78), height = GetSystemMetrics(79);
    if (width < 2 || height < 2) return;
    // Centro del píxel, para que el redondeo de Windows no lo corra.
    Send(Mouse(0x8000 | 0x4000 | 1, (int)(((x - left) * 65536L + 32768) / width), (int)(((y - top) * 65536L + 32768) / height), 0));
  }
  static void Button(int button, bool down) {
    if (button < 0 || button > 2) return;
    if (down) buttonsDown.Add(button); else if (!buttonsDown.Remove(button)) return;
    Send(Mouse(down ? downFlag[button] : upFlag[button], 0, 0, 0));
  }
  static void Press(ushort vk, bool down) {
    if (vk == 0 || vk > 254) return;
    if (down) keysDown.Add(vk); else if (!keysDown.Remove(vk)) return;
    Send(Key(vk, (ushort)MapVirtualKey(vk, 0), (extended.Contains(vk) ? 1u : 0u) | (down ? 0u : 2u)));
  }
  static void Release() { foreach (var vk in keysDown.ToArray()) Press(vk, false); foreach (var b in buttonsDown.ToArray()) Button(b, false); }

  // ---- Programas (todos, también los de administrador, sin permisos especiales) ----
  [DllImport("ntdll.dll")] static extern int NtQuerySystemInformation(int type, IntPtr buffer, int length, out int needed);
  [DllImport("kernel32.dll")] static extern bool GetSystemTimes(out long idle, out long kernel, out long user);
  [StructLayout(LayoutKind.Sequential)] class MEMORYSTATUSEX { public uint length = 64, load; public ulong total, free, commitLimit, commitFree, virtualTotal, virtualFree, extra; }
  [DllImport("kernel32.dll")] static extern bool GlobalMemoryStatusEx([In, Out] MEMORYSTATUSEX status);
  class Item { public int pid, session; public string name; public long cpu, memory, commit, io, created; }
  static List<Item> Processes() {
    var list = new List<Item>(); int size = 1 << 20, needed;
    IntPtr buffer = Marshal.AllocHGlobal(size);
    try {
      while (NtQuerySystemInformation(5, buffer, size, out needed) != 0) {
        if (size > (1 << 26)) return list;
        size = Math.Max(size * 2, needed + 65536); Marshal.FreeHGlobal(buffer); buffer = IntPtr.Zero; buffer = Marshal.AllocHGlobal(size);
      }
      for (long at = buffer.ToInt64(); ;) {
        var p = new IntPtr(at); int next = Marshal.ReadInt32(p, 0), pid = (int)Marshal.ReadInt64(p, 80), chars = Marshal.ReadInt16(p, 56) / 2;
        var text = Marshal.ReadIntPtr(p, 64);
        if (pid > 4) list.Add(new Item { pid = pid, name = chars > 0 && text != IntPtr.Zero ? Marshal.PtrToStringUni(text, chars) : "?", memory = Marshal.ReadInt64(p, 8), created = Marshal.ReadInt64(p, 32), cpu = Marshal.ReadInt64(p, 40) + Marshal.ReadInt64(p, 48), session = Marshal.ReadInt32(p, 100), commit = Marshal.ReadInt64(p, 200), io = Marshal.ReadInt64(p, 232) + Marshal.ReadInt64(p, 240) });
        if (next == 0) break; at += next;
      }
    } finally { if (buffer != IntPtr.Zero) Marshal.FreeHGlobal(buffer); }
    return list;
  }

  // ---- Contadores de Windows (nombres en inglés: sirven en cualquier idioma) ----
  [DllImport("pdh.dll", CharSet = CharSet.Unicode)] static extern uint PdhOpenQuery(string source, IntPtr user, out IntPtr query);
  [DllImport("pdh.dll", CharSet = CharSet.Unicode)] static extern uint PdhAddEnglishCounter(IntPtr query, string path, IntPtr user, out IntPtr counter);
  [DllImport("pdh.dll")] static extern uint PdhCollectQueryData(IntPtr query);
  [DllImport("pdh.dll", CharSet = CharSet.Unicode)] static extern uint PdhGetFormattedCounterArray(IntPtr counter, uint format, ref uint size, out uint count, IntPtr buffer);
  [DllImport("pdh.dll")] static extern uint PdhCloseQuery(IntPtr query);
  static Dictionary<string, double> Counter(IntPtr counter) {
    var values = new Dictionary<string, double>(); if (counter == IntPtr.Zero) return values;
    uint size = 0, count;
    if (PdhGetFormattedCounterArray(counter, 0x200, ref size, out count, IntPtr.Zero) != 0x800007D2 || size == 0) return values;
    IntPtr buffer = Marshal.AllocHGlobal((int)size);
    try {
      if (PdhGetFormattedCounterArray(counter, 0x200, ref size, out count, buffer) != 0) return values;
      for (int i = 0; i < count; i++) {
        var p = new IntPtr(buffer.ToInt64() + i * 24L);
        if (Marshal.ReadInt32(p, 8) > 1) continue;
        var name = Marshal.PtrToStringUni(Marshal.ReadIntPtr(p, 0)); double before; values.TryGetValue(name, out before);
        values[name] = before + BitConverter.Int64BitsToDouble(Marshal.ReadInt64(p, 16));
      }
    } finally { Marshal.FreeHGlobal(buffer); }
    return values;
  }
  static int PidOf(string instance) { int pid = 0; if (instance.StartsWith("pid_")) int.TryParse(instance.Substring(4).Split('_')[0], out pid); return pid; }
  static string Num(double value) { return Math.Round(value, 1).ToString(CultureInfo.InvariantCulture); }
  static string Text(string value) { var b = new StringBuilder("\""); foreach (char c in value) { if (c == '"' || c == '\\') b.Append('\\').Append(c); else if (c < 32) b.Append(' '); else b.Append(c); } return b.Append('"').ToString(); }

  static IntPtr network = IntPtr.Zero;
  static volatile int interval;
  static readonly AutoResetEvent wake = new AutoResetEvent(false);
  static int mySession = Process.GetCurrentProcess().SessionId;
  static void Monitor_() {
    while (true) {
      while (interval == 0) wake.WaitOne();
      IntPtr query, gpu = IntPtr.Zero, vram = IntPtr.Zero, vramTotal = IntPtr.Zero, idle = IntPtr.Zero, pages = IntPtr.Zero;
      if (PdhOpenQuery(null, IntPtr.Zero, out query) == 0) {
        PdhAddEnglishCounter(query, @"\GPU Engine(*)\Utilization Percentage", IntPtr.Zero, out gpu);
        PdhAddEnglishCounter(query, @"\GPU Process Memory(*)\Dedicated Usage", IntPtr.Zero, out vram);
        PdhAddEnglishCounter(query, @"\GPU Adapter Memory(*)\Dedicated Usage", IntPtr.Zero, out vramTotal);
        PdhAddEnglishCounter(query, @"\PhysicalDisk(_Total)\% Idle Time", IntPtr.Zero, out idle);
        PdhAddEnglishCounter(query, @"\Network Interface(*)\Bytes Total/sec", IntPtr.Zero, out network);
        PdhAddEnglishCounter(query, @"\Memory\Pages Input/sec", IntPtr.Zero, out pages);
        PdhCollectQueryData(query);
      }
      var before = Processes().ToDictionary(p => p.pid); long i0, k0, u0; GetSystemTimes(out i0, out k0, out u0); var clock = Stopwatch.StartNew();
      wake.WaitOne(1000);
      while (interval > 0) {
        try { before = Sample(query, gpu, vram, vramTotal, idle, pages, before, ref i0, ref k0, ref u0, clock); } catch (Exception error) { Say("E " + error.Message.Replace('\n', ' ')); }
        wake.WaitOne(interval);
      }
      PdhCloseQuery(query);
    }
  }
  static Dictionary<int, Item> Sample(IntPtr query, IntPtr gpu, IntPtr vram, IntPtr vramTotal, IntPtr idle, IntPtr pages, Dictionary<int, Item> before, ref long i0, ref long k0, ref long u0, Stopwatch clock) {
    PdhCollectQueryData(query);
    var now = Processes(); long i1, k1, u1; GetSystemTimes(out i1, out k1, out u1);
    double total = (k1 - k0) + (u1 - u0), seconds = Math.Max(0.2, clock.Elapsed.TotalSeconds); clock.Restart();
    double cpu = total > 0 ? 100.0 * (total - (i1 - i0)) / total : 0; i0 = i1; k0 = k1; u0 = u1;
    // GPU: cada programa cuenta por su motor más ocupado, igual que el Administrador de tareas.
    var gpuByPid = new Dictionary<int, double>(); var engines = new Dictionary<string, double>();
    foreach (var entry in Counter(gpu)) {
      int pid = PidOf(entry.Key), cut = entry.Key.IndexOf("_luid"); double old;
      gpuByPid.TryGetValue(pid, out old); gpuByPid[pid] = Math.Max(old, entry.Value);
      if (cut > 0) { var engine = entry.Key.Substring(cut); engines.TryGetValue(engine, out old); engines[engine] = old + entry.Value; }
    }
    var vramByPid = new Dictionary<int, double>(); foreach (var entry in Counter(vram)) { int pid = PidOf(entry.Key); double old; vramByPid.TryGetValue(pid, out old); vramByPid[pid] = old + entry.Value; }
    var memory = new MEMORYSTATUSEX(); GlobalMemoryStatusEx(memory);
    var idleNow = Counter(idle); double disk = idleNow.Count > 0 ? Math.Max(0, 100 - idleNow.Values.First()) : 0;
    var pagesNow = Counter(pages); double paging = pagesNow.Count > 0 ? pagesNow.Values.First() : 0;
    var groups = now.GroupBy(p => p.name).Select(g => {
      double used = 0, io = 0, g3d = 0, gmem = 0; int main = 0; long most = -1;
      foreach (var p in g) {
        Item b; if (before.TryGetValue(p.pid, out b) && b.created == p.created) { used += p.cpu - b.cpu; io += p.io - b.io; }
        double v; if (gpuByPid.TryGetValue(p.pid, out v)) g3d += v; if (vramByPid.TryGetValue(p.pid, out v)) gmem += v;
        if (p.memory > most) { most = p.memory; main = p.pid; }
      }
      return new { name = g.Key, count = g.Count(), pid = main, user = g.Any(p => p.session == mySession), cpu = total > 0 ? 100.0 * used / total : 0, ram = g.Sum(p => p.memory) / 1048576.0, commit = g.Sum(p => p.commit) / 1048576.0, gpu = Math.Min(100, g3d), vram = gmem / 1048576.0, io = io / seconds / 1048576.0 };
    }).ToList();
    var top = groups.OrderByDescending(g => g.ram).Take(22).Concat(groups.OrderByDescending(g => g.cpu).Take(10)).Concat(groups.OrderByDescending(g => g.gpu).Take(6)).Concat(groups.OrderByDescending(g => g.io).Take(5)).Distinct().OrderByDescending(g => g.ram);
    uint front; GetWindowThreadProcessId(GetForegroundWindow(), out front); var active = now.FirstOrDefault(p => p.pid == front);
    var json = new StringBuilder("S {");
    json.Append("\"cpu\":").Append(Num(cpu)).Append(",\"disk\":").Append(Num(Math.Min(100, disk))).Append(",\"paging\":").Append(Num(paging)).Append(",\"gpu\":").Append(Num(engines.Count > 0 ? Math.Min(100, engines.Values.Max()) : 0)).Append(",\"vram\":").Append(Num(Counter(vramTotal).Values.Sum() / 1048576));
    json.Append(",\"ramTotal\":").Append(Num(memory.total / 1048576.0)).Append(",\"ramFree\":").Append(Num(memory.free / 1048576.0)).Append(",\"commit\":").Append(Num((memory.commitLimit - memory.commitFree) / 1048576.0)).Append(",\"commitLimit\":").Append(Num(memory.commitLimit / 1048576.0));
    var netNow = Counter(network); json.Append(",\"net\":").Append(Num(netNow.Count > 0 ? netNow.Values.Max() / 131072.0 : 0));
    json.Append(",\"count\":").Append(now.Count).Append(",\"active\":").Append(Text(active == null ? "" : active.name)).Append(",\"activeAdmin\":").Append(front != 0 && Elevated(front) ? "true" : "false").Append(",\"apps\":[");
    json.Append(string.Join(",", top.Select(g => "{\"name\":" + Text(g.name) + ",\"n\":" + g.count + ",\"pid\":" + g.pid + ",\"user\":" + (g.user ? "true" : "false") + ",\"cpu\":" + Num(g.cpu) + ",\"ram\":" + Num(g.ram) + ",\"commit\":" + Num(g.commit) + ",\"gpu\":" + Num(g.gpu) + ",\"vram\":" + Num(g.vram) + ",\"io\":" + Num(g.io) + "}")));
    Say(json.Append("]}").ToString());
    return now.ToDictionary(p => p.pid);
  }

  // ---- Prioridades ----
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  [DllImport("kernel32.dll")] static extern bool SetPriorityClass(IntPtr process, uint priority);
  [StructLayout(LayoutKind.Sequential)] struct THROTTLE { public uint version, control, state; }
  [DllImport("kernel32.dll")] static extern bool SetProcessInformation(IntPtr process, int type, ref THROTTLE info, int size);
  [DllImport("advapi32.dll")] static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);
  [DllImport("advapi32.dll")] static extern bool GetTokenInformation(IntPtr token, int type, out int info, int size, out int needed);
  // Ventana de administrador adelante: Windows no deja que otro programa le mande teclas ni clics.
  static readonly bool selfAdmin = IsAdmin(Process.GetCurrentProcess().Id);
  static bool IsAdmin(int pid) {
    IntPtr process = OpenProcess(0x1000, false, pid); if (process == IntPtr.Zero) return true;
    try { IntPtr token; if (!OpenProcessToken(process, 8, out token)) return true; try { int info, needed; return GetTokenInformation(token, 20, out info, 4, out needed) && info != 0; } finally { CloseHandle(token); } } finally { CloseHandle(process); }
  }
  static bool Elevated(uint pid) { return !selfAdmin && IsAdmin((int)pid); }
  static void Watch() {
    bool before = false; uint last = 0;
    while (true) {
      uint front = 0; try { GetWindowThreadProcessId(GetForegroundWindow(), out front); } catch { }
      if (front != last) { last = front; bool now = front != 0 && Elevated(front); if (now != before) { before = now; Say("V " + (now ? "1" : "0")); } }
      Thread.Sleep(300);
    }
  }
  [DllImport("kernel32.dll")] static extern bool TerminateProcess(IntPtr process, uint code);
  static int Finish(string name) {
    int done = 0;
    foreach (var p in Processes()) {
      if (p.session != mySession || !string.Equals(p.name, name, StringComparison.OrdinalIgnoreCase)) continue;
      IntPtr process = OpenProcess(1, false, p.pid); if (process == IntPtr.Zero) continue;
      try { if (TerminateProcess(process, 1)) done++; } finally { CloseHandle(process); }
    }
    return done;
  }
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool GetNamedPipeServerProcessId(Microsoft.Win32.SafeHandles.SafePipeHandle pipe, out uint pid);
  static int Priority(HashSet<string> names, uint priority, bool eco) {
    int done = 0;
    foreach (var p in Processes()) {
      if (p.session != mySession || !names.Contains(p.name)) continue;
      IntPtr process = OpenProcess(0x0200, false, p.pid); if (process == IntPtr.Zero) continue;
      try {
        if (SetPriorityClass(process, priority)) done++;
        // Modo eficiente de Windows 11 para los programas de fondo (en Windows 10 no hace nada).
        var info = new THROTTLE { version = 1, control = eco ? 1u : 0u, state = eco ? 1u : 0u }; SetProcessInformation(process, 4, ref info, 12);
      } finally { CloseHandle(process); }
    }
    return done;
  }
  static HashSet<string> Names(string text) { return new HashSet<string>(text.Split(new[] { '|' }, StringSplitOptions.RemoveEmptyEntries), StringComparer.OrdinalIgnoreCase); }

  public static void Run(bool simulate, string channel) {
    dry = simulate; Stream source, target;
    if (string.IsNullOrEmpty(channel)) { source = Console.OpenStandardInput(); target = Console.OpenStandardOutput(); }
    else {
      // Solo obedece al LumaCast que lo abrió: si el canal es de otro proceso, termina sin hacer nada.
      var parts = channel.Split(' '); var pipe = new NamedPipeClientStream(".", parts[0], PipeDirection.InOut, PipeOptions.Asynchronous); pipe.Connect(10000);
      uint owner; if (!GetNamedPipeServerProcessId(pipe.SafePipeHandle, out owner) || owner != uint.Parse(parts[2])) return;
      source = target = pipe;
    }
    output = new StreamWriter(target, new UTF8Encoding(false));
    if (!string.IsNullOrEmpty(channel)) Say("K " + channel.Split(' ')[1]);
    try { SetThreadDpiAwarenessContext(new IntPtr(-4)); } catch { }
    try { Process.GetCurrentProcess().PriorityClass = ProcessPriorityClass.AboveNormal; } catch { }
    var monitor = new Thread(Monitor_); monitor.IsBackground = true; monitor.Priority = ThreadPriority.BelowNormal; monitor.Start();
    if (string.IsNullOrEmpty(channel)) { var watch = new Thread(Watch); watch.IsBackground = true; watch.Start(); }
    Say("R");
    var input = new StreamReader(source, new UTF8Encoding(false)); string line;
    while ((line = input.ReadLine()) != null) {
      try {
        var a = line.Split(' ');
        switch (a[0]) {
          case "m": Move(int.Parse(a[1]), int.Parse(a[2])); break;
          case "b": Button(int.Parse(a[1]), a[2] == "1"); break;
          case "w": { int dx = int.Parse(a[1]), dy = int.Parse(a[2]); if (dy != 0) Send(Mouse(0x800, 0, 0, dy)); if (dx != 0) Send(Mouse(0x1000, 0, 0, dx)); break; }
          case "k": Press(ushort.Parse(a[1]), a[2] == "1"); break;
          case "u": for (int i = 1; i < a.Length; i++) { ushort c = ushort.Parse(a[i]); Send(Key(0, c, 4), Key(0, c, 6)); } break;
          case "r": Release(); break;
          case "mon": interval = int.Parse(a[1]); wake.Set(); break;
          case "fin": Say("A " + a[1] + " " + (dry ? 1 : Finish(line.Substring(a[0].Length + a[1].Length + 2))) + " 0"); break;
          case "foco": { var rest = line.Substring(a[0].Length + a[1].Length + 2).Split(new[] { "||" }, StringSplitOptions.None); int one = dry ? 1 : Priority(Names(rest[0]), 0x8000, false), many = dry ? 0 : Priority(Names(rest[1]), 0x4000, true); Say("A " + a[1] + " " + one + " " + many); break; }
          case "normal": Say("A " + a[1] + " " + (dry ? 1 : Priority(Names(line.Substring(a[0].Length + a[1].Length + 2)), 0x20, false)) + " 0"); break;
        }
        if (dry && a[0].Length == 1) Say("D " + line);
      } catch (Exception error) { Say("E " + error.Message.Replace('\n', ' ')); }
    }
    Release();
  }
}
'@
[LumaRemote]::Run(($env:LUMACAST_REMOTE_DRY -eq '1'), $env:LUMACAST_REMOTE_PIPE)
