// «Arregla todo» y TPM: catálogo de reparaciones (las ejecuta el servicio LumaCast Actualizaciones,
// como sistema) y lectura del diagnóstico del TPM en lenguaje simple. Windows 10 y 11.
const fs = require('node:fs');
const path = require('node:path');
const { historyProblems } = require('./tpm-history');

const REPAIRS = [
  { id: 'network', title: 'Red e internet', text: 'Sin internet, páginas que no cargan o la VPN que no conecta: limpia el DNS y restablece Winsock y la configuración IP.', time: '1 min', reboot: true },
  { id: 'printer', title: 'Impresoras', text: 'Documentos atascados en la cola o la impresora que no responde: vacía la cola y reinicia el servicio de impresión.', time: '30 s', reboot: false },
  { id: 'audio', title: 'Sonido', text: 'Sin sonido o «No hay dispositivos de salida de audio»: reactiva y reinicia los servicios de audio de Windows.', time: '15 s', reboot: false },
  { id: 'windows-update', title: 'Windows Update', text: 'Actualizaciones que fallan o no avanzan: reactiva sus servicios y renueva su caché y su catálogo.', time: '1 min', reboot: false },
  { id: 'system-files', title: 'Archivos de Windows', text: 'Errores, cierres inesperados o Windows lento: revisa y repara la imagen de Windows (DISM) y los archivos del sistema (SFC).', time: '15 a 40 min', reboot: false },
  { id: 'cleanup', title: 'Liberar espacio', text: 'Disco lleno: borra archivos temporales de Windows y de los usuarios, y descargas viejas de Windows Update.', time: '1 a 3 min', reboot: false },
  { id: 'time', title: 'Hora de Windows', text: 'Hora incorrecta (rompe la VPN, Office y los sitios seguros): sincroniza la hora con el servidor de Windows.', time: '20 s', reboot: false }
];
const REPAIR_IDS = REPAIRS.map(repair => repair.id);
const validRepairs = ids => [...new Set((Array.isArray(ids) ? ids : []).map(String))].filter(id => REPAIR_IDS.includes(id));

const flag = value => value === true;
const BIOS_STEPS = [
  'Reinicia el equipo y entra a la configuración del firmware (BIOS/UEFI): suele ser F2, F10, F1 o Supr al encender. En Windows también: Configuración › Sistema › Recuperación › Inicio avanzado › Opciones avanzadas › Configuración de firmware UEFI.',
  'Busca la opción de seguridad del TPM: «Intel PTT», «AMD fTPM», «Security Device Support» o «TPM Device» y déjala en «Activado/Enabled».',
  'Guarda los cambios (normalmente F10) y vuelve a revisar el TPM en LumaCast.'
];

