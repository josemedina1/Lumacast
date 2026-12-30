// Ayudante de la opción 2 de la VPN (src/native/forticlient-auto.ps1): lee y maneja la ventana de
// FortiClient con la accesibilidad de Windows (MSAA), la misma que usan los lectores de pantalla.
using System; using System.Text; using System.Runtime.InteropServices; using Accessibility;
public static class FortiUi {
  [DllImport("oleacc.dll")] static extern int AccessibleObjectFromWindow(IntPtr h, uint id, ref Guid iid, [MarshalAs(UnmanagedType.Interface)] out IAccessible o);
  [DllImport("oleacc.dll")] static extern int AccessibleChildren(IAccessible p, int start, int count, [Out] object[] kids, out int got);
  static IAccessible Root(IntPtr h) { Guid g = new Guid("618736e0-3c3d-11cf-810c-00aa00389b71"); IAccessible a = null; AccessibleObjectFromWindow(h, 0xFFFFFFFC, ref g, out a); return a; }
  static IAccessible Walk(IAccessible a, int role, string pattern, int d) {
    if (a == null || d > 30) return null; int n = 0; try { n = a.accChildCount; } catch {} if (n == 0) return null;
    var kids = new object[n]; int got; AccessibleChildren(a, 0, n, kids, out got);
    for (int i = 0; i < got; i++) { var c = kids[i] as IAccessible; if (c == null) continue;
      string nm = null; int r = 0; try { nm = c.get_accName(0); } catch {} try { r = Convert.ToInt32(c.get_accRole(0)); } catch {}
      if ((role == 0 || r == role) && nm != null && System.Text.RegularExpressions.Regex.IsMatch(nm, pattern)) return c;
      var f = Walk(c, role, pattern, d + 1); if (f != null) return f; }
    return null; }
  static void Text(IAccessible a, int d, StringBuilder sb) {
    if (a == null || d > 30 || sb.Length > 20000) return; int n = 0; try { n = a.accChildCount; } catch {} if (n == 0) return;
    var kids = new object[n]; int got; AccessibleChildren(a, 0, n, kids, out got);
    for (int i = 0; i < got; i++) { var c = kids[i] as IAccessible; if (c == null) continue;
      string nm = null, role = ""; try { nm = c.get_accName(0); } catch {} try { role = Convert.ToString(c.get_accRole(0)); } catch {}
      if (!string.IsNullOrEmpty(nm)) sb.Append(role).Append('|').Append(nm).Append('\n'); Text(c, d + 1, sb); } }
  public static string Dump(IntPtr h) { var sb = new StringBuilder(); Text(Root(h), 0, sb); return sb.ToString(); }
  public static bool Has(IntPtr h, int role, string pattern) { return Walk(Root(h), role, pattern, 0) != null; }
  public static string Value(IntPtr h, int role, string pattern) { var e = Walk(Root(h), role, pattern, 0); if (e == null) return null; try { return e.get_accValue(0); } catch { return ""; } }
  public static bool SetValue(IntPtr h, int role, string pattern, string value) { var e = Walk(Root(h), role, pattern, 0); if (e == null) return false; try { e.accSelect(1, 0); } catch {} e.set_accValue(0, value); return true; }
  public static bool Press(IntPtr h, int role, string pattern) { var e = Walk(Root(h), role, pattern, 0); if (e == null) return false; e.accDoDefaultAction(0); return true; }
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr p, EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder b, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder b, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  delegate bool EnumProc(IntPtr h, IntPtr l);
  // ---- Velo: que el usuario no vea FortiClient ----
  // Windows avisa cuando FortiClient crea o muestra una ventana. Se deja transparente y sin botón en
  // la barra de tareas al crearla, antes de que se dibuje; esperar a encontrarla la mostraba un momento.
  // Unveil devuelve cada ventana a su estado normal (el usuario puede abrir FortiClient después).
  delegate void EventProc(IntPtr hook, uint ev, IntPtr h, int obj, int child, uint thread, uint time);
  [StructLayout(LayoutKind.Sequential)] struct Msg { public IntPtr h; public uint m; public IntPtr w, l; public uint t; public int x, y; }
  [DllImport("user32.dll")] static extern IntPtr SetWinEventHook(uint min, uint max, IntPtr mod, EventProc f, uint pid, uint thread, uint flags);
  [DllImport("user32.dll")] static extern bool UnhookWinEvent(IntPtr hook);
  [DllImport("user32.dll")] static extern int GetMessage(out Msg m, IntPtr h, uint min, uint max);
  [DllImport("user32.dll")] static extern bool PostThreadMessage(uint thread, uint m, IntPtr w, IntPtr l);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint flags);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int index);
  [DllImport("user32.dll")] static extern int SetWindowLong(IntPtr h, int index, int value);
  [DllImport("user32.dll")] static extern bool SetLayeredWindowAttributes(IntPtr h, uint key, byte alpha, uint flags);
  [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
  const int EXSTYLE = -20, LAYERED = 0x80000, TOOLWINDOW = 0x80, CLICKTHROUGH = 0x20, APPWINDOW = 0x40000;
  static readonly object gate = new object();
  static readonly System.Collections.Generic.Dictionary<IntPtr, int> veiled = new System.Collections.Generic.Dictionary<IntPtr, int>();
  static readonly System.Collections.Generic.HashSet<IntPtr> covered = new System.Collections.Generic.HashSet<IntPtr>();
  static readonly System.Collections.Generic.Dictionary<uint, bool> forti = new System.Collections.Generic.Dictionary<uint, bool>();
  static readonly EventProc OnEvent = Seen; // referencia fija: Windows la llama mientras dure el velo
  static System.Threading.Thread watcher; static uint watcherId; static bool active;
  static bool IsForti(IntPtr h) {
    uint pid; GetWindowThreadProcessId(h, out pid); bool yes;
    if (!forti.TryGetValue(pid, out yes)) { try { yes = System.Diagnostics.Process.GetProcessById((int)pid).ProcessName == "FortiClient"; } catch { yes = false; } forti[pid] = yes; }
    return yes; }
  // Nada aquí puede esperar a FortiClient (al arrancar está ocupado y atrasaría los avisos): cada
  // ventana se cubre en su propio hilo y ocultar es una orden sin respuesta.
  static void Seen(IntPtr hook, uint ev, IntPtr h, int obj, int child, uint thread, uint time) {
    if (obj != 0 || child != 0 || h == IntPtr.Zero) return;
    var c = new StringBuilder(64); GetClassName(h, c, 64);
    if (c.ToString() != "Chrome_WidgetWin_1" || GetAncestor(h, 2) != h) return;
    // Ya transparente: puede quedar «mostrada» mientras carga (oculta, FortiClient carga muy lento).
    // Si se mostró antes de alcanzar a cubrirla, se oculta de inmediato.
    lock (gate) { if (!active || !IsForti(h)) return; if (ev == 0x8002 && !covered.Contains(h)) ShowWindowAsync(h, 0); }
    CoverNow(h); }
  // Cubre una ventana (también una que ya existía: FortiClient en la bandeja puede volver a mostrarla).
  public static void CoverNow(IntPtr h) {
    if (h == IntPtr.Zero) return;
    lock (gate) { if (!active || veiled.ContainsKey(h)) return; veiled[h] = GetWindowLong(h, EXSTYLE); }
    var worker = new System.Threading.Thread(() => {
      SetWindowLong(h, EXSTYLE, (GetWindowLong(h, EXSTYLE) | LAYERED | TOOLWINDOW | CLICKTHROUGH) & ~APPWINDOW);
      lock (gate) { if (active && SetLayeredWindowAttributes(h, 0, 0, 2)) covered.Add(h); } });
    worker.IsBackground = true; worker.Start(); }
  public static void Veil() {
    lock (gate) { if (active) return; active = true; }
    var ready = new System.Threading.ManualResetEvent(false);
    watcher = new System.Threading.Thread(() => {
      watcherId = GetCurrentThreadId();
      var made = SetWinEventHook(0x8000, 0x8000, IntPtr.Zero, OnEvent, 0, 0, 0); var shown = SetWinEventHook(0x8002, 0x8002, IntPtr.Zero, OnEvent, 0, 0, 0);
      Msg m; ready.Set(); while (GetMessage(out m, IntPtr.Zero, 0, 0) > 0) { }
      UnhookWinEvent(made); UnhookWinEvent(shown); });
    watcher.IsBackground = true; watcher.Priority = System.Threading.ThreadPriority.Highest; watcher.Start(); ready.WaitOne(2000); }
  public static void Unveil() {
    lock (gate) { if (!active) return; active = false;
      foreach (var w in veiled) if (IsWindow(w.Key)) { SetLayeredWindowAttributes(w.Key, 0, 255, 2); SetWindowLong(w.Key, EXSTYLE, w.Value); }
      veiled.Clear(); covered.Clear(); }
    PostThreadMessage(watcherId, 0x0012, IntPtr.Zero, IntPtr.Zero); }
  // Ventanas principales de un proceso (también las ocultas): "hwnd|clase|título|visible".
  public static string[] Windows(int pid) {
    var list = new System.Collections.Generic.List<string>();
    EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); if (p == pid) { var c = new StringBuilder(256); var t = new StringBuilder(256); GetClassName(h, c, 256); GetWindowText(h, t, 256); list.Add(h.ToInt64() + "|" + c + "|" + t + "|" + IsWindowVisible(h)); } return true; }, IntPtr.Zero);
    return list.ToArray(); }
  public static IntPtr Child(IntPtr top, string cls) {
    IntPtr found = IntPtr.Zero;
    EnumChildWindows(top, (h, l) => { var c = new StringBuilder(256); GetClassName(h, c, 256); if (c.ToString() == cls) { found = h; return false; } return true; }, IntPtr.Zero);
    return found; }
  public static bool Focus(IntPtr h, int role, string pattern) { var e = Walk(Root(h), role, pattern, 0); if (e == null) return false; e.accSelect(1, 0); return true; }
  // Escribe texto como pulsaciones (WM_CHAR) en la ventana, sin que tenga que estar al frente.
  public static void Type(IntPtr top, string text) { foreach (char ch in text) { PostMessage(top, 0x0102, (IntPtr)ch, (IntPtr)1); System.Threading.Thread.Sleep(15); } }
  // Borra el campo con el foco: Fin y luego retroceso (sin depender de Ctrl, que no se puede simular así).
  public static void Clear(IntPtr top, int count) { PostMessage(top, 0x0100, (IntPtr)0x23, (IntPtr)1); PostMessage(top, 0x0101, (IntPtr)0x23, (IntPtr)1); for (int i = 0; i < count; i++) { PostMessage(top, 0x0100, (IntPtr)0x08, (IntPtr)1); PostMessage(top, 0x0101, (IntPtr)0x08, (IntPtr)1); } System.Threading.Thread.Sleep(50); }
  public static string State(IntPtr h, int role, string pattern) { var e = Walk(Root(h), role, pattern, 0); if (e == null) return null; try { return Convert.ToString(e.get_accState(0)); } catch { return ""; } }
}
