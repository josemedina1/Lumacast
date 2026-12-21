# Iconos del dock de LumaCast: el ícono de Windows de cada programa, archivo o carpeta en buena
# calidad (el mismo que muestra el Explorador), como PNG en base64. Solo lee.
#   -List : archivo de texto con una ruta por línea (UTF-8).
#   -Size : tamaño en píxeles (por defecto 96).
# Resultado: una línea JSON { "ruta": "base64 del PNG" }.
param([Parameter(Mandatory = $true)][string]$List, [int]$Size = 96)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
namespace LumaCastDock {
  [StructLayout(LayoutKind.Sequential)] public struct SIZE { public int cx; public int cy; }
  [ComImport, Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IShellItemImageFactory { [PreserveSig] int GetImage(SIZE size, int flags, out IntPtr phbm); }
  public static class Icons {
    [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
    static extern void SHCreateItemFromParsingName(string path, IntPtr pbc, [MarshalAs(UnmanagedType.LPStruct)] Guid riid, [MarshalAs(UnmanagedType.Interface)] out IShellItemImageFactory item);
    [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr handle);
    [DllImport("gdi32.dll")] static extern int GetObject(IntPtr handle, int size, ref BITMAP bitmap);
    [StructLayout(LayoutKind.Sequential)] struct BITMAP { public int type; public int width; public int height; public int widthBytes; public ushort planes; public ushort bitsPixel; public IntPtr bits; }
    // SIIGBF_ICONONLY (4): el ícono, no una miniatura del contenido.
    public static string Png(string path, int size) {
      IShellItemImageFactory factory;
      SHCreateItemFromParsingName(path, IntPtr.Zero, new Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b"), out factory);
      IntPtr hbitmap;
      if (factory.GetImage(new SIZE { cx = size, cy = size }, 4, out hbitmap) != 0) return "";
      try {
        var info = new BITMAP();
        GetObject(hbitmap, Marshal.SizeOf(typeof(BITMAP)), ref info);
        using (var bitmap = new Bitmap(info.width, info.height, info.widthBytes, PixelFormat.Format32bppArgb, info.bits)) {
          bitmap.RotateFlip(RotateFlipType.RotateNoneFlipY);
          using (var stream = new MemoryStream()) { bitmap.Save(stream, ImageFormat.Png); return Convert.ToBase64String(stream.ToArray()); }
        }
      } finally { DeleteObject(hbitmap); }
    }
  }
}
'@
$result = [ordered]@{}
foreach ($item in [IO.File]::ReadAllLines($List, [Text.Encoding]::UTF8)) {
  if (-not $item) { continue }
  try { $result[$item] = [LumaCastDock.Icons]::Png($item, $Size) } catch { $result[$item] = '' }
}
$result | ConvertTo-Json -Compress
