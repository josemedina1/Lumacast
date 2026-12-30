// SAP Business One: carpetas compartidas del servidor (b1_shr y anexos), complementos y errores del cliente.
// El servidor se lee de la configuración de SAP de cada equipo: aquí no va ninguna dirección.
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');

const CHECK_MS = 4 * 60 * 1000; // Windows suelta una conexión sin uso a los 10 min: revisar antes la mantiene viva.
const HOST = /^[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/;
const isIp = host => net.isIP(host) === 4;
const quote = text => "'" + String(text).replace(/['‘’‚‛]/g, "''") + "'";
const list = value => (Array.isArray(value) ? value : value ? [value] : []);

// \\servidor\carpeta[\subcarpetas]
function parseShare(input) {
  const text = String(input || '').trim().replace(/\//g, '\\').replace(/\\+$/, '');
  const match = /^\\\\([^\\]+)\\([^\\]+)((?:\\[^\\]+)*)$/.exec(text);
  if (!match || !HOST.test(match[1]) || text.length > 240 || /[:*?"<>|\x00-\x1f]/.test(text) || /\\\.{1,2}(\\|$)/.test(text)) return null;
  return { path: text, host: match[1], share: match[2] };
}
function serverFromConfig(xml) {
  for (const name of ['SLDAddress', 'LicenseServer']) {
    const match = new RegExp('name="' + name + '"[^>]*>\\s*<value>([^<]+)</value>').exec(String(xml || ''));
    const host = match?.[1].trim().replace(/^https?:\/\//i, '').replace(/[:/].*$/, '');
    if (host && HOST.test(host) && !/^localhost$/i.test(host)) return host;
  }
  return '';
}

// Errores de Windows al abrir la carpeta. auth: no se reintenta solo, porque repetir una clave mala bloquea la cuenta.
const CODES = {
  5: ['denied', 'Tu usuario no tiene permiso en esta carpeta'], 53: ['network', 'No se encuentra el servidor'], 64: ['stale', 'La conexión con el servidor se cortó'], 59: ['stale', 'Error de red inesperado'],
  67: ['missing', 'La carpeta compartida no existe en el servidor'], 2: ['missing', 'La carpeta no existe'], 3: ['missing', 'La ruta no existe'], 86: ['auth', 'La contraseña no es correcta'], 121: ['network', 'El servidor no respondió a tiempo'], 1231: ['network', 'No hay ruta de red hasta el servidor'],
  1219: ['conflict', 'Windows ya está conectado al servidor con otro usuario'], 1272: ['guest', 'Windows bloquea el acceso sin usuario'], 1311: ['auth', 'No hay un servidor que valide el usuario'], 1312: ['auth', 'La sesión de Windows no tiene credenciales'],
  1326: ['auth', 'El usuario o la contraseña no son correctos'], 1330: ['expired', 'La contraseña venció'], 1331: ['expired', 'La cuenta está deshabilitada'], 1907: ['expired', 'La contraseña debe cambiarse'], 1909: ['locked', 'La cuenta está bloqueada'], 3227320323: ['signing', 'El servidor no firma la conexión']
};
const explainCode = code => { const known = CODES[code]; return known ? { kind: known[0], text: known[1] } : { kind: 'other', text: 'Windows no pudo abrir la carpeta (código ' + code + ')' }; };

// Errores de SAP Business One 10 → causa y solución. El orden importa: gana el primero que coincide.
const ERRORS = [
  { id: 'anexo', match: /carpeta de anexo|via acceso|vía acceso|attachment folder|carpeta de anexos/i, title: 'La carpeta de anexos no responde', cause: 'Libros Legales y los anexos usan la carpeta del servidor indicada en SAP. Si Windows no puede abrirla, SAP dice que la ruta no es válida.', steps: ['Usa «Revisar» arriba y arregla la carpeta que aparezca en rojo.', 'Si la carpeta está bien, revisa en SAP: Gestión › Inicialización del sistema › Parametrizaciones generales › Vía de acceso › Carpeta de anexos. Debe ser la misma ruta de red en todos los equipos, sin letra de unidad.'] },
  { id: 'addon-config', match: /debe configurar la conexi[oó]n antes de utilizar el addon|guardar la configuraci[oó]n de conexi[oó]n del addon/i, title: 'Libros Legales no tiene guardada su conexión', cause: 'El complemento guarda su conexión en Archivos de programa, donde un usuario normal no puede escribir.', steps: ['Usa «Abrir SAP como administrador», configura la conexión de Libros Legales y guarda. Después usa SAP normalmente.'] },
  { id: 'dns', match: /could not resolve host|error code: 6\b/i, title: 'El equipo no encontró el servidor SAP por su nombre', cause: 'La VPN estaba apagada o el nombre del servidor no se resolvió.', steps: ['Conecta la VPN o la red de la empresa antes de abrir SAP.'] },
  { id: 'timeout', match: /timeout was reached|error code: 28\b|timed out/i, title: 'El servidor SAP no respondió a tiempo', cause: 'Red lenta, VPN cortada o servidor ocupado.', steps: ['Revisa la VPN y la estabilidad en Internet y conexiones.', 'Si les pasa a varios usuarios a la vez, el problema está en el servidor.'] },
  { id: 'cert', match: /certificado de seguridad del servidor|SSL peer certificate|invalid certificate/i, title: 'Windows no confía en el certificado del servidor SAP', cause: 'El certificado del servidor no está instalado como de confianza, venció, o SAP entra con un nombre distinto al del certificado.', steps: ['TI: instala el certificado raíz del servidor SAP en «Entidades de certificación raíz de confianza» del equipo local.', 'TI: confirma que el nombre del servidor en SAP sea el mismo que muestra el certificado y que no esté vencido.'] },
  { id: 'driver', match: /no corresponding Microsoft ODBC Driver|ODBC Driver.*not (?:being )?installed/i, title: 'Falta el controlador ODBC de SQL Server', cause: 'SAP necesita el controlador ODBC de 64 bits para hablar con la base de datos.', steps: ['TI: instala «Microsoft ODBC Driver for SQL Server» de 64 bits, en la versión que pide tu SAP 10.'] },
  { id: 'db', match: /se perdi[oó] la conexi[oó]n a la base de datos|can not connect to sbo common|communication link failure/i, title: 'Se perdió la conexión con la base de datos', cause: 'La red o la VPN se cortó, el equipo se suspendió con SAP abierto o la base de datos se reinició.', steps: ['Cierra SAP y ábrelo de nuevo: esa sesión ya no se recupera.', 'Evita suspender el equipo con SAP abierto. Si se repite, compara la hora con los cortes registrados abajo.'] },
  { id: 'auth', match: /servicio de autenticaci[oó]n de SAP|Failed to get open ID Provider/i, title: 'No respondió el inicio de sesión de SAP', cause: 'El servicio de autenticación del servidor no respondió, a menudo por la red o el certificado.', steps: ['Si aparece junto a un error de certificado o de red, arregla ese primero.', 'TI: revisa que el servicio de autenticación de SAP esté iniciado en el servidor.'] },
  { id: 'sld', match: /System Landscape Directory|SLD Client Exception|OData Context init failed/i, title: 'SAP no pudo conectarse al servidor (SLD)', cause: 'SAP no llegó al servicio principal del servidor.', steps: ['Revisa la VPN o la red.', 'TI: revisa que el servicio SLD esté iniciado en el servidor.'] },
  { id: 'license', match: /license server|servidor de licencias|n[uú]mero m[aá]ximo de usuarios/i, title: 'Problema con las licencias de SAP', cause: 'El servidor de licencias no respondió o no quedan licencias libres.', steps: ['TI: revisa el servicio de licencias y las sesiones abiertas.'] },
  { id: 'login', match: /clave de acceso (?:incorrect|v[aá]lid)|login failed/i, title: 'Usuario o contraseña de SAP incorrectos', cause: 'SAP rechazó el inicio de sesión.', steps: ['Escribe la contraseña de nuevo. Tras varios intentos SAP puede bloquear el usuario.'] }
];
const explainError = text => ERRORS.find(item => item.match.test(String(text || ''))) || null;

// Registro del cliente (CSV separado por tabulaciones). Agrupa por causa; los desconocidos solo se cuentan.
function readLog(text, groups = new Map()) {
  let unknown = 0;
  for (const line of String(text || '').split(/\r?\n/)) {
    const cells = line.split('\t'); if (cells.length < 6 || !/^(Err|Fatal)/i.test(cells[2].trim())) continue;
    const known = explainError(cells[5]); if (!known) { unknown++; continue; }
    const time = Date.parse(cells[0].trim().replace(/\s+/, 'T').replace(/(\.\d{3})\d*$/, '$1')) || 0, group = groups.get(known.id) || { id: known.id, title: known.title, cause: known.cause, steps: known.steps, count: 0, last: 0 };
    group.count++; group.last = Math.max(group.last, time); groups.set(known.id, group);
  }
  return { groups, unknown };
}
function decodeLog(buffer) { return buffer[0] === 0xff && buffer[1] === 0xfe ? buffer.subarray(2).toString('utf16le') : buffer.toString('utf8'); }
async function clientErrors(folder, { days = 45, now = Date.now(), maxFiles = 20 } = {}) {
  const groups = new Map(); let files = [], unknown = 0;
  try { files = (await fs.promises.readdir(folder)).filter(name => /^Client\..*\.log\.csv$/i.test(name)); } catch { return { errors: [], unknown, files: 0 }; }
  const dated = (await Promise.all(files.map(async name => { try { const info = await fs.promises.stat(path.join(folder, name)); return { name, time: info.mtimeMs, size: info.size }; } catch { return null; } }))).filter(item => item && now - item.time < days * 86400000).sort((a, b) => b.time - a.time).slice(0, maxFiles);
  for (const item of dated) {
    try {
      // De los registros enormes basta el final. El corte cae en un carácter completo (UTF-16: posición par).
      const handle = await fs.promises.open(path.join(folder, item.name), 'r');
      try {
        const head = Buffer.alloc(2); await handle.read(head, 0, 2, 0); const max = 4 * 1024 * 1024, start = item.size > max ? (item.size - max) & ~1 : 0;
        const data = Buffer.alloc(item.size - start), { bytesRead } = await handle.read(data, 0, data.length, start), body = data.subarray(0, bytesRead);
        unknown += readLog(start && head[0] === 0xff ? body.toString('utf16le') : decodeLog(body), groups).unknown;
      } finally { await handle.close(); }
    } catch { /* en uso o borrado */ }
  }
  return { errors: [...groups.values()].sort((a, b) => b.last - a.last), unknown, files: dated.length };
}

// ---- Lectura del equipo (solo lee; no muestra claves) ----
// La configuración del complemento contiene una contraseña: de ahí solo se toma IsConfigured.
const machineScript = hosts => `
$creds = (cmdkey /list) -join "\`n"; $lsa = Get-ItemProperty 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Lsa'; $smb = Get-SmbClientConfiguration
$root = Join-Path $env:ProgramFiles 'SAP\\SAP Business One'
@{
  hosts = @(foreach ($h in @(${hosts.map(quote).join(',')})) {
    $fixed = ''; foreach ($l in (Get-Content "$env:SystemRoot\\System32\\drivers\\etc\\hosts")) { $w = ($l -replace '#.*','').Trim() -split '\\s+'; if ($w.Count -gt 1 -and $w[1..($w.Count-1)] -contains $h) { $fixed = $w[0] } }
    $dns = @(Resolve-DnsName $h -Type A -DnsOnly -NoHostsFile -QuickTimeout | Where-Object { $_.IPAddress } | ForEach-Object { [string]$_.IPAddress })
    @{ host = $h; fixed = $fixed; dns = $dns; saved = [bool]($creds -match ('(?im)Domain:target=' + [regex]::Escape($h) + '\\s*$')) }
  })
  savingBlocked = ($lsa.disabledomaincreds -eq 1)
  signing = [bool]$smb.RequireSecuritySignature
  guest = [bool]$smb.EnableInsecureGuestLogons
  sap = (Test-Path (Join-Path $root 'SAP Business One.exe'))
  running = [bool](Get-Process 'SAP Business One')
  addons = @(Get-ChildItem (Join-Path $root 'AddOns') -Recurse -Depth 4 -Filter '*.exe.config' | Where-Object { $_.Name -notmatch 'vshost' } | ForEach-Object {
    $m = [regex]::Match([IO.File]::ReadAllText($_.FullName), 'key="IsConfigured"\\s+value="(\\w*)"'); if ($m.Success) {
      $w = $false; try { $s = [IO.File]::Open($_.FullName, 'Open', 'Write', 'ReadWrite'); $s.Close(); $w = $true } catch {}
      @{ name = $_.Directory.Parent.Name; configured = ($m.Groups[1].Value -match '^(Y|S|1|true)'); writable = $w } } })
}`;
// Código exacto de Windows por carpeta. Con «reset» suelta antes la conexión rota (sin forzar archivos abiertos).
const accessScript = (paths, reset = false) => `
Add-Type -Namespace L -Name N -MemberDefinition '[DllImport("mpr.dll",CharSet=CharSet.Unicode)]public static extern int WNetCancelConnection2(string n,int f,bool force);'
@{ results = @(foreach ($p in @(${paths.map(quote).join(',')})) {
  ${reset ? "$s = ($p -split '\\\\')[2,3]; [void][L.N]::WNetCancelConnection2(\"\\\\$($s[0])\\$($s[1])\", 0, $false)" : ''}
  $t = [Diagnostics.Stopwatch]::StartNew(); $code = 0
  try { $e = [IO.Directory]::EnumerateFileSystemEntries($p).GetEnumerator(); [void]$e.MoveNext(); $e.Dispose() } catch { $x = $_.Exception; while ($x.InnerException) { $x = $x.InnerException }; $code = if ($x -is [UnauthorizedAccessException]) { 5 } elseif ($x -is [IO.DirectoryNotFoundException]) { 3 } elseif ((($x.HResult -shr 16) -band 0x1FFF) -eq 7) { $x.HResult -band 0xFFFF } else { 1 } }
  @{ path = $p; code = $code; ms = $t.ElapsedMilliseconds }
}) }`;

function portOpen(host, port = 445, timeout = 2500) {
  return new Promise(resolve => {
    const socket = net.connect({ host, port }); let done = false;
    const finish = (open, error) => { if (done) return; done = true; clearTimeout(timer); socket.destroy(); resolve({ open, ip: open ? ip : '', reason: error?.code === 'ENOTFOUND' || error?.code === 'EAI_AGAIN' ? 'name' : open ? '' : 'port' }); };
    let ip = ''; const timer = setTimeout(() => finish(false), timeout);
    socket.once('connect', () => { ip = socket.remoteAddress; finish(true); }); socket.once('error', error => finish(false, error));
  });
}

// ---- Diagnóstico: causas en orden, cada una con su arreglo ----
function diagnose({ folders = [], machine = {}, history = [], now = Date.now() }) {
  const problems = [], add = (id, level, title, detail, extra = {}) => problems.push({ id, level, title, detail, ...extra });
  const hosts = list(machine.hosts), done = new Set();
  for (const folder of folders) {
    if (folder.ok || done.has(folder.host + folder.kind)) continue; done.add(folder.host + folder.kind);
    const saved = hosts.find(item => item.host === folder.host)?.saved;
    if (folder.kind === 'name') add('name', 'error', 'El equipo no encuentra el servidor «' + folder.host + '»', 'Su nombre no se resuelve en esta red. Suele faltar la VPN o la red de la empresa.', { action: 'vpn' });
    else if (folder.kind === 'network') add('network', 'error', 'El servidor «' + folder.host + '» no responde', 'La red, la VPN o un firewall impide llegar al servicio de carpetas (puerto 445).', { action: 'vpn' });
    else if (folder.kind === 'auth' && folder.byIp) add('cred-name', 'error', 'La clave está guardada con otro nombre', 'La carpeta abre por la dirección IP, pero SAP la pide como «' + folder.host + '». Para Windows son dos servidores distintos: no encuentra la clave y rechaza la conexión. Por eso parece desconectarse una y otra vez.', { action: 'credential', host: folder.host });
    else if (folder.kind === 'auth' || folder.kind === 'guest') add('cred', 'error', saved ? 'La clave guardada para «' + folder.host + '» ya no sirve' : 'Windows no tiene guardada la clave de «' + folder.host + '»', saved ? 'Probablemente la contraseña cambió.' : 'Sin una clave guardada, la carpeta se desconecta en cada reinicio.', { action: 'credential', host: folder.host });
    else if (folder.kind === 'expired' || folder.kind === 'locked') add(folder.kind, 'error', folder.text, 'TI debe habilitar la cuenta o cambiar su contraseña en el servidor. Después guarda la clave nueva aquí.', { action: 'credential', host: folder.host });
    else if (folder.kind === 'denied') add('denied', 'error', 'Tu usuario no tiene permiso en ' + folder.path, 'TI debe dar permiso de lectura y escritura a tu usuario, tanto en el recurso compartido como en la carpeta.');
    else if (folder.kind === 'missing') add('missing', 'error', folder.path + ' no existe', 'Revisa cómo está escrita la ruta. Si es correcta, la carpeta dejó de compartirse en el servidor.');
    else if (folder.kind === 'signing') add('signing', 'error', 'El servidor no firma sus conexiones', 'Windows 11 exige conexiones firmadas. TI debe activar la firma SMB en el servidor; no conviene desactivarla en cada equipo.');
    else add('stale', 'error', 'La conexión con «' + folder.host + '» quedó dañada', folder.text + '. Se puede soltar y conectar de nuevo.', { action: 'reconnect' });
  }
  if (machine.savingBlocked) add('no-save', 'error', 'Windows tiene prohibido guardar claves de red', 'Una directiva del equipo borra la clave al reiniciar, por eso la carpeta se vuelve a desconectar. TI debe quitar «No permitir el almacenamiento de contraseñas y credenciales para la autenticación de red».');
  for (const item of hosts) {
    const dns = list(item.dns);
    if (item.fixed && dns.length && !dns.includes(item.fixed)) add('hosts', 'warn', 'El nombre del servidor apunta a dos direcciones', 'El archivo hosts de este equipo dice ' + item.fixed + ' y la red dice ' + dns.join(', ') + '. TI debe dejar una sola.');
    else if (item.fixed && !dns.length) add('hosts-only', 'info', 'El servidor SAP solo se encuentra por el archivo hosts', 'Funciona, pero hay que escribirlo en cada equipo y falla si cambia la dirección. Lo definitivo es crear el nombre en el DNS de la empresa.');
    if (folders.some(folder => folder.ok && folder.host === item.host) && !item.saved && !isIp(item.host) && machine.sap) add('not-saved', 'info', 'La carpeta abre, pero su clave no está guardada', 'Si no usas una cuenta de la empresa para entrar a Windows, puede desconectarse al reiniciar.', { action: 'credential', host: item.host });
  }
  for (const addon of list(machine.addons)) if (!addon.configured) add('addon', 'warn', addon.name + ' no tiene guardada su conexión', 'SAP lo dejó sin configurar' + (addon.writable ? '.' : ', y tu usuario no puede escribir donde se guarda: lo que configures se pierde.') + ' Una reinstalación o una versión nueva del complemento también lo borra.', { action: 'sap-admin', steps: ['Abre SAP como administrador una sola vez.', 'Abre el complemento, completa su conexión con los datos de TI y guarda.', 'Cierra SAP y ábrelo como siempre.'] });
  const cuts = history.filter(item => item.type === 'cut' && now - item.time < 7 * 86400000);
  if (cuts.length >= 3) { const network = cuts.filter(item => ['network', 'name', 'stale'].includes(item.kind)).length; add('repeat', 'warn', 'La carpeta se cortó ' + cuts.length + ' veces en 7 días', network > cuts.length / 2 ? 'Casi siempre fue la red o la VPN. Prueba con cable o revisa la estabilidad en Internet y conexiones.' : 'Casi siempre fue por el usuario o la clave, no por la red.'); }
  return problems.sort((a, b) => ['error', 'warn', 'info'].indexOf(a.level) - ['error', 'warn', 'info'].indexOf(b.level));
}

class SapTool {
  // ps(script): lee con PowerShell · connect(host, share): cuadro de clave de Windows · notify(title, body)
  constructor({ file, ps, connect, notify = () => {}, changed = () => {}, env = process.env, probe = portOpen, open = null }) {
    Object.assign(this, { file, ps, connect, notify, changed, probe, env });
    this.open = open || (async target => { const folder = await fs.promises.opendir(target); try { await folder.read(); } finally { await folder.close().catch(() => {}); } });
    this.logs = path.join(env.LOCALAPPDATA || '', 'SAP', 'SAP Business One', 'Log', 'BusinessOne');
    this.program = path.join(env.ProgramFiles || 'C:\\Program Files', 'SAP', 'SAP Business One', 'SAP Business One.exe');
    try { this.server = serverFromConfig(fs.readFileSync(path.join(path.dirname(this.program), 'Conf', 'b1-local-machine.xml'), 'utf8')); } catch { this.server = ''; }
    let saved = {}; try { saved = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { /* primera vez */ }
    this.watch = saved.watch !== false; this.history = list(saved.history).slice(-200); this.extra = list(saved.paths).map(parseShare).filter(Boolean).map(item => item.path); this.hidden = !!saved.hidden;
    this.folders = []; this.machine = {}; this.report = { errors: [], unknown: 0, files: 0 }; this.lastScan = 0; this.busy = null; this.timer = null; this.paused = new Set();
  }
  get installed() { return !!this.server; }
  get paths() { const main = this.server && !this.hidden ? ['\\\\' + this.server + '\\b1_shr'] : []; return [...main, ...this.extra.filter(item => !main.some(other => other.toLowerCase() === item.toLowerCase()))]; }
  save() { try { fs.writeFileSync(this.file, JSON.stringify({ watch: this.watch, hidden: this.hidden, paths: this.extra, history: this.history.slice(-200) })); } catch { /* sin historial */ } }
  state() { return { installed: this.installed, server: this.server, watch: this.watch, busy: !!this.busy, lastScan: this.lastScan, paths: this.paths, folders: this.folders, problems: this.lastScan ? diagnose({ folders: this.folders, machine: this.machine, history: this.history }) : [], errors: this.report.errors, files: this.report.files, history: this.history.slice(-12).reverse() }; }
  addPath(input) { const share = parseShare(input); if (!share) throw new Error('Escribe la ruta completa, por ejemplo \\\\servidor\\carpeta.'); if (this.paths.some(item => item.toLowerCase() === share.path.toLowerCase())) throw new Error('Esa carpeta ya está en la lista.'); if (this.extra.length >= 12) throw new Error('Puedes vigilar hasta 12 carpetas.'); this.extra.push(share.path); this.save(); return this.state(); }
  removePath(input) { const text = String(input).toLowerCase(); if (this.server && text === ('\\\\' + this.server + '\\b1_shr').toLowerCase()) this.hidden = true; this.extra = this.extra.filter(item => item.toLowerCase() !== text); this.folders = this.folders.filter(item => item.path.toLowerCase() !== text); this.save(); return this.state(); }
  setWatch(on) { this.watch = !!on; this.save(); this.schedule(); return this.state(); }

  // Estado de cada carpeta. Primero la red: abrir una carpeta de un servidor apagado deja a Windows esperando.
  async inspect(paths, { compare = false } = {}) {
    const shares = paths.map(parseShare).filter(Boolean), servers = new Map();
    await Promise.all([...new Set(shares.map(item => item.host))].map(async host => servers.set(host, await this.probe(host))));
    const reachable = shares.filter(item => servers.get(item.host).open), codes = new Map(), ask = reachable.map(item => item.path);
    const alternative = item => { const ip = servers.get(item.host).ip.replace(/^::ffff:/, ''); return compare && isIp(ip) && ip !== item.host ? item.path.replace('\\\\' + item.host, '\\\\' + ip) : ''; };
    if (ask.length) for (const result of list((await this.ps(accessScript(ask)))?.results)) codes.set(result.path, result);
    // Por la IP solo se prueba si el nombre fue rechazado: distingue clave mala de clave guardada con otro nombre.
    const retry = reachable.filter(item => explainCode(codes.get(item.path)?.code).kind === 'auth').map(alternative).filter(Boolean);
    if (retry.length) for (const result of list((await this.ps(accessScript(retry)))?.results)) codes.set(result.path, result);
    return shares.map(item => {
      const server = servers.get(item.host), result = codes.get(item.path), base = { path: item.path, host: item.host };
      if (!server.open) return { ...base, ok: false, kind: server.reason === 'name' ? 'name' : 'network', text: server.reason === 'name' ? 'No se encuentra el servidor' : 'El servidor no responde' };
      if (!result) return { ...base, ok: false, kind: 'other', text: 'No se pudo revisar la carpeta' };
      if (!result.code) return { ...base, ok: true, ms: result.ms, text: 'Conectada' };
      return { ...base, ok: false, code: result.code, ...explainCode(result.code), byIp: codes.get(alternative(item))?.code === 0 };
    });
  }
  scan() {
    return this.busy ||= (async () => {
      const paths = this.paths, hosts = [...new Set(paths.map(item => parseShare(item).host))]; this.changed();
      const [folders, machine, report] = await Promise.all([this.inspect(paths, { compare: true }), this.ps(machineScript(hosts)), clientErrors(this.logs)]);
      this.folders = folders; this.machine = machine?.error ? {} : machine; this.report = report; this.lastScan = Date.now(); this.paused = new Set(folders.filter(item => ['auth', 'expired', 'locked'].includes(item.kind)).map(item => item.path));
    })().finally(() => { this.busy = null; this.changed(); });
  }
  note(type, folder, extra = {}) { this.history.push({ time: Date.now(), type, path: folder.path, kind: folder.kind || '', text: folder.text || '', ...extra }); this.history = this.history.slice(-200); this.save(); }
  // Soltar y conectar otra vez, con la clave que Windows ya tiene.
  async reconnect() {
    const broken = this.folders.filter(item => !item.ok); if (!broken.length) return this.state();
    await this.ps(accessScript(broken.map(item => item.path), true)); await this.scan(); return this.state();
  }
  async credential(host) {
    const share = this.paths.map(parseShare).find(item => item.host.toLowerCase() === String(host).toLowerCase()); if (!share) throw new Error('Esa carpeta ya no está en la lista.');
    const result = await this.connect(share.host, share.share); if (result?.cancelled) return this.state();
    if (!result?.ok) throw new Error(result?.code === 1219 ? 'Windows ya está conectado a ese servidor con otro usuario. Cierra SAP y las carpetas abiertas, y prueba de nuevo.' : (result?.saveError ? 'La clave es correcta, pero Windows no dejó guardarla (código ' + result.saveError + ').' : explainCode(result?.code ?? 1).text + '. No se guardó nada.'));
    await this.scan(); return this.state();
  }

  // ---- Vigilancia ----
  schedule(delay = CHECK_MS) { clearTimeout(this.timer); this.timer = null; if (!this.watch || !this.paths.length) return; this.timer = setTimeout(() => void this.tick().finally(() => this.schedule()), delay); this.timer.unref?.(); }
  async tick() {
    if (this.busy || this.ticking) return; this.ticking = true;
    try {
      for (const target of this.paths) {
        if (this.paused.has(target)) continue; // clave rechazada: esperar a la persona, no bloquear la cuenta
        const share = parseShare(target), before = this.folders.find(item => item.path === target), server = await this.probe(share.host); let now;
        if (server.open) { try { await this.open(target); now = { path: target, host: share.host, ok: true, text: 'Conectada' }; } catch { /* se busca la causa */ } }
        if (!now) {
          [now] = await this.inspect([target]);
          if (!now.ok && ['stale', 'other', 'network'].includes(now.kind) && server.open) { await this.ps(accessScript([target], true)); const [again] = await this.inspect([target]); if (again.ok) { this.note('fixed', { ...now, text: now.text + '. LumaCast la reconectó' }); now = again; } }
        }
        if (!now.ok && ['auth', 'expired', 'locked'].includes(now.kind)) this.paused.add(target);
        if (!now.ok && before?.ok !== false) { this.note('cut', now); const running = await this.ps("@{ sap = [bool](Get-Process 'SAP Business One') }"); if (running?.sap) this.notify('SAP perdió su carpeta del servidor', now.text + '. Abre LumaCast › SAP para solucionarlo antes de usar Libros Legales.'); }
        else if (now.ok && before && !before.ok) this.note('back', now);
        this.folders = [...this.folders.filter(item => item.path !== target), now];
      }
    } finally { this.ticking = false; this.changed(); }
  }
  dispose() { clearTimeout(this.timer); this.watch = false; }
}

const AI_PROMPT = 'Eres soporte experto en SAP Business One 10 y Windows. Explica el error en español simple. Responde solo JSON: {"causa":"1 frase","pasos":["máximo 4 pasos concretos y seguros"]}. Nunca sugieras desactivar seguridad, editar la base de datos ni borrar datos. Si no reconoces el error, dilo.';
// Antes de consultar a la IA se quitan rutas, direcciones, correos y nombres de equipo.
const cleanForAi = (text, server = '') => { let clean = String(text || '').slice(0, 900).replace(/\\\\[^\s"']+/g, '[ruta]').replace(/[A-Z]:\\[^\s"']+/gi, '[archivo]').replace(/https?:\/\/\S+/gi, '[url]').replace(/[\w.+-]+@[\w.-]+/g, '[correo]').replace(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g, '[ip]'); if (server) clean = clean.replace(new RegExp(server.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '[servidor]'); return clean; };
function readAiAnswer(text) { const match = /\{[\s\S]*\}/.exec(String(text || '')); let data; try { data = JSON.parse(match[0]); } catch { throw new Error('La IA no entregó una respuesta válida. Prueba otra vez.'); } return { title: 'Análisis de la IA', cause: String(data.causa || '').slice(0, 400), steps: list(data.pasos).map(item => String(item).slice(0, 300)).slice(0, 4), ai: true }; }

module.exports = { SapTool, parseShare, serverFromConfig, explainCode, explainError, readLog, clientErrors, diagnose, machineScript, accessScript, portOpen, AI_PROMPT, cleanForAi, readAiAnswer };
