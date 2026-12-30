# Clave de la carpeta de SAP: la pide el cuadro de Windows, se prueba una vez y, si sirve, se guarda en el
# Administrador de credenciales. LumaCast nunca la recibe: de aquí solo sale el resultado.
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System; using System.ComponentModel; using System.Runtime.InteropServices; using System.Text;
public static class SapCredential {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct Ui { public int Size; public IntPtr Parent; public string Message; public string Caption; public IntPtr Banner; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct Net { public int Scope, Type, DisplayType, Usage; public string Local, Remote, Comment, Provider; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct Cred { public int Flags, Type; public string Target, Comment; public long Written; public int BlobSize; public IntPtr Blob; public int Persist, AttributeCount; public IntPtr Attributes; public string Alias, User; }
  [DllImport("credui.dll", CharSet = CharSet.Unicode)] static extern int CredUIPromptForWindowsCredentialsW(ref Ui ui, int error, ref uint package, IntPtr input, uint inputSize, out IntPtr output, out uint outputSize, ref bool save, int flags);
  [DllImport("credui.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool CredUnPackAuthenticationBufferW(int flags, IntPtr buffer, uint size, StringBuilder user, ref int userMax, StringBuilder domain, ref int domainMax, IntPtr password, ref int passwordMax);
  [DllImport("mpr.dll", CharSet = CharSet.Unicode)] static extern int WNetAddConnection2W(ref Net resource, IntPtr password, string user, int flags);
  [DllImport("mpr.dll", CharSet = CharSet.Unicode)] static extern int WNetCancelConnection2W(string name, int flags, bool force);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool CredWriteW(ref Cred credential, int flags);
  [DllImport("ole32.dll")] static extern void CoTaskMemFree(IntPtr memory);
  static void Wipe(IntPtr memory, int size) { for (int i = 0; i < size; i++) Marshal.WriteByte(memory, i, 0); }
  public static string Ask(string host, string share, long parent) {
    var ui = new Ui { Parent = new IntPtr(parent), Caption = "Carpeta de SAP", Message = "Usuario y contraseña de red para " + host + ". Windows los guardará en este equipo." }; ui.Size = Marshal.SizeOf(ui);
    uint package = 0, size; IntPtr buffer; bool save = false;
    int result = CredUIPromptForWindowsCredentialsW(ref ui, 0, ref package, IntPtr.Zero, 0, out buffer, out size, ref save, 1);
    if (result == 1223) return "{\"cancelled\":true}"; if (result != 0) return "{\"code\":" + result + "}";
    const int Bytes = 1028; IntPtr secret = Marshal.AllocHGlobal(Bytes); Wipe(secret, Bytes);
    try {
      var user = new StringBuilder(514); var domain = new StringBuilder(338); int userMax = 514, domainMax = 338, max = 514;
      if (!CredUnPackAuthenticationBufferW(1, buffer, size, user, ref userMax, domain, ref domainMax, secret, ref max)) return "{\"code\":" + Marshal.GetLastWin32Error() + "}";
      string name = domain.Length > 0 && user.ToString().IndexOf('\\') < 0 ? domain + "\\" + user : user.ToString(), root = "\\\\" + host + "\\";
      WNetCancelConnection2W(root + share, 0, false); WNetCancelConnection2W(root + "IPC$", 0, false);
      var net = new Net { Type = 1, Remote = root + share };
      result = WNetAddConnection2W(ref net, secret, name, 4);
      if (result != 0) return "{\"code\":" + result + "}";
      var credential = new Cred { Type = 2, Target = host, Comment = "Carpeta de SAP (LumaCast)", BlobSize = Marshal.PtrToStringUni(secret).Length * 2, Blob = secret, Persist = 2, User = name };
      if (!CredWriteW(ref credential, 0)) return "{\"saveError\":" + Marshal.GetLastWin32Error() + "}";
      return "{\"ok\":true}";
    } finally { Wipe(secret, Bytes); Marshal.FreeHGlobal(secret); Wipe(buffer, (int)size); CoTaskMemFree(buffer); }
  }
}
'@
[Console]::OutputEncoding = [Text.Encoding]::UTF8
if ($env:LUMACAST_SAP_HOST) { [SapCredential]::Ask($env:LUMACAST_SAP_HOST, $env:LUMACAST_SAP_SHARE, [long]$env:LUMACAST_SAP_PARENT) } else { '{"loaded":true}' }