// Recibe el informe que arma el servicio (Get-Tpm, WMI, dispositivos, tarea y eventos) y entrega el
// estado general y la lista de problemas, cada uno con su solución automática o sus pasos.
function diagnoseTpm(report, history = null) {
  const past = historyProblems(history);
  if (report && report.admin === false) return { status: 'unknown', title: 'No se pudo revisar el TPM', summary: 'Windows solo muestra el TPM con permisos de administrador. Activa o actualiza el servicio de LumaCast y revisa de nuevo.', problems: past, fixes: [] };
  if (!report || typeof report !== 'object') return { status: 'unknown', title: 'No se pudo revisar el TPM', summary: 'El servicio de LumaCast no entregó el estado del TPM. Revisa de nuevo en un momento.', problems: past, fixes: [] };
  const problems = [];
  const bitlocker = /^(On|1)$/i.test(String(report.bitlocker || ''));
  const recoveryNote = bitlocker ? 'BitLocker está activo en este equipo: antes de entrar a la BIOS ten a mano la clave de recuperación (la tiene TI o está en tu cuenta Microsoft), porque Windows puede pedirla al volver.' : '';
  const devices = Array.isArray(report.devices) ? report.devices : report.devices ? [report.devices] : [];
  const tpmDevices = devices.filter(device => /tpm|trusted platform|plataforma segura/i.test(String(device.name || '')));
  const brokenDevice = tpmDevices.find(device => Number(device.problem) !== 0 || (device.status && device.status !== 'OK' && device.status !== 'Unknown'));

  if (!flag(report.present)) {
    problems.push({ id: 'absent', level: 'error', title: 'Windows no encuentra un TPM', detail: 'El TPM puede estar apagado en la BIOS/UEFI o el equipo no lo tiene. Esto no se puede activar desde Windows.', steps: [...BIOS_STEPS, recoveryNote, 'Si no aparece la opción o el equipo es muy antiguo, avisa a TI: el equipo no tiene TPM 2.0.'].filter(Boolean) });
    if (brokenDevice) problems.push({ id: 'device', level: 'error', title: 'El dispositivo TPM tiene un error', detail: `«${brokenDevice.name}» aparece con un problema en el Administrador de dispositivos.`, fix: 'device' });
    return finish(problems, report);
  }
  if (report.enabled === false || report.activated === false) problems.push({ id: 'disabled', level: 'error', title: 'El TPM está desactivado', detail: 'Windows lo ve, pero está desactivado en el firmware.', steps: [...BIOS_STEPS, recoveryNote].filter(Boolean) });
  if (flag(report.restartPending)) problems.push({ id: 'restart', level: 'warn', title: 'Falta reiniciar para terminar de preparar el TPM', detail: 'Windows dejó un cambio del TPM pendiente para el próximo reinicio. Al reiniciar, algunos equipos muestran un aviso del fabricante: acepta con la tecla que indique (por ejemplo F10 o F12).', steps: ['Guarda tu trabajo y reinicia el equipo.', 'Si aparece un aviso sobre el TPM al encender, acéptalo.'], reboot: true });
  if (flag(report.lockedOut)) problems.push({ id: 'lockout', level: 'warn', title: 'El TPM está bloqueado por intentos fallidos', detail: `Se ingresó mal el PIN varias veces y el TPM se protegió (${report.lockoutCount || 0} de ${report.lockoutMax || '?'} intentos). Se desbloquea solo con el tiempo${report.lockoutHealTime ? ` (${report.lockoutHealTime})` : ''}; no hace falta borrar nada.`, steps: ['Deja el equipo encendido y espera a que pase el tiempo de desbloqueo.', 'Mientras tanto inicia sesión con tu contraseña en vez del PIN.', 'Si vuelve a pasar seguido, avisa a TI.'] });
  if (brokenDevice) problems.push({ id: 'device', level: 'error', title: 'El dispositivo TPM tiene un error', detail: `«${brokenDevice.name}» aparece con un problema en el Administrador de dispositivos (código ${brokenDevice.problem}).`, fix: 'device' });
  const blockedByOther = report.enabled === false || report.activated === false || flag(report.restartPending) || flag(report.lockedOut);
  if (!flag(report.ready) && !blockedByOther) problems.push({ id: 'not-ready', level: 'error', title: 'El TPM no está listo para usarse', detail: 'El TPM está activo pero Windows no terminó de prepararlo. Por eso fallan Windows Hello, BitLocker, Office o Teams.', fix: 'prepare' });
  // «No está listo» ya explica una verificación fallida: no se repite.
  problems.push(...past.filter(item => !(item.id === 'attestation' && problems.some(problem => problem.id === 'not-ready'))));
  if (history?.secureBoot === false) problems.push({ id: 'secure-boot', level: 'warn', title: 'El arranque seguro está desactivado', detail: 'Los juegos y programas que revisan el TPM también suelen pedir el arranque seguro (Secure Boot). Se activa en la BIOS.', steps: ['Entra a la BIOS como se explica arriba o desde Configuración › Sistema › Recuperación › Inicio avanzado.', 'Busca «Secure Boot» o «Arranque seguro» y déjalo en «Enabled». Si aparece en gris, el modo de arranque debe ser UEFI: consulta con TI antes de cambiarlo.', recoveryNote, 'Guarda y revisa de nuevo.'].filter(Boolean) });
  const spec = String(report.specVersion || '');
  if (/^1\.2/.test(spec)) problems.push({ id: 'tpm12', level: 'warn', title: 'El TPM es versión 1.2', detail: 'Windows 11 y Microsoft 365 esperan TPM 2.0. En muchos equipos se cambia actualizando el firmware del TPM con la herramienta del fabricante.', steps: ['Avisa a TI para actualizar el firmware del TPM con la herramienta oficial del fabricante del equipo (Lenovo, HP, Dell…).'] });
  if (report.maintenanceTask === 'Disabled' || (report.maintenanceTask === 'missing' && !flag(report.ready))) problems.push({ id: 'task', level: 'warn', title: 'La revisión automática del TPM de Windows está apagada', detail: 'Windows usa la tarea «Tpm-Maintenance» para mantener el TPM preparado. Apagada, los errores vuelven.', fix: 'prepare' });
  if (/disabled/i.test(String(report.autoProvisioning || ''))) problems.push({ id: 'autoprov', level: 'info', title: 'La preparación automática del TPM está apagada', detail: 'Normalmente viene activada; si está apagada suele ser una decisión de TI. LumaCast igual revisa el TPM todos los días y lo prepara si hace falta.', steps: ['Si no sabes por qué está apagada, consulta con TI.'] });
  const events = Array.isArray(report.events) ? report.events : report.events ? [report.events] : [];
  if (events.length && !problems.length && !history) problems.push({ id: 'events', level: 'info', title: `Windows registró ${events.length} ${events.length === 1 ? 'aviso' : 'avisos'} del TPM en las últimas 2 semanas`, detail: 'El TPM funciona ahora. Si los avisos se repiten, conviene actualizar la BIOS y el firmware del TPM con la herramienta del fabricante.', events: events.slice(0, 5) });
  return finish(problems, report);
}

