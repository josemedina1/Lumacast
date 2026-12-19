// Acciones de administrador que puede pedir el asistente de IA de LumaCast.
// Solo existen estas acciones fijas (no se ejecutan comandos inventados por la IA): renovar la IP,
// reiniciar servicios de Windows de una lista cerrada, cerrar un programa (nunca procesos críticos
// del sistema ni de seguridad) y vaciar la cola de impresión. Cada respuesta lleva el id del pedido.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Threading;

namespace LumaCast
{
  public partial class UpdatesService
  {
    static readonly string[] AiServices = { "Spooler", "Audiosrv", "AudioEndpointBuilder", "W32Time", "WlanSvc", "bthserv", "wuauserv", "BITS", "WSearch", "Dnscache", "NlaSvc", "netprofm" };
    static readonly string[] ProtectedProcesses = { "system", "idle", "smss", "csrss", "wininit", "winlogon", "services", "lsass", "lsaiso", "svchost", "fontdrvhost", "dwm", "registry", "memory compression", "secure system", "msmpeng", "nissrv", "securityhealthservice", "mcshield", "mfefire", "mfemms", "forticlient", "fortitray", "lumacast", "lumacastupdates", "lumacastvpn", "spoolsv", "audiodg", "sihost", "ctfmon", "runtimebroker", "taskhostw", "conhost", "wudfhost", "searchindexer" };

    bool HandleAiCommand(string cmd, Dictionary<string, object> request, StreamWriter writer)
    {
      if (cmd != "ai-action") return false;
      var id = Get(request, "id"); var action = Get(request, "action");
      new Thread(() =>
      {
        Dictionary<string, object> result;
        try { result = RunAiAction(action, request); }
        catch (Exception error) { result = AiResult(false, "No se pudo completar: " + error.Message); }
        result["type"] = "ai-action"; result["id"] = id; result["action"] = action;
        SendAll(result);
      }) { IsBackground = true }.Start();
      return true;
    }

    static Dictionary<string, object> AiResult(bool ok, string message) { return new Dictionary<string, object> { { "ok", ok }, { "message", message } }; }

    Dictionary<string, object> RunAiAction(string action, Dictionary<string, object> request)
    {
      string last;
      var system = Environment.SystemDirectory;
      if (action == "renew-ip")
      {
        var ipconfig = Path.Combine(system, "ipconfig.exe");
        RunTool(ipconfig, "/release", null, 1, out last);
        int code = RunTool(ipconfig, "/renew", null, 2, out last);
        RunTool(ipconfig, "/flushdns", null, 1, out last);
        return AiResult(code == 0, code == 0 ? "Se renovó la dirección IP y se limpió la caché DNS." : "Se pidió una IP nueva, pero Windows respondió: " + last);
      }
      if (action == "restart-service")
      {
        var name = AiServices.FirstOrDefault(item => string.Equals(item, Get(request, "service"), StringComparison.OrdinalIgnoreCase));
        if (name == null) return AiResult(false, "Ese servicio no está en la lista que LumaCast puede reiniciar.");
        var report = RunPowerShellJson("$ErrorActionPreference='Stop'; try { Set-Service -Name '" + name + "' -StartupType Automatic -ErrorAction SilentlyContinue; Restart-Service -Name '" + name + "' -Force; Start-Sleep -Seconds 2; $s = Get-Service -Name '" + name + "'; @{ ok = ($s.Status -eq 'Running'); status = [string]$s.Status } | ConvertTo-Json -Compress } catch { @{ ok = $false; status = $_.Exception.Message } | ConvertTo-Json -Compress }", 2);
        bool ok = report != null && Equals(report["ok"], true);
        return AiResult(ok, ok ? "Se reinició el servicio " + name + " y está funcionando." : "No se pudo reiniciar " + name + ": " + (report != null ? report["status"] : "sin respuesta"));
      }
      if (action == "kill-process")
      {
        int pid; if (!int.TryParse(Get(request, "pid"), out pid) || pid <= 4) return AiResult(false, "Proceso no válido.");
        Process process;
        try { process = Process.GetProcessById(pid); } catch { return AiResult(false, "Ese programa ya no está abierto."); }
        var name = process.ProcessName.ToLowerInvariant();
        if (ProtectedProcesses.Contains(name) || process.SessionId == 0) return AiResult(false, "«" + process.ProcessName + "» es parte de Windows o de la seguridad del equipo: no se cierra.");
        try { process.Kill(); process.WaitForExit(5000); } catch (Exception error) { return AiResult(false, "No se pudo cerrar «" + process.ProcessName + "»: " + error.Message); }
        return AiResult(true, "Se cerró «" + process.ProcessName + "».");
      }
      if (action == "clear-print-queue")
      {
        var report = RunPowerShellJson("$ErrorActionPreference='SilentlyContinue'; Stop-Service Spooler -Force; $files = @(Get-ChildItem \"$env:SystemRoot\\System32\\spool\\PRINTERS\" -File); $files | Remove-Item -Force; Start-Service Spooler; Start-Sleep -Seconds 2; @{ ok = ((Get-Service Spooler).Status -eq 'Running'); removed = $files.Count } | ConvertTo-Json -Compress", 2);
        bool ok = report != null && Equals(report["ok"], true);
        return AiResult(ok, ok ? "Se vació la cola de impresión (" + report["removed"] + " trabajos atascados) y se reinició el servicio de impresión." : "No se pudo vaciar la cola de impresión.");
      }
      return AiResult(false, "Acción desconocida.");
    }
  }
}
