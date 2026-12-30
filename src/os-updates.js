// Actualizaciones S.O: LumaCast habla con el servicio «LumaCast Actualizaciones»
// (native/updates-service), que busca, descarga e instala las actualizaciones de Windows como
// sistema y en segundo plano. Aquí: instalar el servicio y resumir su estado para la pantalla.
const { execFile } = require('node:child_process');
const path = require('node:path');

const SERVICE_VERSION = '1.3.0'; // igual que UpdatesService.Version
const PIPE = '\\\\.\\pipe\\LumaCastUpdates';
const powershell = () => path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

// Script compartido con el instalador (src/native/updates-service-setup.ps1). Instalar pide permiso
// de administrador una vez; el script devuelve una línea JSON.
function runSetup(mode, { script, serviceExe, exec = execFile, timeout = 3 * 60 * 1000 } = {}) {
  if (!['status', 'install', 'uninstall'].includes(mode)) throw new Error('Acción desconocida');
  const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', script, '-Mode', mode];
  if (serviceExe) args.push('-ServiceExe', serviceExe);
  return new Promise(resolve => {
    exec(powershell(), args, { windowsHide: true, timeout }, (error, stdout) => {
      const line = String(stdout || '').trim().split(/\r?\n/).filter(Boolean).pop();
      try { resolve(JSON.parse(line)); }
      catch { resolve({ ok: false, error: error?.killed ? 'El servicio de actualizaciones tardó demasiado en responder.' : 'No se pudo preparar el servicio de actualizaciones.' }); }
    });
  });
}

function compareVersions(a, b) {
  const x = String(a || '0').split('.').map(Number), y = String(b || '0').split('.').map(Number);
  for (let i = 0; i < 3; i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d < 0 ? -1 : 1; }
  return 0;
}
const outdated = setup => !!setup?.installed && compareVersions(String(setup.version || '0').split('.').slice(0, 3).join('.'), SERVICE_VERSION) < 0;

// Cuántas actualizaciones normales faltan, para el aviso de la barra flotante. Solo consulta, con el
// usuario actual: el servicio, al buscar, además reactiva Windows Update y quita las pausas.
function countPending({ script, exec = execFile, timeout = 5 * 60 * 1000 }) {
  return new Promise((resolve, reject) => {
    exec(powershell(), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', script], { windowsHide: true, timeout }, (error, stdout) => {
      let result = null;
      try { result = JSON.parse(String(stdout || '').trim().split(/\r?\n/).filter(Boolean).pop()); } catch {}
      if (result?.ok) resolve(Number(result.pending) || 0); else reject(new Error(result?.error || 'No se pudo consultar Windows Update.'));
    });
  });
}

// Cuenta y agrupa las actualizaciones que informa el servicio.
function summarize(status) {
  const updates = Array.isArray(status?.updates) ? status.updates : [];
  const groups = { normal: [], optional: [], version: [] };
  for (const update of updates) (groups[update.kind] || groups.optional).push(update);
  const pending = updates.filter(update => !['installed', 'reboot'].includes(update.state));
  return { groups, total: updates.length, pending: pending.length, installed: updates.length - pending.length };
}

module.exports = { SERVICE_VERSION, PIPE, runSetup, compareVersions, outdated, countPending, summarize };