function finish(problems, report) {
  const errors = problems.filter(problem => problem.level === 'error').length;
  const warns = problems.filter(problem => problem.level === 'warn').length;
  const status = errors ? 'error' : warns ? 'warn' : 'ok';
  const name = [report.manufacturer, report.specVersion ? 'TPM ' + String(report.specVersion).split(',')[0].trim() : ''].filter(Boolean).join(' · ');
  const title = status === 'ok' ? 'El TPM funciona bien' : status === 'warn' ? 'El TPM funciona, con avisos' : 'El TPM tiene problemas';
  const fixes = [...new Set(problems.map(problem => problem.fix).filter(Boolean))];
  const bios = problems.some(problem => problem.bios);
  const summary = status === 'ok' ? 'Está activo y preparado. LumaCast lo revisa solo todos los días y lo vuelve a preparar si hace falta.'
    : fixes.length ? 'LumaCast puede arreglar ' + (fixes.length === problems.length ? 'todo esto' : 'parte de esto') + ' ahora mismo.' : bios ? 'El siguiente paso es la BIOS: usa «Buscar BIOS nueva», más abajo.' : 'Esto necesita un paso fuera de Windows; abajo están las instrucciones.';
  return { status, title, summary, name, os: String(report.os || ''), bitlocker: String(report.bitlocker || ''), policyManaged: flag(report.policyManaged), problems, fixes };
}

// Office, Teams y OneDrive guardan su inicio de sesión protegido por el TPM en la carpeta del
// «AAD Broker» de cada usuario. Si se daña aparece «El módulo de plataforma segura del equipo no
// funciona correctamente (80090016)». Microsoft indica renombrarla: se crea de nuevo al volver a
// iniciar sesión en Office. Se hace en la sesión del usuario (no como sistema).
const OFFICE_APPS = ['OUTLOOK.EXE', 'WINWORD.EXE', 'EXCEL.EXE', 'POWERPNT.EXE', 'ONENOTE.EXE', 'MSACCESS.EXE', 'MSPUB.EXE', 'ms-teams.exe', 'Teams.exe', 'lync.exe', 'OneDrive.exe'];
function brokerFolder(env = process.env) {
  return path.join(env.LOCALAPPDATA || path.join(env.USERPROFILE || '', 'AppData', 'Local'), 'Packages', 'Microsoft.AAD.BrokerPlugin_cw5n1h2txyewy');
}
function openOfficeApps(taskList) {
  const running = new Set(String(taskList || '').split(/\r?\n/).map(line => (line.match(/^"([^"]+)"/) || [])[1]).filter(Boolean).map(name => name.toLowerCase()));
  return OFFICE_APPS.filter(app => running.has(app.toLowerCase()) && app !== 'OneDrive.exe');
}
function resetOfficeSignIn({ env = process.env, fsApi = fs, now = new Date() } = {}) {
  const folder = brokerFolder(env);
  if (!fsApi.existsSync(folder)) return { ok: true, changed: false, message: 'No había datos de inicio de sesión de Office para restablecer.' };
  const stamp = now.toISOString().slice(0, 19).replace(/[-:T]/g, '');
  fsApi.renameSync(folder, folder + '.lumacast-' + stamp);
  return { ok: true, changed: true, message: 'Listo. Abre Outlook o Teams e inicia sesión de nuevo con tu cuenta de la empresa.' };
}

module.exports = { REPAIRS, REPAIR_IDS, validRepairs, diagnoseTpm, brokerFolder, openOfficeApps, resetOfficeSignIn, OFFICE_APPS };
