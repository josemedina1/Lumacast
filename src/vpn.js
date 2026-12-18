'use strict';
// Herramienta VPN: la VPN de la empresa se conecta con el servicio de FortiClient VPN (obligatorio en
// la empresa). LumaCast lo deja todo listo, conecta y muestra el estado:
// - Instala FortiClient VPN junto con LumaCast y lo actualiza desde la tuerca (src/native/forticlient-setup.ps1).
// - Soporte TI define la conexión (nombre, servidor y puerto) en la tuerca; LumaCast la crea en
//   FortiClient (registro de Windows, permiso de administrador una vez) y le indica no advertir del
//   certificado del servidor, para que no pregunte a los usuarios.
// - Como esa advertencia se apaga, LumaCast revisa antes de cada conexión que el firewall presente
//   el mismo certificado que guardó Soporte TI (huella pin-sha256); si no coincide, no abre FortiClient.
// - Con FortiClient 7.4.6 o superior (licencia EMS), «Conectar VPN» conecta desde LumaCast con el
//   comando oficial de FortiClient (FortiVPN.exe --cli): LumaCast pide el usuario y la contraseña en
//   su propio formulario y los guarda cifrados en el equipo (safeStorage/DPAPI). La versión gratuita
//   (7.4.3) no trae ese comando: solo queda abrir FortiClient.
// - El estado (conectado, IP, tiempo) se lee del adaptador de red de FortiClient.
// Nada de esto va en el código: el repositorio es público.
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const tls = require('node:tls');
const crypto = require('node:crypto');
const { execFile, spawn } = require('node:child_process');
const { EventEmitter } = require('node:events');

const TUNNELS_KEY = 'HKLM:\\SOFTWARE\\Fortinet\\FortiClient\\Sslvpn\\Tunnels';
const PIN_PATTERN = /^pin-sha256:[A-Za-z0-9+/]{43}=$/;
const DEFAULTS = { name: 'Empresa', server: '', port: 443, pin: '' };

// Compara versiones «7.4.3.6002» por partes numéricas.
function compareVersions(a, b) {
  const x = String(a || '').split('.').map(n => parseInt(n, 10) || 0), y = String(b || '').split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0) ? 1 : -1; }
  return 0;
}

// Texto pegado desde otras ventanas de Windows (por ejemplo FortiClient) trae marcas invisibles de
// dirección (U+202A…) o espacios de ancho cero: se quitan antes de validar.
const clean = value => String(value ?? '').replace(/[\p{Cf}\u00a0\u2000-\u200b\u3000]/gu, ' ').trim();

