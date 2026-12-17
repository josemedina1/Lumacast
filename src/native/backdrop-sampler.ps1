# Fondo detrás de la barra flotante. Proceso aparte para que la captura nunca frene el arrastre.
# Recibe por la entrada una línea "x y ancho alto" (píxeles físicos de la pantalla) y responde
# "promedio dispersión" (brillo de 0 a 1). Solo se copia ese rectángulo, no la pantalla entera.
# La barra usa protección de contenido, así que no aparece en la copia: se lee el fondo real.
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
public static class LumaBackdrop {
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  public static void Init() { try { SetProcessDPIAware(); } catch { } }
  public static string Sample(int x, int y, int w, int h) {
    if (w <= 0 || h <= 0) return "";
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
[Console]::Out.WriteLine('ready')
[Console]::Out.Flush()
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  $parts = $line.Trim() -split '\s+'
  $answer = ''
  if ($parts.Count -eq 4) {
    try { $answer = [LumaBackdrop]::Sample([int]$parts[0], [int]$parts[1], [int]$parts[2], [int]$parts[3]) } catch { $answer = '' }
  }
  [Console]::Out.WriteLine($answer)
  [Console]::Out.Flush()
}
