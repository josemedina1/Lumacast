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