// Conexión de Soporte TI. Solo caracteres seguros: los valores viajan a PowerShell y al registro.
function normalizeConfig(input = {}, { requirePin = true } = {}) {
  const name = clean(input.name || DEFAULTS.name).replace(/\s+/g, ' ');
  const server = clean(input.server).replace(/\s+/g, '').replace(/^https?:\/\//i, '').replace(/[/:].*$/, '');
  const portText = clean(input.port || DEFAULTS.port).replace(/\s+/g, '');
  const pin = clean(input.pin).replace(/\s+/g, '');
  if (!/^[A-Za-z0-9áéíóúñÁÉÍÓÚÑ _.-]{1,40}$/.test(name)) throw new Error('Nombre de la conexión: 1 a 40 letras, números, espacios, punto, guion o guion bajo.');
  if (!/^(?=.{1,253}$)[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/.test(server)) throw new Error('Servidor: escribe la dirección IP o el nombre del servidor VPN (sin http://).');
  if (!/^\d{1,5}$/.test(portText) || +portText < 1 || +portText > 65535) throw new Error('Puerto: un número entre 1 y 65535.');
  if ((requirePin || pin) && !PIN_PATTERN.test(pin)) throw new Error('Falta la huella del certificado: pulsa «Leer certificado».');
  return { name, server, port: +portText, pin };
}

// Conexión guardada en este equipo (userData/vpn.json). Sin usuarios ni contraseñas.
class VpnConfigStore {
  constructor(file) { this.file = file; }
  get() {
    try { return { ...normalizeConfig(JSON.parse(fs.readFileSync(this.file, 'utf8'))), configured: true }; }
    catch { return { ...DEFAULTS, configured: false }; }
  }
  save(input) {
    const config = normalizeConfig(input);
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(config, null, 2));
    return { ...config, configured: true };
  }
}

// Huella (pin-sha256) de la clave pública del certificado que presenta el servidor VPN.
function pinOf(certificate) { return 'pin-sha256:' + crypto.createHash('sha256').update(certificate.pubkey).digest('base64'); }
function fetchPin(input, { connect = tls.connect, timeout = 10000 } = {}) {
  const { server, port } = normalizeConfig(input, { requirePin: false });
  return new Promise((resolve, reject) => {
    const options = { host: server, port, rejectUnauthorized: false, ...(net.isIP(server) ? {} : { servername: server }) };
    const socket = connect(options, () => {
      const cert = socket.getPeerCertificate();
      socket.end();
      if (!cert?.pubkey) return reject(new Error('El servidor no entregó un certificado.'));
      resolve({ pin: pinOf(cert), subject: cert.subject?.CN || '', issuer: cert.issuer?.CN || '', validTo: cert.valid_to || '', server, port });
    });
    socket.setTimeout(timeout, () => { socket.destroy(); reject(new Error('El servidor VPN no respondió (' + server + ':' + port + ').')); });
    socket.on('error', error => reject(new Error('No se pudo llegar al servidor VPN: ' + (error.code || error.message))));
  });
}
// Antes de abrir FortiClient: ¿el firewall presenta el certificado que confirmó Soporte TI?
async function verifyServer(config, options) {
  const result = await fetchPin(config, options);
  if (result.pin !== config.pin) throw Object.assign(new Error('El certificado del servidor VPN no es el que confirmó Soporte TI. Por seguridad no se abrió la conexión: avisa a Soporte TI.'), { code: 'cert' });
  return result;
}

// Texto PowerShell que crea o actualiza la conexión en FortiClient. Los valores ya vienen validados
// y además van entre comillas simples escapadas. ServerCert=0: no advertir del certificado del
// servidor (LumaCast lo comprueba antes con la huella).
// La advertencia «Server Certificate Warning» depende además de una opción general de FortiClient
// (warn_invalid_server_certificate). Se apaga con su herramienta oficial FCConfig.exe, importando
// solo esa opción.
const CERT_OPTIONS_XML = '<?xml version="1.0" encoding="UTF-8"?><forticlient_configuration><vpn><sslvpn><options><warn_invalid_server_certificate>0</warn_invalid_server_certificate></options></sslvpn></vpn></forticlient_configuration>';
function tunnelScript(input, { fcconfig = '' } = {}) {
  const { name, server, port } = normalizeConfig(input);
  const q = value => "'" + String(value).replace(/'/g, "''") + "'";
  return [
    "$ErrorActionPreference='Stop'",
    ...(fcconfig ? [
      `$fc=${q(fcconfig)}`,
      "$dir=Join-Path $env:TEMP ('lumacast-fc-'+[guid]::NewGuid()); New-Item -ItemType Directory -Path $dir | Out-Null; $file=Join-Path $dir 'opciones.xml'",
      `[IO.File]::WriteAllText($file, ${q(CERT_OPTIONS_XML)})`,
      "try { $p=Start-Process -FilePath $fc -ArgumentList '-m','vpn','-f',('\"'+$file+'\"'),'-o','import','-q' -WindowStyle Hidden -Wait -PassThru; if($p.ExitCode -ne 0){ throw 'FCConfig' } } finally { Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue }"
    ] : []),
    `$key=${q(TUNNELS_KEY + '\\' + name)}`,
    'New-Item -Path $key -Force | Out-Null',
    `Set-ItemProperty -Path $key -Name Description -Value ${q('Creada por LumaCast')} -Type String`,
    `Set-ItemProperty -Path $key -Name Server -Value ${q(server + ':' + port)} -Type String`,
    // Valores por defecto solo si faltan: una conexión que ya existía conserva los suyos (por ejemplo el usuario guardado).
    "foreach($n in 'promptusername','promptcertificate','dual_stack','sso_enabled','use_external_browser','azure_auto_login'){ if($null -eq (Get-ItemProperty -Path $key -Name $n -ErrorAction SilentlyContinue)){ Set-ItemProperty -Path $key -Name $n -Value ([int]($n -eq 'promptusername')) -Type DWord } }",
    "Set-ItemProperty -Path $key -Name ServerCert -Value '0' -Type String"
  ].join(';');
}

// Ejecuta un script de PowerShell como administrador (Windows pide confirmación una vez).
function runElevated(script, { exec = execFile, timeout = 120000 } = {}) {
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const outer = `$p=Start-Process -FilePath powershell.exe -Verb RunAs -WindowStyle Hidden -Wait -PassThru -ArgumentList '-NoProfile','-NonInteractive','-EncodedCommand','${encoded}'; exit $p.ExitCode`;
  return new Promise((resolve, reject) => {
    exec(powershell(), ['-NoProfile', '-NonInteractive', '-Command', outer], { windowsHide: true, timeout }, error => {
      if (!error) return resolve(true);
      reject(new Error(/canceled|cancelad|1223/i.test(String(error.message)) ? 'Se canceló el permiso de administrador.' : 'No se pudo aplicar la conexión en FortiClient.'));
    });
  });
}
function powershell() { return path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'); }

// Estado de la VPN según el adaptador de FortiClient («Fortinet SSL VPN Virtual Ethernet Adapter»):
// con dirección IPv4 está conectada. interfaces: resultado de os.networkInterfaces().
function adapterState(interfaces, alias) {
  if (!alias) return { connected: false, ip: '' };
  const entry = (interfaces?.[alias] || []).find(item => item.family === 'IPv4' || item.family === 4);
  return entry && !entry.internal && !/^169\.254\./.test(entry.address) ? { connected: true, ip: entry.address } : { connected: false, ip: '' };
}

// ---- Opción 3: OpenConnect a través del servicio de Windows «LumaCast VPN» (native/vpn-service) ----
// El servicio corre como sistema (crear el túnel necesita permisos de administrador) y solo acepta
// conectar al firewall que configuró Soporte TI, con la huella de su certificado.
const SERVICE_VERSION = '1.0.1'; // igual que VpnService.Version en native/vpn-service
const PIPE = '\\\\.\\pipe\\LumaCastVPN';
// Cliente del servicio: una línea JSON por mensaje. Se mantiene conectado y vuelve a intentar si el
// servicio no está (por ejemplo, mientras se instala o se reinicia).
class ServiceClient extends EventEmitter {
  constructor({ pipe = PIPE, connect = net.connect, retry = 3000 } = {}) {
    super();
    Object.assign(this, { pipe, connectPipe: connect, retry, socket: null, available: false, status: null, timer: null, stopped: false });
  }
  start() { this.stopped = false; if (!this.socket) this.open(); return this; }
  stop() { this.stopped = true; clearTimeout(this.timer); this.socket?.destroy(); this.socket = null; }
  open() {
    clearTimeout(this.timer);
    let buffer = '';
    const socket = this.connectPipe(this.pipe);
    this.socket = socket;
    socket.setEncoding('utf8');
    socket.on('connect', () => { this.available = true; this.emit('available', true); });
    socket.on('data', chunk => {
      buffer += chunk;
      if (buffer.length > 1 << 20) { socket.destroy(); return; }
      let index;
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index).trim(); buffer = buffer.slice(index + 1);
        if (!line) continue;
        let message; try { message = JSON.parse(line); } catch { continue; }
        if (message.type === 'status') { this.status = message; this.emit('status', message); }
        else this.emit('message', message);
      }
    });
    const closed = () => {
      if (this.socket !== socket) return;
      this.socket = null;
      const was = this.available;
      this.available = false; this.status = null;
      if (was) this.emit('available', false);
      if (!this.stopped) this.timer = setTimeout(() => this.open(), this.retry);
    };
    socket.on('error', closed);
    socket.on('close', closed);
  }
  // Reintenta ya (por ejemplo, justo después de instalar el servicio).
  reconnectNow() { if (!this.socket && !this.stopped) this.open(); }
  send(message) {
    if (!this.socket || !this.available) throw new Error('El servicio LumaCast VPN no está disponible en este equipo.');
    this.socket.write(JSON.stringify(message) + '\n');
  }
  connect(credentials) { const { username, password } = normalizeCredentials(credentials); this.send({ cmd: 'connect', user: username, password }); }
  disconnect() { this.send({ cmd: 'disconnect' }); }
  refresh() { this.send({ cmd: 'status' }); }
}

// Script compartido con el instalador (src/native/vpn-service-setup.ps1). Instalar o configurar
// pide permiso de administrador; el script devuelve una línea JSON.
function runServiceSetup(mode, { script, serviceExe, openConnectDir, config, exec = execFile, timeout = 5 * 60 * 1000 } = {}) {
  if (!['status', 'install', 'configure', 'uninstall'].includes(mode)) throw new Error('Acción VPN desconocida');
  const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', script, '-Mode', mode];
  if (serviceExe) args.push('-ServiceExe', serviceExe);
  if (openConnectDir) args.push('-OpenConnectDir', openConnectDir);
  if (config) args.push('-Config', Buffer.from(JSON.stringify(normalizeConfig(config)), 'utf8').toString('base64'));
  return new Promise(resolve => {
    exec(powershell(), args, { windowsHide: true, timeout }, (error, stdout) => {
      const line = String(stdout || '').trim().split(/\r?\n/).filter(Boolean).pop();
      try { resolve(JSON.parse(line)); }
      catch { resolve({ ok: false, error: error?.killed ? 'El servicio VPN tardó demasiado en responder.' : 'No se pudo preparar el servicio VPN.' }); }
    });
  });
}

// Bytes recibidos y enviados por el adaptador de la VPN (FortiClient u OpenConnect), como los muestra
// FortiClient. Devuelve null si el adaptador no está.
function adapterTraffic(via, { ip = '', exec = execFile } = {}) {
  // Se busca el adaptador por la IP de la VPN (lo más fiable) o por su nombre, y se leen sus bytes
  // con tres fuentes de Windows, en orden: .NET (incluye adaptadores virtuales como el de
  // FortiClient), Get-NetAdapterStatistics y los contadores de rendimiento.
  const like = via === 'openconnect' ? 'LumaCastVPN' : 'Fortinet SSL VPN*';
  const safeIp = /^[\d.]+$/.test(ip) ? ip : '';
  const command = [
    "$ip = '" + safeIp + "'; $like = '" + like + "'; $r = $null",
    "foreach ($n in [System.Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces()) {",
    "  $ips = @($n.GetIPProperties().UnicastAddresses | ForEach-Object { $_.Address.ToString() })",
    "  if (($ip -and $ips -contains $ip) -or $n.Description -like $like -or $n.Name -like $like) { $st = $n.GetIPStatistics(); if ($st.BytesReceived -or $st.BytesSent) { $r = '{0} {1}' -f $st.BytesReceived, $st.BytesSent; break } }",
    "}",
    "if (-not $r) { $s = Get-NetAdapterStatistics -IncludeHidden -ErrorAction SilentlyContinue | Where-Object { $_.InterfaceDescription -like $like -or $_.Name -like $like } | Select-Object -First 1; if ($s) { $r = '{0} {1}' -f $s.ReceivedBytes, $s.SentBytes } }",
    "if (-not $r) { $p = Get-CimInstance Win32_PerfRawData_Tcpip_NetworkInterface -ErrorAction SilentlyContinue | Where-Object { $_.Name -like 'Fortinet SSL VPN*' -or $_.Name -like 'LumaCastVPN*' } | Select-Object -First 1; if ($p) { $r = '{0} {1}' -f $p.BytesReceivedPersec, $p.BytesSentPersec } }",
    "$r"
  ].join('\n');
  return new Promise(resolve => exec(powershell(), ['-NoProfile', '-NonInteractive', '-Command', command], { windowsHide: true, timeout: 15000 }, (error, stdout) => {
    const [received, sent] = String(stdout || '').trim().split(/\s+/).map(Number);
    resolve(Number.isFinite(received) && Number.isFinite(sent) ? { received, sent } : null);
  }));
}

// ---- Opción 2: FortiClient manejado en segundo plano (src/native/forticlient-auto.ps1) ----
// Usuario y contraseña van por la entrada estándar del script, nunca como argumento. onStep recibe
// cada paso para mostrarlo en el panel en tiempo real.
function runFortiAuto(mode, { script, exe, tunnel, credentials, onStep = () => {}, spawnProcess = spawn, timeout = 150000 } = {}) {
  if (!['connect', 'disconnect'].includes(mode)) throw new Error('Acción no válida');
  const secret = mode === 'connect' ? normalizeCredentials(credentials) : null;
  const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', script, '-Mode', mode, '-Exe', exe];
  if (tunnel) args.push('-Tunnel', normalizeConfig({ name: tunnel, server: 'x' }, { requirePin: false }).name);
  return new Promise(resolve => {
    const child = spawnProcess(powershell(), args, { windowsHide: true });
    let buffer = '', result = null;
    const timer = setTimeout(() => { try { child.kill(); } catch {} }, timeout);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      buffer += chunk;
      let index;
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index).trim(); buffer = buffer.slice(index + 1);
        let message; try { message = JSON.parse(line); } catch { continue; }
        if (message.step) onStep(String(message.step)); else if ('ok' in message) result = message;
      }
    });
    child.on('error', () => {});
    child.on('close', () => { clearTimeout(timer); resolve(result || { ok: false, error: 'FortiClient no respondió a tiempo.', code: 'timeout' }); });
    child.stdin.on('error', () => {});
    child.stdin.end(secret ? JSON.stringify(secret) : '');
  });
}

// ---- Opción 1: conexión directa con el comando oficial de FortiClient (7.4.6 o superior) ----
const CLI_MIN_VERSION = '7.4.6';
const cliSupported = version => !!version && compareVersions(version, CLI_MIN_VERSION) >= 0;

// Usuario y contraseña de la VPN: sin caracteres de control (van como argumentos del comando).
function normalizeCredentials(input = {}) {
  const username = clean(input.username).replace(/\s+/g, ' ');
  const password = String(input.password ?? '');
  if (!username || username.length > 128 || /[\u0000-\u001f\u007f"]/.test(username)) throw new Error('Escribe tu usuario de la VPN.');
  if (!password || password.length > 256 || /[\u0000-\u001f\u007f]/.test(password)) throw new Error('Escribe tu contraseña de la VPN.');
  return { username, password };
}

// Credenciales cifradas con safeStorage (DPAPI: solo este usuario de Windows en este equipo puede
// leerlas). `crypto` se inyecta para las pruebas.
class CredentialStore {
  constructor({ file, crypto: cipher }) { this.file = file; this.cipher = cipher; }
  get() {
    try { return normalizeCredentials(JSON.parse(this.cipher.decryptString(fs.readFileSync(this.file)))); } catch { return null; }
  }
  username() { return this.get()?.username || ''; }
  save(input) {
    const credentials = normalizeCredentials(input);
    if (!this.cipher.isEncryptionAvailable()) throw new Error('Windows no permite cifrar la contraseña en este equipo; no se guardó.');
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, this.cipher.encryptString(JSON.stringify(credentials)));
    return credentials.username;
  }
  clear() { fs.rmSync(this.file, { force: true }); }
}

// Argumentos del comando oficial. Se pasan como lista (sin consola intermedia), así que ningún
// carácter del usuario o la contraseña se interpreta como comando.
function cliArgs(action, tunnel, credentials) {
  const name = normalizeConfig({ name: tunnel, server: 'x' }, { requirePin: false }).name;
  if (action === 'connect') { const { username, password } = normalizeCredentials(credentials); return ['--cli', '--connect', '--tunnel', name, '--username', username, '--password', password]; }
  if (action === 'status' || action === 'disconnect') return ['--cli', '--' + action, '--tunnel', name];
  throw new Error('Acción no válida');
}
// «TSG Quilicura :: Connected» → 'connected' | 'connecting' | 'disconnected' | ''.
function parseCliStatus(output, tunnel) {
  for (const line of String(output || '').split(/\r?\n/)) {
    const match = /^\s*(.+?)\s*::\s*(\w+)/.exec(line);
    if (match && match[1].toLowerCase() === String(tunnel).toLowerCase()) return match[2].toLowerCase();
  }
  return '';
}
// Mensajes de FortiClient sobre usuario o contraseña incorrectos.
const looksLikeAuthError = output => /credential|password|passwd|username|authenticat|login fail|permission denied|access denied|contraseña|usuario/i.test(String(output || ''));
// Ejecuta FortiVPN.exe sin ventana. Resuelve siempre con el código y el texto (nunca muestra la contraseña).
function runCli(executable, args, { exec = execFile, timeout = 90000 } = {}) {
  return new Promise(resolve => {
    exec(executable, args, { windowsHide: true, timeout, maxBuffer: 1 << 20 }, (error, stdout, stderr) => {
      resolve({ code: error ? (typeof error.code === 'number' ? error.code : -1) : 0, timedOut: !!error?.killed, output: (String(stdout || '') + '\n' + String(stderr || '')).trim() });
    });
  });
}

module.exports = { adapterTraffic, SERVICE_VERSION, PIPE, ServiceClient, runServiceSetup, runFortiAuto, CLI_MIN_VERSION, cliSupported, normalizeCredentials, CredentialStore, cliArgs, parseCliStatus, looksLikeAuthError, runCli, TUNNELS_KEY, PIN_PATTERN, compareVersions, normalizeConfig, VpnConfigStore, pinOf, fetchPin, verifyServer, tunnelScript, runElevated, adapterState };
